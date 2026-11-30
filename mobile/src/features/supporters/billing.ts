import { isExpoGo } from "../../core/expoGo";
import { createBilling, type Billing } from "./playBilling";

let loaded: Promise<Billing | null> | null = null;

export function loadBilling(): Promise<Billing | null> {
  if (isExpoGo) return Promise.resolve(null);
  loaded ??= import("expo-iap").then(createBilling).catch((error: unknown) => {
    loaded = null;
    throw error;
  });
  return loaded;
}
