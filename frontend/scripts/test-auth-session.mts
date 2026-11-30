import assert from "node:assert/strict";
import { test } from "node:test";
import { authFieldErrors, safeAuthReturnTo } from "@scripta/shared";

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removed: string[] = [];
  removeItem(key: string) { this.removed.push(key); this.values.delete(key); }
  clear() { this.values.clear(); }
}

const local = new MemoryStorage();
const temporary = new MemoryStorage();
Object.defineProperty(globalThis, "localStorage", { value: local, configurable: true });
Object.defineProperty(globalThis, "sessionStorage", { value: temporary, configurable: true });
const storageListeners: Array<(event: { key: string | null }) => void> = [];
Object.defineProperty(globalThis, "window", {
  value: { addEventListener: (type: string, listener: (event: { key: string | null }) => void) => { if (type === "storage") storageListeners.push(listener); } },
  configurable: true
});
const deleted: string[] = [];
let deleteGate: Promise<void> = Promise.resolve();
Object.defineProperty(globalThis, "caches", {
  value: { delete: async (name: string) => { deleted.push(name); await deleteGate; return true; } },
  configurable: true
});
const fireStorage = (key: string | null) => storageListeners.forEach((listener) => listener({ key }));
const legacy = { user: { id: "reader", email: "reader@example.com", username: "reader", avatarId: null }, accessToken: "access", refreshToken: "refresh" };
local.setItem("kobo_session", JSON.stringify(legacy));
const store = await import("../src/auth/tokenStore.ts");

test("existing sessions survive migration; remember preference survives refresh and profile changes", () => {
  assert.deepEqual(store.getSession(), legacy);
  store.setSession({ ...legacy, accessToken: "rotated" });
  assert.ok(local.getItem("kobo_session"));
  assert.equal(temporary.getItem("kobo_session"), null);
  store.setSession(legacy, false);
  assert.equal(local.getItem("kobo_session"), null);
  assert.ok(temporary.getItem("kobo_session"));
  store.setSession({ ...legacy, accessToken: "new-token", user: { ...legacy.user, username: "updated" } });
  assert.equal(local.getItem("kobo_session"), null);
  assert.equal(JSON.parse(temporary.getItem("kobo_session")!).user.username, "updated");
  store.setSession(legacy, true);
  assert.equal(temporary.getItem("kobo_session"), null);
  store.setSession(null);
  assert.equal(local.getItem("kobo_session"), null);
  assert.equal(temporary.getItem("kobo_session"), null);
  assert.equal(store.getSession(), null);
});

test("validation supports username login and passphrases without trimming passwords", () => {
  assert.deepEqual(authFieldErrors("login", "reader", "", "x", "en"), {});
  assert.deepEqual(authFieldErrors("signup", " reader@example.com ", "reader", "long passphrase", "en"), {});
  assert.ok(authFieldErrors("signup", "bad", "?", "short", "en").identifier);
  assert.ok(authFieldErrors("signup", "reader@example.com", "?", "short", "en").username);
  assert.ok(authFieldErrors("signup", "reader@example.com", "reader", "x".repeat(129), "en").password);
});

test("destinations preserve queries and hashes but reject external URLs and auth loops", () => {
  assert.equal(safeAuthReturnTo("/dashboard/library?q=book#result", "/dashboard"), "/dashboard/library?q=book#result");
  for (const value of ["//evil.test", "/\\evil.test", "https://evil.test", "/login?returnTo=/login", "/oauth-success", "/\n/evil", null]) {
    assert.equal(safeAuthReturnTo(value, "/dashboard"), "/dashboard");
  }
});

test("web signup and Google destinations survive account-tree remounts", async () => {
  const flow = await import("../src/auth/returnTo.ts");
  flow.startAuthNavigation("/vote/books?edition=2#ballot", false);
  assert.equal(flow.afterSignIn("reader"), "/vote/books?edition=2#ballot");
  assert.equal(flow.afterSignIn(null), "/choose-username");
  flow.startAuthNavigation(flow.getAuthReturnTo(), true);
  assert.equal(flow.afterSignIn("reader"), "/welcome-avatar");
  assert.equal(flow.takeAuthReturnTo(), "/vote/books?edition=2#ballot");
  assert.equal(flow.afterSignIn("reader"), "/dashboard");
});

test("a storage event clearing kobo_session signs this tab out", () => {
  store.setSession(legacy, true);
  let notified = 0;
  const unsubscribe = store.subscribeToSession(() => { notified += 1; });
  local.removeItem("kobo_session");
  fireStorage("kobo_session");
  unsubscribe();
  assert.equal(notified, 1);
  assert.equal(store.getSession(), null);
});

test("a storage event with a new session replaces this tab's session", () => {
  const other = { ...legacy, user: { ...legacy.user, id: "other" } };
  local.setItem("kobo_session", JSON.stringify(other));
  fireStorage("kobo_session");
  assert.deepEqual(store.getSession(), other);
  local.clear();
  fireStorage(null);
  assert.equal(store.getSession(), null);
});

test("setSession awaits cache deletion before notifying", async () => {
  let release!: () => void;
  deleteGate = new Promise<void>((resolve) => { release = resolve; });
  let notified = 0;
  const unsubscribe = store.subscribeToSession(() => { notified += 1; });
  const pending = store.setSession(legacy, true);
  assert.deepEqual(store.getSession(), legacy);
  await Promise.resolve();
  assert.equal(notified, 0);
  release();
  await pending;
  unsubscribe();
  assert.equal(notified, 1);
  deleteGate = Promise.resolve();
  await store.setSession(null);
});

test("a failing cache deletion still notifies listeners and rejects", async () => {
  const failing = { delete: async () => { throw new Error("cache unavailable"); } };
  const original = globalThis.caches;
  Object.defineProperty(globalThis, "caches", { value: failing, configurable: true });
  let notified = 0;
  const unsubscribe = store.subscribeToSession(() => { notified += 1; });
  await assert.rejects(store.setSession(legacy, true), /cache unavailable/);
  unsubscribe();
  Object.defineProperty(globalThis, "caches", { value: original, configurable: true });
  assert.equal(notified, 1);
  assert.deepEqual(store.getSession(), legacy);
  await store.setSession(null);
});

test("a refresh in a remembered tab never empties localStorage", async () => {
  await store.setSession(legacy, true);
  local.removed.length = 0;
  await store.setSession({ ...legacy, accessToken: "rotated-again" });
  assert.deepEqual(local.removed, []);
  assert.equal(JSON.parse(local.getItem("kobo_session")!).accessToken, "rotated-again");
  await store.setSession(null);
});

test("a SecurityError from Cache Storage does not fail setSession", async () => {
  const blocked = { delete: async () => { throw new DOMException("denied", "SecurityError"); } };
  const original = globalThis.caches;
  Object.defineProperty(globalThis, "caches", { value: blocked, configurable: true });
  let notified = 0;
  const unsubscribe = store.subscribeToSession(() => { notified += 1; });
  await store.setSession({ ...legacy, user: { ...legacy.user, id: "private" } }, true);
  unsubscribe();
  Object.defineProperty(globalThis, "caches", { value: original, configurable: true });
  assert.equal(notified, 1);
  await store.setSession(null);
});

test("module load with no stored session clears account caches", async () => {
  local.clear();
  temporary.clear();
  deleted.length = 0;
  await import("../src/auth/tokenStore.ts?empty");
  assert.deepEqual(deleted.sort(), ["api-library", "media-covers"]);
});
