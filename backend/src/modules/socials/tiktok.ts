import type { TikTokCreatorInfo, TikTokPostInput, TikTokPostStatus } from "@scripta/shared";
import { SocialPostRejectedError, SocialReconnectRequiredError } from "./domain/errors.js";
import type { SocialMedia } from "./mediaSessions.js";
import type { DecryptedConnection } from "./service.js";
import { isReconnectError, type FetchLike } from "./tokenRenewal.js";

const API = "https://open.tiktokapis.com";
const RECONNECT_CODES = ["access_token_invalid", "scope_not_authorized"];

export class TikTokPublishUncertainError extends SocialPostRejectedError {
  constructor() {
    super("TikTok", undefined, "socials.postUncertain");
    this.name = "TikTokPublishUncertainError";
  }
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
}

function errorCode(body: unknown): string | undefined {
  const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
  return typeof code === "string" ? code : undefined;
}

function rejectionFor(status: number, body: unknown): Error {
  const code = errorCode(body);
  if (isReconnectError("tiktok", status, body) || (code && RECONNECT_CODES.includes(code))) return new SocialReconnectRequiredError("TikTok");
  if (status === 429 || code === "spam_risk_too_many_posts") return new SocialPostRejectedError("TikTok", undefined, "socials.rateLimited");
  if (code === "unaudited_client_can_only_post_to_private_accounts") return new SocialPostRejectedError("TikTok", undefined, "socials.tiktokPrivateOnly");
  return new SocialPostRejectedError("TikTok", code && code !== "ok" ? code : `HTTP ${status}`);
}

async function call(conn: DecryptedConnection, path: string, payload: Record<string, unknown>, fetchImpl: FetchLike, uncertain = false): Promise<{ data: Record<string, unknown> }> {
  let res: Response;
  try {
    res = await fetchImpl(`${API}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${conn.accessToken}`, "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify(payload)
    });
  } catch (err) {
    if (uncertain) throw new TikTokPublishUncertainError();
    throw new SocialPostRejectedError("TikTok", `network error: ${err instanceof Error ? err.message : "unknown"}`);
  }
  let body: unknown;
  try {
    body = await readJson(res);
  } catch (err) {
    if (uncertain) throw new TikTokPublishUncertainError();
    throw err;
  }
  const code = errorCode(body);
  if (!res.ok || (code && code !== "ok")) {
    const status = res.ok ? 400 : res.status;
    throw uncertain && status >= 500 ? new TikTokPublishUncertainError() : rejectionFor(status, body);
  }
  const data = (body as { data?: Record<string, unknown> } | null)?.data;
  if (!data) throw uncertain ? new TikTokPublishUncertainError() : new SocialPostRejectedError("TikTok", "no data in response");
  return { data };
}

export async function queryCreatorInfo(conn: DecryptedConnection, fetchImpl: FetchLike): Promise<TikTokCreatorInfo> {
  const { data } = await call(conn, "/v2/post/publish/creator_info/query/", {}, fetchImpl);
  const options = data.privacy_level_options;
  if (!Array.isArray(options)) throw new SocialPostRejectedError("TikTok", "no privacy options in response");
  return {
    nickname: String(data.creator_nickname ?? ""),
    avatarUrl: String(data.creator_avatar_url ?? ""),
    privacyLevelOptions: options.map(String),
    commentDisabled: data.comment_disabled === true,
    duetDisabled: data.duet_disabled === true,
    stitchDisabled: data.stitch_disabled === true,
    maxVideoPostDurationSec: Number.isFinite(Number(data.max_video_post_duration_sec)) ? Number(data.max_video_post_duration_sec) : 0
  };
}

export async function publishTikTok(conn: DecryptedConnection, media: SocialMedia, input: TikTokPostInput, fetchImpl: FetchLike): Promise<{ publishId: string }> {
  const common = {
    privacy_level: input.privacyLevel,
    disable_comment: !input.allowComments,
    brand_content_toggle: input.commercial.on && input.commercial.brandedContent,
    brand_organic_toggle: input.commercial.on && input.commercial.yourBrand
  };
  const { data } =
    media.kind === "photo"
      ? await call(
          conn,
          "/v2/post/publish/content/init/",
          {
            post_info: { title: input.title, description: input.description, ...common },
            source_info: { source: "PULL_FROM_URL", photo_images: media.urls, photo_cover_index: 0 },
            post_mode: "DIRECT_POST",
            media_type: "PHOTO"
          },
          fetchImpl,
          true
        )
      : await call(
          conn,
          "/v2/post/publish/video/init/",
          {
            post_info: { title: input.title, ...common, disable_duet: !input.allowDuet, disable_stitch: !input.allowStitch },
            source_info: { source: "PULL_FROM_URL", video_url: media.url }
          },
          fetchImpl,
          true
        );
  if (typeof data.publish_id !== "string") throw new TikTokPublishUncertainError();
  return { publishId: data.publish_id };
}

export async function fetchTikTokStatus(conn: DecryptedConnection, publishId: string, fetchImpl: FetchLike): Promise<TikTokPostStatus> {
  const { data } = await call(conn, "/v2/post/publish/status/fetch/", { publish_id: publishId }, fetchImpl);
  if (data.status === "PUBLISH_COMPLETE") return { status: "published" };
  if (data.status === "FAILED") return { status: "failed", reason: typeof data.fail_reason === "string" ? data.fail_reason : undefined };
  return { status: "processing" };
}
