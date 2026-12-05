import { useId, useState } from "react";
import { REPORT_NOTE_MAX, REPORT_REASONS, type ReportReason, type ReportTargetType } from "@scripta/shared/moderation";
import { submitContentReport } from "../api/moderation";
import { useAuth } from "../auth/AuthContext";
import { useT } from "../i18n";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, FIELD_CLASS } from "./page/buttonClasses";
import { Sheet } from "./Sheet";
import { useToast } from "./Toaster";

export function ReportSheet({ targetType, targetKey, onClose }: { targetType: ReportTargetType; targetKey: string; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const { session } = useAuth();
  const groupId = useId();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState("");
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSend() {
    if (!reason) return;
    setError(null);
    setSending(true);
    try {
      await submitContentReport({
        targetType,
        targetKey,
        reason,
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(!session && email.trim() ? { email: email.trim() } : {})
      });
      toast({ message: t("community.reportSent") });
      onClose();
    } catch (err) {
      setError(err instanceof TypeError ? t("shell.connectFailed") : err instanceof Error ? err.message : t("shell.somethingWentWrong"));
      setSending(false);
    }
  }

  return (
    <Sheet
      title={t("community.reportTitle")}
      onClose={() => {
        if (!sending) onClose();
      }}
      footer={
        <button type="button" onClick={() => void handleSend()} disabled={sending || !reason} className={BUTTON_PRIMARY}>
          {t("community.reportSend")}
        </button>
      }
    >
      <div className="px-2 pb-2">
        <p className="mb-3 text-xs text-(--color-text-dim)">{t("community.reportIntro")}</p>
        <div role="radiogroup" aria-label={t("community.reportReasonLabel")} className="mb-3 flex flex-col">
          {REPORT_REASONS.map((value) => (
            <label key={value} className="flex min-h-11 items-center gap-3 text-[15px]">
              <input type="radio" name={groupId} value={value} checked={reason === value} disabled={sending} onChange={() => setReason(value)} />
              {t(`community.reportReason.${value}`)}
            </label>
          ))}
        </div>
        <textarea
          aria-label={t("community.reportNote")}
          placeholder={t("community.reportNote")}
          rows={4}
          maxLength={REPORT_NOTE_MAX}
          value={note}
          disabled={sending}
          onChange={(e) => setNote(e.target.value)}
          className={`${FIELD_CLASS} mb-3 w-full`}
        />
        {!session ? (
          <input
            type="email"
            aria-label={t("community.reportEmail")}
            placeholder={t("community.reportEmail")}
            value={email}
            disabled={sending}
            onChange={(e) => setEmail(e.target.value)}
            className={`${FIELD_CLASS} mb-3 w-full`}
          />
        ) : null}
        {error ? (
          <p role="alert" className="text-xs text-(--color-danger)">
            {error}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}

export function ReportButton({ targetType, targetKey, className = BUTTON_SECONDARY }: { targetType: ReportTargetType; targetKey: string; className?: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        {t("community.report")}
      </button>
      {open ? <ReportSheet targetType={targetType} targetKey={targetKey} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
