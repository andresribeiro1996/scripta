import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { SupporterStatus } from "@scripta/shared/supporters";

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

Object.defineProperty(globalThis, "localStorage", { value: new MemoryStorage(), configurable: true });
Object.defineProperty(globalThis, "sessionStorage", { value: new MemoryStorage(), configurable: true });

const { SupportPage } = await import("../src/pages/SupportPage");
const { AuthProvider } = await import("../src/auth/AuthContext");
const { ToastProvider } = await import("../src/components/Toaster");
const { SUPPORTER_STATUS_KEY } = await import("../src/api/supporters");

function render(status: Partial<SupporterStatus>, { paid = false, before }: { paid?: boolean; before?: string } = {}) {
  if (before) sessionStorage.setItem("supporters.before", before);
  else sessionStorage.removeItem("supporters.before");
  const client = new QueryClient();
  client.setQueryData(SUPPORTER_STATUS_KEY, { supporterUntil: null, stripe: true, play: false, ...status });
  const entry = paid ? "/dashboard/support?paid=1" : "/dashboard/support";
  return renderToString(createElement(QueryClientProvider, { client }, createElement(AuthProvider, null, createElement(ToastProvider, null, createElement(MemoryRouter, { initialEntries: [entry] }, createElement(SupportPage))))));
}

test("a non-supporter sees the five amounts and the default give button", () => {
  const html = render({});
  assert.ok(html.includes("Give €5"));
  for (const label of ["€2", "€5", "€10", "€20", "€50"]) assert.ok(html.includes(label));
  assert.ok(html.includes("grid-cols-5"));
  assert.ok(html.includes("min-h-11"));
  assert.ok(!html.includes("supporter until"));
});

test("a supporter sees the until line with the year", () => {
  const html = render({ supporterUntil: "2027-11-29T10:00:00.000Z" });
  assert.ok(html.includes("You&#x27;re a supporter until"));
  assert.ok(html.includes("2027"));
});

test("paid=1 waits while the stored status is unchanged", () => {
  assert.ok(render({}, { paid: true, before: "none" }).includes("Payment received"));
  assert.ok(!render({ supporterUntil: "2027-11-29T10:00:00.000Z" }, { paid: true, before: "2026-11-29T10:00:00.000Z" }).includes("Payment received"));
  assert.ok(render({ supporterUntil: "2027-11-29T10:00:00.000Z" }, { paid: true, before: "2027-11-29T10:00:00.000Z" }).includes("Payment received"));
});

test("paid=1 without a stored value is not waiting", () => {
  assert.ok(!render({}, { paid: true }).includes("Payment received"));
});

test("without Stripe there is no give button", () => {
  const html = render({ stripe: false });
  assert.ok(!html.includes("Give"));
  assert.ok(html.includes("Giving isn&#x27;t available right now"));
});
