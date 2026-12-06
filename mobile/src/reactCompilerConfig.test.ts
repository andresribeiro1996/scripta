import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const mobile = path.resolve(import.meta.dirname, "..");

const probe = `
import { useState } from "react";
export function Probe({ item }: { item: { id: string } | null }) {
  const [on] = useState(true);
  const shown = on && item !== null;
  const label = shown ? encodeURIComponent(item.id) : null;
  function pick() { return encodeURIComponent(item!.id); }
  return <view label={label} onPress={pick} />;
}
`;

test("compiled components don't read callback-only properties of a null prop", () => {
  const babel = require(require.resolve("@babel/core", { paths: [mobile] }));
  const { code } = babel.transformSync(probe, {
    filename: path.join(mobile, "src/Probe.tsx"),
    cwd: mobile,
    root: mobile,
    caller: { name: "metro", platform: "android", isDev: true, bundler: "metro", supportsStaticESM: false, supportsReactCompiler: true },
  });
  assert.match(code, /compiler-runtime/);
  const sentinel = Symbol.for("react.memo_cache_sentinel");
  const modules: Record<string, unknown> = {
    react: { useState: (value: unknown) => [value, () => {}] },
    "react/compiler-runtime": { c: (size: number) => new Array(size).fill(sentinel) },
    "react/jsx-runtime": { jsx: (_type: string, props: unknown) => props },
  };
  const exports: { Probe?: (props: { item: { id: string } | null }) => { label: string | null } } = {};
  new Function("require", "exports", code)((name: string) => modules[name] ?? require(require.resolve(name, { paths: [mobile] })), exports);
  assert.equal(exports.Probe!({ item: null }).label, null);
  assert.equal(exports.Probe!({ item: { id: "a b" } }).label, "a%20b");
});
