import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { AppState, Pressable, StyleSheet, View } from "react-native";
import { isEmailUnverified } from "@scripta/shared";
import { apiClient } from "../../core/api";
import { useAuth } from "../../core/auth";
import { useT } from "../../i18n";
import { Button, Dialog, Toast, radii, spacing, typography, useTheme } from "../../ui";
import { Text } from "../../ui/Text";
import { showVerifyBadge } from "./verifyBadge";
import { useAccountSecurity, useRequestErrorMessage } from "./useAccountSecurity";

interface VerifyEmailContextValue {
  open: () => void;
  prompt: (error: unknown) => boolean;
}

const VerifyEmailContext = createContext<VerifyEmailContextValue | null>(null);

function VerifyEmailDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { colors } = useTheme();
  const account = useAccountSecurity();
  const errorMessage = useRequestErrorMessage();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function send() {
    if (busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await apiClient.request("/auth/verification-email", { method: "POST", auth: true, body: {} });
      setMessage(t("shell.checkInbox"));
    } catch (reason) { setError(errorMessage(reason)); }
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

export function useVerifyEmailBadge(): { visible: boolean; open: () => void } {
  const { user } = useAuth();
  const { data, refetch } = useAccountSecurity({ enabled: Boolean(user) });
  const open = useOpenVerifyEmail();
  useEffect(() => {
    if (!user) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refetch();
    });
    return () => subscription.remove();
  }, [user, refetch]);
  return { visible: showVerifyBadge(data), open };
}

export function VerifyEmailBadge() {
  const t = useT();
  const { colors } = useTheme();
  const { visible, open } = useVerifyEmailBadge();
  if (!visible) return null;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={t("shell.verifyEmailBadge")} hitSlop={spacing.sm} onPress={open} style={({ pressed }) => [styles.badge, { borderColor: colors.border, backgroundColor: pressed ? colors.surfacePressed : colors.surface }]}>
      <Text numberOfLines={1} style={[typography.caption, styles.badgeLabel, { color: colors.text }]}>{t("shell.verifyEmailBadge")}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  badge: { minHeight: 32, paddingHorizontal: spacing.md, borderRadius: radii.full, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  badgeLabel: { fontWeight: "600" }
});
