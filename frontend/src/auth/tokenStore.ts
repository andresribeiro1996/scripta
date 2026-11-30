// The session lives outside React (plain module state + localStorage), so
// that api/client.ts — which isn't a component and can't use hooks — can
// read the current access token and write a refreshed one back, without
// needing the whole React tree threaded through it. AuthContext.tsx wraps
// this with useSyncExternalStore purely so components re-render when it
// changes; this file is the actual source of truth.

export interface Session {
  // `username` is null for a Google-signed-in account that hasn't chosen
  // one yet — App.tsx routes a session in that state to /choose-username
  // before letting it any further in. `avatarId` is null until a profile
  // picture is uploaded (the avatar step is skippable).
  user: { id: string; email: string; username: string | null; avatarId: string | null };
  accessToken: string;
  refreshToken: string;
}

const STORAGE_KEY = "kobo_session";

let persistent = false;

function loadFromStorage(): Session | null {
  try {
    const temporary = sessionStorage.getItem(STORAGE_KEY);
    const saved = temporary ?? localStorage.getItem(STORAGE_KEY);
    persistent = !temporary && Boolean(saved);
    if (!saved) return null;
    const value = JSON.parse(saved) as Session;
    return value?.user?.id && typeof value.accessToken === "string" && typeof value.refreshToken === "string" ? value : null;
  } catch {
    return null;
  }
}

let session: Session | null = loadFromStorage();
const listeners = new Set<() => void>();

const ACCOUNT_SCOPED_SW_CACHES = ["api-library", "media-covers"];

async function clearAccountScopedCaches(): Promise<void> {
  if (typeof caches === "undefined") return;
  try {
    await Promise.all(ACCOUNT_SCOPED_SW_CACHES.map((name) => caches.delete(name)));
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "SecurityError")) throw error;
  }
}

if (!session) void clearAccountScopedCaches();

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    session = loadFromStorage();
    listeners.forEach((listener) => listener());
  });
}

export function getSession(): Session | null {
  return session;
}

export async function setSession(next: Session | null, remember = persistent): Promise<void> {
  const changedAccount = (session?.user.id ?? null) !== (next?.user.id ?? null);
  const target = remember ? localStorage : sessionStorage;
  const other = remember ? sessionStorage : localStorage;
  if (next) {
    target.setItem(STORAGE_KEY, JSON.stringify(next));
    other.removeItem(STORAGE_KEY);
  } else {
    localStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem(STORAGE_KEY);
  }
  persistent = remember;
  session = next;
  try {
    if (changedAccount) await clearAccountScopedCaches();
  } finally {
    listeners.forEach((listener) => listener());
  }
}

export function subscribeToSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
