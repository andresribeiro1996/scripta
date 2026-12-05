import assert from "node:assert/strict";
import { test } from "node:test";
import type { ApiRequest, ApiRequestInit } from "../api/port.js";
import { createModerationApi } from "./api.js";

function recorder(answer: unknown = {}) {
  const calls: Array<{ path: string; init: ApiRequestInit }> = [];
  const request = (async (path: string, init: ApiRequestInit) => {
    calls.push({ path, init });
    return answer;
  }) as ApiRequest;
  return { calls, api: createModerationApi(request) };
}

test("submitContentReport posts the input with optional auth", async () => {
  const { calls, api } = recorder({ ok: true });
  const input = { targetType: "mural", targetKey: "k", reason: "sexual", note: "n" } as const;
  assert.equal(await api.submitContentReport(input), undefined);
  assert.deepEqual(calls, [{ path: "/moderation/reports", init: { method: "POST", auth: "optional", body: input } }]);
});

test("removeModerationImages encodes the id and returns the result", async () => {
  const answer = { ownerNotified: true, cachePurged: false, staleUrls: ["u"] };
  const { calls, api } = recorder(answer);
  const images = [{ kind: "gallery", id: "g1" }] as const;
  assert.deepEqual(await api.removeModerationImages("a/b", "why", [...images]), answer);
  assert.deepEqual(calls, [
    {
      path: "/moderation/reports/a%2Fb/remove-images",
      init: { method: "POST", auth: "required", body: { reason: "why", images } },
    },
  ]);
});
