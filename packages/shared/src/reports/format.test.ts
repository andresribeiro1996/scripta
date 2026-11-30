import assert from "node:assert/strict";
import { test } from "node:test";
import { reportBuildLine, reportFieldEntries, reportSender, type ReportBuild } from "./index.js";

const mobile: ReportBuild = {
  platform: "android",
  os: "Android 14",
  runtimeVersion: "8cce1f22aa55",
  updateId: "1a2b3c4d-5e6f",
  webCommit: null,
};

const web: ReportBuild = {
  platform: "web",
  os: "Mozilla/5.0 X",
  runtimeVersion: null,
  updateId: null,
  webCommit: "abcdef1234",
};

test("reportBuildLine shortens the runtime and update ids", () => {
  assert.equal(reportBuildLine(mobile), "Android 14 · build 8cce1f22 · update 1a2b3c4d");
});

test("reportBuildLine names a missing update as built-in and a missing runtime as unknown", () => {
  assert.equal(
    reportBuildLine({ ...mobile, updateId: null }),
    "Android 14 · build 8cce1f22 · update built-in",
  );
  assert.equal(
    reportBuildLine({ ...mobile, runtimeVersion: null }),
    "Android 14 · build unknown · update 1a2b3c4d",
  );
  assert.ok(reportBuildLine({ ...mobile, os: null }).startsWith("android · "));
});

test("reportBuildLine shows the short commit for web", () => {
  assert.equal(reportBuildLine(web), "web · commit abcdef1 · Mozilla/5.0 X");
  assert.equal(
    reportBuildLine({ ...web, webCommit: null }),
    "web · commit unknown · Mozilla/5.0 X",
  );
});

test("reportBuildLine takes translated words", () => {
  assert.equal(
    reportBuildLine(
      { ...mobile, updateId: null },
      { build: "versão", update: "atualização", builtIn: "incluída", commit: "commit", unknown: "desconhecida" },
    ),
    "Android 14 · versão 8cce1f22 · atualização incluída",
  );
});

test("reportFieldEntries skips null fields", () => {
  assert.deepEqual(
    reportFieldEntries({
      message: "m",
      kind: "idea",
      platform: "ios",
      os: "iOS 18",
      runtimeVersion: null,
      updateId: null,
      webCommit: null,
    }),
    [
      ["message", "m"],
      ["kind", "idea"],
      ["platform", "ios"],
      ["os", "iOS 18"],
    ],
  );
});

test("reportSender falls back to the email when there is no username", () => {
  assert.equal(reportSender({ username: "ana", email: "a@x.test" }), "@ana");
  assert.equal(reportSender({ username: null, email: "a@x.test" }), "a@x.test");
});
