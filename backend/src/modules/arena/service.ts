// Business logic for the arena module. Depends only on the
// ArenaRepository port, not on SQLite — same reasoning as every other
// module's service.ts.
//
// The core mechanic: a duel is "settled" (differing votes → a winner) or
// "tied_pending_tiebreak" (equal votes → waits for the owner) via one
// shared internal settleDuelInternal, called either by the scheduler's
// timer-driven sweep (runScheduledSweep) or the owner's early-settle
// action (settleEarly) — both converge on identical tie-handling and
// round-advancement logic, just with a different `force` flag for
// whether closes_at must already have passed.

import { randomUUID } from "node:crypto";
import type { GameByWork } from "../works/index.js";
import type { CharacterSubject, Duel, DuelSide, SeedBook, Tournament, TournamentRecord, TournamentView } from "@scripta/shared";
import type { GameParticipation } from "@scripta/shared/community";
import {
  AlreadyVotedError,
  DuelNotFoundError,
  DuelNotTiedError,
  DuelNotVotableError,
  DuplicateBookError,
  DuplicateSlotError,
  IncompleteSeedError,
  InvalidBookError,
  InvalidBracketSizeError,
  InvalidCharacterSelectionError,
  InvalidSlotIndexError,
  NotEnoughBooksError,
  TournamentAlreadyStartedError,
  TournamentNotFoundError
} from "./domain/errors.js";
import type { ArenaRepository, ArenaWorks } from "./domain/ports.js";
import type { DuelRow, FinalWinnerFields, SeedBookInput, SeedPreview, TournamentGameRow, TournamentRow, TournamentShelfFacts, TournamentSlotRow } from "./domain/types.js";

export interface TournamentDiscoverRef {
  id: string;
  createdAt: string;
  ownerUserId: string;
}

export type { Duel, DuelSide, SeedBook, Tournament, TournamentView };
export type { TournamentShelfFacts };

export interface ArenaService {
  createTournament(ownerUserId: string, input: { name: string; bracketSize: number; roundDurationMinutes: number; characters?: { workId: string; characterIds: string[] } }): Tournament;
  listMine(ownerUserId: string, includeCharacters: boolean): Tournament[];
  listPublic(limit: number, offset: number): Tournament[];
  discoverWindow(needle: string, limit: number): TournamentDiscoverRef[];
  listPublicByIds(ids: string[]): Tournament[];
  listPublishedByWorks(workIds: string[], limit: number): TournamentGameRow[];
  tournamentRecord(workIds: string[]): TournamentRecord;
  topShelfFacts(since: string | null, until: string | null): TournamentShelfFacts[];
  worksShareATournament(aIds: string[], bIds: string[]): boolean;
  votedAmong(voterUserId: string, ids: string[]): string[];
  getTournamentView(id: string, voterToken?: string, viewerUserId?: string | null): TournamentView | null;
  setSlotsManual(tournamentId: string, ownerUserId: string, entries: Array<{ slotIndex: number; book: SeedBookInput }>): void;
  randomFill(tournamentId: string, ownerUserId: string, pool: SeedBookInput[]): void;
  getPublicSummary(tournamentId: string): Tournament | undefined;
  start(tournamentId: string, ownerUserId: string): void;
  /** Casts one vote. `voterUserId` is the signed-in caller's account id,
   *  or null for an anonymous vote — when present, the vote is stamped
   *  with it AND every earlier vote under the same voter_token is claimed
   *  for the account (linkVotesToUser), so a person's pre-sign-in voting
   *  history joins their "voted in" list on their first signed-in vote. */
  vote(tournamentId: string, duelId: string, voterToken: string, workId: string, voterUserId?: string | null): void;
  /** Tournaments the account has voted in, most recent vote first —
   *  own tournaments excluded (listMine already shows those). */
  listVoted(voterUserId: string): Tournament[];
  participationByOwner(ownerUserId: string, since: string): GameParticipation[];
  completedForParticipant(voterUserId: string, since: string): CompletedTournamentRef[];
  settleEarly(tournamentId: string, ownerUserId: string, duelId: string): void;
  tiebreak(tournamentId: string, ownerUserId: string, duelId: string, workId: string): void;
  /** Renames a tournament. Allowed at ANY status, unlike seeding or
   *  starting: a name is a label, not part of the bracket, so there's no
   *  reason a running or finished tournament should be stuck with a
   *  placeholder. */
  renameTournament(tournamentId: string, ownerUserId: string, name: string): void;
  deleteTournament(tournamentId: string, ownerUserId: string): void;
  runScheduledSweep(nowIso?: string): void;
}

