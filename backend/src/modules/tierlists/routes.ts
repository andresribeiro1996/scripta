// HTTP layer for the tierlists module: request validation and mapping
// service results to responses. No business logic here — see service.ts.
//
// Cross-module dependency in action, same as modules/murals/routes.ts:
// authGuard comes from auth's PUBLIC interface only.
//
// "Not found or not owned" is a plain undefined/boolean check here, same
// convention as modules/murals/routes.ts's own /murals/:id routes — not a
// caught exception (see modules/murals/domain/errors.ts's counterpart
// comment for why a module like this doesn't use one for that case).

import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { BallotResponse, Tierlist as WireTierlist, TierlistData, VotingBoard } from "@scripta/shared";
import { z } from "zod";
import { localeOf, t, validationMessage } from "../../i18n/index.js";
import { sendWorksError } from "../../worksErrors.js";
import { authGuard, getOptionalAuthenticatedUser } from "../auth/index.js";
import { duplicateWorkMessage, firstKeyPerWork, knownWorkIds, UnknownWorkError } from "../library/index.js";
import { boardWorks } from "./domain/boardKeys.js";
import type { Tierlist } from "./domain/types.js";
import type { BallotOutcome, TierlistsService, TierlistWriteOutcome, Voter } from "./service.js";
import { boardBooks, canonicalBoard, canonicalFirst, characterBooks, characterView, histogramToWorks, placementsFromWorks, placementsToWorks } from "./wire.js";
import { InvalidShareImageError, MAX_SHARE_IMAGE_BYTES, renderShareVideo, ShareVideoRenderError } from "./shareVideo.js";

const idParamSchema = z.object({ id: z.string().uuid() });

const worksTierSchema = z.object({ id: z.string().min(1).max(200), label: z.string().trim().min(1).max(30), color: z.string().regex(/^#[0-9a-f]{6}$/i), workIds: z.array(z.string().min(1).max(200)).max(2000) });

const worksBoardSchema = z.object({ tiers: z.array(worksTierSchema).max(100), pool: z.array(z.string().min(1).max(200)).max(500) });

const createTierlistSchema = z.object({
  name: z.string().trim().min(1, "tierlists.nameRequired").max(200),
  data: worksBoardSchema.extend({ tiers: z.array(worksTierSchema).min(1).max(100) }).optional(),
  characters: z.object({ workId: z.string().min(1), characterIds: z.array(z.string().min(1)).min(4).max(500) }).optional(),
  access: z.enum(["anonymous", "members"]).optional(),
  ranksWorstFirst: z.boolean().optional()
}).refine((body) => !(body.data && body.characters), { message: "tierlists.sendDataOrCharacters" });

const listQuerySchema = z.object({ subjects: z.string().optional() });

const updateTierlistSchema = z
  .object({ name: z.string().min(1).max(200).optional(), data: worksBoardSchema.optional() })
  .refine((body) => body.name !== undefined || body.data !== undefined, { message: "tierlists.updateNeedsField" });

const voteAccessSchema = z.enum(["anonymous", "members"]);

const openVotingSchema = z.object({ access: voteAccessSchema });

const votingStateSchema = z
  .object({ access: voteAccessSchema.optional(), open: z.boolean().optional() })
  .refine((body) => body.access !== undefined || body.open !== undefined, {
    message: "tierlists.votingNeedsField"
  });

const codeParamSchema = z.object({ code: z.string().min(1).max(64) });

const placementsSchema = z.object({
  placements: z.array(z.object({ workId: z.string().min(1).max(200), tierId: z.string().min(1).max(200) })).max(500)
});

const listPublicQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0)
});

function answer(tierlist: Tierlist): WireTierlist {
  return { ...tierlist, data: tierlist.subject ? (tierlist.data as TierlistData) : canonicalBoard(tierlist.data) };
}

function viewOf(subject: unknown, pool: string[]) {
  return subject ? characterView(pool) : canonicalFirst(pool);
}

function sendWriteFailure(request: FastifyRequest, reply: FastifyReply, outcome: Exclude<TierlistWriteOutcome, { ok: true }>) {
  const locale = localeOf(request);
  if (outcome.reason === "duplicate-work") return reply.code(409).send({ error: duplicateWorkMessage(locale, { workId: null, title: outcome.title }) });
  return reply.code(outcome.reason === "not-found" ? 404 : 400).send({ error: t(locale, outcome.error) });
}

