import assert from "node:assert/strict";
import { test } from "node:test";
import type { ApiRequest, ApiRequestInit } from "../api/port.js";
import { createSocialsApi, type SocialsApi } from "./api.js";
import { captionWithLink } from "./caption.js";
import { canPostToTikTok } from "./tiktok.js";
import type { TikTokCreatorInfo, TikTokPostInput } from "./types.js";

const form = new FormData();
const tiktokInput: TikTokPostInput = { title: "t", description: "d", privacyLevel: "PUBLIC_TO_EVERYONE", allowComments: true, allowDuet: false, allowStitch: false, commercial: { on: false, yourBrand: false, brandedContent: false } };

function recorder(answer: unknown = {}) {
  const calls: Array<{ path: string; init: ApiRequestInit }> = [];
  const request = (async (path: string, init: ApiRequestInit) => {
    calls.push({ path, init });
    return answer;
  }) as ApiRequest;
  return { calls, api: createSocialsApi(request) };
}

const cases: Array<[string, (api: SocialsApi) => Promise<unknown>, string, ApiRequestInit]> = [
  ["fetchSocials", (api) => api.fetchSocials(), "/socials", { auth: "required" }],
  ["createLinkSession", (api) => api.createLinkSession("x"), "/socials/x/link-session", { method: "POST", auth: "required" }],
  ["createLinkSession with a redirect target", (api) => api.createLinkSession("x", "https://atmyshelf.com/socials-redirect"), "/socials/x/link-session", { method: "POST", body: { redirectTarget: "https://atmyshelf.com/socials-redirect" }, auth: "required" }],
  ["confirmSocial", (api) => api.confirmSocial("x", "p1"), "/socials/x/confirm", { method: "POST", body: { pendingId: "p1" }, auth: "required" }],
  ["connectBluesky", (api) => api.connectBluesky("h", "p"), "/socials/bluesky/connect", { method: "POST", body: { handle: "h", appPassword: "p" }, auth: "required" }],
  ["disconnectSocial", (api) => api.disconnectSocial("threads"), "/socials/threads", { method: "DELETE", auth: "required" }],
  ["postToSocial", (api) => api.postToSocial("x", "hi"), "/socials/x/post", { method: "POST", body: { text: "hi" }, auth: "required" }],
  ["uploadSocialMedia", (api) => api.uploadSocialMedia(form), "/socials/media", { method: "POST", body: form, auth: "required" }],
  ["postToInstagram", (api) => api.postToInstagram("m1", "cap"), "/socials/instagram/post-media", { method: "POST", body: { mediaId: "m1", caption: "cap" }, auth: "required" }],
  ["fetchTikTokCreatorInfo", (api) => api.fetchTikTokCreatorInfo(), "/socials/tiktok/creator-info", { auth: "required" }],
  ["postToTikTok", (api) => api.postToTikTok("m1", tiktokInput), "/socials/tiktok/post-media", { method: "POST", body: { mediaId: "m1", ...tiktokInput }, auth: "required" }],
  ["fetchTikTokPostStatus encodes the id", (api) => api.fetchTikTokPostStatus("a/b c"), "/socials/tiktok/status/a%2Fb%20c", { auth: "required" }],
];

for (const [name, call, path, init] of cases) {
  test(`${name} sends ${init.method ?? "GET"} ${path}`, async () => {
    const { calls, api } = recorder({ socials: [], linkId: "L" });
    await call(api);
    assert.deepEqual(calls, [{ path, init }]);
  });
}

test("envelopes are unwrapped", async () => {
  assert.deepEqual(await recorder({ socials: ["S"] }).api.fetchSocials(), ["S"]);
  assert.equal(await recorder({ linkId: "L" }).api.createLinkSession("x"), "L");
  assert.deepEqual(await recorder({ socials: ["S"] }).api.disconnectSocial("x"), ["S"]);
});

const info: TikTokCreatorInfo = { nickname: "n", avatarUrl: "", privacyLevelOptions: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"], commentDisabled: false, duetDisabled: false, stitchDisabled: false, maxVideoPostDurationSec: 600 };

test("canPostToTikTok: no privacy -> false", () => {
  assert.equal(canPostToTikTok({}, info), false);
  assert.equal(canPostToTikTok({ privacyLevel: "FOLLOWER_OF_CREATOR" }, info), false);
});

test("canPostToTikTok: commercial on with no brand -> false", () => {
  assert.equal(canPostToTikTok({ privacyLevel: "PUBLIC_TO_EVERYONE", commercial: { on: true, yourBrand: false, brandedContent: false } }, info), false);
});

test("canPostToTikTok: branded content with SELF_ONLY -> false", () => {
  assert.equal(canPostToTikTok({ privacyLevel: "SELF_ONLY", commercial: { on: true, yourBrand: false, brandedContent: true } }, info), false);
});

test("canPostToTikTok: valid -> true", () => {
  assert.equal(canPostToTikTok({ privacyLevel: "SELF_ONLY" }, info), true);
  assert.equal(canPostToTikTok({ privacyLevel: "PUBLIC_TO_EVERYONE", commercial: { on: true, yourBrand: false, brandedContent: true } }, info), true);
});

test("captionWithLink puts the link after a blank line, and omits it when null", () => {
  assert.equal(captionWithLink("Title", "https://x.y/z"), "Title\n\nhttps://x.y/z");
  assert.equal(captionWithLink("Title", null), "Title");
  assert.equal(captionWithLink("Title", null, 3), "Tit");
  assert.equal(captionWithLink("a".repeat(50), "https://x.y/z", 30), `${"a".repeat(15)}\n\nhttps://x.y/z`);
  assert.equal(captionWithLink("Title", "https://x.y/z", 100), "Title\n\nhttps://x.y/z");
});
