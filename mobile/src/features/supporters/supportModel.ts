import { PLAY_PRODUCTS, SUPPORT_AMOUNTS, type SupportAmount } from "@scripta/shared/supporters";
import { ApiError, isPermanentError } from "../../core/apiClient";

export interface PlayProduct {
  productId: string;
  localizedPrice: string;
}

export function supportButtons(products: PlayProduct[]): Array<{ amount: SupportAmount; productId: string; label: string }> {
  return SUPPORT_AMOUNTS.flatMap((amount) => {
    const product = products.find((candidate) => candidate.productId === PLAY_PRODUCTS[amount]);
    return product ? [{ amount, productId: product.productId, label: product.localizedPrice }] : [];
  });
}

export function shouldRetry(error: unknown): boolean {
  return error instanceof TypeError || (error instanceof ApiError && !isPermanentError(error));
}

export async function submitUnfinished<T>(purchases: T[], submit: (purchase: T) => Promise<unknown>, cancelled: () => boolean): Promise<void> {
  let final: { error: unknown } | null = null;
  for (const purchase of purchases) {
    if (cancelled()) return;
    try {
      await submit(purchase);
    } catch (error) {
      if (!shouldRetry(error)) final ??= { error };
    }
  }
  if (final) throw final.error;
}

const RECHECK_INTERVAL_MS = 3000;
const RECHECKS = 10;

export async function recheckUntilRecorded(
  submit: () => Promise<unknown>,
  cancelled: () => boolean,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<boolean> {
  for (let attempt = 0; attempt < RECHECKS; attempt++) {
    await wait(RECHECK_INTERVAL_MS);
    if (cancelled()) return false;
    try {
      await submit();
      return true;
    } catch (error) {
      if (!shouldRetry(error)) throw error;
    }
  }
  return false;
}