export function buildTierlistRoutes(service: TierlistsService) {
  return async function tierlistRoutes(app: FastifyInstance) {
    app.get("/tierlists", { preHandler: authGuard }, async (request, reply) => {
      const query = listQuerySchema.safeParse(request.query);
      const includeCharacters = query.success && query.data.subjects === "characters";
      return reply.send({ tierlists: service.listTierlists(request.user.id, includeCharacters).map(answer) });
    });

    app.get("/tierlists/voted", { preHandler: authGuard }, async (request, reply) => {
      return reply.send({ tierlists: service.listVotedByUser(request.user.id) });
    });

    app.post("/tierlists", { preHandler: authGuard }, async (request, reply) => {
      const parsed = createTierlistSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: validationMessage(localeOf(request), parsed.error) });
      try {
        const outcome = service.createTierlist(request.user.id, parsed.data);
        if (!outcome.ok) return sendWriteFailure(request, reply, outcome);
        return reply.code(201).send({ ...outcome.tierlist, data: outcome.data } satisfies WireTierlist);
      } catch (err) {
        return sendWorksError(request, reply, err);
      }
    });

    app.get("/tierlists/:id", { preHandler: authGuard }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: t(localeOf(request), "tierlists.invalidId") });
      }
      const tierlist = service.getTierlist(request.user.id, params.data.id);
      if (!tierlist) {
        return reply.code(404).send({ error: t(localeOf(request), "tierlists.notFound") });
      }
      return reply.send(answer(tierlist));
    });

    app.put("/tierlists/:id", { preHandler: authGuard }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: t(localeOf(request), "tierlists.invalidId") });
      }
      const body = updateTierlistSchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: validationMessage(localeOf(request), body.error) });
      try {
        const outcome = service.updateTierlist(request.user.id, params.data.id, { ...(body.data.name !== undefined ? { name: body.data.name } : {}), ...(body.data.data !== undefined ? { data: body.data.data } : {}) });
        if (!outcome.ok) return sendWriteFailure(request, reply, outcome);
        return reply.send({ ...outcome.tierlist, data: outcome.data } satisfies WireTierlist);
      } catch (err) {
        return sendWorksError(request, reply, err);
      }
    });

    app.delete("/tierlists/:id", { preHandler: authGuard }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: t(localeOf(request), "tierlists.invalidId") });
      }
      const deleted = service.deleteTierlist(request.user.id, params.data.id);
      if (!deleted) {
        return reply.code(404).send({ error: t(localeOf(request), "tierlists.notFound") });
      }
      return reply.code(204).send();
    });

    app.post("/tierlists/:id/open-voting", { preHandler: authGuard }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: t(localeOf(request), "tierlists.invalidId") });
      }
      const body = openVotingSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: validationMessage(localeOf(request), body.error) });
      }
      try {
        const opened = service.openVoting(request.user.id, params.data.id, body.data.access);
        if (!opened) return reply.code(404).send({ error: t(localeOf(request), "tierlists.notFound") });
        const { tierlist, known } = opened;
        return reply.code(201).send({ tierlist: { ...tierlist, data: tierlist.subject ? (tierlist.data as TierlistData) : canonicalBoard(tierlist.data, known) } satisfies WireTierlist, voteCode: tierlist.voteCode });
      } catch (err) {
        return sendWorksError(request, reply, err);
      }
    });

    app.put("/tierlists/:id/voting", { preHandler: authGuard }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: t(localeOf(request), "tierlists.invalidId") });
      }
      const body = votingStateSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: validationMessage(localeOf(request), body.error) });
      }
      const owned = service.getTierlist(request.user.id, params.data.id);
      if (!owned) return reply.code(404).send({ error: t(localeOf(request), "tierlists.notFound") });
      try {
        const data = owned.subject ? (owned.data as TierlistData) : canonicalBoard(owned.data);
        const tierlist = service.setVotingState(request.user.id, params.data.id, body.data);
        if (!tierlist) {
          return reply.code(404).send({ error: t(localeOf(request), "tierlists.notFound") });
        }
        return reply.send({ tierlist: { ...tierlist, data } satisfies WireTierlist });
      } catch (err) {
        return sendWorksError(request, reply, err);
      }
    });

    app.get("/tierlists/:id/results", { preHandler: authGuard }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: t(localeOf(request), "tierlists.invalidId") });
      }
      // Ownership-checked BEFORE reading results: getResults takes a plain
      // tier list id, so without this an authenticated user could read any
      // poll's raw histogram by id.
      const owned = service.getTierlist(request.user.id, params.data.id);
      if (!owned) {
        return reply.code(404).send({ error: t(localeOf(request), "tierlists.notFound") });
      }
      const results = service.getResults(params.data.id);
      const { canonical, first } = viewOf(owned.subject, boardWorks(owned.data));
      return reply.send({ histogram: histogramToWorks(results.histogram, canonical, first), ballotCount: results.ballotCount });
    });
  };
}

