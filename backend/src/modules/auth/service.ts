// Business logic for the auth module — the domain/application layer of
// the hexagon. Depends only on the AuthRepository *port* (domain/ports.ts),
// never on SQLite or any concrete storage — plugin.ts (the composition
// root) is what decides which adapter actually backs it. That's what
// makes this layer trivially unit-testable with an in-memory fake
// repository, and what makes swapping SQLite for Postgres later a change
// contained entirely to adapters/, never touching this file.

import * as argon2 from "argon2";
import { randomBytes, randomUUID } from "node:crypto";
import sharp from "sharp";
import { isAcceptedUploadFormat } from "../../storage/uploadFormats.js";
import {
  AvatarDimensionsTooLargeError,
  AvatarTooLargeError,
  EmailInUseError,
  InvalidAvatarError,
  InvalidCredentialsError,
  InvalidRefreshTokenError,
  OAuthAccountConflictError,
  TooManyLoginAttemptsError,
  UsernameInUseError
} from "./domain/errors.js";
import type { AuthRepository, AvatarBlobStore } from "./domain/ports.js";
import type { AuthenticatedUser, RefreshTokenRow, TokenPair, UserRow } from "./domain/types.js";
import { generateRefreshToken, hashRefreshToken, refreshTokenExpiry, signAccessToken } from "./tokens.js";
import { parseAccountAppearance, type AccountAppearance, type Appearance } from "@scripta/shared/themes";

export interface AuthService {
  signup(email: string, username: string, password: string): Promise<{ user: AuthenticatedUser; tokens: TokenPair }>;
  /** `identifier` is checked against both email and username — either
   *  logs in the same account. */
  login(identifier: string, password: string): Promise<{ user: AuthenticatedUser; tokens: TokenPair }>;
  refresh(refreshToken: string): Promise<TokenPair>;
  logout(refreshToken: string): void;
  logoutEverywhere(userId: string): void;
  clearLoginFailures(userId: string): void;
  loginWithGoogle(profile: { googleId: string; email: string }): Promise<{ user: AuthenticatedUser; tokens: TokenPair }>;
  /** Claims a username for an already-authenticated user — the path a
   *  Google sign-in without one yet uses on its first login. Works
   *  equally for a password account, though nothing currently prompts
   *  one to change theirs (it's set once, at signup). */
  setUsername(userId: string, username: string): Promise<AuthenticatedUser>;
  getUserById(userId: string): AuthenticatedUser | null;
  getAppearance(userId: string): AccountAppearance;
  setAppearance(userId: string, patch: Partial<Appearance>): void;
  /** Validates, square-crops, and re-encodes an uploaded profile picture
   *  (same pipeline reasoning as gallery's uploadImage — magic-byte sniff,
   *  EXIF strip via re-encode, server-generated id), replaces any previous
   *  avatar, and returns the fresh user. */
  setAvatar(userId: string, buffer: Buffer): Promise<AuthenticatedUser>;
  removeAvatar(userId: string): Promise<AuthenticatedUser>;
}

// Task 4A — how long a rotation-revoked refresh token is still allowed to
// reissue instead of nuking every session for the user. Mobile keeps its
// access token in memory only and refreshes on nearly every cold start;
// rotation revokes the presented token before the new pair reaches the
// client, so a response lost in flight (backgrounded, network switch,
// process kill) leaves SecureStore holding a token this backend already
// revoked. Presenting that token once more, shortly after, is what a
// legitimate retry looks like — anything older than this window (or a
// token revoked for a real reason: logout, actual theft) still gets the
// full revoke-all treatment below.
export const REFRESH_ROTATION_GRACE_MS = 60 * 1000;

// Personal/family-scale limits, same reasoning as gallery's constants.
export const MAX_AVATAR_UPLOAD_BYTES = 5 * 1024 * 1024;
export const MAX_AVATAR_INPUT_DIMENSION = 8000;
const AVATAR_SIZE = 256;
const AVATAR_QUALITY = 85;

// The login miss path verifies against this instead of a real hash, so
// "no such user" costs the same argon2 work as "wrong password" — see
// login()'s own comment. Lazy + memoized: nothing pays for it until the
// first unknown-identifier login, and then only once per process.
let dummyHashPromise: Promise<string> | undefined;

