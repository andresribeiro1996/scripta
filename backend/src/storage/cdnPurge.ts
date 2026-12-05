import { env } from "../config/env.js";

const MAX_FILES_PER_REQUEST = 30;

export function createCdnPurge(fetchImpl: typeof fetch = fetch): (urls: string[]) => Promise<boolean> {
  return async (urls) => {
    if (!env.CLOUDFLARE_ZONE_ID || !env.CLOUDFLARE_PURGE_TOKEN || urls.length === 0) return false;
    for (let i = 0; i < urls.length; i += MAX_FILES_PER_REQUEST) {
      const response = await fetchImpl(`https://api.cloudflare.com/client/v4/zones/${env.CLOUDFLARE_ZONE_ID}/purge_cache`, {
        method: "POST",
        headers: { Authorization: `Bearer ${env.CLOUDFLARE_PURGE_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ files: urls.slice(i, i + MAX_FILES_PER_REQUEST) }),
        signal: AbortSignal.timeout(10_000)
      });
      if (!response.ok) return false;
      const body = (await response.json()) as { success?: boolean };
      if (body.success !== true) return false;
    }
    return true;
  };
}
