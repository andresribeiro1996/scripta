import assert from "node:assert/strict";
import test from "node:test";

process.env.EXPO_PUBLIC_API_URL ??= "https://api.example.com";
const { parseApiUrl } = require("./config") as typeof import("./config");

test("https is accepted in both modes", () => {
  assert.equal(parseApiUrl("https://api.example.com", false), "https://api.example.com");
  assert.equal(parseApiUrl("https://api.example.com", true), "https://api.example.com");
});

test("API_URL with http: is rejected outside dev", () => {
  assert.throws(() => parseApiUrl("http://api.example.com", false), /must be https/);
});

test("http is accepted in dev", () => {
  assert.equal(parseApiUrl("http://192.168.1.160:3000", true), "http://192.168.1.160:3000");
});

test("a non-http(s) protocol is rejected", () => {
  assert.throws(() => parseApiUrl("ftp://api.example.com", true), /not a valid http\(s\) URL/);
  assert.throws(() => parseApiUrl("not a url", true), /not a valid http\(s\) URL/);
});

test("a missing value is rejected", () => {
  assert.throws(() => parseApiUrl(undefined, true), /not set/);
});

test("trailing slashes are stripped", () => {
  assert.equal(parseApiUrl("https://api.example.com//", false), "https://api.example.com");
});
