import { PLAY_PRODUCTS, SUPPORT_AMOUNTS, type SupportAmount } from "@scripta/shared/supporters";
import { ApiError } from "../../core/apiClient";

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
  return error instanceof TypeError || (error instanceof ApiError && error.status === 502);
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
