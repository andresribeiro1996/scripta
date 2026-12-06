import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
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

const { setLocalePreference } = await import("../src/i18n/index.ts");
const { AuthProvider } = await import("../src/auth/AuthContext.tsx");
const { LibrarySaverContext, createWebLibrarySaver } = await import("../src/hooks/useLibrarySaver.ts");
const { ToastProvider } = await import("../src/components/Toaster.tsx");
const { ConfirmProvider } = await import("../src/components/ConfirmDialog.tsx");
const { SettingsPage } = await import("../src/pages/SettingsPage.tsx");
const { ApiError, apiFetchBlob } = await import("../src/api/client.ts");
const { submitReport, webReportFields } = await import("../src/api/reports.ts");
const { REPORT_COPY } = await import("../src/lib/reportCopy.ts");
const { en } = await import("../src/i18n/messages/en/index.ts");
const { ptPT } = await import("../src/i18n/messages/pt-PT/index.ts");

const renderSettings = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retryOnMount: false, retry: false } } });
  try {
    return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(LibrarySaverContext.Provider, { value: createWebLibrarySaver(client) }, createElement(ToastProvider, null, createElement(ConfirmProvider, null, createElement(AuthProvider, null, createElement(MemoryRouter, null, createElement(SettingsPage))))))));
  } finally {
    client.clear();
  }
};

const withFetch = async <T,>(stub: typeof fetch, run: () => Promise<T>): Promise<T> => {
  const original = globalThis.fetch;
  globalThis.fetch = stub;
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
};

test("webReportFields describes the browser and has no commit under the test runner", () => {
  assert.deepEqual(webReportFields("idea", "It broke", "Mozilla/5.0 X"), {
    message: "It broke",
    kind: "idea",
    platform: "web",
    os: "Mozilla/5.0 X",
    runtimeVersion: null,
    updateId: null,
    webCommit: null
  });
});

test("submitReport sends the field entries and the screenshot as multipart without a Content-Type", async () => {
  let captured: RequestInit | undefined;
  const stub = (async (_url: string | URL | Request, init?: RequestInit) => {
    captured = init;
    return new Response(JSON.stringify({ id: "r1" }), { status: 201, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  const shot = new File([new Uint8Array([1, 2, 3])], "shot.png", { type: "image/png" });
  const result = await withFetch(stub, () => submitReport(webReportFields("bug", "Hello", "UA"), shot));
  assert.deepEqual(result, { id: "r1" });
  assert.equal(captured?.method, "POST");
  const body = captured?.body as FormData;
  assert.ok(body instanceof FormData);
  assert.deepEqual(body.getAll("message"), ["Hello"]);
  assert.equal(body.get("kind"), "bug");
  assert.equal(body.get("platform"), "web");
  assert.equal(body.get("os"), "UA");
  assert.equal(body.has("webCommit"), false);
  assert.ok(body.get("screenshot") instanceof File);
  assert.equal(new Headers(captured?.headers).has("Content-Type"), false);
});

test("submitReport without a screenshot sends no screenshot part", async () => {
  let captured: RequestInit | undefined;
  const stub = (async (_url: string | URL | Request, init?: RequestInit) => {
    captured = init;
    return new Response(JSON.stringify({ id: "r2" }), { status: 201 });
  }) as typeof fetch;
  await withFetch(stub, () => submitReport(webReportFields("bug", "Hello", "UA"), null));
  const body = captured?.body as FormData;
  assert.equal(body.has("screenshot"), false);
});

test("apiFetchBlob returns the blob on 200 and throws ApiError on 403", async () => {
  const ok = (async () => new Response(new Uint8Array([9, 9]), { status: 200, headers: { "Content-Type": "image/webp" } })) as typeof fetch;
  const blob = await withFetch(ok, () => apiFetchBlob("/reports/1/screenshot"));
  assert.equal(blob.size, 2);
  const denied = (async () => new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { "Content-Type": "application/json" } })) as typeof fetch;
  await assert.rejects(
    () => withFetch(denied, () => apiFetchBlob("/reports/1/screenshot")),
    (err: unknown) => err instanceof ApiError && err.status === 403 && err.message === "Forbidden"
  );
});

test("the settings page offers Report a bug before the delete-account section", () => {
  const english = renderSettings();
  assert.match(english, />Report a bug</);
  assert.match(english, />Something broken\? Tell us\.</);
  assert.match(english, />Suggest an idea</);
  assert.match(english, />Something you(?:'|&#x27;)d like Atmyshelf to do\?</);
  assert.ok(english.indexOf("Report a bug") < english.indexOf("Suggest an idea"));
  assert.ok(english.indexOf("Suggest an idea") < english.indexOf("Delete account"));
  setLocalePreference("pt-PT");
  try {
    const html = renderSettings();
    assert.match(html, />Comunicar um erro</);
    assert.match(html, />Sugerir uma ideia</);
    assert.ok(html.indexOf("Comunicar um erro") < html.indexOf("Eliminar conta"));
    assert.doesNotMatch(html, /Report a bug/);
  } finally {
    setLocalePreference("auto");
  }
});

test("the idea copy matches the spec in both languages", () => {
  assert.equal(REPORT_COPY.bug.label, "settings.reportBug");
  const read = (catalog: Record<string, string>) => ({
    label: catalog[REPORT_COPY.idea.label],
    hint: catalog[REPORT_COPY.idea.hint],
    button: catalog[REPORT_COPY.idea.button],
    intro: catalog[REPORT_COPY.idea.intro],
    sent: catalog[REPORT_COPY.idea.sent]
  });
  assert.deepEqual(read(en), {
    label: "Suggest an idea",
    hint: "Something you'd like Atmyshelf to do?",
    button: "Suggest",
    intro: "What would make Atmyshelf better for you? A sketch or screenshot helps.",
    sent: "Thanks \u2014 your idea was sent."
  });
  assert.deepEqual(read(ptPT), {
    label: "Sugerir uma ideia",
    hint: "Gostavas que o Atmyshelf fizesse algo?",
    button: "Sugerir",
    intro: "O que tornaria o Atmyshelf melhor para ti? Um esboço ou captura de ecrã ajuda.",
    sent: "Obrigado \u2014 a tua ideia foi enviada."
  });
});
