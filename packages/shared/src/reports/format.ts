import type { BugReport, ReportBuild, ReportFields } from "./types.js";

export interface ReportBuildWords {
  build: string;
  update: string;
  builtIn: string;
  commit: string;
  unknown: string;
}

export const REPORT_BUILD_WORDS_EN: ReportBuildWords = {
  build: "build",
  update: "update",
  builtIn: "built-in",
  commit: "commit",
  unknown: "unknown",
};

export function reportFieldEntries(fields: ReportFields): [string, string][] {
  const entries: [string, string | null][] = [
    ["message", fields.message],
    ["kind", fields.kind],
    ["platform", fields.platform],
    ["os", fields.os],
    ["runtimeVersion", fields.runtimeVersion],
    ["updateId", fields.updateId],
    ["webCommit", fields.webCommit],
  ];
  return entries.filter((entry): entry is [string, string] => entry[1] !== null);
}

export function reportBuildLine(
  build: ReportBuild,
  words: ReportBuildWords = REPORT_BUILD_WORDS_EN,
): string {
  const os = build.os ?? build.platform;
  if (build.platform === "web") {
    const commit = build.webCommit?.slice(0, 7) ?? words.unknown;
    return `${build.platform} · ${words.commit} ${commit} · ${build.os ?? words.unknown}`;
  }
  const runtime = build.runtimeVersion?.slice(0, 8) ?? words.unknown;
  const update = build.updateId?.slice(0, 8) ?? words.builtIn;
  return `${os} · ${words.build} ${runtime} · ${words.update} ${update}`;
}

export function reportSender(report: Pick<BugReport, "username" | "email">): string {
  return report.username ? `@${report.username}` : report.email;
}
