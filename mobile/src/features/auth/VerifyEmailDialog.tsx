import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { View } from "react-native";
import { isEmailUnverified } from "@scripta/shared";
import { apiClient } from "../../core/api";
import { useT } from "../../i18n";
import { Button, Dialog, Toast, spacing, typography, useTheme } from "../../ui";
import { Text } from "../../ui/Text";
import { useAccountSecurity } from "./useAccountSecurity";

interface VerifyEmailContextValue {
  open: () => void;
  prompt: (error: unknown) => boolean;
}

const VerifyEmailContext = createContext<VerifyEmailContextValue | null>(null);

function VerifyEmailDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { colors } = useTheme();
  const account = useAccountSecurity();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function send() {
    if (busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await apiClient.request("/auth/verification-email", { method: "POST", auth: true, body: {} });
      setMessage(t("shell.checkInbox"));
    } catch (reason) { setError(reason instanceof TypeError ? t("shell.connectFailedShort") : reason instanceof Error ? reason.message : t("shell.pleaseTryAgain")); }
    finally { setBusy(false); }
  }

  return (
    <Dialog visible title={t("shell.verifyToShareTitle")} onClose={onClose}>
      <View style={{ gap: spacing.md }}>
        {account.isPending && <Text style={[typography.body, { color: colors.textDim }]}>{t("shell.accountLoading")}</Text>}
        {account.isError && <Button label={t("shell.accountLoadFailed")} variant="secondary" onPress={() => void account.refetch()} />}
        {account.data && <Text style={[typography.body, { color: colors.textDim }]}>{t("shell.verifyToShareBody", { email: account.data.email })}</Text>}
        {account.data && !account.data.emailEnabled && <Text style={[typography.caption, { color: colors.textDim }]}>{t("shell.emailDeliveryUnavailable")}</Text>}
        {message ? <Text accessibilityLiveRegion="polite" style={[typography.caption, { color: colors.textDim }]}>{message}</Text> : null}
        {error ? <Toast visible message={error} tone="error" /> : null}
        {account.data?.emailEnabled && <Button label={t("shell.sendVerificationEmail")} loading={busy} onPress={() => void send()} />}
        <Button label={t("shell.cancel")} variant="secondary" onPress={onClose} />
      </View>
    </Dialog>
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
