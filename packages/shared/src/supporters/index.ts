import { intlLocale, type Locale } from "../i18n/locale.js";

export * from "./api.js";

export const SUPPORT_AMOUNTS = [200, 500, 1000, 2000, 5000] as const;
export type SupportAmount = (typeof SUPPORT_AMOUNTS)[number];
export const DEFAULT_SUPPORT_AMOUNT: SupportAmount = 500;
export const SUPPORT_CURRENCY = "eur";

export const PLAY_PRODUCTS: Record<SupportAmount, string> = { 200: "support_eur_2", 500: "support_eur_5", 1000: "support_eur_10", 2000: "support_eur_20", 5000: "support_eur_50" };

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
  const path = "M4 9h12v7a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zM16 10h1.5a3 3 0 0 1 0 6H16v-2h1.5a1 1 0 0 0 0-2H16zM7 3.5a1 1 0 0 1 2 0v3a1 1 0 0 1-2 0zM11 2.5a1 1 0 0 1 2 0v4a1 1 0 0 1-2 0z";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}"><path fill="${color}" fill-rule="evenodd" d="${path}"/></svg>`;
}
