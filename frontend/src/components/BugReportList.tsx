import { useEffect, useState } from "react";
import { reportBuildLine, reportSender, type BugReport } from "@scripta/shared";
import { BUTTON_SECONDARY } from "./page/buttonClasses";
import { LIST_PANEL, LIST_ROW, PANEL_HEADING } from "./page/surfaceClasses";

export function replaceReport(reports: BugReport[], updated: BugReport): BugReport[] {
  return reports.map((report) => (report.id === updated.id ? updated : report));
}

function Screenshot({ id, loadScreenshot }: { id: string; loadScreenshot: (id: string) => Promise<Blob> }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let objectUrl: string | null = null;
    let active = true;
    loadScreenshot(id).then(
      (blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      },
      () => {
        if (active) setFailed(true);
      }
    );
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, loadScreenshot]);
  if (failed) return <p className="mt-2 text-sm text-(--color-danger)">The screenshot didn't load.</p>;
  if (!url) return <div className="mt-2 h-24 w-16 rounded bg-(--color-surface-hover)" />;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="mt-2 inline-block">
      <img src={url} alt="Screenshot attached to the report" className="max-h-40 max-w-full rounded border border-(--color-border) object-contain" />
    </a>
  );
}

function BugReportRow({ report, onSetDone, loadScreenshot }: { report: BugReport; onSetDone: (id: string, done: boolean) => Promise<void>; loadScreenshot: (id: string) => Promise<Blob> }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const done = report.doneAt !== null;
  const toggle = () => {
    setBusy(true);
    setError(null);
    onSetDone(report.id, !done).catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : "That didn't save.");
      setBusy(false);
    });
  };
  const sender = reportSender(report);
  const mailto = `mailto:${report.email}?subject=${encodeURIComponent("Your Atmyshelf bug report")}`;
  return (
    <li className={`${LIST_ROW} items-start!`}>
      <div className="min-w-0 flex-1">
        <p className="text-sm">
          {report.username ? <span className="font-semibold">{sender}</span> : null}
          {report.username ? " · " : null}
          <a href={mailto} className="underline">{report.email}</a>
          {" · "}
          <time dateTime={report.createdAt} className="text-(--color-text-dim)">{new Date(report.createdAt).toLocaleString()}</time>
        </p>
        <p className="mt-1 text-xs text-(--color-text-dim)">{reportBuildLine(report)}</p>
        <p className="mt-2 whitespace-pre-wrap break-words text-sm">{report.message}</p>
        {report.hasScreenshot ? <Screenshot id={report.id} loadScreenshot={loadScreenshot} /> : null}
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={toggle} className={BUTTON_SECONDARY}>
            {done ? "Reopen" : "Mark done"}
          </button>
        </div>
        {error ? <p role="alert" className="mt-1 text-sm text-(--color-danger)">{error}</p> : null}
      </div>
    </li>
  );
}

export function BugReportList({ reports, onSetDone, loadScreenshot }: { reports: BugReport[]; onSetDone: (id: string, done: boolean) => Promise<void>; loadScreenshot: (id: string) => Promise<Blob> }) {
  const groups = [
    { heading: "Open", items: reports.filter((report) => report.doneAt === null) },
    { heading: "Done", items: reports.filter((report) => report.doneAt !== null) }
  ];
  return (
    <div>
      {groups.map(({ heading, items }) =>
        items.length === 0 ? null : (
          <section key={heading} className="mt-6 first:mt-0">
            <h2 className={`${PANEL_HEADING} mb-2`}>{`${heading} (${items.length})`}</h2>
            <ul className={LIST_PANEL}>
              {items.map((report) => (
                <BugReportRow key={report.id} report={report} onSetDone={onSetDone} loadScreenshot={loadScreenshot} />
              ))}
            </ul>
          </section>
        )
      )}
    </div>
  );
}
