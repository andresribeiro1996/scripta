import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { BugReport } from "@scripta/shared";
import { fetchIsAdmin } from "../api/books";
import { fetchReports, fetchReportScreenshot, replaceReport, setReportDone } from "../api/reports";
import { BugReportList } from "../components/BugReportList";
import { EmptyState } from "../components/EmptyState";
import { InfoIcon } from "../components/NavIcons";
import { Page } from "../components/page/Page";
import { area } from "../lib/areas";
import { NotFoundPage } from "./NotFoundPage";

export function AdminReportsPage() {
  const client = useQueryClient();
  const { data: isAdmin, isPending } = useQuery({ queryKey: ["books-admin"], queryFn: fetchIsAdmin, staleTime: Infinity });
  const reports = useQuery({ queryKey: ["bug-reports"], queryFn: fetchReports, enabled: isAdmin === true });
  if (isPending) return null;
  if (!isAdmin) return <NotFoundPage />;
  const onSetDone = async (id: string, done: boolean) => {
    const updated = await setReportDone(id, done);
    client.setQueryData<BugReport[]>(["bug-reports"], (current) => (current ? replaceReport(current, updated) : current));
  };
  let body: ReactNode = null;
  if (reports.data?.length === 0) body = <EmptyState icon={InfoIcon} title="Nothing from testers yet." body="Bug reports and ideas from testers show up here." />;
  else if (reports.data) body = <BugReportList reports={reports.data} onSetDone={onSetDone} loadScreenshot={fetchReportScreenshot} />;
  else if (reports.isError) body = <p role="alert" className="mt-4 text-sm text-(--color-danger)">The inbox didn't load.</p>;
  return (
    <Page width="wide" title="Admin" tabs={area("admin").tabs}>
      {body}
    </Page>
  );
}