const LOGIN_FAILURE_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_FAILURE_LIMIT = 10;
const LOGIN_FAILURE_SWEEP_SIZE = 1000;

function toAuthenticatedUser(row: UserRow): AuthenticatedUser {
  return { id: row.id, email: row.email, username: row.username, avatarId: row.avatar_id };
}

function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

export function createAuthService(repo: AuthRepository, avatarStore: AvatarBlobStore, revokePublicShares: (userId: string) => void): AuthService {
  const loginFailures = new Map<string, { count: number; resetAt: number }>();

  function reserveLoginAttempt(key: string): void {
    const now = Date.now();
    if (loginFailures.size >= LOGIN_FAILURE_SWEEP_SIZE) {
      for (const [k, entry] of loginFailures) if (entry.resetAt <= now) loginFailures.delete(k);
    }
    const entry = loginFailures.get(key);
    if (!entry || entry.resetAt <= now) {
      loginFailures.set(key, { count: 1, resetAt: now + LOGIN_FAILURE_WINDOW_MS });
      return;
    }
    if (entry.count >= LOGIN_FAILURE_LIMIT) throw new TooManyLoginAttemptsError();
    entry.count += 1;
  }

  async function issueTokenPair(user: UserRow): Promise<TokenPair> {
    const accessToken = signAccessToken(user);
    const refreshToken = generateRefreshToken();
    repo.insertRefreshToken({
      userId: user.id,
      tokenHash: hashRefreshToken(refreshToken),
      expiresAt: refreshTokenExpiry()
    });
    return { accessToken, refreshToken };
  }

  /** Rotation: mints a fresh pair and marks `oldRow` as rotated into it —
   *  as opposed to issueTokenPair above, which is for a token's FIRST
   *  issuance (signup/login/Google), where there is no prior row to
   *  chain from. `grantedViaGrace` marks the chain as having used its
   *  single grace hop. */
  async function rotateTokenPair(oldRow: RefreshTokenRow, user: UserRow, options?: { grantedViaGrace?: boolean }): Promise<TokenPair> {
    const accessToken = signAccessToken(user);
    const refreshToken = generateRefreshToken();
    const grantedViaGrace = oldRow.granted_via_grace === 1 || options?.grantedViaGrace === true;
    const newTokenId = repo.insertRefreshToken({
      userId: user.id,
      tokenHash: hashRefreshToken(refreshToken),
      expiresAt: refreshTokenExpiry(),
      grantedViaGrace
    });
    repo.rotateRefreshToken(oldRow.id, newTokenId, { grantedViaGrace });
    return { accessToken, refreshToken };
  }

  return {
    async signup(email, username, password) {
      const normalizedEmail = email.trim().toLowerCase();
      const normalizedUsername = normalizeUsername(username);
      if (repo.findUserByEmail(normalizedEmail)) {
        throw new EmailInUseError(normalizedEmail);
      }
      if (repo.findUserByUsername(normalizedUsername)) {
        throw new UsernameInUseError(normalizedUsername);
      }
      const passwordHash = await argon2.hash(password);
      const user = repo.createUser({ email: normalizedEmail, username: normalizedUsername, passwordHash, googleId: null });
      const tokens = await issueTokenPair(user);
      return { user: toAuthenticatedUser(user), tokens };
    },

    async login(identifier, password) {
      const normalized = identifier.trim().toLowerCase();
      const user = repo.findUserByEmail(normalized) ?? repo.findUserByUsername(normalized);
      const failureKey = user ? `user:${user.id}` : `identifier:${normalized}`;
      reserveLoginAttempt(failureKey);
      // Same error for "no such user" and "wrong password" — don't leak
      // which one it was, that's an account-enumeration side channel. The
      // message alone isn't enough: a missing account returns in ~0ms while
      // a real one pays the full argon2 verify, so burn the same work
      // against a dummy hash before throwing on the miss path.
      if (!user || !user.password_hash) {
        dummyHashPromise ??= argon2.hash(randomBytes(32).toString("hex"));
        await argon2.verify(await dummyHashPromise, password);
        throw new InvalidCredentialsError();
      }
      const valid = await argon2.verify(user.password_hash, password);
      if (!valid || repo.findUserById(user.id)?.password_hash !== user.password_hash) {
        throw new InvalidCredentialsError();
      }
      loginFailures.delete(failureKey);
      const tokens = await issueTokenPair(user);
      return { user: toAuthenticatedUser(user), tokens };
    },

    /** Refresh token rotation: the presented token is revoked and a fresh
     *  pair issued, every time. If a token is presented that's already
     *  revoked, that's normally a signal it was stolen and replayed (the
     *  legitimate client would only ever have the latest one) — so every
     *  other session for that user is revoked too, forcing a re-login
     *  everywhere.
     *
     *  The one exception is the refresh-rotation grace window: a token
     *  revoked_at set BY ROTATION (rotated_at is non-null — never true for
     *  a logout-revoked token, see revokeRefreshToken vs
     *  rotateRefreshToken) and presented again within
     *  REFRESH_ROTATION_GRACE_MS is treated as "the client never received
     *  the pair this token rotated into," not theft — mobile keeps its
     *  access token in memory only and refreshes on nearly every cold
     *  start, so a response lost in flight (backgrounded, network switch,
     *  process kill) leaves exactly this shape on the next launch. That
     *  case reissues from the replacement row instead of revoking
     *  everything, so the desktop PWA's own session survives a phone's
     *  dropped response. The grace marker persists for the login's lifetime,
     *  so this exception can be used only once per login, not once per window. */
    async refresh(refreshToken) {
      const tokenHash = hashRefreshToken(refreshToken);
      const row = repo.findRefreshTokenByHash(tokenHash);

      if (!row) throw new InvalidRefreshTokenError();

      if (row.revoked_at) {
        const rotatedAt = row.rotated_at ? new Date(row.rotated_at).getTime() : null;
        const withinGraceWindow = rotatedAt !== null && Date.now() - rotatedAt <= REFRESH_ROTATION_GRACE_MS;

        if (withinGraceWindow && row.replaced_by && !row.granted_via_grace) {
          const replacement = repo.findRefreshTokenById(row.replaced_by);
          const replacementStillLive = replacement && !replacement.revoked_at && new Date(replacement.expires_at) >= new Date();
          if (replacementStillLive) {
            const user = repo.findUserById(replacement.user_id);
            if (user) return rotateTokenPair(replacement, user, { grantedViaGrace: true });
          }
          // The replacement is itself gone, expired, or already used —
          // this is no longer "one lost response," so fall through to the
          // theft/replay handling below.
        }

        repo.revokeSessions(row.user_id);
        throw new InvalidRefreshTokenError();
      }

      if (new Date(row.expires_at) < new Date()) {
        throw new InvalidRefreshTokenError();
      }

      const user = repo.findUserById(row.user_id);
      if (!user) throw new InvalidRefreshTokenError();

      return rotateTokenPair(row, user);
    },

    logout(refreshToken) {
      const row = repo.findRefreshTokenByHash(hashRefreshToken(refreshToken));
      if (row) repo.revokeRefreshToken(row.id);
    },

    clearLoginFailures(userId) {
      loginFailures.delete(`user:${userId}`);
    },

    logoutEverywhere(userId) {
      repo.revokeSessions(userId);
    },

    /** Find-or-create for a Google profile. If the email already has a
     *  password-only account, this links Google to it rather than
     *  silently creating a duplicate — but only implicitly for a
     *  first-time Google login; if a *different* google_id is already
     *  linked elsewhere for that email, something's inconsistent and we
     *  refuse rather than guess. An unverified account's password and
     *  sessions, share links and social connections are dropped when Google claims it. A brand-new account gets no username
     *  yet — the frontend routes a user in that state to a
     *  choose-a-username screen before letting them any further in. */
    async loginWithGoogle(profile) {
      const normalizedEmail = profile.email.trim().toLowerCase();

      let user = repo.findUserByGoogleId(profile.googleId);

      if (!user) {
        const byEmail = repo.findUserByEmail(normalizedEmail);
        if (byEmail) {
          if (byEmail.google_id && byEmail.google_id !== profile.googleId) {
            throw new OAuthAccountConflictError(normalizedEmail);
          }
          if (byEmail.email_verified_at) {
            repo.linkGoogleId(byEmail.id, profile.googleId);
            user = { ...byEmail, google_id: profile.googleId };
          } else {
            revokePublicShares(byEmail.id);
            repo.linkGoogleIdClearingPassword(byEmail.id, profile.googleId);
            const relinked = repo.findUserById(byEmail.id);
            if (!relinked) throw new Error(`loginWithGoogle: user ${byEmail.id} vanished mid-request.`);
            user = relinked;
          }
        } else {
          user = repo.createUser({ email: normalizedEmail, username: null, passwordHash: null, googleId: profile.googleId });
        }
      }

      const tokens = await issueTokenPair(user);
      return { user: toAuthenticatedUser(user), tokens };
    },

    async setUsername(userId, username) {
      const normalizedUsername = normalizeUsername(username);
      const existing = repo.findUserByUsername(normalizedUsername);
      if (existing && existing.id !== userId) {
        throw new UsernameInUseError(normalizedUsername);
      }
      repo.setUsername(userId, normalizedUsername);
      const user = repo.findUserById(userId);
      // Shouldn't happen — this is only reachable via authGuard, which
      // already proved the caller's id exists — but fail loudly rather
      // than silently return something wrong if it ever does.
      if (!user) throw new Error(`setUsername: user ${userId} vanished mid-request.`);
      return toAuthenticatedUser(user);
    },

    getUserById(userId) {
      const user = repo.findUserById(userId);
      return user ? toAuthenticatedUser(user) : null;
    },

    getAppearance(userId) {
      const row = repo.findUserById(userId);
      return parseAccountAppearance({ theme: row?.theme ?? null, displayFont: row?.display_font ?? null, textFont: row?.text_font ?? null, locale: row?.locale ?? null });
    },

    setAppearance(userId, patch) {
      repo.setAppearance(userId, { theme: patch.theme, display_font: patch.displayFont, text_font: patch.textFont, locale: patch.locale });
    },

    async setAvatar(userId, buffer) {
      if (buffer.byteLength > MAX_AVATAR_UPLOAD_BYTES) throw new AvatarTooLargeError(MAX_AVATAR_UPLOAD_BYTES);

      // Real-format sniff via the file header, not the client MIME type —
      // same "verify by magic bytes" check as gallery's upload pipeline.
      let metadata;
      try {
        metadata = await sharp(buffer).metadata();
      } catch {
        throw new InvalidAvatarError();
      }
      if (!metadata.width || !metadata.height || !isAcceptedUploadFormat(metadata.format)) throw new InvalidAvatarError();
      if (metadata.width > MAX_AVATAR_INPUT_DIMENSION || metadata.height > MAX_AVATAR_INPUT_DIMENSION) {
        throw new AvatarDimensionsTooLargeError(MAX_AVATAR_INPUT_DIMENSION);
      }

      // .rotate() applies the EXIF orientation before the re-encode drops
      // that EXIF data; fit: "cover" center-crops to a square (no client-side
      // cropping step needed, and no crop library in the frontend).
      const encoded = await sharp(buffer)
        .rotate()
        .resize(AVATAR_SIZE, AVATAR_SIZE, { fit: "cover" })
        .webp({ quality: AVATAR_QUALITY })
        .toBuffer();

      const user = repo.findUserById(userId);
      if (!user) throw new Error(`setAvatar: user ${userId} vanished mid-request.`);

      const avatarId = randomUUID();
      await avatarStore.save(avatarId, encoded);
      repo.setAvatarId(userId, avatarId);
      if (user.avatar_id) await avatarStore.delete(user.avatar_id);
      return toAuthenticatedUser({ ...user, avatar_id: avatarId });
    },

    async removeAvatar(userId) {
      const user = repo.findUserById(userId);
      if (!user) throw new Error(`removeAvatar: user ${userId} vanished mid-request.`);
      if (user.avatar_id) {
        repo.setAvatarId(userId, null);
        await avatarStore.delete(user.avatar_id);
      }
      // `user` was fetched before the column was cleared — project the
      // cleared state onto it rather than re-fetching.
      return toAuthenticatedUser({ ...user, avatar_id: null });
    }
  };
}

export function createUserDataEraser(repo: AuthRepository, avatarStore: AvatarBlobStore, deleteOtherData: (userId: string) => Promise<void>) {
  return async (userId: string): Promise<void> => {
    const avatarId = repo.findUserById(userId)?.avatar_id;
    if (avatarId) await avatarStore.delete(avatarId);
    await deleteOtherData(userId);
  };
}
