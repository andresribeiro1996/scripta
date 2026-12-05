import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { localeOf, t } from "../../i18n/index.js";
import { authGuard, getOptionalAuthenticatedUser } from "../auth/index.js";
import type { WorksService } from "./service.js";
import type { BookStatsService } from "./stats.js";

const readNextQuerySchema = z.object({ fill: z.literal("1").optional() });
const charactersSchema = z.object({ workIds: z.array(z.string().min(1)).max(500) });

export function buildWorkRoutes(service: WorksService) {
  return async function workRoutes(app: FastifyInstance) {
    app.post("/works/characters", async (request, reply) => {
      getOptionalAuthenticatedUser(request);
      reply.header("Cache-Control", "no-store");
      const parsed = charactersSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: t(localeOf(request), "works.expectedWorkIds") });
      return reply.send({ characters: service.characters(parsed.data.workIds) });
    });

    app.get("/works/:id/cast", async (request, reply) => {
      const { id } = request.params as { id: string };
      getOptionalAuthenticatedUser(request);
      const cast = service.cast(id);
      reply.header("Cache-Control", "no-store");
      if (!cast) return reply.code(404).send({ error: t(localeOf(request), "works.noBookWithId") });
      return reply.send(cast);
    });

    app.get("/works/:id", async (request, reply) => {
      const { id } = request.params as { id: string };
      const viewer = getOptionalAuthenticatedUser(request);
      const page = service.getPage(id, viewer?.id ?? null);
      reply.header("Cache-Control", "no-store");
      if (!page) return reply.code(404).send({ error: t(localeOf(request), "works.noBookWithId") });
      return reply.send(page);
    });

    app.get("/read-next", { preHandler: authGuard }, async (request, reply) => {
      const parsed = readNextQuerySchema.safeParse(request.query);
      if (!parsed.success) return reply.code(400).send({ error: t(localeOf(request), "books.invalidQuery") });
      reply.header("Cache-Control", "no-store");
      return reply.send(service.readNext(request.user.id, parsed.data.fill === "1"));
    });

    app.get("/awards/recent", async (_request, reply) => {
      reply.header("Cache-Control", "no-store");
      return reply.send(service.recentAwards());
    });
  };
}

export function buildWorkStatsRoutes(stats: BookStatsService) {
  return async function workStatsRoutes(app: FastifyInstance) {
    app.get("/works/:id/stats", async (request, reply) => {
      const { id } = request.params as { id: string };
      getOptionalAuthenticatedUser(request);
      const result = stats.getStats(id);
      reply.header("Cache-Control", "no-store");
      if (!result) return reply.code(404).send({ error: t(localeOf(request), "works.noBookWithId") });
      return reply.send(result);
    });
  };
}
