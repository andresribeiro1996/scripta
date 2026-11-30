const APP_LINK_RETURNS = new Set(["/oauth-redirect", "/socials-redirect"]);

export function redirectNativeIntent(path: string, initial: boolean): string | null {
  try {
    if (!APP_LINK_RETURNS.has(new URL(path, "scripta://app").pathname)) return path;
  } catch (error) {
    if (error instanceof TypeError) return path;
    throw error;
  }
  return initial ? "/" : null;
}
