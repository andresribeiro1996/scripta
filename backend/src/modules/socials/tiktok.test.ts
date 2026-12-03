import assert from "node:assert/strict";
import { test } from "node:test";
import type { TikTokPostInput } from "@scripta/shared";
import { SocialPostRejectedError, SocialReconnectRequiredError } from "./domain/errors.js";
import type { DecryptedConnection } from "./service.js";
import { fetchTikTokStatus, publishTikTok, queryCreatorInfo, TikTokPublishUncertainError } from "./tiktok.js";

const conn: DecryptedConnection = {
  provider: "tiktok",
  accessToken: "tok",
  refreshToken: "ref",
  expiresAt: null,
  accountId: "open-1",
  handle: "@reader",
  connectedAt: "2026-12-01T00:00:00Z"
};

const input: TikTokPostInput = {
  title: "My shelf",
  description: "Books I read",
  privacyLevel: "SELF_ONLY",
  allowComments: false,
  allowDuet: true,
  allowStitch: false,
  commercial: { on: true, yourBrand: true, brandedContent: false }
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json({ data, error: { code: "ok", message: "" } });

function recorder(respond: (path: string) => Response) {
  const calls: { path: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url).replace("https://open.tiktokapis.com", "");
    calls.push({ path, headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body ?? "{}")) });
    return respond(path);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

test("photo post sends DIRECT_POST with PULL_FROM_URL and the chosen privacy", async () => {
  const { calls, fetchImpl } = recorder(() => ok({ publish_id: "p1" }));
  const result = await publishTikTok(conn, { kind: "photo", urls: ["https://s/0.jpg", "https://s/1.jpg"] }, input, fetchImpl);
  assert.deepEqual(result, { publishId: "p1" });
  assert.equal(calls[0]!.path, "/v2/post/publish/content/init/");
  assert.equal(calls[0]!.headers.Authorization, "Bearer tok");
  assert.deepEqual(calls[0]!.body, {
    post_info: {
      title: "My shelf",
      description: "Books I read",
      privacy_level: "SELF_ONLY",
      disable_comment: true,
      brand_content_toggle: false,
      brand_organic_toggle: true
    },
    source_info: { source: "PULL_FROM_URL", photo_images: ["https://s/0.jpg", "https://s/1.jpg"], photo_cover_index: 0 },
    post_mode: "DIRECT_POST",
    media_type: "PHOTO"
  });
});

test("video post sends video_url, puts the link in the title and sends disable_duet/disable_stitch", async () => {
  const { calls, fetchImpl } = recorder(() => ok({ publish_id: "p2" }));
  const title = "My shelf https://atmyshelf.com/u/x";
  const result = await publishTikTok(conn, { kind: "video", url: "https://s/v.mp4" }, { ...input, title, commercial: { on: false, yourBrand: false, brandedContent: false } }, fetchImpl);
  assert.deepEqual(result, { publishId: "p2" });
  assert.equal(calls[0]!.path, "/v2/post/publish/video/init/");
  assert.deepEqual(calls[0]!.body, {
    post_info: {
      title,
      privacy_level: "SELF_ONLY",
      disable_comment: true,
      disable_duet: false,
      disable_stitch: true,
      brand_content_toggle: false,
      brand_organic_toggle: false
    },
    source_info: { source: "PULL_FROM_URL", video_url: "https://s/v.mp4" }
  });
});

test("creator-info maps the response and a refused token asks to reconnect", async () => {
  const { fetchImpl } = recorder(() =>
    ok({
      creator_nickname: "Reader",
      creator_avatar_url: "https://a/x.jpg",
      privacy_level_options: ["SELF_ONLY"],
      comment_disabled: false,
      duet_disabled: true,
      stitch_disabled: false,
      max_video_post_duration_sec: 600
    })
  );
  assert.deepEqual(await queryCreatorInfo(conn, fetchImpl), {
    nickname: "Reader",
    avatarUrl: "https://a/x.jpg",
    privacyLevelOptions: ["SELF_ONLY"],
    commentDisabled: false,
    duetDisabled: true,
    stitchDisabled: false,
    maxVideoPostDurationSec: 600
  });
  const refused = recorder(() => json({ error: { code: "access_token_invalid" } }, 401));
  await assert.rejects(queryCreatorInfo(conn, refused.fetchImpl), SocialReconnectRequiredError);
});

