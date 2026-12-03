// Business logic for the socials module. Depends only on the
// SocialsRepository port (not SQLite) and the encryption helpers (not any
// particular platform's SDK) — same separation as every other module's
// service.ts. Nothing here knows about HTTP or Fastify; see routes.ts.

import type { TikTokCreatorInfo, TikTokPostInput, TikTokPostStatus } from "@scripta/shared";
import { decryptSecret, encryptSecret } from "./crypto.js";
import { BlueskyAuthError, SocialNotConnectedError, SocialPostRejectedError, SocialReconnectRequiredError, SocialsNotConfiguredError } from "./domain/errors.js";
import type { SocialsRepository } from "./domain/ports.js";
import { SOCIAL_PROVIDERS, type SocialProvider, type SocialStatus } from "./domain/types.js";
import { getOAuthProviderConfig } from "./providerConfig.js";
import { publishInstagram } from "./instagram.js";
import type { SocialMedia } from "./mediaSessions.js";
import { fetchTikTokStatus, publishTikTok, queryCreatorInfo } from "./tiktok.js";
import { isReconnectError, renewalDue, renewTokens, type FetchLike } from "./tokenRenewal.js";

export interface SaveConnectionInput {
  userId: string;
  provider: SocialProvider;
  accessToken: string;
  refreshToken: string | null;
  /** ISO string, or null if the platform's token doesn't expire / didn't say. */
  expiresAt: string | null;
  accountId: string | null;
  handle: string | null;
}

/** What a caller (routes.ts) gets back after decrypting a connection —
 *  the one place a plaintext token is allowed to exist, and only for as
 *  long as an outbound API call to that platform actually needs it. */
export interface DecryptedConnection {
  provider: SocialProvider;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  /** The platform's own id for the connected account — e.g. Threads'
   *  numeric user id, needed as a path segment for its posting
   *  endpoints. Null for providers/rows where the OAuth callback never
   *  recorded one. */
  accountId: string | null;
  handle: string | null;
  connectedAt: string;
}

export type PostMediaInput = { caption: string } | TikTokPostInput;

export interface SocialsService {
  listStatuses(userId: string, enabledByProvider: Record<SocialProvider, boolean>, now?: Date): SocialStatus[];
  saveConnection(input: SaveConnectionInput): void;
  disconnect(userId: string, provider: SocialProvider): void;
  /** Verifies a Bluesky handle + app password against Bluesky's own
   *  createSession endpoint and, on success, stores the resulting
   *  session tokens exactly like an OAuth connection. Throws
   *  BlueskyAuthError on bad credentials, SocialsNotConfiguredError if
   *  the encryption key isn't set. */
  connectBluesky(userId: string, handle: string, appPassword: string): Promise<void>;
  getDecryptedConnection(userId: string, provider: SocialProvider): DecryptedConnection | null;
  getUsableConnection(userId: string, provider: SocialProvider): Promise<DecryptedConnection>;
  postToSocial(userId: string, provider: SocialProvider, input: { text: string }): Promise<{ postUrl?: string }>;
  tiktokCreatorInfo(userId: string): Promise<TikTokCreatorInfo>;
  tiktokPostStatus(userId: string, publishId: string): Promise<TikTokPostStatus>;
  postMedia(userId: string, provider: "instagram" | "tiktok", media: SocialMedia, input: PostMediaInput): Promise<{ postUrl?: string; publishId?: string }>;
}

