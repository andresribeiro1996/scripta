// HTTP layer for the socials module's plain CRUD-ish routes: list, mint a
// link session, connect Bluesky, disconnect. The four OAuth
// providers' own /connect + /callback routes are NOT here — each needs
// its own @fastify/oauth2 instance, registered directly in plugin.ts,
// the same place Google's OAuth routes live rather than in auth's
// routes.ts (see that file's own comment for why).

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { localeOf, t, validationMessage } from "../../i18n/index.js";
import { authGuard } from "../auth/index.js";
import { EmailUnverifiedError } from "../../emailUnverified.js";
import { instagramOAuthConfigured, socialsEncryptionConfigured, threadsOAuthConfigured, tiktokOAuthConfigured, xOAuthConfigured } from "../../config/env.js";
import { BlueskyAuthError, SocialNotConnectedError, SocialPostRejectedError, SocialReconnectRequiredError, SocialsNotConfiguredError } from "./domain/errors.js";
import { SOCIAL_PROVIDERS, type SocialProvider } from "./domain/types.js";
import { MOBILE_SOCIALS_REDIRECT } from "@scripta/shared";
import { createLinkSession, takePendingConnection } from "./linkSessions.js";
import type { SocialsService } from "./service.js";

const OAUTH_PROVIDER_IDS: readonly string[] = ["x", "instagram", "threads", "tiktok"];

function isSocialProvider(value: string): value is SocialProvider {
  return (SOCIAL_PROVIDERS as readonly string[]).includes(value);
}

const enabledByProvider: Record<SocialProvider, boolean> = {
  x: xOAuthConfigured,
  instagram: instagramOAuthConfigured,
  threads: threadsOAuthConfigured,
  tiktok: tiktokOAuthConfigured,
  // Bluesky needs no per-app developer credentials — just the storage
  // encryption key, same gate every provider's write path shares.
  bluesky: socialsEncryptionConfigured
};

const blueskyConnectSchema = z.object({
  handle: z.string().min(1, "socials.handleRequired"),
  appPassword: z.string().min(1, "socials.appPasswordRequired")
});

const linkSessionSchema = z.object({ redirectTarget: z.literal(MOBILE_SOCIALS_REDIRECT, { message: "socials.invalidRedirectTarget" }).optional() }).nullish();

const confirmSchema = z.object({ pendingId: z.string().min(1) });

const postSchema = z.object({ text: z.string().min(1).max(2000) });

export function buildSocialsRoutes(service: SocialsService, isEmailVerified: (userId: string) => boolean) {
  return async function socialsRoutes(app: FastifyInstance) {
    app.get("/socials", { preHandler: authGuard }, async (request, reply) => {
      reply.send({ socials: service.listStatuses(request.user.id, enabledByProvider) });
    });

    app.post<{ Params: { provider: string } }>("/socials/:provider/link-session", { preHandler: authGuard }, async (request, reply) => {
      if (!isEmailVerified(request.user.id)) throw new EmailUnverifiedError();
      const { provider } = request.params;
      if (!OAUTH_PROVIDER_IDS.includes(provider)) {
        return reply.code(400).send({ error: t(localeOf(request), "socials.notOAuthProvider", { provider }) });
      }
      if (!enabledByProvider[provider as SocialProvider]) {
        return reply.code(503).send({ error: t(localeOf(request), "socials.providerNotConfigured", { provider }) });
      }
      const body = linkSessionSchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: validationMessage(localeOf(request), body.error) });
      const linkId = createLinkSession(request.user.id, provider, localeOf(request), body.data?.redirectTarget ?? null);
      reply.send({ linkId });
    });

    app.post<{ Params: { provider: string } }>("/socials/:provider/confirm", { preHandler: authGuard }, async (request, reply) => {
      if (!isEmailVerified(request.user.id)) throw new EmailUnverifiedError();
      const { provider } = request.params;
      if (!isSocialProvider(provider)) {
        return reply.code(400).send({ error: t(localeOf(request), "socials.unknownProvider", { provider }) });
      }
      const parsed = confirmSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: validationMessage(localeOf(request), parsed.error) });
      const pending = takePendingConnection(parsed.data.pendingId, provider);
      if (!pending) return reply.code(404).send({ error: t(localeOf(request), "socials.linkExpired") });
      if (pending.userId !== request.user.id) {
        return reply.code(403).send({ error: t(localeOf(request), "socials.confirmForbidden") });
      }
      try {
        service.saveConnection({ userId: pending.userId, ...pending.connection });
      } catch (err) {
        if (err instanceof SocialsNotConfiguredError) return reply.code(503).send({ error: t(localeOf(request), err.key, err.vars) });
        throw err;
      }
      reply.send({ connected: true });
    });

    app.post("/socials/bluesky/connect", { preHandler: authGuard }, async (request, reply) => {
      if (!isEmailVerified(request.user.id)) throw new EmailUnverifiedError();
      const parsed = blueskyConnectSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: validationMessage(localeOf(request), parsed.error) });
      }
      try {
        await service.connectBluesky(request.user.id, parsed.data.handle, parsed.data.appPassword);
      } catch (err) {
        if (err instanceof BlueskyAuthError) return reply.code(401).send({ error: t(localeOf(request), err.key, err.vars) });
        if (err instanceof SocialsNotConfiguredError) return reply.code(503).send({ error: t(localeOf(request), err.key, err.vars) });
        throw err;
      }
      reply.send({ socials: service.listStatuses(request.user.id, enabledByProvider) });
    });

    app.post<{ Params: { provider: string } }>("/socials/:provider/post", { preHandler: authGuard }, async (request, reply) => {
      const { provider } = request.params;
      if (provider !== "x" && provider !== "threads") {
        return reply.code(400).send({ error: t(localeOf(request), "socials.postUnsupported", { provider }) });
      }
      const parsed = postSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: validationMessage(localeOf(request), parsed.error) });
      try {
        return reply.send(await service.postToSocial(request.user.id, provider, { text: parsed.data.text }));
      } catch (err) {
        if (err instanceof SocialNotConnectedError || err instanceof SocialReconnectRequiredError) return reply.code(409).send({ error: t(localeOf(request), err.key, err.vars) });
        if (err instanceof SocialsNotConfiguredError) return reply.code(503).send({ error: t(localeOf(request), err.key, err.vars) });
        if (err instanceof SocialPostRejectedError) return reply.code(502).send({ error: t(localeOf(request), err.key, err.vars) });
        throw err;
      }
    });

    app.delete<{ Params: { provider: string } }>("/socials/:provider", { preHandler: authGuard }, async (request, reply) => {
      const { provider } = request.params;
      if (!isSocialProvider(provider)) {
        return reply.code(400).send({ error: t(localeOf(request), "socials.unknownProvider", { provider }) });
      }
      service.disconnect(request.user.id, provider);
      reply.send({ socials: service.listStatuses(request.user.id, enabledByProvider) });
    });
  };
}

export { enabledByProvider };
