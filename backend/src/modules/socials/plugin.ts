// The socials module's Fastify plugin and composition root — mirrors
// modules/auth/plugin.ts's shape, including where the OAuth routes live:
// registered directly here (not routes.ts), one @fastify/oauth2 instance
// per platform, each gated the same "quietly skip if not configured" way
// Google's own OAuth already is.
//
// See linkSessions.ts's own top comment for the full connect-flow design
// (why a linkId exists at all, and how it survives the redirect to/from
// the provider bound to the right user without a session cookie).

import type { UserDataOwner } from "../../userData.js";
import fastifyMultipart from "@fastify/multipart";
import fastifyOauth2 from "@fastify/oauth2";
import fastifyRateLimit from "@fastify/rate-limit";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { env, socialsEncryptionConfigured } from "../../config/env.js";
import { t } from "../../i18n/index.js";
import { openSocialsDb } from "./adapters/sqlite/connection.js";
import { createSqliteSocialsRepository } from "./adapters/sqlite/sqliteSocialsRepository.js";
import { credentialOptions, OAUTH_PROVIDERS, type OAuthProviderConfig } from "./providerConfig.js";
import { consumeLinkSession, createPendingConnection, peekLinkSession } from "./linkSessions.js";
import { exchangeLongLived } from "./tokenRenewal.js";
import { createMediaSessions } from "./mediaSessions.js";
import { createObjectStore } from "../../storage/createObjectStore.js";
import { buildSocialsRoutes } from "./routes.js";
import { createSocialsService } from "./service.js";

/** noUncheckedIndexedAccess makes a plain `request.query.foo` cast come
 *  back as `string | undefined` even after an `as Record<string, string>`
 *  cast — this centralizes the "read one string query param, default to
 *  empty" narrowing instead of repeating a ternary at each call site. */
function queryParam(request: FastifyRequest, key: string): string {
  const value = (request.query as Record<string, unknown> | undefined)?.[key];
  return typeof value === "string" ? value : "";
}

function successRedirectBase(): string {
  return env.SOCIALS_SUCCESS_REDIRECT_URL || `${env.FRONTEND_URL}/dashboard/settings`;
}

/** `provider` here is the internal id ("x", "instagram", …) — always a
 *  fixed, code-controlled string, never interpolated from a request, so
 *  building the redirect URL this way carries no injection risk despite
 *  the string concatenation. */
function redirectWithResult(reply: import("fastify").FastifyReply, provider: string, outcome: "pending" | "error", detail?: string, redirectTarget: string | null = null) {
  const url = new URL(redirectTarget ?? successRedirectBase());
  url.searchParams.set("social", provider);
  url.searchParams.set("social_status", outcome);
  if (outcome === "pending" && detail) url.searchParams.set("social_pending", detail);
  else if (detail) url.searchParams.set("social_message", detail);
  return reply.redirect(url.toString());
}