export function buildTierlistShareVideoRoutes(service: TierlistsService) {
  return async function tierlistShareVideoRoutes(app: FastifyInstance) {
    app.post("/tierlists/:id/share-video", { preHandler: authGuard, bodyLimit: MAX_SHARE_IMAGE_BYTES + 2048 }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: t(localeOf(request), "tierlists.invalidId") });
      const tierlist = service.getTierlist(request.user.id, params.data.id);
      if (!tierlist?.voteCode) return reply.code(404).send({ error: t(localeOf(request), "tierlists.noPublicTierlist") });

      const upload = await request.file();
      if (!upload || upload.fieldname !== "image") return reply.code(400).send({ error: t(localeOf(request), "tierlists.uploadPng") });
      const image = await upload.toBuffer();
      try {
        const video = await renderShareVideo(image);
        reply.header("Cache-Control", "no-store");
        return reply.send({ base64: video.toString("base64") });
      } catch (error) {
        if (error instanceof InvalidShareImageError) return reply.code(400).send({ error: t(localeOf(request), error.key, error.vars) });
        if (error instanceof ShareVideoRenderError) {
          request.log.error(error);
          return reply.code(500).send({ error: t(localeOf(request), error.key, error.vars) });
        }
        throw error;
      }
    });
  };
}

/** The public, unauthenticated surface — the directory, the voting board,
 *  and ballots. Registered in its OWN Fastify encapsulation scope by
 *  plugin.ts specifically so it can carry a tight rate limit that the
 *  authenticated CRUD routes above must NOT inherit, exactly the split
 *  modules/murals/routes.ts makes for GET /murals/shared/:token.
 *
 *  The vote code is an identifier, not a secret: community tier lists are
 *  publicly listed, so nothing here is protected by the code being hard to
 *  guess. vote_access is what authorizes a ballot. */
