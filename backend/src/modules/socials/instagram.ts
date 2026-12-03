import { SocialPostRejectedError, SocialReconnectRequiredError } from "./domain/errors.js";
import type { DecryptedConnection } from "./service.js";
import { isReconnectError, type FetchLike } from "./tokenRenewal.js";

const GRAPH = "https://graph.instagram.com";
const POLL_INTERVAL_MS = 2000;
const POLL_ATTEMPTS = 15;
const NOT_PROFESSIONAL_SUBCODE = 2207050;

export class InstagramPublishUncertainError extends SocialPostRejectedError {
  constructor() {
    super("Instagram", undefined, "socials.postUncertain");
    this.name = "InstagramPublishUncertainError";
  }
}

const defaultWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
}

function rejectionFor(status: number, body: unknown): Error {
  if (isReconnectError("instagram", status, body)) return new SocialReconnectRequiredError("Instagram");
  const error = (body as { error?: { code?: unknown; error_subcode?: unknown } } | null)?.error;
  if (status === 429 || error?.code === 4 || error?.code === 9) {
    return new SocialPostRejectedError("Instagram", undefined, "socials.rateLimited");
  }
  if (error?.error_subcode === NOT_PROFESSIONAL_SUBCODE) {
    return new SocialPostRejectedError("Instagram", undefined, "socials.instagramAccountType");
  }
  return new SocialPostRejectedError("Instagram", `HTTP ${status}`);
}

export async function publishInstagram(
  conn: DecryptedConnection,
  urls: string[],
  caption: string,
  fetchImpl: FetchLike,
  wait: (ms: number) => Promise<void> = defaultWait
): Promise<{ postUrl?: string }> {
  if (!conn.accountId) throw new SocialPostRejectedError("Instagram", "missing linked account id");

  async function send(url: string, init: RequestInit | undefined, uncertain: boolean): Promise<Response> {
    try {
      return await fetchImpl(url, init);
    } catch (err) {
      if (uncertain) throw new InstagramPublishUncertainError();
      throw new SocialPostRejectedError("Instagram", `network error: ${err instanceof Error ? err.message : "unknown"}`);
    }
  }

  async function post(path: string, payload: Record<string, unknown>, uncertain = false): Promise<{ id: string }> {
    const res = await send(
      `${GRAPH}${path}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, access_token: conn.accessToken })
      },
      uncertain
    );
    let body: unknown;
    try {
      body = await readJson(res);
    } catch (err) {
      if (uncertain) throw new InstagramPublishUncertainError();
      throw err;
    }
    if (!res.ok) throw uncertain && res.status >= 500 ? new InstagramPublishUncertainError() : rejectionFor(res.status, body);
    const id = (body as { id?: unknown } | null)?.id;
    if (typeof id !== "string") throw uncertain ? new InstagramPublishUncertainError() : new SocialPostRejectedError("Instagram", "no id in response");
    return { id };
  }

  async function waitUntilFinished(containerId: string): Promise<void> {
    for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt += 1) {
      const res = await send(`${GRAPH}/${containerId}?fields=status_code&access_token=${encodeURIComponent(conn.accessToken)}`, undefined, false);
      const body = await readJson(res);
      if (!res.ok) throw rejectionFor(res.status, body);
      const status = (body as { status_code?: unknown } | null)?.status_code;
      if (status === "FINISHED") return;
      if (status === "ERROR" || status === "EXPIRED") throw new SocialPostRejectedError("Instagram", `media ${String(status).toLowerCase()}`);
      if (attempt < POLL_ATTEMPTS - 1) await wait(POLL_INTERVAL_MS);
    }
    throw new SocialPostRejectedError("Instagram", "media processing timed out");
  }

  let creationId: string;
  if (urls.length === 1) {
    creationId = (await post(`/${conn.accountId}/media`, { image_url: urls[0], caption })).id;
    await waitUntilFinished(creationId);
  } else {
    const children: string[] = [];
    for (const url of urls) {
      const child = await post(`/${conn.accountId}/media`, { image_url: url, is_carousel_item: true });
      await waitUntilFinished(child.id);
      children.push(child.id);
    }
    creationId = (await post(`/${conn.accountId}/media`, { media_type: "CAROUSEL", children, caption })).id;
    await waitUntilFinished(creationId);
  }

  const published = await post(`/${conn.accountId}/media_publish`, { creation_id: creationId }, true);

  try {
    const res = await fetchImpl(`${GRAPH}/${published.id}?fields=permalink&access_token=${encodeURIComponent(conn.accessToken)}`);
    if (!res.ok) return {};
    const permalink = ((await readJson(res)) as { permalink?: unknown } | null)?.permalink;
    return typeof permalink === "string" ? { postUrl: permalink } : {};
  } catch (err) {
    if (err instanceof Error) return {};
    throw err;
  }
}
