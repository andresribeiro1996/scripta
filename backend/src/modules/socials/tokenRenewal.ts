import { SocialPostRejectedError, SocialReconnectRequiredError } from "./domain/errors.js";
import type { SocialProvider } from "./domain/types.js";
import type { OAuthProviderConfig } from "./providerConfig.js";
import type { DecryptedConnection } from "./service.js";

export type FetchLike = typeof fetch;

type RenewableProvider = Exclude<SocialProvider, "bluesky">;

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export function renewalDue(provider: RenewableProvider, expiresAt: string | null, now: Date): boolean {
  if (!expiresAt) return false;
  const leadMs = provider === "instagram" || provider === "threads" ? 59 * DAY_MS : 5 * MINUTE_MS;
  return new Date(expiresAt).getTime() <= now.getTime() + leadMs;
}

export function isReconnectError(provider: SocialProvider, status: number, body: unknown): boolean {
  if (status === 401) return true;
  if (provider !== "instagram" && provider !== "threads") return false;
  const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
  return code === 190 || code === 10 || code === 200;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
}

export async function renewTokens(
  provider: RenewableProvider,
  conn: DecryptedConnection,
  config: OAuthProviderConfig,
  fetchImpl: FetchLike,
  now: Date
): Promise<{ accessToken: string; refreshToken: string | null; expiresAt: string | null }> {
  const { displayName } = config;
  if ((provider === "x" || provider === "tiktok") && !conn.refreshToken) {
    throw new SocialReconnectRequiredError(displayName);
  }

  let res: Response;
  try {
    if (provider === "x") {
      res = await fetchImpl("https://api.x.com/2/oauth2/token", {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: conn.refreshToken! })
      });
    } else if (provider === "tiktok") {
      res = await fetchImpl("https://open.tiktokapis.com/v2/oauth/token/", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_key: config.clientId,
          client_secret: config.clientSecret,
          refresh_token: conn.refreshToken!
        })
      });
    } else {
      const host = provider === "instagram" ? "graph.instagram.com" : "graph.threads.net";
      const grant = provider === "instagram" ? "ig_refresh_token" : "th_refresh_token";
      const url = `https://${host}/refresh_access_token?grant_type=${grant}&access_token=${encodeURIComponent(conn.accessToken)}`;
      res = await fetchImpl(url);
    }
  } catch (err) {
    throw new SocialPostRejectedError(displayName, `token renewal: ${err instanceof Error ? err.message : "network error"}`);
  }

  if (provider === "instagram" || provider === "threads") {
    if (!res.ok) {
      let errorBody: unknown = null;
      try {
        errorBody = await res.json();
      } catch (err) {
        if (!(err instanceof SyntaxError)) throw err;
      }
      if (isReconnectError(provider, res.status, errorBody)) throw new SocialReconnectRequiredError(displayName);
      throw new SocialPostRejectedError(displayName, `token renewal: HTTP ${res.status}`);
    }
  } else if (res.status === 400 || res.status === 401) {
    throw new SocialReconnectRequiredError(displayName);
  }
  if (!res.ok) throw new SocialPostRejectedError(displayName, `token renewal: HTTP ${res.status}`);

  let body: TokenResponse;
  try {
    body = (await res.json()) as TokenResponse;
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    throw new SocialPostRejectedError(displayName, "token renewal: response was not JSON");
  }
  if (!body.access_token) throw new SocialPostRejectedError(displayName, "token renewal: no access token in response");

  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token ?? conn.refreshToken,
    expiresAt: body.expires_in ? new Date(now.getTime() + body.expires_in * 1000).toISOString() : null
  };
}

export async function exchangeLongLived(
  provider: "instagram" | "threads",
  shortToken: string,
  clientSecret: string,
  fetchImpl: FetchLike,
  now: Date
): Promise<{ accessToken: string; expiresAt: string }> {
  const displayName = provider === "instagram" ? "Instagram" : "Threads";
  const host = provider === "instagram" ? "graph.instagram.com" : "graph.threads.net";
  const grant = provider === "instagram" ? "ig_exchange_token" : "th_exchange_token";
  const query = new URLSearchParams({ grant_type: grant, client_secret: clientSecret, access_token: shortToken });

  let res: Response;
  try {
    res = await fetchImpl(`https://${host}/access_token?${query}`);
  } catch (err) {
    throw new SocialPostRejectedError(displayName, `token exchange: ${err instanceof Error ? err.message : "network error"}`);
  }
  if (!res.ok) throw new SocialPostRejectedError(displayName, `token exchange: HTTP ${res.status}`);

  let body: TokenResponse;
  try {
    body = (await res.json()) as TokenResponse;
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    throw new SocialPostRejectedError(displayName, "token exchange: response was not JSON");
  }
  if (!body.access_token || !body.expires_in) throw new SocialPostRejectedError(displayName, "token exchange: no long-lived token in response");

  return { accessToken: body.access_token, expiresAt: new Date(now.getTime() + body.expires_in * 1000).toISOString() };
}
