import type { ReportKind } from "@scripta/shared";
import type { MessageKey } from "../../i18n";

export const REPORT_SCREENS: Record<ReportKind, { route: "/report-bug" | "/suggest-idea"; row: MessageKey; title: MessageKey; intro: MessageKey; placeholder: MessageKey; sent: MessageKey }> = {
  bug: { route: "/report-bug", row: "shell.youReportBug", title: "shell.reportBugTitle", intro: "shell.reportBugIntro", placeholder: "shell.reportBugPlaceholder", sent: "shell.reportBugSent" },
  idea: { route: "/suggest-idea", row: "shell.youSuggestIdea", title: "shell.suggestIdeaTitle", intro: "shell.suggestIdeaIntro", placeholder: "shell.suggestIdeaPlaceholder", sent: "shell.suggestIdeaSent" },
};