function isPowerOfTwo(n: number): boolean {
  return n >= 2 && (n & (n - 1)) === 0;
}

const COVER_PREVIEW_LIMIT = 8;
const RECENT_PARTICIPANT_LIMIT = 10;
const EMPTY_PREVIEW: SeedPreview = { covers: [], filledSlots: 0 };
const MIN_CHARACTER_BRACKET = 4;

function parseSubject(value: string | null): CharacterSubject | null {
  return value === null ? null : (JSON.parse(value) as CharacterSubject);
}

function subjectCovers(subject: CharacterSubject): string[] {
  return subject.scope.coverUrl ? [subject.scope.coverUrl] : [];
}

function shuffled<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

// The preview and winner are required arguments rather than optional ones:
// every caller has to say what a card should show, so a new list endpoint
// can't quietly ship summaries with no covers/winner and no error to notice.
function toTournamentSummary(row: TournamentRow, preview: SeedPreview, winner: SeedBook | null): Tournament {
  const subject = parseSubject(row.subject);
  return {
    id: row.id,
    name: row.name,
    bracketSize: row.bracket_size,
    roundDurationMinutes: row.round_duration_minutes,
    status: row.status,
    currentRound: row.current_round,
    createdAt: row.created_at,
    ownerUserId: row.owner_user_id,
    covers: subject ? subjectCovers(subject) : preview.covers,
    filledSlots: preview.filledSlots,
    winner: winner && { workId: winner.workId, title: winner.title, author: winner.author, cover: winner.cover },
    subject
  };
}

// Only the final round's duel can produce a champion — an early round's
// settled duel just fed its winner into the next round, not the title.
function winnerFromDuels(duels: DuelRow[]): SeedBook | null {
  if (duels.length === 0) return null;
  const maxRound = Math.max(...duels.map((d) => d.round_number));
  const final = duels.find((d) => d.round_number === maxRound && d.winner_side !== null);
  return final ? winnerBookFromDuel(final) : null;
}

export function previewFromSlots(slots: TournamentSlotRow[]): SeedPreview {
  const covers: string[] = [];
  for (const slot of slots) {
    if (covers.length >= COVER_PREVIEW_LIMIT) break;
    if (slot.cover_url) covers.push(slot.cover_url);
  }
  return { covers, filledSlots: slots.length };
}

function summariesWithPreviews(repo: ArenaRepository, rows: TournamentRow[]): Tournament[] {
  if (rows.length === 0) return [];
  const previews = repo.getSeedPreviews(rows.map((row) => row.id), COVER_PREVIEW_LIMIT);
  const completedIds = rows.filter((row) => row.status === "completed").map((row) => row.id);
  const winners = new Map<string, SeedBook>();
  for (const duel of repo.getFinalDuels(completedIds)) {
    if (duel.winner_side !== null) winners.set(duel.tournament_id, winnerBookFromDuel(duel));
  }
  const counts = repo.getVoterCounts(rows.map((row) => row.id));
  return rows.map((row) => ({ ...toTournamentSummary(row, previews.get(row.id) ?? EMPTY_PREVIEW, winners.get(row.id) ?? null), voterCount: counts.get(row.id) ?? 0 }));
}

function winnerBookFromDuel(d: FinalWinnerFields & { winner_side: "a" | "b" | null }): SeedBook {
  return d.winner_side === "a"
    ? { title: d.book_a_title, author: d.book_a_author, cover: d.book_a_cover, workId: d.book_a_work_id }
    : { title: d.book_b_title, author: d.book_b_author, cover: d.book_b_cover, workId: d.book_b_work_id };
}

