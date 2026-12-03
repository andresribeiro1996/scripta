// HTTP layer for the socials module's plain CRUD-ish routes: list, mint a
// link session, connect Bluesky, disconnect. The four OAuth
// providers' own /connect + /callback routes are NOT here — each needs
// its own @fastify/oauth2 instance, registered directly in plugin.ts,
// the same place Google's OAuth routes live rather than in auth's
// routes.ts (see that file's own comment for why).

import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import { localeOf, t, validationMessage } from "../../i18n/index.js";
import { authGuard } from "../auth/index.js";
import { EmailUnverifiedError } from "../../emailUnverified.js";
import { instagramOAuthConfigured, socialsEncryptionConfigured, threadsOAuthConfigured, tiktokOAuthConfigured, xOAuthConfigured } from "../../config/env.js";
import { BlueskyAuthError, SocialNotConnectedError, SocialPostRejectedError, SocialReconnectRequiredError, SocialsNotConfiguredError } from "./domain/errors.js";
import { SOCIAL_PROVIDERS, type SocialProvider } from "./domain/types.js";
import { canPostToTikTok, MOBILE_SOCIALS_REDIRECT } from "@scripta/shared";
import { createLinkSession, takePendingConnection } from "./linkSessions.js";
import { InstagramPublishUncertainError } from "./instagram.js";
import { TikTokPublishUncertainError } from "./tiktok.js";
import type { MediaSessions } from "./mediaSessions.js";
import type { SocialsService } from "./service.js";
import { ImageTooTallError, toSlides } from "./slides.js";
import type { ObjectStore } from "../../storage/objectStore.js";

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

const postMediaSchema = z.object({ mediaId: z.string().min(1), caption: z.string().max(2200) });

const tiktokPostSchema = z.object({
  mediaId: z.string().min(1),
  title: z.string().max(2200),
  description: z.string().max(4000),
  privacyLevel: z.string().min(1),
  allowComments: z.boolean(),
  allowDuet: z.boolean(),
  allowStitch: z.boolean(),
  commercial: z.object({ on: z.boolean(), yourBrand: z.boolean(), brandedContent: z.boolean() })
});

const TIKTOK_PHOTO_TITLE_MAX = 90;

const publishIdSchema = z.string().regex(/^[\w.~-]{1,100}$/);

const MAX_MEDIA_BYTES = 20 * 1024 * 1024;

const rowBoundariesSchema = z.array(z.number().nonnegative()).max(200);

function isPixelLimitError(error: unknown): boolean {
  return error instanceof Error && /pixel limit/i.test(error.message);
}

function isUnsupportedImageError(error: unknown): boolean {
  return error instanceof Error && /unsupported image format/i.test(error.message);
}

