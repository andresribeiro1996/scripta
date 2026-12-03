// The port: everything the socials domain (service.ts) needs from
// persistence. Same shape of contract as modules/library/domain/ports.ts.

import type { SocialConnectionRow, SocialProvider } from "./types.js";

export interface UpsertConnectionInput {
  userId: string;
  provider: SocialProvider;
  handle: string | null;
  providerAccountId: string | null;
  accessTokenEnc: string;
  refreshTokenEnc: string | null;
  expiresAt: string | null;
}

export interface SocialsRepository {
  deleteUserData(userId: string): void;
  listConnections(userId: string): SocialConnectionRow[];
  getConnection(userId: string, provider: SocialProvider): SocialConnectionRow | undefined;
  /** Insert-or-replace: one row per (user, provider). */
  upsertConnection(input: UpsertConnectionInput): SocialConnectionRow;
  updateTokens(
    userId: string,
    provider: SocialProvider,
    tokens: { accessTokenEnc: string; refreshTokenEnc: string | null; expiresAt: string | null },
    connectedAt: string
  ): boolean;
  markNeedsReconnect(userId: string, provider: SocialProvider): void;
  clearNeedsReconnect(userId: string, provider: SocialProvider): void;
  deleteConnection(userId: string, provider: SocialProvider): void;
}
