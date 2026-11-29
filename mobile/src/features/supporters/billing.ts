import { amountForPlayProduct, PLAY_PRODUCTS } from "@scripta/shared/supporters";
import { isExpoGo } from "../../core/expoGo";
import type { PlayProduct } from "./supportModel";

export interface PlayPurchase {
  productId: string;
  purchaseToken: string;
}

export interface Billing {
  products(): Promise<PlayProduct[]>;
  buy(productId: string, accountId: string): Promise<PlayPurchase | null>;
  unfinished(accountId: string): Promise<PlayPurchase[]>;
}

const PRODUCT_IDS = Object.values(PLAY_PRODUCTS);

async function createBilling(): Promise<Billing> {
  const iap = await import("expo-iap");
  let connected: Promise<unknown> | null = null;
  const connect = () => (connected ??= iap.initConnection().catch((error: unknown) => {
    connected = null;
    throw error;
  }));
  return {
    async products() {
      await connect();
      const products = await iap.fetchProducts({ skus: PRODUCT_IDS, type: "in-app" });
      return (products ?? []).map((product) => ({ productId: product.id, localizedPrice: product.displayPrice }));
    },
    async buy(productId, accountId) {
      await connect();
      try {
        const result = await iap.requestPurchase({ request: { google: { skus: [productId], obfuscatedAccountId: accountId } }, type: "in-app" });
        const purchases = Array.isArray(result) ? result : result ? [result] : [];
        for (const purchase of purchases) {
          if (purchase.productId === productId && purchase.purchaseToken) return { productId, purchaseToken: purchase.purchaseToken };
        }
        return null;
      } catch (error) {
        if (iap.isUserCancelledError(error)) return null;
        throw error;
      }
    },
    async unfinished(accountId) {
      await connect();
      const purchases = await iap.getAvailablePurchases();
      return purchases.flatMap((purchase) =>
        purchase.purchaseState === "purchased" && "obfuscatedAccountIdAndroid" in purchase && purchase.obfuscatedAccountIdAndroid === accountId && amountForPlayProduct(purchase.productId) !== null && purchase.purchaseToken
          ? [{ productId: purchase.productId, purchaseToken: purchase.purchaseToken }]
          : [],
      );
    },
  };
}

let loaded: Promise<Billing | null> | null = null;

export function loadBilling(): Promise<Billing | null> {
  if (isExpoGo) return Promise.resolve(null);
  loaded ??= createBilling().catch((error: unknown) => {
    loaded = null;
    throw error;
  });
  return loaded;
}
