import { JWT } from "google-auth-library";
import { z } from "zod";
import type { SupportersService } from "./service.js";

const SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const BASE = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";
const TIMEOUT_MS = 10_000;
export const VOIDED_LOOKBACK_MS = 29 * 24 * 60 * 60 * 1000;

export class PlayApiError extends Error {
  constructor(readonly status: number, options?: ErrorOptions) {
    super(`Google Play API answered ${status}`, options);
  }
}

export interface PlayPurchase {
  purchaseTimeMillis: string;
  purchaseState: number;
  consumptionState: number;
  obfuscatedExternalAccountId?: string;
}

export interface PlayClient {
  getPurchase(productId: string, token: string): Promise<PlayPurchase>;
  consume(productId: string, token: string): Promise<void>;
  voidedTokens(sinceMs: number): Promise<string[]>;
}

const credentialsSchema = z.object({ client_email: z.string(), private_key: z.string() });

const purchaseSchema = z.object({
  purchaseTimeMillis: z.string(),
  purchaseState: z.number(),
  consumptionState: z.number(),
  obfuscatedExternalAccountId: z.string().optional()
});

const voidedSchema = z.object({
  voidedPurchases: z.array(z.object({ purchaseToken: z.string() })).optional()
});

export function createPlayClient(credentialsJson: string, packageName: string): PlayClient {
  const credentials = credentialsSchema.parse(JSON.parse(credentialsJson));
  const auth = new JWT({ email: credentials.client_email, key: credentials.private_key, scopes: [SCOPE], transporterOptions: { timeout: TIMEOUT_MS, retryConfig: { retry: 0 } } });
  const app = `${BASE}/${encodeURIComponent(packageName)}`;

  async function call(url: string, method: "GET" | "POST"): Promise<unknown> {
    let token: string | null | undefined;
    try {
      ({ token } = await auth.getAccessToken());
    } catch (error) {
      throw new PlayApiError(503, { cause: error });
    }
    const response = await fetch(url, {
      method,
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    if (!response.ok) throw new PlayApiError(response.status);
    const text = await response.text();
    return text === "" ? null : JSON.parse(text);
  }

  const tokenUrl = (productId: string, token: string) =>
    `${app}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}`;

  return {
    async getPurchase(productId, token) {
      return purchaseSchema.parse(await call(tokenUrl(productId, token), "GET"));
    },
    async consume(productId, token) {
      await call(`${tokenUrl(productId, token)}:consume`, "POST");
    },
    async voidedTokens(sinceMs) {
      const body = voidedSchema.parse(await call(`${app}/purchases/voidedpurchases?startTime=${sinceMs}&type=0`, "GET"));
      return (body.voidedPurchases ?? []).map((purchase) => purchase.purchaseToken);
    }
  };
}

export async function revokeVoidedPlayPurchases(
  { play, service }: { play: PlayClient; service: Pick<SupportersService, "revokeGift"> },
  now: number = Date.now()
): Promise<void> {
  for (const token of await play.voidedTokens(now - VOIDED_LOOKBACK_MS)) service.revokeGift("play", token);
}
