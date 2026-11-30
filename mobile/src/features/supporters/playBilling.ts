import { amountForPlayProduct, PLAY_PRODUCTS } from "@scripta/shared/supporters";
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

export type Iap = Pick<
  typeof import("expo-iap"),
  "initConnection" | "fetchProducts" | "purchaseUpdatedListener" | "purchaseErrorListener" | "isUserCancelledError" | "requestPurchase" | "getAvailablePurchases"
>;

const PRODUCT_IDS = Object.values(PLAY_PRODUCTS);

export function createBilling(iap: Iap): Billing {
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
      return new Promise<PlayPurchase | null>((resolve, reject) => {
        const subscriptions: Array<{ remove(): void }> = [];
        const settle = (finish: () => void) => {
          subscriptions.forEach((subscription) => subscription.remove());
          finish();
        };
        const accept = (purchase: { productId: string; purchaseToken?: string | null; purchaseState: string }) => {
          if (purchase.productId !== productId) return false;
          settle(() => resolve(purchase.purchaseState === "purchased" && purchase.purchaseToken ? { productId, purchaseToken: purchase.purchaseToken } : null));
          return true;
        };
        subscriptions.push(
          iap.purchaseUpdatedListener((purchase) => void accept(purchase)),
          iap.purchaseErrorListener((error) => settle(() => (iap.isUserCancelledError(error) ? resolve(null) : reject(error)))),
        );
        iap.requestPurchase({ request: { google: { skus: [productId], obfuscatedAccountId: accountId } }, type: "in-app" }).then(
          (result) => {
            for (const purchase of Array.isArray(result) ? result : result ? [result] : []) if (accept(purchase)) return;
          },
          (error: unknown) => settle(() => (iap.isUserCancelledError(error) ? resolve(null) : reject(error))),
        );
      });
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
