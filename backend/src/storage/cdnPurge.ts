import { env } from "../config/env.js";

export function createCdnPurge(fetchImpl: typeof fetch = fetch): (urls: string[]) => Promise<boolean> {
  return async (urls) => {
    if (!env.CLOUDFLARE_ZONE_ID || !env.CLOUDFLARE_PURGE_TOKEN || urls.length === 0) return false;
    const response = await fetchImpl(`https://api.cloudflare.com/client/v4/zones/${env.CLOUDFLARE_ZONE_ID}/purge_cache`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.CLOUDFLARE_PURGE_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ files: urls })
    });
    if (!response.ok) return false;
    const body = (await response.json()) as { success?: boolean };
    return body.success === true;
  };
}
