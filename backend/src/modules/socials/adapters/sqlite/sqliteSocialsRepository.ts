// The SQLite implementation of the SocialsRepository port. Only file in
// this module that knows SQL — service.ts only ever sees the
// SocialsRepository interface this fulfills.

import type { DatabaseSync } from "node:sqlite";
import type { SocialsRepository, UpsertConnectionInput } from "../../domain/ports.js";
import type { SocialConnectionRow } from "../../domain/types.js";

export function createSqliteSocialsRepository(db: DatabaseSync): SocialsRepository {
  const listStmt = db.prepare(`SELECT * FROM social_connections WHERE user_id = ?`);
  const getStmt = db.prepare(`SELECT * FROM social_connections WHERE user_id = ? AND provider = ?`);
  const upsertStmt = db.prepare(`
    INSERT INTO social_connections
      (user_id, provider, handle, provider_account_id, access_token_enc, refresh_token_enc, expires_at, connected_at)
    VALUES
      ($user_id, $provider, $handle, $provider_account_id, $access_token_enc, $refresh_token_enc, $expires_at, $connected_at)
    ON CONFLICT(user_id, provider) DO UPDATE SET
      handle = excluded.handle,
      provider_account_id = excluded.provider_account_id,
      access_token_enc = excluded.access_token_enc,
      refresh_token_enc = excluded.refresh_token_enc,
      expires_at = excluded.expires_at,
      connected_at = excluded.connected_at,
      needs_reconnect = 0
  `);
  const updateTokensStmt = db.prepare(`
    UPDATE social_connections SET
      access_token_enc = $access_token_enc,
      refresh_token_enc = COALESCE($refresh_token_enc, refresh_token_enc),
      expires_at = $expires_at
    WHERE user_id = $user_id AND provider = $provider AND connected_at = $connected_at
  `);
  const clearStmt = db.prepare(`UPDATE social_connections SET needs_reconnect = 0 WHERE user_id = ? AND provider = ? AND needs_reconnect = 1`);
  const markStmt = db.prepare(`UPDATE social_connections SET needs_reconnect = 1 WHERE user_id = ? AND provider = ?`);
  const deleteStmt = db.prepare(`DELETE FROM social_connections WHERE user_id = ? AND provider = ?`);

  return {
    deleteUserData(userId) {
      db.prepare("DELETE FROM social_connections WHERE user_id = ?").run(userId);
    },
    listConnections(userId) {
      return listStmt.all(userId) as unknown as SocialConnectionRow[];
    },

    getConnection(userId, provider) {
      return getStmt.get(userId, provider) as SocialConnectionRow | undefined;
    },

    upsertConnection(input: UpsertConnectionInput) {
      const connectedAt = new Date().toISOString();
      upsertStmt.run({
        $user_id: input.userId,
        $provider: input.provider,
        $handle: input.handle,
        $provider_account_id: input.providerAccountId,
        $access_token_enc: input.accessTokenEnc,
        $refresh_token_enc: input.refreshTokenEnc,
        $expires_at: input.expiresAt,
        $connected_at: connectedAt
      });
      return {
        user_id: input.userId,
        provider: input.provider,
        handle: input.handle,
        provider_account_id: input.providerAccountId,
        access_token_enc: input.accessTokenEnc,
        refresh_token_enc: input.refreshTokenEnc,
        expires_at: input.expiresAt,
        connected_at: connectedAt,
        needs_reconnect: 0
      };
    },

    updateTokens(userId, provider, tokens, connectedAt) {
      const result = updateTokensStmt.run({
        $connected_at: connectedAt,
        $user_id: userId,
        $provider: provider,
        $access_token_enc: tokens.accessTokenEnc,
        $refresh_token_enc: tokens.refreshTokenEnc,
        $expires_at: tokens.expiresAt
      });
      return result.changes > 0;
    },

    markNeedsReconnect(userId, provider) {
      markStmt.run(userId, provider);
    },

    clearNeedsReconnect(userId, provider) {
      clearStmt.run(userId, provider);
    },

    deleteConnection(userId, provider) {
      deleteStmt.run(userId, provider);
    }
  } satisfies SocialsRepository;
}
