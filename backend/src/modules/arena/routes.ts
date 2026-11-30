// HTTP layer for the arena module: request validation and mapping
// service results to responses. No business logic here — see service.ts.

import fastifyRateLimit from "@fastify/rate-limit";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { localeOf, t } from "../../i18n/index.js";
import { coverUrlSchema } from "../../httpsUrl.js";
import { authGuard, getOptionalAuthenticatedUser, rateLimitKey } from "../auth/index.js";
import {
  AlreadyVotedError,
  ArenaError,
  DuelNotFoundError,
  DuplicateBookError,
  TournamentAlreadyStartedError,
  TournamentNotFoundError
} from "./domain/errors.js";
import { UnknownWorkError, WorkResolutionError } from "../library/index.js";
import type { ArenaService, Tournament } from "./service.js";
import { summariesForWire, tournamentForWire } from "./wire.js";

function statusForArenaError(err: ArenaError): number {
  if (err instanceof TournamentNotFoundError || err instanceof DuelNotFoundError) return 404;
  if (err instanceof AlreadyVotedError) return 409;
  if (err instanceof TournamentAlreadyStartedError) return 409;
  if (err instanceof DuplicateBookError) return 409;
  return 400;
}

const idParamSchema = z.object({ id: z.string().uuid() });
const duelParamSchema = z.object({ id: z.string().uuid(), duelId: z.string().uuid() });

const createTournamentSchema = z.object({
  name: z.string().trim().min(1).max(200),
  bracketSize: z.number().int().min(2).max(128),
  roundDurationMinutes: z.number().int().min(1).max(60 * 24 * 30),
  characters: z.object({ workId: z.string().min(1), characterIds: z.array(z.string().min(1)).min(4).max(128) }).optional()
});

const listMineQuerySchema = z.object({ subjects: z.string().optional() });

// Name only. Everything else about a tournament is fixed at creation:
// `bracketSize` lays out the slots and duels, so changing it would mean
// rebuilding both, and `roundDurationMinutes` drives deadlines already
// written onto live duels.
const renameTournamentSchema = z.object({ name: z.string().trim().min(1).max(200) });

const seedWorkSchema = z.object({
  workId: z.string().min(1).max(200),
  title: z.string().min(1).max(2000),
  author: z.string().min(1).max(2000),
  cover: coverUrlSchema
});

const setWorkSlotsSchema = z.object({ slots: z.array(z.object({ slotIndex: z.number().int().min(0).max(127), book: seedWorkSchema })).max(128) });

const randomFillWorksSchema = z.object({ pool: z.array(seedWorkSchema).min(1).max(10000) });

const voteWorkSchema = z.object({ voterToken: z.string().min(1).max(100), workId: z.string().min(1).max(200) });

const tiebreakWorkSchema = z.object({ winnerWorkId: z.string().min(1).max(200) });

const listPublicQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).default(0)
});

const getTournamentQuerySchema = z.object({ voterToken: z.string().min(1).max(100).optional() });

