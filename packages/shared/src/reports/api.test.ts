import assert from "node:assert/strict";
import { test } from "node:test";
import type { ApiRequest, ApiRequestInit } from "../api/port.js";
import { createReportsApi, type ReportsApi } from "./api.js";

const form = new FormData();

function recorder() {
  const calls: Array<{ path: string; init: ApiRequestInit }> = [];
  const request = (async (path: string, init: ApiRequestInit) => {
    calls.push({ path, init });
    return {};
  }) as ApiRequest;
  return { calls, api: createReportsApi(request) };
}

const cases: Array<[string, (api: ReportsApi) => Promise<unknown>, string, ApiRequestInit]> = [
  ["submitReport", (api) => api.submitReport(form), "/reports", { method: "POST", body: form, auth: "required" }],
  ["fetchReports", (api) => api.fetchReports(), "/reports", { auth: "required" }],
  ["setReportDone", (api) => api.setReportDone("a b", true), "/reports/a%20b", { method: "PATCH", body: { done: true }, auth: "required" }],
];

for (const [name, call, path, init] of cases) {
  test(`${name} sends ${path}`, async () => {
    const { calls, api } = recorder();
    await call(api);
    assert.deepEqual(calls, [{ path, init }]);
  });
}