export function buildSocialsRoutes(
  service: SocialsService,
  isEmailVerified: (userId: string) => boolean,
  media: { store: ObjectStore; sessions: MediaSessions }
) {
  const postsInFlight = new Set<string>();

  function sendPostError(request: FastifyRequest, reply: FastifyReply, err: unknown) {
    if (err instanceof SocialNotConnectedError || err instanceof SocialReconnectRequiredError) return reply.code(409).send({ error: t(localeOf(request), err.key, err.vars) });
    if (err instanceof SocialsNotConfiguredError) return reply.code(503).send({ error: t(localeOf(request), err.key, err.vars) });
    if (err instanceof SocialPostRejectedError) return reply.code(502).send({ error: t(localeOf(request), err.key, err.vars) });
    throw err;
  }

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

    app.post<{ Params: { provider: string } }>("/socials/:provider/post-media", { preHandler: authGuard }, async (request, reply) => {
      if (!isEmailVerified(request.user.id)) throw new EmailUnverifiedError();
      const { provider } = request.params;
      if (provider !== "instagram") {
        return reply.code(400).send({ error: t(localeOf(request), "socials.postUnsupported", { provider }) });
      }
      const parsed = postMediaSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: validationMessage(localeOf(request), parsed.error) });
      const stored = media.sessions.get(request.user.id, parsed.data.mediaId);
      if (!stored || postsInFlight.has(parsed.data.mediaId)) return reply.code(404).send({ error: t(localeOf(request), "socials.mediaExpired") });
      if (stored.kind !== "photo") return reply.code(400).send({ error: t(localeOf(request), "common.invalidRequest") });
      postsInFlight.add(parsed.data.mediaId);
      try {
        const result = await service.postMedia(request.user.id, provider, stored, { caption: parsed.data.caption });
        media.sessions.remove(parsed.data.mediaId);
        return reply.send(result);
      } catch (err) {
        if (err instanceof InstagramPublishUncertainError) media.sessions.remove(parsed.data.mediaId);
        return sendPostError(request, reply, err);
      } finally {
        postsInFlight.delete(parsed.data.mediaId);
      }
    });

    app.get("/socials/tiktok/creator-info", { preHandler: authGuard }, async (request, reply) => {
      try {
        return reply.send(await service.tiktokCreatorInfo(request.user.id));
      } catch (err) {
        return sendPostError(request, reply, err);
      }
    });

    app.get<{ Params: { publishId: string } }>("/socials/tiktok/status/:publishId", { preHandler: authGuard }, async (request, reply) => {
      const publishId = publishIdSchema.safeParse(request.params.publishId);
      if (!publishId.success) return reply.code(400).send({ error: t(localeOf(request), "common.invalidRequest") });
      try {
        return reply.send(await service.tiktokPostStatus(request.user.id, publishId.data));
      } catch (err) {
        return sendPostError(request, reply, err);
      }
    });

    app.post("/socials/tiktok/post-media", { preHandler: authGuard }, async (request, reply) => {
      if (!isEmailVerified(request.user.id)) throw new EmailUnverifiedError();
      const parsed = tiktokPostSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: validationMessage(localeOf(request), parsed.error) });
      const { mediaId, ...input } = parsed.data;
      const stored = media.sessions.get(request.user.id, mediaId);
      if (!stored || postsInFlight.has(mediaId)) return reply.code(404).send({ error: t(localeOf(request), "socials.mediaExpired") });
      if (stored.kind === "photo" && input.title.length > TIKTOK_PHOTO_TITLE_MAX) return reply.code(400).send({ error: t(localeOf(request), "common.invalidRequest") });
      postsInFlight.add(mediaId);
      try {
        const creatorInfo = await service.tiktokCreatorInfo(request.user.id);
        if (!canPostToTikTok(input, creatorInfo)) return reply.code(400).send({ error: t(localeOf(request), "common.invalidRequest") });
        const result = await service.postMedia(request.user.id, "tiktok", stored, input);
        media.sessions.remove(mediaId);
        return reply.send({ publishId: result.publishId });
      } catch (err) {
        if (err instanceof TikTokPublishUncertainError) media.sessions.remove(mediaId);
        return sendPostError(request, reply, err);
      } finally {
        postsInFlight.delete(mediaId);
      }
    });

    app.post("/socials/media", { preHandler: authGuard, bodyLimit: MAX_MEDIA_BYTES + 64 * 1024 }, async (request, reply) => {
      if (!isEmailVerified(request.user.id)) throw new EmailUnverifiedError();
      const posting = service.listStatuses(request.user.id, enabledByProvider).some((status) => (status.provider === "instagram" || status.provider === "tiktok") && status.connected && !status.needsReconnect);
      if (!posting) return reply.code(409).send({ error: t(localeOf(request), "socials.notConnected", { provider: "Instagram / TikTok" }) });

      let rowBoundariesField = "[]";
      let file: Buffer | null = null;
      try {
        for await (const part of request.parts()) {
          if (part.type === "file") {
            const bytes = await part.toBuffer();
            if (part.fieldname === "file") file = bytes;
          } else if (part.fieldname === "rowBoundaries" && typeof part.value === "string") {
            rowBoundariesField = part.value;
          }
        }
      } catch (error) {
        if (error instanceof app.multipartErrors.RequestFileTooLargeError) {
          return reply.code(413).send({ error: t(localeOf(request), "gallery.fileTooLarge", { mb: MAX_MEDIA_BYTES / (1024 * 1024) }) });
        }
        throw error;
      }

      let boundaries: unknown = null;
      try {
        boundaries = JSON.parse(rowBoundariesField);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
      const parsedBoundaries = rowBoundariesSchema.safeParse(boundaries);
      if (!parsedBoundaries.success) return reply.code(400).send({ error: validationMessage(localeOf(request), parsedBoundaries.error) });

      const invalid = () => reply.code(400).send({ error: t(localeOf(request), "common.invalidRequest") });
      if (!file) return invalid();
      const id = randomUUID();

      if (file.subarray(4, 8).toString("latin1") === "ftyp") {
        const key = `social/${id}.mp4`;
        await media.store.put(key, file, "video/mp4");
        const url = media.store.urlFor(key);
        return reply.send({ mediaId: media.sessions.put(request.user.id, { kind: "video", url }), kind: "video", urls: [url] });
      }

      let slides: Buffer[];
      try {
        const format = (await sharp(file).metadata()).format;
        if (format !== "png" && format !== "jpeg") return invalid();
        slides = await toSlides(file, parsedBoundaries.data);
      } catch (error) {
        if (isPixelLimitError(error)) return reply.code(413).send({ error: t(localeOf(request), "socials.imageTooLarge") });
        if (isUnsupportedImageError(error) || error instanceof ImageTooTallError) return invalid();
        throw error;
      }
      const urls: string[] = [];
      for (const [index, slide] of slides.entries()) {
        const key = `social/${id}-${index}.jpg`;
        await media.store.put(key, slide, "image/jpeg");
        urls.push(media.store.urlFor(key));
      }
      reply.send({ mediaId: media.sessions.put(request.user.id, { kind: "photo", urls }), kind: "photo", urls });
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
