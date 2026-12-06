import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import { TRUSTED_PROXIES } from "../../config/trustedProxies.js";

const scratch = mkdtempSync(join(tmpdir(), "scripta-account-test-"));
process.env.JWT_ACCESS_SECRET ??= "a".repeat(64);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(64);
for (const key of ["AUTH_DB_PATH", "LIBRARY_DB_PATH", "GALLERY_DB_PATH"]) process.env[key] ??= join(scratch, key);
const { applyAuthMigrations } = await import("./adapters/sqlite/connection.js");
const { createSqliteAuthRepository } = await import("./adapters/sqlite/sqliteAuthRepository.js");
const { createAuthService } = await import("./service.js");
const { createAccountSecurity } = await import("./accountSecurity.js");
const { InvalidCredentialsError, TooManyLoginAttemptsError } = await import("./domain/errors.js");
const { getAuthenticatedUserFromAccessToken, hashRefreshToken } = await import("./tokens.js");
const { buildAuthRoutes } = await import("./routes.js");
const { authGuard, getOptionalAuthenticatedUser, rateLimitKey } = await import("./guard.js");

function setup(enabled = true) {
  const db = new DatabaseSync(":memory:");
  applyAuthMigrations(db);
  const repo = createSqliteAuthRepository(db);
  const emails: { to: string; subject: string; text: string; html?: string }[] = [];
  const erased: string[] = [];
  const revoked: string[] = [];
  let eraseFails = false;
  let revokeFails = false;
  const auth = createAuthService(repo, { save: async () => {}, delete: async () => {} }, (userId) => {
    if (revokeFails) { revokeFails = false; throw new Error("revoke failed"); }
    revoked.push(userId);
  });
  const security = createAccountSecurity(repo, async (to, subject, text, html) => { emails.push({ to, subject, text, html }); }, "https://scripta.example", enabled, async (userId) => {
    if (eraseFails) throw new Error("erase failed");
    erased.push(userId);
  }, (userId) => auth.clearLoginFailures(userId));
  const token = () => new URLSearchParams(new URL(emails.at(-1)!.text.match(/https:\/\/\S+/)![0]).hash.slice(1)).get("token")!;
  return { db, repo, emails, erased, revoked, security, auth, token, failErase: () => { eraseFails = true; }, failRevokeOnce: () => { revokeFails = true; } };
}

test("reset revokes required and optional access, refresh rotation grace, and reused links", async () => {
  const { db, repo, auth, security, token, emails } = setup();
  try {
    const session = await auth.signup("reader@example.com", "reader", "old password");
    const rotated = await auth.refresh(session.tokens.refreshToken);
    await security.forgotPassword(" READER@example.com ", "en");
    const resetToken = token();
    assert.equal(emails.length, 1);
    assert.notEqual(repo.findAccountToken(hashRefreshToken(resetToken), "reset")?.token_hash, resetToken);
    await security.forgotPassword("reader@example.com", "en");
    assert.equal(emails.length, 1);
    await security.resetPassword(resetToken, "new password", "en");
    assert.equal(getAuthenticatedUserFromAccessToken(session.tokens.accessToken, repo.findUserById), null);
    await assert.rejects(auth.refresh(rotated.refreshToken));
    await assert.rejects(auth.refresh(session.tokens.refreshToken));
    await assert.rejects(security.resetPassword(resetToken, "another password", "en"));
    await assert.rejects(auth.login("reader", "old password"));
    const fresh = await auth.login("reader", "new password");
    const app = Fastify();
    app.decorate("authenticateAccessToken", (value: string) => getAuthenticatedUserFromAccessToken(value, repo.findUserById));
    app.get("/private", { preHandler: authGuard }, async () => ({}));
    app.get("/optional", async (request) => ({ user: getOptionalAuthenticatedUser(request) }));
    const headers = { authorization: `Bearer ${session.tokens.accessToken}` };
    assert.equal((await app.inject({ url: "/private", headers })).statusCode, 401);
    assert.equal((await app.inject({ url: "/optional", headers })).statusCode, 401);
    assert.equal((await app.inject({ url: "/optional", headers: { authorization: "Bearer not-a-token" } })).statusCode, 401);
    const anonymous = await app.inject({ url: "/optional" });
    assert.equal(anonymous.statusCode, 200);
    assert.equal(anonymous.json().user, null);
    const signedIn = await app.inject({ url: "/optional", headers: { authorization: `Bearer ${fresh.tokens.accessToken}` } });
    assert.equal(signedIn.statusCode, 200);
    assert.equal(signedIn.json().user.id, fresh.user.id);
    assert.equal((await app.inject({ url: "/private", headers: { authorization: `Bearer ${fresh.tokens.accessToken}` } })).statusCode, 200);
    await app.close();
  } finally { db.close(); }
});

