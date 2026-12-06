import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocaleStore } from "./localeStore.js";

test("an explicit preference beats the device tags", () => {
  const store = createLocaleStore();
  store.setDeviceLocaleTags(["en-GB"]);
  store.setLocalePreference("pt-PT");
  assert.equal(store.getLocale(), "pt-PT");
});

test("subscribers hear changes", () => {
  const store = createLocaleStore();
  let calls = 0;
  const unsubscribe = store.subscribeLocale(() => { calls += 1; });
  store.setLocalePreference("pt-PT");
  store.setDeviceLocaleTags(["en"]);
  assert.equal(calls, 2);
  unsubscribe();
  store.setLocalePreference("en");
  assert.equal(calls, 2);
});

test("auto preference follows the device tags", () => {
  const store = createLocaleStore();
  store.setDeviceLocaleTags(["pt-PT"]);
  assert.equal(store.getLocalePreference(), "auto");
  assert.equal(store.getLocale(), "pt-PT");
  store.setDeviceLocaleTags(["en-PT"]);
  assert.equal(store.getLocale(), "en");
});

test("two stores do not share state", () => {
  const a = createLocaleStore();
  const b = createLocaleStore();
  a.setLocalePreference("pt-PT");
  assert.equal(a.getLocale(), "pt-PT");
  assert.equal(b.getLocalePreference(), "auto");
  assert.equal(b.getLocale(), "en");
});
