import type { ReportKind } from "@scripta/shared";
import type { WebMessages } from "../i18n";

type CopyKeys = { label: keyof WebMessages; hint: keyof WebMessages; button: keyof WebMessages; intro: keyof WebMessages; sent: keyof WebMessages };

export const REPORT_COPY: Record<ReportKind, CopyKeys> = {
  bug: {
    label: "settings.reportBug",
    hint: "settings.reportBugHint",
    button: "settings.reportBugButton",
    intro: "settings.reportBugIntro",
    sent: "settings.reportBugSent"
  },
  idea: {
    label: "settings.suggestIdea",
    hint: "settings.suggestIdeaHint",
    button: "settings.suggestIdeaButton",
    intro: "settings.suggestIdeaIntro",
    sent: "settings.suggestIdeaSent"
  }
};