test("rateLimitKey is the account for a valid token and the prefixed, normalized address for a missing or invalid one", async () => {
  const { db, repo, auth } = setup();
  const app = Fastify();
  try {
    const session = await auth.signup("reader@example.com", "reader", "a password");
    app.decorate("authenticateAccessToken", (value: string) => getAuthenticatedUserFromAccessToken(value, repo.findUserById));
    app.get("/key", async (request) => ({ key: rateLimitKey(request) }));
    const keyFor = async (headers: Record<string, string>, remoteAddress = "203.0.113.7") => (await app.inject({ url: "/key", headers, remoteAddress })).json().key;
    assert.equal(await keyFor({ authorization: `Bearer ${session.tokens.accessToken}` }), `user:${session.user.id}`);
    assert.equal(await keyFor({}), "ip:203.0.113.7");
    assert.equal(await keyFor({ authorization: "Bearer not-a-token" }), "ip:203.0.113.7");
    assert.equal(await keyFor({}, "::ffff:203.0.113.7"), "ip:203.0.113.7");
    assert.equal(await keyFor({}, "2001:db8:0:1::5"), await keyFor({}, "2001:db8:0:1:ffff::9"));
    assert.notEqual(await keyFor({}, "2001:db8:0:1::5"), await keyFor({}, "2001:db8:0:2::5"));
  } finally {
    await app.close();
    db.close();
  }
});

test("an anonymous caller forging X-Forwarded-For as another account's key cannot spend that account's rate limit", async () => {
  const { db, repo, auth } = setup();
  const app = Fastify({ trustProxy: TRUSTED_PROXIES });
  try {
    const session = await auth.signup("reader@example.com", "reader", "a password");
    app.decorate("authenticateAccessToken", (value: string) => getAuthenticatedUserFromAccessToken(value, repo.findUserById));
    await app.register(rateLimit, { max: 3, timeWindow: "1 minute", keyGenerator: rateLimitKey });
    app.get("/limited", { preHandler: authGuard }, async () => ({}));
    const forged = { "x-forwarded-for": `user:${session.user.id}, 172.64.9.9` };
    const anonymous = () => app.inject({ url: "/limited", headers: forged, remoteAddress: "100.64.0.9" });
    for (let sent = 0; sent < 3; sent++) assert.equal((await anonymous()).statusCode, 401);
    assert.equal((await anonymous()).statusCode, 429);
    const owner = await app.inject({ url: "/limited", headers: { authorization: `Bearer ${session.tokens.accessToken}` }, remoteAddress: "100.64.0.9" });
    assert.equal(owner.statusCode, 200);
  } finally {
    await app.close();
    db.close();
  }
});

