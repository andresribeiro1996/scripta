import { randomUUID } from "node:crypto";
import type { SupportAmount, SupporterStatus } from "@scripta/shared/supporters";
import type { GiftSource, SupportersRepository } from "./domain/ports.js";
import { liveSince, supporterUntil } from "./domain/supporterUntil.js";

export interface RecordGiftInput {
  userId: string;
  source: GiftSource;
  externalId: string;
  amountCents: SupportAmount;
  currency: string;
  createdAt?: string;
}

export function createSupportersService(repo: SupportersRepository, now: () => Date = () => new Date()) {
  return {
    recordGift(input: RecordGiftInput): boolean {
      return repo.insertGift({ id: randomUUID(), ...input, createdAt: input.createdAt ?? now().toISOString() });
    },
    revokeGift(source: GiftSource, externalId: string): void {
      repo.revoke(source, externalId, now().toISOString());
    },
    status(userId: string): Pick<SupporterStatus, "supporterUntil"> {
      return { supporterUntil: supporterUntil(repo.latestLiveGiftAt(userId), now()) };
    },
    currentSupporterIds(): ReadonlySet<string> {
      const current = now();
      return new Set(repo.latestGiftAtPerUser(liveSince(current)).filter(({ at }) => supporterUntil(at, current) !== null).map(({ userId }) => userId));
    }
  };
}

export type SupportersService = ReturnType<typeof createSupportersService>;
