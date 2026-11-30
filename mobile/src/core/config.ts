export function parseApiUrl(raw: string | undefined, dev: boolean): string {
  if (!raw) throw new Error("EXPO_PUBLIC_API_URL is not set — point it at the backend origin (e.g. http://192.168.1.160:3000)");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`EXPO_PUBLIC_API_URL is not a valid http(s) URL: ${raw}`);
  }
  if (url.protocol === "http:" && !dev) throw new Error(`EXPO_PUBLIC_API_URL must be https outside dev: ${raw}`);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`EXPO_PUBLIC_API_URL is not a valid http(s) URL: ${raw}`);
  return raw.replace(/\/+$/, "");
}

export const API_URL = parseApiUrl(process.env.EXPO_PUBLIC_API_URL, typeof __DEV__ === "undefined" || __DEV__);