export function buildArenaRoutes(service: ArenaService) {
  return async function arenaRoutes(app: FastifyInstance) {
    app.post("/arenas", { preHandler: authGuard }, async (request, reply) => {
      const parsed = createTournamentSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: t(localeOf(request), "arena.expectedCreate") });
      try {
        const tournament = service.createTournament(request.user.id, parsed.data);
        return reply.code(201).send({ tournament: tournament satisfies Tournament });
      } catch (err) {
        if (err instanceof ArenaError) return reply.code(statusForArenaError(err)).send({ error: t(localeOf(request), err.key, err.vars) });
        throw err;
      }
    });

    app.get("/arenas/mine", { preHandler: authGuard }, async (request, reply) => {
      const query = listMineQuerySchema.safeParse(request.query);
      const includeCharacters = query.success && query.data.subjects === "characters";
      return reply.send({ tournaments: summariesForWire(service.listMine(request.user.id, includeCharacters)) });
    });

    app.get("/arenas/voted", { preHandler: authGuard }, async (request, reply) => {
      return reply.send({ tournaments: summariesForWire(service.listVoted(request.user.id)) });
    });

    await app.register(async (scoped) => {
      await scoped.register(fastifyRateLimit, { max: 30, timeWindow: "1 minute", keyGenerator: rateLimitKey });
      scoped.get("/arenas/public", async (request, reply) => {
        const parsed = listPublicQuerySchema.safeParse(request.query);
        if (!parsed.success) return reply.code(400).send({ error: t(localeOf(request), "arena.invalidLimitOffset") });
        return reply.send({ tournaments: summariesForWire(service.listPublic(parsed.data.limit, parsed.data.offset)) });
      });
    });

    // Deliberately NOT behind authGuard — the whole point of BookArena is
    // that anyone with the link can view and vote. ownerUserId is a
    // plain opaque id in the response (not sensitive — same trust level
    // already used elsewhere), so the frontend can compute "am I the
    // owner" itself against its own session, with no new auth primitive
    // needed here.
    app.get("/arenas/:id", async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: t(localeOf(request), "arena.invalidTournamentId") });
      const query = getTournamentQuerySchema.safeParse(request.query);
      if (!query.success) return reply.code(400).send({ error: t(localeOf(request), "arena.invalidVoterToken") });
      // Optional session, same as the vote route below: a signed-in
      // viewer's "you voted" badges must reflect the account's votes, not
      // just this browser's token, now that the account-level dedup locks
      // those duels.
      const viewer = getOptionalAuthenticatedUser(request);
      const tournament = service.getTournamentView(params.data.id, query.data.voterToken, viewer?.id ?? null);
      if (!tournament) return reply.code(404).send({ error: t(localeOf(request), "arena.noSuchTournament") });
      return reply.send({ tournament: tournamentForWire(tournament) });
    });

    app.put("/arenas/:id/slots", { preHandler: authGuard }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: t(localeOf(request), "arena.invalidTournamentId") });
      const body = setWorkSlotsSchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: t(localeOf(request), "arena.expectedSlots") });
      try {
        service.setSlotsManual(params.data.id, request.user.id, body.data.slots);
        return reply.code(204).send();
      } catch (err) {
        if (err instanceof UnknownWorkError) return reply.code(400).send({ error: t(localeOf(request), err.key, err.vars) });
        if (err instanceof WorkResolutionError) return reply.code(503).send({ error: t(localeOf(request), err.key, err.vars) });
        if (err instanceof ArenaError) return reply.code(statusForArenaError(err)).send({ error: t(localeOf(request), err.key, err.vars) });
        throw err;
      }
    });

    app.post("/arenas/:id/random-fill", { preHandler: authGuard }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: t(localeOf(request), "arena.invalidTournamentId") });
      const body = randomFillWorksSchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: t(localeOf(request), "arena.expectedPool") });
      try {
        service.randomFill(params.data.id, request.user.id, body.data.pool);
        return reply.code(204).send();
      } catch (err) {
        if (err instanceof UnknownWorkError) return reply.code(400).send({ error: t(localeOf(request), err.key, err.vars) });
        if (err instanceof WorkResolutionError) return reply.code(503).send({ error: t(localeOf(request), err.key, err.vars) });
        if (err instanceof ArenaError) return reply.code(statusForArenaError(err)).send({ error: t(localeOf(request), err.key, err.vars) });
        throw err;
      }
    });

    app.post("/arenas/:id/start", { preHandler: authGuard }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: t(localeOf(request), "arena.invalidTournamentId") });
      try {
        service.start(params.data.id, request.user.id);
        return reply.code(204).send();
      } catch (err) {
        if (err instanceof ArenaError) return reply.code(statusForArenaError(err)).send({ error: t(localeOf(request), err.key, err.vars) });
        throw err;
      }
    });

    app.patch("/arenas/:id", { preHandler: authGuard }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: t(localeOf(request), "arena.invalidTournamentId") });
      const parsed = renameTournamentSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: t(localeOf(request), "arena.expectedName") });
      try {
        service.renameTournament(params.data.id, request.user.id, parsed.data.name);
        return reply.code(204).send();
      } catch (err) {
        if (err instanceof ArenaError) return reply.code(statusForArenaError(err)).send({ error: t(localeOf(request), err.key, err.vars) });
        throw err;
      }
    });

    app.delete("/arenas/:id", { preHandler: authGuard }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: t(localeOf(request), "arena.invalidTournamentId") });
      try {
        service.deleteTournament(params.data.id, request.user.id);
        return reply.code(204).send();
      } catch (err) {
        if (err instanceof ArenaError) return reply.code(statusForArenaError(err)).send({ error: t(localeOf(request), err.key, err.vars) });
        throw err;
      }
    });

    app.post("/arenas/:id/duels/:duelId/settle", { preHandler: authGuard }, async (request, reply) => {
      const params = duelParamSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: t(localeOf(request), "arena.invalidId") });
      try {
        service.settleEarly(params.data.id, request.user.id, params.data.duelId);
        return reply.code(204).send();
      } catch (err) {
        if (err instanceof ArenaError) return reply.code(statusForArenaError(err)).send({ error: t(localeOf(request), err.key, err.vars) });
        throw err;
      }
    });

    app.post("/arenas/:id/duels/:duelId/tiebreak", { preHandler: authGuard }, async (request, reply) => {
      const params = duelParamSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: t(localeOf(request), "arena.invalidId") });
      const body = tiebreakWorkSchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: t(localeOf(request), "arena.expectedWinner") });
      try {
        service.tiebreak(params.data.id, request.user.id, params.data.duelId, body.data.winnerWorkId);
        return reply.code(204).send();
      } catch (err) {
        if (err instanceof WorkResolutionError) return reply.code(503).send({ error: t(localeOf(request), err.key, err.vars) });
        if (err instanceof ArenaError) return reply.code(statusForArenaError(err)).send({ error: t(localeOf(request), err.key, err.vars) });
        throw err;
      }
    });
  };
}

// Registered in its OWN Fastify encapsulation scope (plugin.ts) so it can
// carry its own rate limit, independent of every other /arenas route —
// same reasoning as modules/books/plugin.ts's multi-scope split: this is
// the app's first anonymous (unauthenticated) WRITE endpoint, worth
// protecting on its own rather than sharing a limit with authed routes.
export function buildVoteRoute(service: ArenaService) {
  return async function voteRoute(app: FastifyInstance) {
    app.post("/arenas/:id/duels/:duelId/vote", async (request, reply) => {
      const params = duelParamSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: t(localeOf(request), "arena.invalidId") });
      const body = voteWorkSchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: t(localeOf(request), "arena.expectedVote") });
      // Same optional-session treatment the tier-list ballot routes give
      // (see routes.ts there): the route is public, but a valid session
      // claims the vote — and the token's whole history — for the account.
      const user = getOptionalAuthenticatedUser(request);
      try {
        service.vote(params.data.id, params.data.duelId, body.data.voterToken, body.data.workId, user?.id ?? null);
        return reply.code(204).send();
      } catch (err) {
        if (err instanceof WorkResolutionError) return reply.code(503).send({ error: t(localeOf(request), err.key, err.vars) });
        if (err instanceof ArenaError) return reply.code(statusForArenaError(err)).send({ error: t(localeOf(request), err.key, err.vars) });
        throw err;
      }
    });
  };
}