function buildDuelsForRound(
  tournamentId: string,
  roundNumber: number,
  books: SeedBook[],
  opensAtIso: string,
  roundDurationMinutes: number
): DuelRow[] {
  const closesAt = new Date(new Date(opensAtIso).getTime() + roundDurationMinutes * 60_000).toISOString();
  const rows: DuelRow[] = [];
  for (let i = 0; i < books.length; i += 2) {
    const a = books[i]!;
    const b = books[i + 1]!;
    rows.push({
      id: randomUUID(),
      tournament_id: tournamentId,
      round_number: roundNumber,
      duel_index: i / 2,
      book_a_title: a.title,
      book_a_author: a.author,
      book_a_cover: a.cover,
      book_a_work_id: a.workId,
      book_b_title: b.title,
      book_b_author: b.author,
      book_b_cover: b.cover,
      book_b_work_id: b.workId,
      winner_side: null,
      status: "active",
      opens_at: opensAtIso,
      closes_at: closesAt,
      settled_at: null
    });
  }
  return rows;
}

export type EmitPublished = (tournamentId: string, ownerUserId: string) => void;

export type EmitVotedOn = (voterUserId: string, tournamentId: string, tournamentName: string | null) => void;

export function createArenaService(
  repo: ArenaRepository,
  works: ArenaWorks,
  emitPublished?: EmitPublished,
  emitVotedOn?: EmitVotedOn
): ArenaService {
  function sideOf(duel: DuelRow, workId: string): "a" | "b" {
    const found = works.canonicalWorkIds([workId, ...[duel.book_a_work_id, duel.book_b_work_id].filter((id): id is string => id !== null)]);
    const canonical = (id: string | null) => (id === null ? null : found.get(id) ?? id);
    const wanted = canonical(workId);
    if (canonical(duel.book_a_work_id) === wanted) return "a";
    if (canonical(duel.book_b_work_id) === wanted) return "b";
    throw new InvalidBookError();
  }

  /** Checks whether every duel in a round has settled, and if so either
   *  generates the next round (from the winners, same pairing logic as
   *  the first round) or — if that round had exactly one duel — marks
   *  the tournament completed. Called after any duel settles, whether
   *  via the scheduler's sweep, an early settle, or a tie-break. */
  function maybeAdvanceRound(tournament: TournamentRow, roundNumber: number, nowIso: string): void {
    const roundDuels = repo.getDuelsForRound(tournament.id, roundNumber);
    if (roundDuels.some((d) => d.status !== "settled")) return;

    const winners = roundDuels.sort((a, b) => a.duel_index - b.duel_index).map(winnerBookFromDuel);

    if (winners.length === 1) {
      repo.updateTournamentStatus(tournament.id, "completed", roundNumber);
      return;
    }

    const nextRoundNumber = roundNumber + 1;
    const nextDuels = buildDuelsForRound(tournament.id, nextRoundNumber, winners, nowIso, tournament.round_duration_minutes);
    repo.insertDuels(nextDuels);
    repo.updateTournamentStatus(tournament.id, "active", nextRoundNumber);
  }

  /** Shared by runScheduledSweep (force: false — only settles if
   *  closes_at has passed) and settleEarly (force: true — the owner's
   *  "settle now" action). Idempotent: a duel that's no longer `active`
   *  (already settled, or already tied-pending) is left alone, so a
   *  scheduler tick racing an owner's early settle can't double-process
   *  the same duel. */
  function settleDuelInternal(tournament: TournamentRow, duel: DuelRow, force: boolean, nowIso: string): void {
    if (duel.status !== "active") return;
    if (!force && duel.closes_at > nowIso) return;

    const signedIn = repo.countVotesBySide(duel.id, true);
    const votes = signedIn.a === signedIn.b ? repo.countVotesBySide(duel.id) : signedIn;

    if (votes.a === votes.b) {
      repo.updateDuelSettlement(duel.id, "tied_pending_tiebreak", null, null);
      return;
    }

    repo.updateDuelSettlement(duel.id, "settled", votes.a > votes.b ? "a" : "b", nowIso);
    maybeAdvanceRound(tournament, duel.round_number, nowIso);
  }

  function toDuelView(d: DuelRow, voterToken: string | undefined, viewerUserId: string | null | undefined): Duel {
    const votes = repo.countVotesBySide(d.id);
    return {
      id: d.id,
      roundNumber: d.round_number,
      duelIndex: d.duel_index,
      bookA: { workId: d.book_a_work_id, title: d.book_a_title, author: d.book_a_author, cover: d.book_a_cover, votes: votes.a },
      bookB: { workId: d.book_b_work_id, title: d.book_b_title, author: d.book_b_author, cover: d.book_b_cover, votes: votes.b },
      winnerWorkId: d.winner_side === null ? null : d.winner_side === "a" ? d.book_a_work_id : d.book_b_work_id,
      status: d.status,
      opensAt: d.opens_at,
      closesAt: d.closes_at,
      // Account-wide, not just this token: a signed-in voter on a fresh
      // browser already had their vote locked in (idx_votes_duel_user),
      // and the badge must say so instead of dangling a vote the API
      // would reject as already cast.
      hasVoted: repo.hasVoted(d.id, voterToken ?? null, viewerUserId ?? null)
    };
  }

  function startSeeded(tournament: TournamentRow): void {
    const slots = repo.getSlots(tournament.id).sort((a, b) => a.slot_index - b.slot_index);
    if (slots.length !== tournament.bracket_size) throw new IncompleteSeedError(tournament.bracket_size, slots.length);

    const books: SeedBook[] = slots.map((s) => ({ workId: s.work_id, title: s.title, author: s.author, cover: s.cover_url }));
    const duels = buildDuelsForRound(tournament.id, 1, books, new Date().toISOString(), tournament.round_duration_minutes);
    repo.insertDuels(duels);
    repo.updateTournamentStatus(tournament.id, "active", 1);
  }

  function createCharacterTournament(row: TournamentRow, characters: { workId: string; characterIds: string[] }): Tournament {
    const { characterIds } = characters;
    if (row.bracket_size < MIN_CHARACTER_BRACKET) throw new InvalidCharacterSelectionError("arena.characterBracketMin");
    if (characterIds.length < row.bracket_size) throw new InvalidCharacterSelectionError("arena.characterCountMin");
    const wanted = new Set(characterIds);
    if (wanted.size !== characterIds.length) throw new InvalidCharacterSelectionError("arena.characterDuplicate");
    const cast = works.castOf(characters.workId);
    if (!cast) throw new InvalidCharacterSelectionError("arena.noCast");
    const selected = cast.characters.filter((character) => wanted.has(character.id));
    if (selected.length !== wanted.size) throw new InvalidCharacterSelectionError("arena.characterNotInCast");

    const { kind, key, label, coverUrl } = cast.scope;
    const subject: CharacterSubject = { kind: "characters", scope: { kind, key, label, coverUrl }, characters: selected.map(({ id, name }) => ({ id, name })) };
    const slots: TournamentSlotRow[] = shuffled(subject.characters).slice(0, row.bracket_size).map((character, slotIndex) => ({
      tournament_id: row.id,
      slot_index: slotIndex,
      work_id: character.id,
      title: character.name,
      author: label,
      cover_url: null
    }));
    const seeded: TournamentRow = { ...row, subject: JSON.stringify(subject) };
    repo.transaction(() => {
      repo.insertTournament(seeded);
      repo.replaceSlots(row.id, slots);
      startSeeded(seeded);
    });
    emitPublished?.(row.id, row.owner_user_id);
    return toTournamentSummary({ ...seeded, status: "active", current_round: 1 }, previewFromSlots(slots), null);
  }

  return {
    createTournament(ownerUserId, input) {
      if (!isPowerOfTwo(input.bracketSize)) throw new InvalidBracketSizeError();
      const now = new Date().toISOString();
      const row: TournamentRow = {
        id: randomUUID(),
        owner_user_id: ownerUserId,
        name: input.name,
        bracket_size: input.bracketSize,
        round_duration_minutes: input.roundDurationMinutes,
        status: "seeding",
        current_round: 0,
        subject: null,
        created_at: now,
        updated_at: now
      };
      if (input.characters) return createCharacterTournament(row, input.characters);
      repo.insertTournament(row);
      return toTournamentSummary(row, EMPTY_PREVIEW, null);
    },

    listMine(ownerUserId, includeCharacters) {
      return summariesWithPreviews(repo, repo.listTournamentsByOwner(ownerUserId, includeCharacters));
    },

    listVoted(voterUserId) {
      return summariesWithPreviews(repo, repo.listVotedByUser(voterUserId));
    },

    completedForParticipant(voterUserId, since) {
      return repo.listCompletedVotedSince(voterUserId, since).map((row) => {
        const winner = winnerBookFromDuel(row);
        const subject = parseSubject(row.subject);
        return {
          id: row.id,
          ownerUserId: row.owner_user_id,
          createdAt: row.created_at,
          name: row.name,
          bracketSize: row.bracket_size,
          status: "completed" as const,
          covers: subject ? subjectCovers(subject) : winner.cover ? [winner.cover] : [],
          ...(subject ? { subject: { kind: "characters" as const, label: subject.scope.label } } : {}),
          completedAt: row.settled_at,
          winner
        };
      });
    },

    participationByOwner(ownerUserId, since) {
      return repo.listParticipation(ownerUserId, since).map((row) => ({
        id: row.id,
        name: row.name,
        covers: row.subject ? subjectCovers(parseSubject(row.subject)!) : previewFromSlots(repo.getSlots(row.id)).covers,
        participantCount: row.participants,
        latestAt: row.latest_at,
        recent: repo.listRecentVoters(row.id, ownerUserId, RECENT_PARTICIPANT_LIMIT).map((r) => ({ userId: r.user_id, at: r.at }))
      }));
    },

    listPublic(limit, offset) {
      return summariesWithPreviews(repo, repo.listPublicTournaments(limit, offset));
    },

    discoverWindow(needle, limit) {
      return repo.discoverWindow(needle, limit).map((row) => ({ id: row.id, createdAt: row.created_at, ownerUserId: row.owner_user_id }));
    },

    listPublishedByWorks: (workIds, limit) => repo.listPublishedByWorks(workIds, limit),

    tournamentRecord: (workIds) => repo.tournamentRecord(workIds),
    topShelfFacts: (since, until) => repo.topShelfFacts(since, until),
    worksShareATournament: (aIds, bIds) => repo.worksShareATournament(aIds, bIds),

    listPublicByIds(ids) {
      return summariesWithPreviews(repo, repo.listPublicByIds(ids));
    },

    votedAmong(voterUserId, ids) {
      return repo.votedAmong(voterUserId, ids);
    },

    getTournamentView(id, voterToken, viewerUserId) {
      const tournament = repo.getTournament(id);
      if (!tournament) return null;
      const slots = repo.getSlots(id).sort((a, b) => a.slot_index - b.slot_index);
      const duels = repo
        .getDuelsForTournament(id)
        .sort((a, b) => a.round_number - b.round_number || a.duel_index - b.duel_index);
      return {
        ...toTournamentSummary(tournament, previewFromSlots(slots), winnerFromDuels(duels)),
        slots: slots.map((s) => ({ slotIndex: s.slot_index, workId: s.work_id, title: s.title, author: s.author, cover: s.cover_url })),
        duels: duels.map((d) => toDuelView(d, voterToken, viewerUserId))
      };
    },

    getPublicSummary(tournamentId) {
      const tournament = repo.getTournament(tournamentId);
      if (!tournament || tournament.status === "seeding") return undefined;
      const winner = winnerFromDuels(repo.getDuelsForTournament(tournament.id));
      return {
        ...toTournamentSummary(tournament, previewFromSlots(repo.getSlots(tournament.id)), winner),
        voterCount: repo.getVoterCounts([tournament.id]).get(tournament.id) ?? 0
      };
    },

    setSlotsManual(tournamentId, ownerUserId, requested) {
      const tournament = repo.getOwnedTournament(tournamentId, ownerUserId);
      if (!tournament) throw new TournamentNotFoundError();
      if (tournament.status !== "seeding") throw new TournamentAlreadyStartedError();

      const ids = works.knownWorkIds(requested.map((e) => e.book.workId));
      const entries = requested.map((e, index) => ({ slotIndex: e.slotIndex, book: { ...e.book, workId: ids[index]! } }));

      const seenWorks = new Set<string>();
      for (const { book } of entries) {
        if (seenWorks.has(book.workId)) throw new DuplicateBookError(book.title);
        seenWorks.add(book.workId);
      }

      const indices = new Set(entries.map((e) => e.slotIndex));
      if (indices.size !== entries.length) throw new DuplicateSlotError();
      if (entries.some((e) => e.slotIndex < 0 || e.slotIndex >= tournament.bracket_size)) {
        throw new InvalidSlotIndexError(tournament.bracket_size);
      }

      // Full-replace, same semantics as PUT /library — see this module's
      // own domain/ports.ts comment on replaceSlots.
      const rows: TournamentSlotRow[] = entries.map((e) => ({
        tournament_id: tournamentId,
        slot_index: e.slotIndex,
        work_id: e.book.workId,
        title: e.book.title,
        author: e.book.author,
        cover_url: e.book.cover
      }));
      repo.replaceSlots(tournamentId, rows);
    },

    randomFill(tournamentId, ownerUserId, requested) {
      const tournament = repo.getOwnedTournament(tournamentId, ownerUserId);
      if (!tournament) throw new TournamentNotFoundError();
      if (tournament.status !== "seeding") throw new TournamentAlreadyStartedError();
      const ids = works.knownWorkIds(requested.map((book) => book.workId));
      const resolved = requested.map((book, index) => ({ ...book, workId: ids[index]! }));
      const seen = new Set<string>();
      const unique = resolved.filter((book) => !seen.has(book.workId) && (seen.add(book.workId), true));
      if (unique.length < tournament.bracket_size) throw new NotEnoughBooksError(tournament.bracket_size, unique.length);

      const chosen = shuffled(unique).slice(0, tournament.bracket_size);
      const rows: TournamentSlotRow[] = chosen.map((book, i) => ({
        tournament_id: tournamentId,
        slot_index: i,
        work_id: book.workId,
        title: book.title,
        author: book.author,
        cover_url: book.cover
      }));
      repo.replaceSlots(tournamentId, rows);
    },

    start(tournamentId, ownerUserId) {
      const tournament = repo.getOwnedTournament(tournamentId, ownerUserId);
      if (!tournament) throw new TournamentNotFoundError();
      if (tournament.status !== "seeding") throw new TournamentAlreadyStartedError();
      startSeeded(tournament);
      emitPublished?.(tournamentId, ownerUserId);
    },

    vote(tournamentId, duelId, voterToken, workId, voterUserId = null) {
      const duel = repo.getDuel(duelId);
      if (!duel || duel.tournament_id !== tournamentId) throw new DuelNotFoundError();
      if (duel.status !== "active" || new Date() >= new Date(duel.closes_at)) throw new DuelNotVotableError();
      const side = sideOf(duel, workId);

      const inserted = repo.insertVote({
        id: randomUUID(),
        duel_id: duelId,
        voter_token: voterToken,
        voter_user_id: voterUserId,
        side,
        created_at: new Date().toISOString()
      });
      // Backfill runs even when THIS duel was already voted: the token's
      // other votes should still join the account on a signed-in revisit.
      if (voterUserId) repo.linkVotesToUser(voterToken, voterUserId);
      if (!inserted) throw new AlreadyVotedError();
      if (voterUserId && emitVotedOn) {
        emitVotedOn(voterUserId, tournamentId, repo.getTournament(tournamentId)?.name ?? null);
      }
    },

    settleEarly(tournamentId, ownerUserId, duelId) {
      const tournament = repo.getOwnedTournament(tournamentId, ownerUserId);
      if (!tournament) throw new TournamentNotFoundError();
      const duel = repo.getDuel(duelId);
      if (!duel || duel.tournament_id !== tournamentId) throw new DuelNotFoundError();
      settleDuelInternal(tournament, duel, true, new Date().toISOString());
    },

    tiebreak(tournamentId, ownerUserId, duelId, workId) {
      const tournament = repo.getOwnedTournament(tournamentId, ownerUserId);
      if (!tournament) throw new TournamentNotFoundError();
      const duel = repo.getDuel(duelId);
      if (!duel || duel.tournament_id !== tournamentId) throw new DuelNotFoundError();
      if (duel.status !== "tied_pending_tiebreak") throw new DuelNotTiedError();
      const winnerSide = sideOf(duel, workId);

      const nowIso = new Date().toISOString();
      repo.updateDuelSettlement(duelId, "settled", winnerSide, nowIso);
      maybeAdvanceRound(tournament, duel.round_number, nowIso);
    },

    renameTournament(tournamentId, ownerUserId, name) {
      const tournament = repo.getOwnedTournament(tournamentId, ownerUserId);
      if (!tournament) throw new TournamentNotFoundError();
      repo.renameTournament(tournamentId, name);
    },
    deleteTournament(tournamentId, ownerUserId) {
      const tournament = repo.getOwnedTournament(tournamentId, ownerUserId);
      if (!tournament) throw new TournamentNotFoundError();
      repo.deleteTournament(tournamentId);
    },

    runScheduledSweep(nowIso = new Date().toISOString()) {
      for (const duel of repo.findActiveDuelsPastDeadline(nowIso)) {
        const tournament = repo.getTournament(duel.tournament_id);
        if (!tournament) continue; // shouldn't happen (ON DELETE CASCADE), but never let one bad row crash the sweep
        settleDuelInternal(tournament, duel, false, nowIso);
      }
    }
  };
}

