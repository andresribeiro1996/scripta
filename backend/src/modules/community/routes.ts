import fastifyRateLimit from "@fastify/rate-limit";
import type { FastifyInstance } from "fastify";
import { readerCardInputOf } from "@scripta/shared";
import { resolvePrint } from "@scripta/shared/readerCards";
import { z } from "zod";
import { localeOf, t } from "../../i18n/index.js";
import { authGuard, getOptionalAuthenticatedUser, rateLimitKey } from "../auth/index.js";
import { renderCardImage } from "./cardImage.js";
import { CommunityError, FollowLimitError, InvalidCursorError, ProfileNotFoundError, communityErrorMessage } from "./domain/errors.js";
import type { CommunityService } from "./service.js";

const followSchema = z.object({ userId: z.string().min(1) });
const blockSchema = z.object({ username: z.string().min(1).max(100) });
const shelfMuralSchema = z.object({ muralId: z.string().min(1) });
const publishSchema = z.object({ muralId: z.string().min(1).optional(), shareReading: z.boolean().optional() });
const dashboardQuerySchema = z.object({
  cursor: z.string().min(1).max(200).optional(),
  kinds: z.string().max(200).regex(/^[a-z_]+(,[a-z_]+)*$/).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20)
});
const peopleQuerySchema = z.object({
  q: z.string().trim().min(1).max(80),
  limit: z.coerce.number().int().min(1).max(50).default(20)
});
const suggestedQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  previews: z.literal("1").optional()
});
const discoverQuerySchema = z.object({
  type: z.enum(["all", "tierlist", "tournament", "quiz"]).default("all"),
  q: z.string().trim().max(120).default(""),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).default(0)
});
const feedSettingsSchema = z.object({ publications: z.boolean(), reading: z.boolean(), votes: z.boolean(), follows: z.boolean(), readerGlyph: z.boolean().optional(), supporterMark: z.boolean().optional() });
const activityQuerySchema = z.object({
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20)
});

function statusForCommunityError(err: CommunityError): number {
  if (err instanceof ProfileNotFoundError) return 404;
  if (err instanceof InvalidCursorError) return 400;
  if (err instanceof FollowLimitError) return 409;
  return 400;
}