export function createSocialsService(
  repo: SocialsRepository,
  encryptionKey: string,
  deps: { fetchImpl?: FetchLike; now?: () => Date; wait?: (ms: number) => Promise<void> } = {}
): SocialsService {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? (() => new Date());

  function requireEncryptionKey(): void {
    if (!encryptionKey) throw new SocialsNotConfiguredError();
  }

  function getDecryptedConnection(userId: string, provider: SocialProvider): DecryptedConnection | null {
    const row = repo.getConnection(userId, provider);
    if (!row) return null;
    return {
      provider,
      accessToken: decryptSecret(row.access_token_enc, encryptionKey),
      refreshToken: row.refresh_token_enc ? decryptSecret(row.refresh_token_enc, encryptionKey) : null,
      expiresAt: row.expires_at,
      accountId: row.provider_account_id,
      handle: row.handle,
      connectedAt: row.connected_at
    };
  }

  const renewals = new Map<string, Promise<DecryptedConnection>>();

  async function renew(userId: string, provider: Exclude<SocialProvider, "bluesky">, conn: DecryptedConnection): Promise<DecryptedConnection> {
    const config = getOAuthProviderConfig(provider)!;
    if (!config.configured) throw new SocialsNotConfiguredError("socials.providerNotConfigured", { provider: config.displayName });
    try {
      const renewed = await renewTokens(provider, conn, config, fetchImpl, now());
      const stored = repo.updateTokens(
        userId,
        provider,
        {
          accessTokenEnc: encryptSecret(renewed.accessToken, encryptionKey),
          refreshTokenEnc: renewed.refreshToken ? encryptSecret(renewed.refreshToken, encryptionKey) : null,
          expiresAt: renewed.expiresAt
        },
        conn.connectedAt
      );
      if (stored) return { ...conn, ...renewed };
      const current = getDecryptedConnection(userId, provider);
      if (!current) throw new SocialNotConnectedError(provider);
      return current;
    } catch (err) {
      if (err instanceof SocialReconnectRequiredError && repo.getConnection(userId, provider)?.connected_at === conn.connectedAt) {
        repo.markNeedsReconnect(userId, provider);
      }
      const opportunistic = provider === "instagram" || provider === "threads";
      if (opportunistic && err instanceof SocialPostRejectedError && conn.expiresAt && new Date(conn.expiresAt) > now()) return conn;
      throw err;
    }
  }

  async function getUsableConnection(userId: string, provider: SocialProvider): Promise<DecryptedConnection> {
    const conn = getDecryptedConnection(userId, provider);
    if (!conn) throw new SocialNotConnectedError(provider);
    if (provider === "bluesky" || !renewalDue(provider, conn.expiresAt, now())) return conn;
    const key = `${userId}:${provider}`;
    const inFlight = renewals.get(key);
    if (inFlight) return inFlight;
    const renewal = renew(userId, provider, conn).finally(() => renewals.delete(key));
    renewals.set(key, renewal);
    return renewal;
  }

  async function rejectIfReconnect(userId: string, provider: SocialProvider, displayName: string, res: Response): Promise<void> {
    const body = await res.json().catch(() => null);
    if (isReconnectError(provider, res.status, body)) {
      repo.markNeedsReconnect(userId, provider);
      throw new SocialReconnectRequiredError(displayName);
    }
  }

  async function withTikTok<T>(userId: string, run: (conn: DecryptedConnection) => Promise<T>): Promise<T> {
    const conn = await getUsableConnection(userId, "tiktok");
    try {
      const result = await run(conn);
      repo.clearNeedsReconnect(userId, "tiktok");
      return result;
    } catch (err) {
      if (err instanceof SocialReconnectRequiredError) repo.markNeedsReconnect(userId, "tiktok");
      throw err;
    }
  }

  return {
    listStatuses(userId, enabledByProvider, now = new Date()) {
      const rows = new Map(repo.listConnections(userId).map((row) => [row.provider, row]));
      return SOCIAL_PROVIDERS.map((provider) => {
        const row = rows.get(provider);
        return {
          provider,
          enabled: enabledByProvider[provider],
          connected: !!row,
          handle: row?.handle ?? null,
          connectedAt: row?.connected_at ?? null,
          needsReconnect:
            !!row &&
            (row.needs_reconnect === 1 ||
              ((provider === "instagram" || provider === "threads") && !!row.expires_at && new Date(row.expires_at) < now))
        };
      });
    },

    saveConnection(input) {
      requireEncryptionKey();
      repo.upsertConnection({
        userId: input.userId,
        provider: input.provider,
        handle: input.handle,
        providerAccountId: input.accountId,
        accessTokenEnc: encryptSecret(input.accessToken, encryptionKey),
        refreshTokenEnc: input.refreshToken ? encryptSecret(input.refreshToken, encryptionKey) : null,
        expiresAt: input.expiresAt
      });
    },

    disconnect(userId, provider) {
      repo.deleteConnection(userId, provider);
    },

    async connectBluesky(userId, handle, appPassword) {
      requireEncryptionKey();

      // Bluesky (AT Protocol) doesn't do redirect-based OAuth here — an
      // "app password" is a scoped, revokable credential the user
      // generates themselves under Settings > App Passwords on Bluesky,
      // meant exactly for third-party apps like this one. createSession
      // exchanges it for a short-lived accessJwt + longer-lived
      // refreshJwt, the same pair every other provider in this module
      // ends up storing.
      const res = await fetch("https://bsky.social/xrpc/com.atproto.server.createSession", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: handle, password: appPassword })
      });

      if (!res.ok) {
        if (res.status === 401) throw new BlueskyAuthError("socials.blueskyRejected");
        throw new BlueskyAuthError("socials.blueskyFailed", { status: res.status });
      }

      const body = (await res.json()) as { accessJwt: string; refreshJwt: string; did: string; handle: string };

      repo.upsertConnection({
        userId,
        provider: "bluesky",
        handle: `@${body.handle}`,
        providerAccountId: body.did,
        accessTokenEnc: encryptSecret(body.accessJwt, encryptionKey),
        refreshTokenEnc: encryptSecret(body.refreshJwt, encryptionKey),
        expiresAt: null
      });
    },

    getDecryptedConnection,

    getUsableConnection,

    tiktokCreatorInfo(userId) {
      return withTikTok(userId, (conn) => queryCreatorInfo(conn, fetchImpl));
    },

    tiktokPostStatus(userId, publishId) {
      return withTikTok(userId, (conn) => fetchTikTokStatus(conn, publishId, fetchImpl));
    },

    async postMedia(userId, provider, media, input) {
      if (provider === "tiktok") {
        if ("caption" in input) throw new SocialPostRejectedError("TikTok", "unsupported media");
        return withTikTok(userId, (conn) => publishTikTok(conn, media, input, fetchImpl));
      }
      if (media.kind !== "photo" || !("caption" in input)) throw new SocialPostRejectedError("Instagram", "unsupported media");

      const conn = await getUsableConnection(userId, provider);
      try {
        const result = await publishInstagram(conn, media.urls, input.caption, fetchImpl, deps.wait);
        repo.clearNeedsReconnect(userId, provider);
        return result;
      } catch (err) {
        if (err instanceof SocialReconnectRequiredError) repo.markNeedsReconnect(userId, provider);
        throw err;
      }
    },

    async postToSocial(userId, provider, input) {
      if (provider !== "x" && provider !== "threads") {
        throw new SocialsNotConfiguredError("socials.postUnsupported", { provider });
      }

      const conn = await getUsableConnection(userId, provider);

      if (provider === "x") {
        const res = await fetchImpl("https://api.x.com/2/tweets", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${conn.accessToken}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ text: input.text })
        });

        if (!res.ok) {
          await rejectIfReconnect(userId, provider, "X", res);
          throw new SocialPostRejectedError("X", `HTTP ${res.status}`);
        }

        const body = (await res.json()) as { data: { id: string } };
        repo.clearNeedsReconnect(userId, provider);
        return { postUrl: `https://x.com/i/web/status/${body.data.id}` };
      }

      // provider === "threads" — a two-step Graph API flow: create a
      // (unpublished) media container, then publish it. Threads has no
      // single "post this text" endpoint like X's.
      if (!conn.accountId) {
        throw new SocialPostRejectedError("Threads", "missing linked account id");
      }

      const createRes = await fetchImpl(`https://graph.threads.net/v1.0/${conn.accountId}/threads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ media_type: "TEXT", text: input.text, access_token: conn.accessToken })
      });

      if (!createRes.ok) {
        await rejectIfReconnect(userId, provider, "Threads", createRes);
        throw new SocialPostRejectedError("Threads", `create step: HTTP ${createRes.status}`);
      }

      const { id: creationId } = (await createRes.json()) as { id: string };

      const publishRes = await fetchImpl(`https://graph.threads.net/v1.0/${conn.accountId}/threads_publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ creation_id: creationId, access_token: conn.accessToken })
      });

      if (!publishRes.ok) {
        await rejectIfReconnect(userId, provider, "Threads", publishRes);
        throw new SocialPostRejectedError("Threads", `publish step: HTTP ${publishRes.status}`);
      }

      repo.clearNeedsReconnect(userId, provider);
      // Threads' publish response carries no browsable permalink.
      return {};
    }
  };
}
