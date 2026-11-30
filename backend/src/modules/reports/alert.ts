import { reportBuildLine, reportSender, type BugReport } from "@scripta/shared";

const ALERT_MESSAGE_CHARS = 1000;

export function reportAlert(report: BugReport, frontendUrl: string): { subject: string; text: string } {
  return {
    subject: `${report.kind === "idea" ? "Idea" : "Bug report"} from ${reportSender(report)}`,
    text: `${report.message.slice(0, ALERT_MESSAGE_CHARS)}\n\n${reportBuildLine(report)}\n${frontendUrl}/admin/reports`
  };
}
