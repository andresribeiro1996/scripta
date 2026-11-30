import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { isEmailUnverified, type AccountSecurity } from "@scripta/shared";
import { apiFetch } from "../api/client";
import { BUTTON_PRIMARY, BUTTON_SECONDARY } from "../components/page/buttonClasses";
import { Sheet } from "../components/Sheet";
import { useT } from "../i18n";
import { useAuth } from "./AuthContext";
import { useAccountSecurity } from "./useAccountSecurity";

interface VerifyEmailContextValue {
  open: () => void;
  prompt: (error: unknown) => boolean;
}

const VerifyEmailContext = createContext<VerifyEmailContextValue | null>(null);

function VerifyEmailDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const account = useAccountSecurity();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function send() {
    if (busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const result = (await apiFetch("/auth/verification-email", { method: "POST", body: "{}" })) as { message: string };
      setMessage(result.message);
    } catch (reason) { setError(reason instanceof Error ? reason.message : t("shell.pleaseTryAgain")); }
    finally { setBusy(false); }
  }

  return (
    <Sheet
      title={t("shell.verifyToShareTitle")}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={BUTTON_SECONDARY}>{t("shell.cancel")}</button>
          {account.data?.emailEnabled && <button type="button" disabled={busy} onClick={() => void send()} className={BUTTON_PRIMARY}>{t("shell.sendVerificationEmail")}</button>}
        </>
      }
    >
      <div className="space-y-2 px-2 pb-2 text-sm text-(--color-text-dim)">
        {account.isPending && <p>{t("shell.loadingAccount")}</p>}
        {account.isError && <button type="button" onClick={() => void account.refetch()} className={BUTTON_SECONDARY}>{t("shell.accountLoadFailed")}</button>}
        {account.data && <p>{t("shell.verifyToShareBody", { email: account.data.email })}</p>}
        {account.data && !account.data.emailEnabled && <p>{t("shell.emailDeliveryUnavailable")}</p>}
        {message && <p role="status">{message}</p>}
        {error && <p role="alert" className="text-(--color-danger)">{error}</p>}
      </div>
    </Sheet>
  );
}

export function VerifyEmailProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const open = useCallback(() => setIsOpen(true), []);
  const prompt = useCallback((error: unknown) => {
    if (!isEmailUnverified(error)) return false;
    setIsOpen(true);
    return true;
  }, []);
  const value = useMemo(() => ({ open, prompt }), [open, prompt]);
  return (
    <VerifyEmailContext.Provider value={value}>
      {children}
      {isOpen && <VerifyEmailDialog onClose={() => setIsOpen(false)} />}
    </VerifyEmailContext.Provider>
  );
}

const NEVER = () => false;
const NOOP = () => {};

export function useVerifyEmailPrompt(): (error: unknown) => boolean {
  return useContext(VerifyEmailContext)?.prompt ?? NEVER;
}

export function useOpenVerifyEmail(): () => void {
  return useContext(VerifyEmailContext)?.open ?? NOOP;
}

export function showVerifyBadge(account: AccountSecurity | undefined): boolean {
  return account?.emailVerified === false;
}

function useVerifyEmailBadge(): { visible: boolean; open: () => void } {
  const { session } = useAuth();
  const account = useAccountSecurity({ enabled: Boolean(session), refetchOnWindowFocus: true });
  const open = useOpenVerifyEmail();
  return { visible: showVerifyBadge(account.data), open };
}

function VerifyEmailBadgeButton() {
  const t = useT();
  const { visible, open } = useVerifyEmailBadge();
  if (!visible) return null;
  return (
    <button type="button" onClick={open} className="inline-flex min-h-8 items-center rounded-full border border-(--color-border) bg-(--color-surface) px-3 text-xs font-semibold text-(--color-text) hover:bg-(--n)">
      {t("shell.verifyEmailBadge")}
    </button>
  );
}

export function VerifyEmailBadge() {
  if (!useContext(VerifyEmailContext)) return null;
  return <VerifyEmailBadgeButton />;
}