async function registerOAuthProvider(app: FastifyInstance, config: OAuthProviderConfig, service: ReturnType<typeof createSocialsService>) {
  if (!config.configured) {
    app.log.warn(`[socials] ${config.displayName} client id/secret/callback URL not set — its connect routes are not registered.`);
    return;
  }

  const oauthInstanceName = `${config.provider}OAuth2`;
  const hostPrefixedCookies = config.callbackUrl.startsWith("https://");
  const redirectStateCookieName = hostPrefixedCookies ? "__Host-oauth2-redirect-state" : "oauth2-redirect-state";

  await app.register(fastifyOauth2, {
    name: oauthInstanceName,
    scope: config.scope,
    credentials: {
      client: {
        id: config.clientId,
        secret: config.clientSecret,
        ...(config.clientIdParamName ? { idParamName: config.clientIdParamName } : {})
      },
      auth: config.auth,
      ...credentialOptions(config)
    },
    pkce: config.pkce,
    startRedirectPath: `/socials/${config.provider}/connect`,
    callbackUri: config.callbackUrl,
    cookie: { signed: false },
    hostPrefixedCookies,
    // The whole reason this module needs its own state handling instead
    // of the library's default random one — see linkSessions.ts. The
    // library still independently round-trips whatever this returns
    // through its own signed cookie and checks it back on callback
    // (defaultCheckStateFunction, left untouched below), so CSRF
    // protection is exactly as strong as Google's login flow already
    // gets — this only adds "and it's bound to OUR user", not a
    // replacement for that check.
    generateStateFunction(request: FastifyRequest) {
      const linkId = queryParam(request, "linkId");
      if (!linkId || !peekLinkSession(linkId, config.provider)) {
        throw new Error("This connection link has expired or is invalid — go back to Settings and try connecting again.");
      }
      return linkId;
    },
    checkStateFunction(request: FastifyRequest): boolean {
      const state = queryParam(request, "state");
      const stateCookie = request.cookies[redirectStateCookieName];
      return Boolean(state && stateCookie && state === stateCookie);
    }
  });

  const oauthNamespace = (app as unknown as Record<string, { getAccessTokenFromAuthorizationCodeFlow: (request: FastifyRequest, reply: import("fastify").FastifyReply) => Promise<{ token: { access_token: string; refresh_token?: string; expires_at?: Date; data?: { access_token?: unknown }[] } }> } | undefined>)[
    oauthInstanceName
  ];
  if (!oauthNamespace) {
    throw new Error(`[socials] ${oauthInstanceName} did not register correctly — this is a bug, not a missing env var.`);
  }

  app.get(`/socials/${config.provider}/callback`, async (request, reply) => {
    const state = queryParam(request, "state");
    const link = consumeLinkSession(state, config.provider);
    if (!link) {
      return redirectWithResult(reply, config.provider, "error", t("en", "socials.linkExpired"));
    }
    const { userId, locale, redirectTarget } = link;

    let pendingId: string;
    try {
      const { token } = await oauthNamespace.getAccessTokenFromAuthorizationCodeFlow(request, reply);
      const issuedToken: unknown = config.provider === "instagram" ? token.access_token ?? token.data?.[0]?.access_token : token.access_token;
      if (typeof issuedToken !== "string" || !issuedToken) throw new Error("token response carried no access token");
      let accessToken: string = issuedToken;
      let expiresAt = token.expires_at ? token.expires_at.toISOString() : null;
      if (config.provider === "instagram" || config.provider === "threads") {
        ({ accessToken, expiresAt } = await exchangeLongLived(config.provider, accessToken, config.clientSecret, fetch, new Date()));
      }
      const profile = await config.fetchProfile(accessToken);

      pendingId = createPendingConnection(userId, config.provider, {
        provider: config.provider,
        accessToken,
        refreshToken: token.refresh_token ?? null,
        expiresAt,
        accountId: profile.accountId,
        handle: profile.handle
      });
    } catch (err) {
      request.log.error(err, `[socials] ${config.provider} connect failed`);
      return redirectWithResult(reply, config.provider, "error", t(locale, "socials.connectFailed", { provider: config.displayName }), redirectTarget);
    }

    return redirectWithResult(reply, config.provider, "pending", pendingId, redirectTarget);
  });
}

export async function socialsPlugin(app: FastifyInstance, opts: { isEmailVerified: (userId: string) => boolean }) {
  // --- composition: swap this block to change storage technology ---
  const db = openSocialsDb();
  const socialsRepository = createSqliteSocialsRepository(db);
  const socialsService = createSocialsService(socialsRepository, env.SOCIALS_ENCRYPTION_KEY);
  // -------------------------------------------------------------------

  if (!socialsEncryptionConfigured) {
    app.log.warn("[socials] SOCIALS_ENCRYPTION_KEY not set — connecting any social platform (including Bluesky) will fail with 503.");
  }

  await app.register(fastifyRateLimit, { max: 30, timeWindow: "1 minute" });

  await app.register(fastifyMultipart, { limits: { fileSize: 20 * 1024 * 1024, files: 1 } });

  await app.register(buildSocialsRoutes(socialsService, opts.isEmailVerified, { store: createObjectStore(), sessions: createMediaSessions() }));

  for (const config of OAUTH_PROVIDERS) {
    await registerOAuthProvider(app, config, socialsService);
  }
}

let erasingSocials: ReturnType<typeof createSqliteSocialsRepository> | undefined;

function disconnectAll(userId: string) {
  (erasingSocials ??= createSqliteSocialsRepository(openSocialsDb())).deleteUserData(userId);
}

export const socialsUserData: UserDataOwner = { erase: disconnectAll, revokePublic: disconnectAll };
