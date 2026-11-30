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
import { BlueskyAuthError, SocialNotConnectedError, SocialPostRejectedError, SocialsNotConfiguredError } from "./domain/errors.js";
import { SOCIAL_PROVIDERS, type SocialProvider } from "./domain/types.js";
import { createLinkSession } from "./linkSessions.js";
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
      const linkId = createLinkSession(request.user.id, provider, localeOf(request));
      reply.send({ linkId });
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
        if (err instanceof SocialNotConnectedError) return reply.code(409).send({ error: t(localeOf(request), err.key, err.vars) });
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
