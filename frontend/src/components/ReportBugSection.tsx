import { useEffect, useRef, useState } from "react";
import { REPORT_MESSAGE_MAX } from "@scripta/shared";
import { webReportFields, submitReport } from "../api/reports";
import { useT } from "../i18n";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, FIELD_CLASS } from "./page/buttonClasses";
import { SettingGroup, SettingRow } from "./page/Page";
import { LIST_PANEL } from "./page/surfaceClasses";
import { Sheet } from "./Sheet";
import { useToast } from "./Toaster";

export function ReportBugSection() {
  const t = useT();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  function changeScreenshot(file: File | null) {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = file ? URL.createObjectURL(file) : null;
    setScreenshot(file);
    setPreviewUrl(urlRef.current);
  }

  function handlePick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) changeScreenshot(file);
  }

  async function handleSend() {
    setError(null);
    setSending(true);
    try {
      await submitReport(webReportFields("bug", message.trim(), navigator.userAgent), screenshot);
      toast({ message: t("settings.reportBugSent") });
      setMessage("");
      changeScreenshot(null);
      setOpen(false);
    } catch (err) {
      setError(err instanceof TypeError ? t("shell.connectFailed") : err instanceof Error ? err.message : t("shell.somethingWentWrong"));
    } finally {
      setSending(false);
    }
  }

  return (
    <SettingGroup title={t("settings.helpGroup")}>
      <div className={LIST_PANEL}>
        <SettingRow label={t("settings.reportBug")} description={t("settings.reportBugHint")}>
          <button type="button" onClick={() => setOpen(true)} className={BUTTON_SECONDARY}>
            {t("settings.reportBugButton")}
          </button>
        </SettingRow>
      </div>
      {open && (
        <Sheet
          title={t("settings.reportBug")}
          onClose={() => { if (!sending) setOpen(false); }}
          footer={
            <button type="button" onClick={() => void handleSend()} disabled={sending || !message.trim()} className={BUTTON_PRIMARY}>
              {t("settings.reportBugSend")}
            </button>
          }
        >
          <div className="px-2 pb-2">
            <p className="mb-4 text-xs text-(--color-text-dim)">{t("settings.reportBugIntro")}</p>
            <textarea
              aria-label={t("settings.reportBug")}
              rows={6}
              maxLength={REPORT_MESSAGE_MAX}
              value={message}
              disabled={sending}
              onChange={(e) => setMessage(e.target.value)}
              className={`${FIELD_CLASS} mb-3 w-full`}
            />
            <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePick} className="hidden" />
            <div className="mb-3 flex items-center gap-3">
              {previewUrl ? <img src={previewUrl} alt="" className="h-16 w-16 rounded-md object-cover" /> : null}
              <button type="button" onClick={() => fileInputRef.current?.click()} disabled={sending} className={BUTTON_SECONDARY}>
                {t("settings.reportBugAddScreenshot")}
              </button>
              {screenshot ? (
                <button type="button" onClick={() => changeScreenshot(null)} disabled={sending} className={BUTTON_SECONDARY}>
                  {t("settings.reportBugRemoveScreenshot")}
                </button>
              ) : null}
            </div>
            <p className="text-xs text-(--color-text-dim)">{t("settings.reportBugAlsoSent")}</p>
            {error ? <p role="alert" className="mt-2 text-xs text-(--color-danger)">{error}</p> : null}
          </div>
        </Sheet>
      )}
    </SettingGroup>
  );
}
