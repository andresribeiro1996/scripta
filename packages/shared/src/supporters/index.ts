import { intlLocale, type Locale } from "../i18n/locale.js";

export * from "./api.js";

export const SUPPORT_AMOUNTS = [300, 500, 1000] as const;
export type SupportAmount = (typeof SUPPORT_AMOUNTS)[number];
export const DEFAULT_SUPPORT_AMOUNT: SupportAmount = 500;
export const SUPPORT_CURRENCY = "eur";

export const PLAY_PRODUCTS: Record<SupportAmount, string> = { 300: "support_eur_3", 500: "support_eur_5", 1000: "support_eur_10" };

export interface SupporterStatus {
  supporterUntil: string | null;
  stripe: boolean;
  play: boolean;
}

export function amountForPlayProduct(productId: string): SupportAmount | null {
  return SUPPORT_AMOUNTS.find((amount) => PLAY_PRODUCTS[amount] === productId) ?? null;
}

export function formatEuros(cents: SupportAmount, locale: Locale): string {
  return new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency: SUPPORT_CURRENCY.toUpperCase(), minimumFractionDigits: 0 }).format(cents / 100);
}

export function supporterGlyphSvg(color: string, size: number): string {
  const path = "M6 2h12a1 1 0 0 1 1 1v19l-7-4-7 4V3a1 1 0 0 1 1-1zM12 12.5l-3.2-3.1a1.9 1.9 0 0 1 3.2-2 1.9 1.9 0 0 1 3.2 2z";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}"><path fill="${color}" fill-rule="evenodd" d="${path}"/></svg>`;
}
