/// <reference types="node" />

import assert from "node:assert/strict";
import { test } from "node:test";
import { reportBuildLine } from "@scripta/shared";
import { mobileReportBuild } from "./buildInfo.js";

test("an embedded launch has no update id", () => {
  const build = mobileReportBuild({ os: "android", release: "14", runtimeVersion: "8cce1f22", updateId: "abc", isEmbeddedLaunch: true });
  assert.equal(build.updateId, null);
  assert.equal(build.os, "Android 14");
  assert.equal(build.platform, "android");
  assert.equal(build.webCommit, null);
  assert.equal(reportBuildLine(build), "Android 14 · build 8cce1f22 · update built-in");
});

test("an over-the-air update keeps its id", () => {
  const build = mobileReportBuild({ os: "ios", release: "18.1", runtimeVersion: "8cce1f22", updateId: "0123456789", isEmbeddedLaunch: false });
  assert.equal(build.os, "iOS 18.1");
  assert.equal(build.updateId, "0123456789");
});
