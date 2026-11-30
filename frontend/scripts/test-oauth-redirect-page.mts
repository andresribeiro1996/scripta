import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

const { OAuthRedirectPage } = await import("../src/pages/OAuthRedirectPage");

const appJson = JSON.parse(readFileSync(new URL("../../mobile/app.json", import.meta.url), "utf8"));

test("the fallback link opens the app's own package on the same path and query", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  const { host, pathname, search } = new URL("https://atmyshelf.com/oauth-redirect?code=c&state=s");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { host, pathname, search } } });
  try {
    const html = renderToString(createElement(OAuthRedirectPage));
    const href = html.match(/<a[^>]*href="([^"]*)"/)![1].replaceAll("&amp;", "&");
    assert.equal(href, "intent://atmyshelf.com/oauth-redirect?code=c&state=s#Intent;scheme=https;package=com.atmyshelf.app;end");
    assert.equal(href.match(/;package=([^;]+);/)![1], appJson.expo.android.package);
  } finally {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("the socials return gets the same fallback link", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  const { host, pathname, search } = new URL("https://atmyshelf.com/socials-redirect?social_status=pending&social_pending=p");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { host, pathname, search } } });
  try {
    const html = renderToString(createElement(OAuthRedirectPage));
    const href = html.match(/<a[^>]*href="([^"]*)"/)![1].replaceAll("&amp;", "&");
    assert.equal(href, "intent://atmyshelf.com/socials-redirect?social_status=pending&social_pending=p#Intent;scheme=https;package=com.atmyshelf.app;end");
  } finally {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
