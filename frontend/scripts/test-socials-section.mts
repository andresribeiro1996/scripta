import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

registerHooks({ load: (url, context, next) => (url.endsWith(".css") ? { format: "module", source: "", shortCircuit: true } : next(url, context)) });

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

Object.defineProperty(globalThis, "localStorage", { value: new MemoryStorage(), configurable: true });
Object.defineProperty(globalThis, "sessionStorage", { value: new MemoryStorage(), configurable: true });
Object.defineProperty(globalThis, "matchMedia", { value: () => ({ matches: false }), configurable: true });

const { AuthProvider } = await import("../src/auth/AuthContext.tsx");
const { ConfirmProvider } = await import("../src/components/ConfirmDialog.tsx");
const { SocialsSection } = await import("../src/components/SocialsSection.tsx");
const { ToastProvider } = await import("../src/components/Toaster.tsx");

const row = (provider: string, extra: object = {}) => ({ provider, enabled: true, connected: false, handle: null, connectedAt: null, needsReconnect: false, ...extra });

const rendered = (socials: object[]) => {
  const client = new QueryClient({ defaultOptions: { queries: { retryOnMount: false } } });
  try {
    client.setQueryData(["socials"], socials);
    return renderToString(createElement(QueryClientProvider, { client }, createElement(ToastProvider, null, createElement(ConfirmProvider, null, createElement(AuthProvider, null, createElement(MemoryRouter, null, createElement(SocialsSection)))))));
  } finally {
    client.clear();
  }
};

test("Instagram and TikTok rows say they post images; X says text and links", () => {
  const html = rendered([row("x"), row("instagram"), row("tiktok")]);
  assert.equal(html.match(/Post the images you share from Atmyshelf\./g)?.length, 2);
  assert.equal(html.match(/Post text and links you share from Atmyshelf\./g)?.length, 1);
  assert.doesNotMatch(html, /Post and read on your behalf/);
});

test("a connection needing reconnect shows \"Reconnect to keep posting.\"", () => {
  const html = rendered([row("instagram", { connected: true, handle: "@ana", needsReconnect: true })]);
  assert.match(html, /Reconnect to keep posting\./);
  assert.doesNotMatch(html, /Connected as @ana/);
});
