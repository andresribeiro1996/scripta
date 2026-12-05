import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { TIKTOK_MAX_POLLS, TIKTOK_POLL_MS, watchTikTokPost, type TikTokPostOutcome } from "./tiktokPoll.js";
import type { TikTokPostStatus } from "./types.js";

const settle = () => new Promise((resolve) => setImmediate(resolve));

async function tick(t: TestContext, times: number) {
  for (let i = 0; i < times; i += 1) {
    t.mock.timers.tick(TIKTOK_POLL_MS);
    await settle();
  }
}

function setup(t: TestContext, fetchStatus: (call: number) => Promise<TikTokPostStatus>) {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const outcomes: TikTokPostOutcome[] = [];
  let calls = 0;
  const cancel = watchTikTokPost(
    () => fetchStatus(++calls),
    (outcome) => outcomes.push(outcome)
  );
  return { outcomes, cancel, calls: () => calls };
}

test("reports published and stops polling", async (t) => {
  const watch = setup(t, async () => ({ status: "published" }));
  await tick(t, 1);
  assert.deepEqual(watch.outcomes, [{ status: "published", reason: null }]);
  await tick(t, 3);
  assert.equal(watch.calls(), 1);
  assert.equal(watch.outcomes.length, 1);
});

test("reports failed with TikTok's reason", async (t) => {
  const watch = setup(t, async () => ({ status: "failed", reason: "spam" }));
  await tick(t, 1);
  assert.deepEqual(watch.outcomes, [{ status: "failed", reason: "spam" }]);
});

test("keeps polling while processing and gives up as slow after 24 polls", async (t) => {
  const watch = setup(t, async () => ({ status: "processing" }));
  await tick(t, TIKTOK_MAX_POLLS + 1);
  assert.equal(watch.calls(), TIKTOK_MAX_POLLS);
  assert.deepEqual(watch.outcomes, [{ status: "slow", reason: null }]);
});

test("a 4xx rejection fails with its message", async (t) => {
  const watch = setup(t, async () => {
    throw Object.assign(new Error("gone"), { status: 404 });
  });
  await tick(t, 1);
  assert.deepEqual(watch.outcomes, [{ status: "failed", reason: "gone" }]);
});

test("a 5xx rejection is slow", async (t) => {
  const watch = setup(t, async () => {
    throw Object.assign(new Error("down"), { status: 503 });
  });
  await tick(t, 1);
  assert.deepEqual(watch.outcomes, [{ status: "slow", reason: null }]);
});

test("a network rejection is slow", async (t) => {
  const watch = setup(t, async () => {
    throw new TypeError("network");
  });
  await tick(t, 1);
  assert.deepEqual(watch.outcomes, [{ status: "slow", reason: null }]);
});

test("cancel stops fetching and drops a result still in flight", async (t) => {
  let resolve!: (status: TikTokPostStatus) => void;
  const watch = setup(t, () => new Promise<TikTokPostStatus>((r) => (resolve = r)));
  await tick(t, 1);
  watch.cancel();
  resolve({ status: "published" });
  await settle();
  await tick(t, 3);
  assert.equal(watch.outcomes.length, 0);
  assert.equal(watch.calls(), 1);
});

test("a fetch still in flight when the poll cap hits cannot overwrite slow", async (t) => {
  let resolve!: (status: TikTokPostStatus) => void;
  const watch = setup(t, (call) =>
    call < TIKTOK_MAX_POLLS ? Promise.resolve({ status: "processing" }) : new Promise<TikTokPostStatus>((r) => (resolve = r))
  );
  await tick(t, TIKTOK_MAX_POLLS + 1);
  assert.deepEqual(watch.outcomes, [{ status: "slow", reason: null }]);
  resolve({ status: "published" });
  await settle();
  assert.deepEqual(watch.outcomes, [{ status: "slow", reason: null }]);
});