export function buildPublicTierlistRoutes(service: TierlistsService) {
  return async function publicTierlistRoutes(app: FastifyInstance) {
    app.get("/tierlists/public", async (request, reply) => {
      const query = listPublicQuerySchema.safeParse(request.query);
      if (!query.success) {
        return reply.code(400).send({ error: t(localeOf(request), "tierlists.invalidLimitOffset") });
      }
      return reply.send({ tierlists: service.listPublicTierlists(query.data.limit, query.data.offset) });
    });

    app.get("/tierlists/voting/:code", async (request, reply) => {
      const params = codeParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(404).send({ error: t(localeOf(request), "tierlists.noTierlistAtLink") });
      }
      const board = service.getVotingBoard(params.data.code);
      if (!board) {
        return reply.code(404).send({ error: t(localeOf(request), "tierlists.noTierlistAtLink") });
      }

      // Same privacy boundary the shared-mural route enforces: work ids
      // become redacted public book shapes via library's own resolver,
      // never a raw read of the owner's library.
      const { canonical, first } = viewOf(board.subject, board.pool);
      const pool = board.subject ? board.pool : canonicalBoard({ pool: board.pool }).pool;

      // board.ownerUserId is deliberately NOT spread into the response.
      //
      // Results-after-you-submit is enforced HERE, not just in the UI: while
      // voting is open the per-book/per-tier histogram is omitted entirely,
      // so a plain curl of this route can't hand someone the standings
      // before they vote. A voter gets the histogram back in the ballot
      // submit/edit response instead, and the owner reads it through the
      // ownership-checked GET /tierlists/:id/results. Once voting is closed
      // the final result IS the point, so it's included. ballotCount stays
      // in both cases — the public directory already publishes it.
      return reply.send({
        board: {
          name: board.name,
          tiers: board.tiers,
          pool,
          access: board.access,
          votingOpen: board.votingOpen,
          ballotCount: board.ballotCount,
          eligibleVoteCount: board.eligibleVoteCount,
          promotedAt: board.promotedAt,
          ranksWorstFirst: board.ranksWorstFirst,
          subject: board.subject,
          ...(board.votingOpen ? {} : { histogram: histogramToWorks(board.histogram, canonical, first) })
        } satisfies VotingBoard,
        books: board.subject ? characterBooks(board.subject, pool) : boardBooks(pool, board.publicBooks, () => service.booksInOrder(board.ownerUserId, pool))
      });
    });

    const submitBallot = (request: FastifyRequest, reply: FastifyReply, ballotId: string | null) => {
      const params = codeParamSchema.safeParse(request.params);
      const body = placementsSchema.safeParse(request.body);
      if (!params.success || !body.success) {
        return reply.code(400).send({ error: t(localeOf(request), "tierlists.invalidBallot") });
      }
      const board = service.getVotingBoard(params.data.code);
      if (!board) return reply.code(404).send({ error: t(localeOf(request), "tierlists.noTierlistAtLink") });
      if (body.data.placements.length === 0) {
        const voter = voterFor(request, ballotId);
        if (!board.votingOpen) return sendBallotOutcome(request, reply, service, params.data.code, { ok: false, reason: "closed" }, () => viewOf(board.subject, board.pool));
        if (board.access === "members" && voter.kind !== "user") return sendBallotOutcome(request, reply, service, params.data.code, { ok: false, reason: "members-only" }, () => viewOf(board.subject, board.pool));
        service.clearBallot(params.data.code, voter);
        return reply.send({ ballotId: ballotId ?? randomUUID(), placements: [], results: { histogram: [], ballotCount: 0 } } satisfies BallotResponse);
      }
      try {
        const view = viewOf(board.subject, board.pool);
        const placements = board.subject
          ? body.data.placements
          : placementsFromWorks(body.data.placements, knownWorkIds(body.data.placements.map((placement) => placement.workId)), firstKeyPerWork(board.pool, view.canonical));
        if (!placements) return reply.code(400).send({ error: t(localeOf(request), "tierlists.placementsMismatch") });
        const outcome = service.submitBallot(params.data.code, placements, voterFor(request, ballotId));
        return sendBallotOutcome(request, reply, service, params.data.code, outcome, () => view);
      } catch (err) {
        if (err instanceof UnknownWorkError) return reply.code(400).send({ error: t(localeOf(request), "tierlists.placementsMismatch") });
        return sendWorksError(request, reply, err);
      }
    };

    app.post("/tierlists/voting/:code/ballot", async (request, reply) => submitBallot(request, reply, null));

    app.put("/tierlists/voting/:code/ballot/:ballotId", async (request, reply) => {
      return submitBallot(request, reply, (request.params as { ballotId?: string }).ballotId ?? null);
    });

    // Two shapes because the caller may hold either half of what voterFor
    // needs: an anonymous voter has only the ballot id their device stored,
    // while a signed-in one is resolved from their account and never has an
    // id to send — openVoting seeded their ballot server-side.
    const readBallot = async (request: FastifyRequest, reply: FastifyReply) => {
      const params = codeParamSchema.safeParse(request.params);
      const ballotId = (request.params as { ballotId?: string }).ballotId ?? null;
      if (!params.success) {
        return reply.code(404).send({ error: t(localeOf(request), "tierlists.noBallot") });
      }
      const outcome = service.getBallot(params.data.code, voterFor(request, ballotId));
      return sendBallotOutcome(request, reply, service, params.data.code, outcome, () => { const board = service.getVotingBoard(params.data.code); return viewOf(board?.subject, board?.pool ?? []); });
    };
    app.get("/tierlists/voting/:code/ballot", readBallot);
    app.get("/tierlists/voting/:code/ballot/:ballotId", readBallot);
  };
}

/** A signed-in caller always votes as their account (the DB's partial
 *  unique index is the authority on one-ballot-per-account); everyone else
 *  votes as the ballot id their browser is holding. */
function voterFor(request: FastifyRequest, ballotId: string | null): Voter {
  const user = getOptionalAuthenticatedUser(request);
  return user ? { kind: "user", userId: user.id } : { kind: "anonymous", ballotId };
}

function sendBallotOutcome(request: FastifyRequest, reply: FastifyReply, service: TierlistsService, code: string, outcome: BallotOutcome, view: () => ReturnType<typeof characterView>) {
  if (!outcome.ok) {
    if (outcome.reason === "not-found") return reply.code(404).send({ error: t(localeOf(request), "tierlists.noTierlistAtLink") });
    if (outcome.reason === "closed") return reply.code(409).send({ error: t(localeOf(request), "tierlists.votingClosed") });
    if (outcome.reason === "members-only") return reply.code(401).send({ error: t(localeOf(request), "tierlists.signInToVote") });
    return reply.code(400).send({ error: t(localeOf(request), "tierlists.placementsMismatch") });
  }
  const board = service.getVotingBoard(code);
  const { canonical, first } = view();
  return reply.send({
    ballotId: outcome.ballotId,
    placements: placementsToWorks(outcome.placements, canonical, first),
    results: { histogram: histogramToWorks(board?.histogram ?? [], canonical, first), ballotCount: board?.ballotCount ?? 0 }
  } satisfies BallotResponse);
}