export interface PublishedTournamentRef {
  id: string;
  ownerUserId: string;
  createdAt: string;
  name: string;
  bracketSize: number;
  status: "active" | "completed";
  covers: string[];
  subject?: { kind: "characters"; label: string };
  currentRound?: number;
  championCover?: string;
  voterCount?: number;
}

export interface CompletedTournamentRef extends PublishedTournamentRef {
  completedAt: string;
  winner: NonNullable<Tournament["winner"]>;
}

export interface ArenaPublicApi {
  discoverWindow(needle: string, limit: number): TournamentDiscoverRef[];
  getPublishedMany(ids: string[]): PublishedTournamentRef[];
  votedAmong(voterUserId: string, ids: string[]): string[];
  publishedByWorks(workIds: string[], limit: number): GameByWork[];
  discoverByWorks(workIds: string[], limit: number): TournamentDiscoverRef[];
  tournamentRecord(workIds: string[]): TournamentRecord;
  topShelfFacts(since: string | null, until: string | null): TournamentShelfFacts[];
  worksShareATournament(aIds: string[], bIds: string[]): boolean;
  getPublished(id: string): PublishedTournamentRef | undefined;
  listPublishedByOwner(ownerUserId: string): PublishedTournamentRef[];
  participationByOwner(ownerUserId: string, since: string): GameParticipation[];
  completedForParticipant(voterUserId: string, since: string): CompletedTournamentRef[];
}

