import type { ReportBuild } from "@scripta/shared";

export function mobileReportBuild(input: {
  os: "android" | "ios";
  release: string;
  runtimeVersion: string | null;
  updateId: string | null;
  isEmbeddedLaunch: boolean;
}): ReportBuild {
  return {
    platform: input.os,
    os: `${input.os === "ios" ? "iOS" : "Android"} ${input.release}`,
    runtimeVersion: input.runtimeVersion,
    updateId: input.isEmbeddedLaunch ? null : input.updateId,
    webCommit: null,
  };
}
