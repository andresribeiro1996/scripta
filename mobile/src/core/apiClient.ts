import { t } from "../i18n";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly field?: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

export function isPermanentError(error: unknown): boolean {
  return error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;
}

interface RequestInit {
  method?: string;
  body?: unknown;
  auth?: boolean;
  signal?: AbortSignal;
}

export interface ApiClient {
  request<T>(path: string, init?: RequestInit): Promise<T>;
}

interface TokenStore {
  getRefreshToken(): Promise<string | null>;
  setRefreshToken(token: string): Promise<void>;
  clearRefreshToken(): Promise<void>;
}

interface RawResponse<T> {
  status: number;
  body: T;
  accessTokenUsed: string | null;
}

export function createApiClient(
  baseUrl: string,
  tokenStore: TokenStore,
  getAccessToken: () => string | null,
  setAccessToken: (token: string | null) => void,
  fetcher: typeof fetch = fetch,
  locale: () => string = () => "en",
) {
  async function rawRequest<T>(
    path: string,
    init: RequestInit,
  ): Promise<RawResponse<T>> {
    const headers: Record<string, string> = { "Accept-Language": locale() };
    const accessTokenUsed = init.auth ? getAccessToken() : null;
    const multipart = typeof FormData !== "undefined" && init.body instanceof FormData;
    if (init.body !== undefined && !multipart) headers["Content-Type"] = "application/json";
    if (accessTokenUsed) headers.Authorization = `Bearer ${accessTokenUsed}`;
    let res: Response;
    try {
      res = await fetcher(`${baseUrl}${path}`, {
        method: init.method ?? "GET",
        headers,
        body: init.body === undefined ? undefined : multipart ? init.body as FormData : JSON.stringify(init.body),
        signal: init.signal,
      });
    } catch (error) {
      if (error instanceof TypeError) throw new TypeError(t("shell.connectFailed"), { cause: error });
      throw error;
    }
    const text = await res.text();
    let body: unknown = {};
    try {
      if (text) body = JSON.parse(text);
    } catch {
      throw new ApiError(res.status, res.ok ? t("errors.invalidResponse") : t("errors.requestFailed", { status: res.status }));
    }
    return { status: res.status, body: body as T, accessTokenUsed };
  }

  let refreshPromise: Promise<boolean> | null = null;
  let logoutPromise: Promise<void> | null = null;
  let onSessionExpired: () => void = () => {};

  function refreshAccessToken(): Promise<boolean> {
    if (logoutPromise) return Promise.resolve(false);
    if (!refreshPromise) {
      refreshPromise = (async () => {
        const refreshToken = await tokenStore.getRefreshToken();
        if (!refreshToken || logoutPromise) return false;
        try {
          const { status, body } = await rawRequest<{ accessToken: string; refreshToken: string }>("/auth/refresh", {
            method: "POST",
            body: { refreshToken },
          });
          if (status !== 200) {
            if (status === 401 || status === 403) await tokenStore.clearRefreshToken();
            setAccessToken(null);
            if (status === 401 || status === 403) onSessionExpired();
            return false;
          }
          setAccessToken(body.accessToken);
          await tokenStore.setRefreshToken(body.refreshToken);
          return true;
        } catch {
          return false;
        }
      })().finally(() => {
        refreshPromise = null;
      });
    }
    return refreshPromise;
  }

  function logout(): Promise<void> {
    if (!logoutPromise) {
      logoutPromise = (async () => {
        await refreshPromise;
        const refreshToken = await tokenStore.getRefreshToken();
        if (refreshToken) {
          await rawRequest("/auth/logout", { method: "POST", body: { refreshToken } }).catch(() => {});
        }
        await tokenStore.clearRefreshToken();
        setAccessToken(null);
      })().finally(() => {
        logoutPromise = null;
      });
    }
    return logoutPromise;
  }

  function setSessionExpiredHandler(handler: () => void): () => void {
    onSessionExpired = handler;
    return () => {
      if (onSessionExpired === handler) onSessionExpired = () => {};
    };
  }

  async function recoverAccessToken(rejectedToken: string | null): Promise<string | null> {
    const currentToken = getAccessToken();
    const recovered = Boolean(currentToken && currentToken !== rejectedToken) || (await refreshAccessToken());
    return recovered ? getAccessToken() : null;
  }

  const apiClient: ApiClient = {
    async request<T>(path: string, init: RequestInit = {}) {
      // No access token is not the same as no session. It is also the shape
      // left by a cold start whose refresh lost the network — the refresh
      // token is still good, so try it before declaring the user signed out.
      // Without this, one failed refresh made every authed request fail with
      // "Not signed in" for the rest of the app's life.
      if (init.auth && !getAccessToken() && !(await refreshAccessToken())) {
        throw new ApiError(401, t("errors.notSignedIn"));
      }

      let response = await rawRequest<T & { error?: string; field?: string; code?: string }>(path, init);
      if (response.status === 401 && init.auth) {
        if (await recoverAccessToken(response.accessTokenUsed)) response = await rawRequest<T & { error?: string; field?: string; code?: string }>(path, init);
      }

      if (response.status < 200 || response.status >= 300) {
        throw new ApiError(response.status, response.body.error ?? t("errors.requestFailed", { status: response.status }), response.body.field, response.body.code);
      }
      return response.body as T;
    },
  };

  return { apiClient, refreshAccessToken, recoverAccessToken, logout, setSessionExpiredHandler };
}
