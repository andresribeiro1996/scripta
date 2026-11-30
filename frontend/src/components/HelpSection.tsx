import { useEffect, useRef, useState } from "react";
import { REPORT_KINDS, REPORT_MESSAGE_MAX, type ReportKind } from "@scripta/shared";
import { webReportFields, submitReport } from "../api/reports";
import { useT } from "../i18n";
import { REPORT_COPY } from "../lib/reportCopy";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, FIELD_CLASS } from "./page/buttonClasses";
import { SettingGroup, SettingRow } from "./page/Page";
import { LIST_PANEL } from "./page/surfaceClasses";
import { Sheet } from "./Sheet";
import { useToast } from "./Toaster";

type Draft = { message: string; screenshot: File | null; previewUrl: string | null; sending: boolean; error: string | null };

const EMPTY_DRAFT: Draft = { message: "", screenshot: null, previewUrl: null, sending: false, error: null };

const EMPTY_DRAFTS: Record<ReportKind, Draft> = { bug: EMPTY_DRAFT, idea: EMPTY_DRAFT };

export function HelpSection() {
  const t = useT();
  const toast = useToast();
  const [open, setOpen] = useState<ReportKind | null>(null);
  const [drafts, setDrafts] = useState(EMPTY_DRAFTS);
  const urlsRef = useRef<Record<ReportKind, string | null>>({ bug: null, idea: null });
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => {
    for (const url of Object.values(urlsRef.current)) if (url) URL.revokeObjectURL(url);
  }, []);

  function patch(kind: ReportKind, change: Partial<Draft>) {
    setDrafts((current) => ({ ...current, [kind]: { ...current[kind], ...change } }));
  }

  function changeScreenshot(kind: ReportKind, file: File | null) {
    const previous = urlsRef.current[kind];
    if (previous) URL.revokeObjectURL(previous);
    urlsRef.current[kind] = file ? URL.createObjectURL(file) : null;
    patch(kind, { screenshot: file, previewUrl: urlsRef.current[kind] });
  }

  function handlePick(kind: ReportKind, e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) changeScreenshot(kind, file);
  }

  async function handleSend(kind: ReportKind) {
    const { message, screenshot } = drafts[kind];
    patch(kind, { error: null, sending: true });
    try {
      await submitReport(webReportFields(kind, message.trim(), navigator.userAgent), screenshot);
      toast({ message: t(REPORT_COPY[kind].sent) });
      changeScreenshot(kind, null);
      patch(kind, { message: "" });
      setOpen(null);
    } catch (err) {
      patch(kind, { error: err instanceof TypeError ? t("shell.connectFailed") : err instanceof Error ? err.message : t("shell.somethingWentWrong") });
    } finally {
      patch(kind, { sending: false });
    }
  }

  const sheetKind = open;
  const sheet = sheetKind ? drafts[sheetKind] : null;
  const sheetCopy = sheetKind ? REPORT_COPY[sheetKind] : null;

  return (
    <SettingGroup title={t("settings.helpGroup")}>
      <div className={LIST_PANEL}>
        {REPORT_KINDS.map((kind) => (
          <SettingRow key={kind} label={t(REPORT_COPY[kind].label)} description={t(REPORT_COPY[kind].hint)}>
            <button type="button" onClick={() => setOpen(kind)} className={BUTTON_SECONDARY}>
              {t(REPORT_COPY[kind].button)}
            </button>
          </SettingRow>
        ))}
      </div>
      {sheetKind && sheet && sheetCopy && (
        <Sheet
          title={t(sheetCopy.label)}
          onClose={() => { if (!sheet.sending) setOpen(null); }}
          footer={
            <button type="button" onClick={() => void handleSend(sheetKind)} disabled={sheet.sending || !sheet.message.trim()} className={BUTTON_PRIMARY}>
              {t("settings.reportBugSend")}
            </button>
          }
        >
          <div className="px-2 pb-2">
            <p className="mb-4 text-xs text-(--color-text-dim)">{t(sheetCopy.intro)}</p>
            <textarea
              aria-label={t(sheetCopy.label)}
              rows={6}
              maxLength={REPORT_MESSAGE_MAX}
              value={sheet.message}
              disabled={sheet.sending}
              onChange={(e) => patch(sheetKind, { message: e.target.value })}
              className={`${FIELD_CLASS} mb-3 w-full`}
            />
            <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => handlePick(sheetKind, e)} className="hidden" />
            <div className="mb-3 flex items-center gap-3">
              {sheet.previewUrl ? <img src={sheet.previewUrl} alt="" className="h-16 w-16 rounded-md object-cover" /> : null}
              <button type="button" onClick={() => fileInputRef.current?.click()} disabled={sheet.sending} className={BUTTON_SECONDARY}>
                {t("settings.reportBugAddScreenshot")}
              </button>
              {sheet.screenshot ? (
                <button type="button" onClick={() => changeScreenshot(sheetKind, null)} disabled={sheet.sending} className={BUTTON_SECONDARY}>
                  {t("settings.reportBugRemoveScreenshot")}
                </button>
              ) : null}
            </div>
            <p className="text-xs text-(--color-text-dim)">{t("settings.reportBugAlsoSent")}</p>
            {sheet.error ? <p role="alert" className="mt-2 text-xs text-(--color-danger)">{sheet.error}</p> : null}
          </div>
        </Sheet>
      )}
    </SettingGroup>
  );
}
