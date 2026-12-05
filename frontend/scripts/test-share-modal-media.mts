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
const { ShareModal } = await import("../src/components/ShareModal.tsx");
const { TikTokComposeFields } = await import("../src/components/TikTokComposeFields.tsx");
const { ToastProvider } = await import("../src/components/Toaster.tsx");

const row = (provider: string) => ({ provider, enabled: true, connected: true, handle: "@ana", connectedAt: null, needsReconnect: false });

const providers = (node: ReturnType<typeof createElement>, client = new QueryClient({ defaultOptions: { queries: { retryOnMount: false } } })) => {
  try {
    client.setQueryData(["socials"], [row("x"), row("threads"), row("instagram"), row("tiktok")]);
    return renderToString(createElement(QueryClientProvider, { client }, createElement(ToastProvider, null, createElement(ConfirmProvider, null, createElement(AuthProvider, null, createElement(MemoryRouter, null, node))))));
  } finally {
    client.clear();
  }
};

const modal = (socialImageUrl?: string | null) => providers(createElement(ShareModal, {
  title: "Reader card",
  shareToken: "tok",
  shareUrl: "https://atmyshelf.test/c/tok",
  defaultCaption: "Reader card",
  socialImageUrl,
  onShare: async () => ({ shareToken: "tok", shareUrl: "u" }),
  onUnshare: async () => undefined,
  onClose: () => undefined
}));

const info = { nickname: "ana", avatarUrl: "", privacyLevelOptions: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"], commentDisabled: false, duetDisabled: false, stitchDisabled: false, maxVideoPostDurationSec: 60 };

test("ShareModal shows Instagram and TikTok only when socialImageUrl is given", () => {
  const without = modal();
  assert.match(without, /Threads/);
  assert.doesNotMatch(without, /Instagram/);
  assert.doesNotMatch(without, /TikTok/);
  const withImage = modal("https://api.test/image.jpg");
  assert.match(withImage, /Instagram/);
  assert.match(withImage, /TikTok/);
});

test("TikTok Post is disabled until a privacy level is chosen", () => {
  const html = providers(createElement(TikTokComposeFields, { info, mediaId: "m", previewUrls: ["https://x/p.jpg", "https://x/q.jpg"], title: "Reader card", link: "https://atmyshelf.test/c/tok", onCancel: () => undefined }));
  assert.match(html, /Posting as ana/);
  assert.equal(html.match(/<img[^>]*https:\/\/x\/[pq]\.jpg/g)?.length, 2);
  assert.match(html, /<button[^>]*disabled=""[^>]*>Post<\/button>/);
  assert.doesNotMatch(html, /checked=""/);
});