export function buildCommunityRoutes(service: CommunityService, isEmailVerified: (userId: string) => boolean) {
  return async function communityRoutes(app: FastifyInstance) {
    await app.register(async (scoped) => {
      await scoped.register(fastifyRateLimit, { max: 30, timeWindow: "1 minute", keyGenerator: rateLimitKey });
      scoped.post("/community/follows", { preHandler: authGuard }, async (request, reply) => {
        const parsed = followSchema.safeParse(request.body);
        if (!parsed.success) return reply.code(400).send({ error: t(localeOf(request), "community.expectedUserId") });
        try {
          service.follow(request.user.id, parsed.data.userId);
          return reply.code(204).send();
        } catch (err) {
          if (err instanceof CommunityError) return reply.code(statusForCommunityError(err)).send({ error: communityErrorMessage(localeOf(request), err) });
          throw err;
        }
      });

      scoped.delete("/community/follows/:userId", { preHandler: authGuard }, async (request, reply) => {
        const { userId } = request.params as { userId: string };
        try {
          service.unfollow(request.user.id, userId);
          return reply.code(204).send();
        } catch (err) {
          if (err instanceof CommunityError) return reply.code(statusForCommunityError(err)).send({ error: communityErrorMessage(localeOf(request), err) });
          throw err;
        }
      });
    });

    await app.register(async (scoped) => {
      await scoped.register(fastifyRateLimit, { max: 30, timeWindow: "1 minute", keyGenerator: rateLimitKey });
      scoped.post("/community/blocks", { preHandler: authGuard }, async (request, reply) => {
        const parsed = blockSchema.safeParse(request.body);
        if (!parsed.success) return reply.code(400).send({ error: t(localeOf(request), "community.expectedUsername") });
        try {
          service.block(request.user.id, parsed.data.username);
          return reply.code(204).send();
        } catch (err) {
          if (err instanceof CommunityError) return reply.code(statusForCommunityError(err)).send({ error: communityErrorMessage(localeOf(request), err) });
          throw err;
        }
      });

      scoped.delete("/community/blocks/:username", { preHandler: authGuard }, async (request, reply) => {
        const { username } = request.params as { username: string };
        try {
          service.unblock(request.user.id, username);
          return reply.code(204).send();
        } catch (err) {
          if (err instanceof CommunityError) return reply.code(statusForCommunityError(err)).send({ error: communityErrorMessage(localeOf(request), err) });
          throw err;
        }
      });

      scoped.get("/community/blocks", { preHandler: authGuard }, async (request, reply) => reply.send({ users: service.listBlocked(request.user.id) }));
    });

    await app.register(async (scoped) => {
      await scoped.register(fastifyRateLimit, { max: 30, timeWindow: "1 minute", keyGenerator: rateLimitKey });
      scoped.put("/community/profile/publish", { preHandler: authGuard }, async (request, reply) => {
        const parsed = publishSchema.safeParse(request.body);
        if (!parsed.success) return reply.code(400).send({ error: t(localeOf(request), "community.expectedPublish") });
        try {
          service.publishProfile(request.user.id, parsed.data, isEmailVerified(request.user.id));
          return reply.send({ ok: true });
        } catch (err) {
          if (err instanceof CommunityError) return reply.code(statusForCommunityError(err)).send({ error: communityErrorMessage(localeOf(request), err) });
          throw err;
        }
      });

      scoped.put("/community/profile/feed-settings", { preHandler: authGuard }, async (request, reply) => {
        const parsed = feedSettingsSchema.safeParse(request.body);
        if (!parsed.success) return reply.code(400).send({ error: t(localeOf(request), "community.expectedFeedSettings") });
        service.updateFeedSettings(request.user.id, parsed.data, isEmailVerified(request.user.id));
        return reply.code(204).send();
      });
    });

    app.delete("/community/profile/publish", { preHandler: authGuard }, async (request, reply) => {
      service.unpublishProfile(request.user.id);
      return reply.code(204).send();
    });

    app.get("/community/card/share", { preHandler: authGuard }, async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      return reply.send(service.getCardShare(request.user.id));
    });

    app.post("/community/card/share", { preHandler: authGuard }, async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      return reply.send(service.shareCard(request.user.id, isEmailVerified(request.user.id)));
    });

    app.post("/community/card/unshare", { preHandler: authGuard }, async (request, reply) => {
      service.unshareCard(request.user.id);
      return reply.code(204).send();
    });

    app.get("/community/profile", { preHandler: authGuard }, async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      return reply.send(service.getOwnProfile(request.user.id));
    });

    app.put("/community/profile/mural", { preHandler: authGuard }, async (request, reply) => {
      const parsed = shelfMuralSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: t(localeOf(request), "community.expectedMuralId") });
      try {
        service.setShelfMural(request.user.id, parsed.data.muralId, isEmailVerified(request.user.id));
        return reply.code(204).send();
      } catch (err) {
        if (err instanceof CommunityError) return reply.code(statusForCommunityError(err)).send({ error: communityErrorMessage(localeOf(request), err) });
        throw err;
      }
    });

    await app.register(async (scoped) => {
      await scoped.register(fastifyRateLimit, { max: 60, timeWindow: "1 minute", keyGenerator: rateLimitKey });
      scoped.get("/community/dashboard", { preHandler: authGuard }, async (request, reply) => {
        const parsed = dashboardQuerySchema.safeParse(request.query);
        if (!parsed.success) return reply.code(400).send({ error: t(localeOf(request), "community.invalidDashboardQuery") });
        try {
          return reply.send(service.getDashboard(request.user.id, parsed.data.cursor, parsed.data.limit, parsed.data.kinds ? new Set(parsed.data.kinds.split(",")) : undefined));
        } catch (err) {
          if (err instanceof CommunityError) return reply.code(statusForCommunityError(err)).send({ error: communityErrorMessage(localeOf(request), err) });
          throw err;
        }
      });
    });

    app.post("/community/dashboard/seen", { preHandler: authGuard }, async (request, reply) => {
      service.markDashboardSeen(request.user.id);
      return reply.code(204).send();
    });

    await app.register(async (scoped) => {
      await scoped.register(fastifyRateLimit, { max: 60, timeWindow: "1 minute", keyGenerator: rateLimitKey });
      scoped.get("/community/people", { preHandler: authGuard }, async (request, reply) => {
        const parsed = peopleQuerySchema.safeParse(request.query);
        if (!parsed.success) return reply.code(400).send({ error: t(localeOf(request), "community.expectedPeopleQuery") });
        return reply.send({ people: service.searchPeople(request.user.id, parsed.data.q, parsed.data.limit) });
      });
    });

    await app.register(async (scoped) => {
      await scoped.register(fastifyRateLimit, { max: 30, timeWindow: "1 minute" });
      scoped.get("/community/people/suggested", { preHandler: authGuard }, async (request, reply) => {
        const parsed = suggestedQuerySchema.safeParse(request.query);
        if (!parsed.success) return reply.code(400).send({ error: t(localeOf(request), "community.expectedSuggestedQuery") });
        return reply.send({ people: service.suggestPeople(request.user.id, parsed.data.limit, localeOf(request), parsed.data.previews === "1") });
      });
    });
  };
}