test("a missing video.publish scope asks to reconnect", async () => {
  const { fetchImpl } = recorder(() => json({ error: { code: "scope_not_authorized" } }, 403));
  await assert.rejects(publishTikTok(conn, { kind: "video", url: "u" }, input, fetchImpl), SocialReconnectRequiredError);
});

test("status maps PUBLISH_COMPLETE to published, FAILED to failed and the rest to processing", async () => {
  for (const [status, expected] of [
    ["PUBLISH_COMPLETE", { status: "published" }],
    ["FAILED", { status: "failed", reason: "file_format_check_failed" }],
    ["PROCESSING_DOWNLOAD", { status: "processing" }]
  ] as const) {
    const { calls, fetchImpl } = recorder(() => ok({ status, fail_reason: "file_format_check_failed" }));
    assert.deepEqual(await fetchTikTokStatus(conn, "p1", fetchImpl), expected);
    assert.equal(calls[0]!.path, "/v2/post/publish/status/fetch/");
    assert.deepEqual(calls[0]!.body, { publish_id: "p1" });
  }
});

test("the unaudited private-account error gets its own message", async () => {
  const { fetchImpl } = recorder(() => json({ error: { code: "unaudited_client_can_only_post_to_private_accounts" } }, 403));
  await assert.rejects(publishTikTok(conn, { kind: "video", url: "u" }, input, fetchImpl), (err: unknown) => {
    assert.ok(err instanceof SocialPostRejectedError);
    assert.equal(err.key, "socials.tiktokPrivateOnly");
    return true;
  });
});

test("rate limits get the rate-limit message", async () => {
  for (const res of [json({ error: { code: "spam_risk_too_many_posts" } }, 403), json({}, 429)]) {
    const { fetchImpl } = recorder(() => res.clone());
    await assert.rejects(publishTikTok(conn, { kind: "video", url: "u" }, input, fetchImpl), (err: unknown) => {
      assert.ok(err instanceof SocialPostRejectedError);
      assert.equal(err.key, "socials.rateLimited");
      return true;
    });
  }
});

test("an init that may have taken effect is uncertain; a plain 4xx is not", async () => {
  const server = recorder(() => json({}, 503));
  await assert.rejects(publishTikTok(conn, { kind: "video", url: "u" }, input, server.fetchImpl), TikTokPublishUncertainError);
  const network = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  await assert.rejects(publishTikTok(conn, { kind: "video", url: "u" }, input, network), TikTokPublishUncertainError);
  const client = recorder(() => json({ error: { code: "invalid_param" } }, 400));
  await assert.rejects(publishTikTok(conn, { kind: "video", url: "u" }, input, client.fetchImpl), (err: unknown) => {
    assert.ok(err instanceof SocialPostRejectedError);
    assert.equal(err instanceof TikTokPublishUncertainError, false);
    return true;
  });
});

test("once init is sent, an unreadable, non-JSON, data-less or id-less 200 is uncertain", async () => {
  const unreadable = new Response("{}", { status: 200 });
  Object.defineProperty(unreadable, "json", {
    value: async () => {
      throw new TypeError("terminated");
    }
  });
  for (const answer of [unreadable, new Response("<html>", { status: 200 }), ok(undefined), ok({})]) {
    const { fetchImpl } = recorder(() => answer);
    await assert.rejects(publishTikTok(conn, { kind: "video", url: "u" }, input, fetchImpl), TikTokPublishUncertainError);
  }
});

test("an unmapped TikTok error code becomes the rejection detail, over HTTP 200 or 403", async () => {
  for (const res of [json({ error: { code: "spam_risk_user_banned_from_posting" } }, 403), json({ error: { code: "reached_active_user_cap" } })]) {
    const { fetchImpl } = recorder(() => res.clone());
    await assert.rejects(publishTikTok(conn, { kind: "video", url: "u" }, input, fetchImpl), (err: unknown) => {
      assert.ok(err instanceof SocialPostRejectedError);
      assert.equal(err.key, "socials.postRejectedDetail");
      assert.match(JSON.stringify(err.vars), /spam_risk_user_banned_from_posting|reached_active_user_cap/);
      return true;
    });
  }
});

test("a non-numeric max video duration becomes 0", async () => {
  const { fetchImpl } = recorder(() => ok({ privacy_level_options: ["SELF_ONLY"], max_video_post_duration_sec: "soon" }));
  assert.equal((await queryCreatorInfo(conn, fetchImpl)).maxVideoPostDurationSec, 0);
});
