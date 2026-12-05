import { useEffect, useState } from "react";
import type { ModerationImage, ModerationReport, ReportTargetType } from "@scripta/shared/moderation";
import { fetchModerationImages } from "../api/moderation";
import { BUTTON_DANGER, BUTTON_SECONDARY, FIELD_CLASS } from "./page/buttonClasses";
import { LIST_PANEL, LIST_ROW } from "./page/surfaceClasses";
import { Sheet } from "./Sheet";

const DELETING_TARGETS: readonly ReportTargetType[] = ["tierlist", "quiz", "tournament"];

export interface ModerationActions {
  onDismiss: (id: string) => Promise<void>;
  onTakeDown: (id: string, reason: string) => Promise<void>;
  onRemoveImages: (id: string, reason: string, images: ModerationImage[]) => Promise<void>;
}

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : "That didn't save.";
}

function TakeDownSheet({ report, busy, onConfirm, onClose }: { report: ModerationReport; busy: boolean; onConfirm: (reason: string) => void; onClose: () => void }) {
  const [reason, setReason] = useState("");
  return (
    <Sheet
      title={`Take down this ${report.targetType}?`}
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <>
          <button type="button" disabled={busy} onClick={onClose} className={BUTTON_SECONDARY}>Cancel</button>
          <button type="button" disabled={busy || !reason.trim()} onClick={() => onConfirm(reason.trim())} className={BUTTON_DANGER}>Take down</button>
        </>
      }
    >
      <div className="px-2 pb-2">
        {DELETING_TARGETS.includes(report.targetType) ? <p className="mb-3 text-sm text-(--color-text-dim)">This deletes it, with its votes and results.</p> : null}
        <textarea aria-label="Reason" placeholder="Reason (sent to the owner)" rows={3} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} className={`${FIELD_CLASS} w-full`} />
      </div>
    </Sheet>
  );
}

function RemoveImagesSheet({ report, busy, onConfirm, onClose }: { report: ModerationReport; busy: boolean; onConfirm: (reason: string, images: ModerationImage[]) => void; onClose: () => void }) {
  const [images, setImages] = useState<ModerationImage[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [reason, setReason] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setLoadError(null);
    fetchModerationImages(report.id).then(
      (list) => {
        if (active) setImages(list);
      },
      (err: unknown) => {
        if (active) setLoadError(errorMessage(err));
      }
    );
    return () => {
      active = false;
    };
  }, [report.id, attempt]);
  const keyOf = (image: ModerationImage) => `${image.kind}:${image.id}`;
  const toggle = (image: ModerationImage) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(keyOf(image))) next.add(keyOf(image));
      return next;
    });
  const chosen = (images ?? []).filter((image) => selected.has(keyOf(image)));
  return (
    <Sheet
      title="Remove images"
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <>
          <button type="button" disabled={busy} onClick={onClose} className={BUTTON_SECONDARY}>Cancel</button>
          <button type="button" disabled={busy || !reason.trim() || chosen.length === 0} onClick={() => onConfirm(reason.trim(), chosen)} className={BUTTON_DANGER}>Remove images</button>
        </>
      }
    >
      <div className="px-2 pb-2">
        {loadError ? (
          <div role="alert" className="mb-3 flex items-center gap-2 text-sm text-(--color-danger)">
            <p className="min-w-0 flex-1">{loadError}</p>
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className={BUTTON_SECONDARY}>Retry</button>
          </div>
        ) : null}
        {images?.length === 0 ? <p className="mb-3 text-sm text-(--color-text-dim)">This page has no images.</p> : null}
        {images && images.length > 0 ? (
          <ul className="mb-3 grid grid-cols-3 gap-2">
            {images.map((image) => (
              <li key={keyOf(image)}>
                <label className="block cursor-pointer">
                  <img src={image.url} alt={image.kind === "avatar" ? "Avatar" : "Gallery image"} className="aspect-square w-full rounded border border-(--color-border) object-cover" />
                  <span className="mt-1 flex items-center gap-2 text-xs">
                    <input type="checkbox" checked={selected.has(keyOf(image))} disabled={busy} onChange={() => toggle(image)} />
                    {image.kind === "avatar" ? "Avatar" : "Image"}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        ) : null}
        <textarea aria-label="Reason" placeholder="Reason (sent to the owner)" rows={3} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} className={`${FIELD_CLASS} w-full`} />
      </div>
    </Sheet>
  );
}

function ModerationRow({ report, actions }: { report: ModerationReport; actions: ModerationActions }) {
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<"images" | "takedown" | null>(null);
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      setDialog(null);
    } catch {
      return;
    } finally {
      setBusy(false);
    }
  };
  const title = report.targetUrl ? <a href={report.targetUrl} target="_blank" rel="noreferrer" className="underline">{report.targetTitle}</a> : report.targetTitle;
  return (
    <li className={`${LIST_ROW} items-start!`}>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-(--color-text-dim)">{report.targetType}</p>
        <p className="text-sm font-semibold">{title}</p>
        <p className="text-sm text-(--color-text-dim)">{report.ownerUsername ? `@${report.ownerUsername}` : "unknown owner"}</p>
        <p className="mt-1 text-sm">
          <span className="font-semibold">{report.reason}</span>
          {report.note ? <span className="whitespace-pre-wrap break-words"> — {report.note}</span> : null}
        </p>
        <p className="mt-1 text-xs text-(--color-text-dim)">
          {report.reporter} · <time dateTime={report.createdAt}>{new Date(report.createdAt).toLocaleString()}</time>
          {report.openReportsOnTarget > 0 ? ` · +${report.openReportsOnTarget} more reports` : ""}
        </p>
        {!report.targetExists ? <p className="mt-1 text-xs font-semibold text-(--color-danger)">No longer exists</p> : null}
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => void run(() => actions.onDismiss(report.id))} className={BUTTON_SECONDARY}>Dismiss</button>
          <button type="button" disabled={busy || !report.targetExists} onClick={() => setDialog("images")} className={BUTTON_SECONDARY}>Remove images</button>
          <button type="button" disabled={busy || !report.targetExists} onClick={() => setDialog("takedown")} className={BUTTON_DANGER}>Take down page</button>
        </div>
      </div>
      {dialog === "takedown" ? (
        <TakeDownSheet report={report} busy={busy} onClose={() => setDialog(null)} onConfirm={(reason) => void run(() => actions.onTakeDown(report.id, reason))} />
      ) : null}
      {dialog === "images" ? (
        <RemoveImagesSheet report={report} busy={busy} onClose={() => setDialog(null)} onConfirm={(reason, images) => void run(() => actions.onRemoveImages(report.id, reason, images))} />
      ) : null}
    </li>
  );
}

export function ModerationReportList({ reports, actions }: { reports: ModerationReport[]; actions: ModerationActions }) {
  return (
    <ul className={LIST_PANEL}>
      {reports.map((report) => (
        <ModerationRow key={report.id} report={report} actions={actions} />
      ))}
    </ul>
  );
}