export function buildPublicCommunityRoutes(service: CommunityService) {
  return async function publicCommunityRoutes(app: FastifyInstance) {
    app.get("/community/profiles/:username", async (request, reply) => {
      const { username } = request.params as { username: string };
      try {
        const viewer = getOptionalAuthenticatedUser(request);
        const view = service.getProfileByUsername(username, localeOf(request), viewer?.id);
        reply.header("Cache-Control", "no-store");
        return reply.send(view);
      } catch (err) {
        if (err instanceof ProfileNotFoundError) return reply.code(404).send({ error: t(localeOf(request), "community.profileNotFound") });
        throw err;
      }
    });

    app.get("/community/cards/shared/:token", async (request, reply) => {
      const { token } = request.params as { token: string };
      reply.header("Cache-Control", "no-store");
      const card = service.getSharedCard(token);
      if (!card) return reply.code(404).send({ error: t(localeOf(request), "community.profileNotFound") });
      return reply.send(card);
    });

    app.get("/community/cards/shared/:token/image.jpg", async (request, reply) => {
      const { token } = request.params as { token: string };
      const payload = service.getSharedCard(token);
      if (!payload) return reply.code(404).send({ error: t(localeOf(request), "community.profileNotFound") });
      const base = readerCardInputOf([], [], payload.username, localeOf(request), payload.readerCard);
      const image = await renderCardImage({ ...base, print: resolvePrint(base.style.print, false) });
      return reply.header("Cache-Control", "private, max-age=300").header("Vary", "Accept-Language").type("image/jpeg").send(image);
    });

    app.get("/community/profiles/:username/activity", async (request, reply) => {
      const { username } = request.params as { username: string };
      const parsed = activityQuerySchema.safeParse(request.query);
      if (!parsed.success) return reply.code(400).send({ error: t(localeOf(request), "community.invalidActivityQuery") });
      try {
        const viewer = getOptionalAuthenticatedUser(request);
        const page = service.getActivity(username, viewer?.id, parsed.data.cursor, parsed.data.limit, localeOf(request));
        reply.header("Cache-Control", "no-store");
        return reply.send(page);
      } catch (err) {
        if (err instanceof CommunityError) return reply.code(statusForCommunityError(err)).send({ error: communityErrorMessage(localeOf(request), err) });
        throw err;
      }
    });

    app.get("/community/profiles/:username/library", async (request, reply) => {
      const { username } = request.params as { username: string };
      try {
        const viewer = getOptionalAuthenticatedUser(request);
        const library = service.getLibrary(username, viewer?.id);
        reply.header("Cache-Control", "no-store");
        return reply.send(library);
      } catch (err) {
        if (err instanceof ProfileNotFoundError) return reply.code(404).send({ error: t(localeOf(request), "community.profileNotFound") });
        throw err;
      }
    });
  };
}

export function buildDiscoverRoutes(service: CommunityService) {
  return async function discoverRoutes(app: FastifyInstance) {
    await app.register(fastifyRateLimit, { max: (_request, key) => (key.startsWith("ip:") ? 30 : 60), timeWindow: "1 minute", keyGenerator: rateLimitKey });
    app.get("/community/discover", async (request, reply) => {
      const parsed = discoverQuerySchema.safeParse(request.query);
      if (!parsed.success) return reply.code(400).send({ error: t(localeOf(request), "community.invalidDiscoverQuery") });
      reply.header("Cache-Control", "no-store");
      const viewer = getOptionalAuthenticatedUser(request);
      return reply.send(service.getDiscover(parsed.data.type, parsed.data.q, parsed.data.limit, parsed.data.offset, viewer?.id));
    });
  };
}