test("expired, replaced and concurrently consumed reset tokens cannot change the password", async () => {
  const { db, auth, security, token } = setup();
  try {
    await auth.signup("reader@example.com", "reader", "old password");
    await security.forgotPassword("reader@example.com", "en");
    const old = token();
    db.exec("UPDATE account_tokens SET expires_at = '2000-01-01'");
    await assert.rejects(security.resetPassword(old, "new password", "en"));
    await security.forgotPassword("reader@example.com", "en");
    const fresh = token();
    assert.notEqual(old, fresh);
    const results = await Promise.allSettled([security.resetPassword(fresh, "first password", "en"), security.resetPassword(fresh, "second password", "en")]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  } finally { db.close(); }
});

test("verification and email correction require the right purpose, password and mailbox", async () => {
  const { db, auth, security, token } = setup();
  try {
    const session = await auth.signup("reader@example.com", "reader", "old password");
    assert.equal(security.status(session.user.id).emailVerified, false);
    await security.requestVerification(session.user.id, undefined, undefined, "en");
    await assert.rejects(security.resetPassword(token(), "new password", "en"));
    security.verifyEmail(token());
    assert.equal(security.status(session.user.id).emailVerified, true);
    assert.throws(() => security.verifyEmail(token()));
    await assert.rejects(security.requestVerification(session.user.id, "correct@example.com", "wrong", "en"));
    await security.requestVerification(session.user.id, "correct@example.com", "old password", "en");
    assert.equal(security.status(session.user.id).email, "reader@example.com");
    security.verifyEmail(token());
    assert.equal(security.status(session.user.id).email, "correct@example.com");
    await assert.rejects(auth.refresh(session.tokens.refreshToken));
    await auth.login("correct@example.com", "old password");
  } finally { db.close(); }
});

test("changing password requires current credentials and revokes sessions", async () => {
  const { db, auth, security } = setup(false);
  try {
    const session = await auth.signup("reader@example.com", "reader", "old password");
    await assert.rejects(security.changePassword(session.user.id, "wrong", "new password", "en"));
    await auth.login("reader", "old password");
    await security.changePassword(session.user.id, "old password", "new password", "en");
    await assert.rejects(auth.login("reader", "old password"));
    await assert.rejects(auth.refresh(session.tokens.refreshToken));
    await auth.login("reader", "new password");
  } finally { db.close(); }
});

test("recovery and verification emails carry the link in both the text and html parts", async () => {
  const { db, auth, security, emails } = setup();
  try {
    const session = await auth.signup("reader@example.com", "reader", "old password");
    await security.requestVerification(session.user.id, undefined, undefined, "en");
    await security.forgotPassword("reader@example.com", "en");
    assert.equal(emails.length, 2);
    for (const mail of emails) {
      const link = mail.text.match(/https:\/\/\S+/)![0];
      assert.ok(mail.html?.includes(`href="${link}"`));
    }
  } finally { db.close(); }
});

test("Google-only recovery sends guidance without creating a password", async () => {
  const { db, auth, security, emails } = setup();
  try {
    const { user } = await auth.loginWithGoogle({ googleId: "google1", email: "google@example.com" });
    await security.forgotPassword(user.email, "en");
    assert.match(emails[0]!.text, /Google sign-in/);
    assert.equal(security.status(user.id).hasPassword, false);
    await security.forgotPassword(user.email, "en");
    assert.equal(emails.length, 1);
  } finally { db.close(); }
});

test("recovery responses hide account existence, validate input and enforce IP throttling", async () => {
  const { db, auth, security } = setup();
  const app = Fastify();
  try {
    await auth.signup("reader@example.com", "reader", "old password");
    await app.register(rateLimit);
    await app.register(buildAuthRoutes(auth, () => "", security));
    const known = await app.inject({ method: "POST", url: "/auth/forgot-password", payload: { email: "reader@example.com" } });
    const unknown = await app.inject({ method: "POST", url: "/auth/forgot-password", payload: { email: "missing@example.com" } });
    assert.equal(known.statusCode, 202);
    assert.deepEqual(known.json(), unknown.json());
    assert.equal(known.headers["cache-control"], "no-store");
    assert.equal((await app.inject({ method: "POST", url: "/auth/forgot-password", payload: { email: "wrong" } })).statusCode, 400);
    for (let i = 0; i < 3; i++) await app.inject({ method: "POST", url: "/auth/forgot-password", payload: { email: "missing@example.com" } });
    assert.equal((await app.inject({ method: "POST", url: "/auth/forgot-password", payload: { email: "missing@example.com" } })).statusCode, 429);
    assert.equal((await app.inject({ method: "POST", url: "/auth/reset-password", payload: { token: "invalid", password: "short" } })).statusCode, 400);
  } finally { await app.close(); db.close(); }
});

test("deleting an account needs the password, signs out everywhere, erases every module and removes the user", async () => {
  const { db, repo, auth, security, emails, erased } = setup();
  try {
    const session = await auth.signup("reader@example.com", "reader", "a password");
    const userId = session.user.id;
    await assert.rejects(security.deleteAccount(userId, "wrong password", undefined, "en"), { status: 403 });
    await assert.rejects(security.deleteAccount(userId, undefined, undefined, "en"), { status: 403 });
    assert.deepEqual(erased, []);
    assert.ok(repo.findUserById(userId));
    await security.deleteAccount(userId, "a password", undefined, "en");
    assert.deepEqual(erased, [userId]);
    assert.equal(repo.findUserById(userId), undefined);
    assert.equal(getAuthenticatedUserFromAccessToken(session.tokens.accessToken, repo.findUserById), null);
    await assert.rejects(auth.refresh(session.tokens.refreshToken));
    await assert.rejects(auth.login("reader", "a password"));
    assert.equal(emails.at(-1)?.subject, "Your Atmyshelf account was deleted");
    assert.ok(await auth.signup("reader@example.com", "reader", "a password"));
  } finally { db.close(); }
});

test("an account without a password confirms deletion by typing its username", async () => {
  const { db, repo, security, erased } = setup(false);
  try {
    const user = repo.createUser({ email: "google@example.com", username: "Reader", passwordHash: null, googleId: "google-1" });
    await assert.rejects(security.deleteAccount(user.id, "a password", undefined, "en"), { status: 403 });
    await assert.rejects(security.deleteAccount(user.id, undefined, "someone", "en"), { status: 403 });
    await security.deleteAccount(user.id, undefined, " reader ", "en");
    assert.deepEqual(erased, [user.id]);
    assert.equal(repo.findUserById(user.id), undefined);
  } finally { db.close(); }
});

test("a rejected erase fails the deletion and keeps the account so deleting again can finish the job", async () => {
  const { db, repo, auth, security, failErase } = setup();
  try {
    const session = await auth.signup("reader@example.com", "reader", "a password");
    failErase();
    await assert.rejects(security.deleteAccount(session.user.id, "a password", undefined, "en"), /erase failed/);
    assert.ok(repo.findUserById(session.user.id));
    assert.equal(getAuthenticatedUserFromAccessToken(session.tokens.accessToken, repo.findUserById), null);
    assert.ok(await auth.login("reader", "a password"));
  } finally { db.close(); }
});

test("forgot-password follows the request's language in the background email", async () => {
  const { db, auth, security, emails } = setup();
  const app = Fastify();
  try {
    await auth.signup("reader@example.com", "reader", "old password");
    await app.register(buildAuthRoutes(auth, () => "", security));
    const res = await app.inject({ method: "POST", url: "/auth/forgot-password", headers: { "accept-language": "pt-PT,en;q=0.5" }, payload: { email: "reader@example.com" } });
    assert.equal(res.statusCode, 202);
    assert.match(res.json().message, /^Se existir uma conta/);
    await app.close();
    assert.equal(emails.length, 1);
    assert.equal(emails[0]!.subject, "Redefine a tua palavra-passe do Atmyshelf");
    assert.match(emails[0]!.text, /^Escolhe uma nova palavra-passe/);
    assert.match(emails[0]!.text, /Esta ligação expira em 30 minutos/);
    assert.match(emails[0]!.html!, /<html lang="pt-PT">/);
    assert.match(emails[0]!.html!, /Ou cola esta ligação no teu navegador:/);
    assert.ok(!emails[0]!.html!.includes("Or paste this link"));
  } finally { await app.close(); db.close(); }
});

test("an English request still gets the English email", async () => {
  const { db, auth, security, emails } = setup();
  const app = Fastify();
  try {
    await auth.signup("reader@example.com", "reader", "old password");
    await app.register(buildAuthRoutes(auth, () => "", security));
    await app.inject({ method: "POST", url: "/auth/forgot-password", payload: { email: "reader@example.com" } });
    await app.close();
    assert.equal(emails[0]!.subject, "Reset your Atmyshelf password");
    assert.match(emails[0]!.html!, /<html lang="en">/);
    assert.match(emails[0]!.html!, /Or paste this link into your browser:/);
  } finally { await app.close(); db.close(); }
});

test("each account email is rendered in Portuguese", async () => {
  const { db, auth, security, emails, token } = setup();
  try {
    const session = await auth.signup("reader@example.com", "reader", "old password");
    await security.requestVerification(session.user.id, undefined, undefined, "pt-PT");
    await security.forgotPassword("reader@example.com", "pt-PT");
    await security.resetPassword(token(), "new password", "pt-PT");
    await security.changePassword(session.user.id, "new password", "newer password", "pt-PT");
    const google = await auth.loginWithGoogle({ googleId: "google1", email: "google@example.com" });
    await security.forgotPassword(google.user.email, "pt-PT");
    await security.deleteAccount(session.user.id, "newer password", undefined, "pt-PT");
    assert.deepEqual(emails.map((mail) => mail.subject), [
      "Confirma o teu email no Atmyshelf",
      "Redefine a tua palavra-passe do Atmyshelf",
      "A tua palavra-passe do Atmyshelf foi alterada",
      "A tua palavra-passe do Atmyshelf foi alterada",
      "Inicia sessão no Atmyshelf",
      "A tua conta Atmyshelf foi eliminada"
    ]);
    assert.deepEqual(emails.map((mail) => mail.text.split("\n")[0]), [
      "Confirma o teu endereço de email",
      "Escolhe uma nova palavra-passe",
      "A tua palavra-passe foi redefinida",
      "A tua palavra-passe foi alterada",
      "Utiliza o Google para iniciar sessão",
      "A tua conta foi eliminada"
    ]);
    for (const mail of emails) assert.match(mail.html!, /<html lang="pt-PT">/);
  } finally { db.close(); }
});

test("auth errors follow the request's language and English is unchanged", async () => {
  const { db, auth, security } = setup();
  const app = Fastify();
  try {
    await auth.signup("reader@example.com", "reader", "old password");
    await app.register(buildAuthRoutes(auth, () => "", security));
    const pt = { "accept-language": "pt-PT" };
    const wrong = { identifier: "reader", password: "wrong password" };
    const login = await app.inject({ method: "POST", url: "/auth/login", payload: wrong });
    assert.deepEqual(login.json(), { error: "Invalid email or password." });
    const loginPt = await app.inject({ method: "POST", url: "/auth/login", headers: pt, payload: wrong });
    assert.equal(loginPt.statusCode, 401);
    assert.deepEqual(loginPt.json(), { error: "Email ou palavra-passe inválidos." });
    const short = { email: "other@example.com", username: "other", password: "short" };
    assert.equal((await app.inject({ method: "POST", url: "/auth/signup", payload: short })).json().error, "Password must be at least 8 characters.");
    assert.equal((await app.inject({ method: "POST", url: "/auth/signup", headers: pt, payload: short })).json().error, "A palavra-passe deve ter pelo menos 8 caracteres.");
    const badEmail = { email: "not-an-email", username: "other", password: "long enough" };
    assert.equal((await app.inject({ method: "POST", url: "/auth/signup", payload: badEmail })).json().error, "Invalid email");
    assert.equal((await app.inject({ method: "POST", url: "/auth/signup", headers: pt, payload: badEmail })).json().error, "Email inválido.");
    const taken = { email: "other@example.com", username: "reader", password: "long enough" };
    assert.equal((await app.inject({ method: "POST", url: "/auth/signup", headers: pt, payload: taken })).json().error, "O nome de utilizador \"reader\" já está a ser utilizado.");
    const expired = { token: "a".repeat(64), password: "new password" };
    const reset = await app.inject({ method: "POST", url: "/auth/reset-password", payload: expired });
    assert.equal(reset.json().error, "This link has expired or was already used. Request a new one.");
    const resetPt = await app.inject({ method: "POST", url: "/auth/reset-password", headers: pt, payload: expired });
    assert.equal(resetPt.statusCode, 400);
    assert.equal(resetPt.json().error, "Esta ligação expirou ou já foi utilizada. Pede uma nova.");
  } finally { await app.close(); db.close(); }
});

test("google link to an unverified password account clears the password and revokes old sessions", async () => {
  const { db, repo, auth, revoked } = setup();
  try {
    const session = await auth.signup("v@example.com", "victim", "a password");
    const linked = await auth.loginWithGoogle({ googleId: "g1", email: "v@example.com" });
    await assert.rejects(auth.login("v@example.com", "a password"), InvalidCredentialsError);
    assert.equal(getAuthenticatedUserFromAccessToken(linked.tokens.accessToken, repo.findUserById)?.id, session.user.id);
    await assert.rejects(auth.refresh(session.tokens.refreshToken));
    await assert.rejects(auth.refresh(session.tokens.refreshToken));
    assert.equal(getAuthenticatedUserFromAccessToken(linked.tokens.accessToken, repo.findUserById)?.id, session.user.id);
    await auth.refresh(linked.tokens.refreshToken);
    assert.equal(getAuthenticatedUserFromAccessToken(session.tokens.accessToken, repo.findUserById), null);
    assert.equal(repo.findUserById(session.user.id)?.google_id, "g1");
    assert.deepEqual(revoked, [session.user.id]);
  } finally { db.close(); }
});

test("a failed share revoke leaves the account unlinked so the next Google login retries it", async () => {
  const { db, repo, auth, revoked, failRevokeOnce } = setup();
  try {
    const session = await auth.signup("v@example.com", "victim", "a password");
    failRevokeOnce();
    await assert.rejects(auth.loginWithGoogle({ googleId: "g1", email: "v@example.com" }), /revoke failed/);
    assert.equal(repo.findUserById(session.user.id)?.google_id, null);
    await auth.loginWithGoogle({ googleId: "g1", email: "v@example.com" });
    assert.deepEqual(revoked, [session.user.id]);
    assert.equal(repo.findUserById(session.user.id)?.google_id, "g1");
  } finally { db.close(); }
});

test("account deletion stops when a Google link clears the password during the check", async () => {
  const { db, repo, auth, security, erased } = setup();
  try {
    const session = await auth.signup("v@example.com", "victim", "a password");
    const deletion = security.deleteAccount(session.user.id, "a password", undefined, "en");
    await auth.loginWithGoogle({ googleId: "g1", email: "v@example.com" });
    await assert.rejects(deletion, { status: 403 });
    assert.ok(repo.findUserById(session.user.id));
    assert.deepEqual(erased, []);
  } finally { db.close(); }
});

test("already-linked account keeps password", async () => {
  const { db, repo, auth, revoked } = setup();
  try {
    const session = await auth.signup("v@example.com", "victim", "a password");
    repo.linkGoogleId(session.user.id, "g1");
    await auth.loginWithGoogle({ googleId: "g1", email: "v@example.com" });
    await auth.login("v@example.com", "a password");
    assert.deepEqual(revoked, []);
  } finally { db.close(); }
});

test("verified password account keeps password on first Google link", async () => {
  const { db, repo, auth, revoked } = setup();
  try {
    const session = await auth.signup("v@example.com", "victim", "a password");
    repo.markEmailVerified(session.user.id);
    await auth.loginWithGoogle({ googleId: "g1", email: "v@example.com" });
    await auth.login("v@example.com", "a password");
    assert.equal(repo.findUserById(session.user.id)?.google_id, "g1");
    assert.deepEqual(revoked, []);
  } finally { db.close(); }
});

test("logout-everywhere invalidates live access tokens", async () => {
  const { db, repo, auth } = setup();
  try {
    const session = await auth.signup("reader@example.com", "reader", "a password");
    auth.logoutEverywhere(session.user.id);
    assert.equal(getAuthenticatedUserFromAccessToken(session.tokens.accessToken, repo.findUserById), null);
  } finally { db.close(); }
});

test("refresh replay invalidates live access tokens", async () => {
  const { db, repo, auth } = setup();
  try {
    const session = await auth.signup("reader@example.com", "reader", "a password");
    const live = await auth.login("reader", "a password");
    await auth.refresh(session.tokens.refreshToken);
    db.exec(`UPDATE refresh_tokens SET rotated_at = '2000-01-01T00:00:00.000Z' WHERE token_hash = '${hashRefreshToken(session.tokens.refreshToken)}'`);
    await assert.rejects(auth.refresh(session.tokens.refreshToken));
    assert.equal(getAuthenticatedUserFromAccessToken(live.tokens.accessToken, repo.findUserById), null);
  } finally { db.close(); }
});

test("X-Forwarded-For from a Workers address is not trusted", async () => {
  const app = Fastify({ trustProxy: TRUSTED_PROXIES });
  app.get("/ip", async (request) => request.ip);
  try {
    const response = await app.inject({ url: "/ip", remoteAddress: "2a06:98c0::1", headers: { "x-forwarded-for": "203.0.113.9" } });
    assert.notEqual(response.payload, "203.0.113.9");
  } finally { await app.close(); }
});

test("eleventh failed login for one account in 15 minutes returns 429 across IPs", async () => {
  const { db, auth } = setup();
  const app = Fastify({ trustProxy: TRUSTED_PROXIES });
  try {
    await auth.signup("limited@example.com", "limited", "a password");
    await app.register(buildAuthRoutes(auth, () => ""));
    const login = (identifier: string, password: string, ip: number) =>
      app.inject({ method: "POST", url: "/auth/login", payload: { identifier, password }, remoteAddress: "100.64.0.9", headers: { "x-forwarded-for": `203.0.113.${ip}` } });
    for (let attempt = 0; attempt < 10; attempt++) {
      assert.equal((await login(attempt % 2 ? "limited@example.com" : "limited", "wrong password", attempt + 1)).statusCode, 401);
    }
    assert.equal((await login("limited", "a password", 99)).statusCode, 429);
    assert.equal((await login("limited@example.com", "a password", 98)).statusCode, 429);
  } finally { await app.close(); db.close(); }
});

test("a successful login resets the failure count", async () => {
  const { db, auth } = setup();
  try {
    await auth.signup("resets@example.com", "resets", "a password");
    for (let round = 0; round < 3; round++) {
      for (let attempt = 0; attempt < 9; attempt++) await assert.rejects(auth.login("resets", "wrong password"));
      await auth.login("resets@example.com", "a password");
    }
  } finally { db.close(); }
});

test("a password reset or change clears the failure count", async () => {
  const { db, auth, security, token } = setup();
  try {
    await auth.signup("locked@example.com", "locked", "a password");
    const lockOut = async () => {
      for (let attempt = 0; attempt < 10; attempt++) await assert.rejects(auth.login("locked", "wrong password"), InvalidCredentialsError);
    };
    await lockOut();
    await security.forgotPassword("locked@example.com", "en");
    await security.resetPassword(token(), "reset password", "en");
    const reset = await auth.login("locked", "reset password");
    await lockOut();
    await security.changePassword(reset.user.id, "reset password", "changed password", "en");
    await auth.login("locked@example.com", "changed password");
  } finally { db.close(); }
});

test("parallel failed logins for one account cannot exceed the limit", async () => {
  const { db, auth } = setup();
  try {
    await auth.signup("parallel@example.com", "parallel", "a password");
    const results = await Promise.allSettled(Array.from({ length: 20 }, () => auth.login("parallel", "wrong")));
    const reasons = results.map((r) => (r.status === "rejected" ? r.reason : null));
    assert.equal(reasons.filter((r) => r instanceof InvalidCredentialsError).length, 10);
    assert.equal(reasons.filter((r) => r instanceof TooManyLoginAttemptsError).length, 10);
  } finally { db.close(); }
});

test("Google claiming an unverified account invalidates its pending reset link", async () => {
  const { db, auth, security, token } = setup();
  try {
    await auth.signup("victim@example.com", "attacker", "attacker password");
    await security.forgotPassword("victim@example.com", "en");
    const resetToken = token();
    await auth.loginWithGoogle({ googleId: "g-1", email: "victim@example.com" });
    await assert.rejects(security.resetPassword(resetToken, "new password", "en"));
  } finally { db.close(); }
});

test("completing a password reset marks the email verified", async () => {
  const { db, auth, security, token } = setup();
  try {
    const session = await auth.signup("reader@example.com", "reader", "old password");
    assert.equal(security.status(session.user.id).emailVerified, false);
    await security.forgotPassword("reader@example.com", "en");
    await security.resetPassword(token(), "new password", "en");
    assert.equal(security.status(session.user.id).emailVerified, true);
  } finally { db.close(); }
});

test("Google sign-in does not revoke sharing for a new Google account", async () => {
  const { db, auth, revoked } = setup();
  try {
    await auth.loginWithGoogle({ googleId: "g-3", email: "fresh@example.com" });
    await auth.loginWithGoogle({ googleId: "g-3", email: "fresh@example.com" });
    assert.deepEqual(revoked, []);
  } finally { db.close(); }
});