function toPublishedRef(summary: Tournament): PublishedTournamentRef {
  return {
    id: summary.id,
    ownerUserId: summary.ownerUserId,
    createdAt: summary.createdAt,
    name: summary.name,
    bracketSize: summary.bracketSize,
    status: summary.status === "completed" ? "completed" : "active",
    covers: summary.covers,
    ...(summary.currentRound !== undefined ? { currentRound: summary.currentRound } : {}),
    ...(summary.voterCount !== undefined ? { voterCount: summary.voterCount } : {}),
    ...(summary.status === "completed" && summary.winner?.cover ? { championCover: summary.winner.cover } : {}),
    ...(summary.subject ? { subject: { kind: "characters" as const, label: summary.subject.scope.label } } : {})
  };
}

export function createArenaPublicApi(service: ArenaService): ArenaPublicApi {
  return {
    discoverWindow: (needle, limit) => service.discoverWindow(needle, limit),
    getPublishedMany: (ids) => service.listPublicByIds(ids).map(toPublishedRef),
    votedAmong: (voterUserId, ids) => service.votedAmong(voterUserId, ids),
    publishedByWorks: (workIds, limit) =>
      service.listPublishedByWorks(workIds, limit).map((row) => ({
        id: row.id,
        name: row.name,
        path: `/arena/${row.id}`,
        ownerUserId: row.owner_user_id
      })),
    discoverByWorks: (workIds, limit) =>
      service.listPublishedByWorks(workIds, limit).map((row) => ({ id: row.id, createdAt: row.created_at, ownerUserId: row.owner_user_id })),
    tournamentRecord: (workIds) => service.tournamentRecord(workIds),
    topShelfFacts: (since, until) => service.topShelfFacts(since, until),
    worksShareATournament: (aIds, bIds) => service.worksShareATournament(aIds, bIds),
    getPublished: (id) => {
      const summary = service.getPublicSummary(id);
      return summary ? toPublishedRef(summary) : undefined;
    },
    listPublishedByOwner: (ownerUserId) =>
      service.listMine(ownerUserId, true).filter((s) => s.status !== "seeding").map(toPublishedRef),
    participationByOwner: (ownerUserId, since) => service.participationByOwner(ownerUserId, since),
    completedForParticipant: (voterUserId, since) => service.completedForParticipant(voterUserId, since)
  };
}
