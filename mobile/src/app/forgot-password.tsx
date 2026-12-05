import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { router, useLocalSearchParams } from "expo-router";
import { recoveryMessage } from "@scripta/shared";
import { apiClient } from "../core/api";
import { spacing, typography, useTheme } from "../ui/theme";
import { useLocale, useT } from "../i18n";
import { AuthField, AuthFieldGroup, AuthHeading, AuthLink, AuthPill, AuthServerError, AuthStage } from "../features/auth/AuthStage";

export default function ForgotPassword() {
  const locale = useLocale();
  const t = useT();
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(params.email ?? "");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const { colors } = useTheme();
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown(cooldown - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  async function submit() {
    if (busy || cooldown > 0) return;
    setBusy(true); setError("");
    try {
      await apiClient.request("/auth/forgot-password", { method: "POST", body: { email: email.trim() } });
      setSent(true); setCooldown(60);
    } catch (reason) { setError(reason instanceof TypeError ? t("shell.connectFailedShort") : reason instanceof Error ? reason.message : t("shell.connectFailedShort")); }
    finally { setBusy(false); }
  }
  return (
    <AuthStage>
      <AuthHeading title={t("shell.resetPassword")} subtitle={t("shell.recoverIntro")} />
      <AuthServerError message={error} />
      {sent ? <Text accessibilityLiveRegion="polite" style={[styles.sent, { color: colors.text }]}>{recoveryMessage(locale)}</Text> : null}
      <AuthFieldGroup invalid={false}>
        <AuthField
          key="email"
          accessibilityLabel={t("shell.email")}
          placeholder={t("shell.emailPlaceholder")}
          autoComplete="email"
          textContentType="emailAddress"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          value={email}
          onChangeText={(value) => { setEmail(value); setSent(false); }}
          editable={!busy}
          returnKeyType="send"
          onSubmitEditing={() => void submit()}
        />
      </AuthFieldGroup>
      <View style={styles.gap} />
      <AuthPill
        label={cooldown ? t("shell.resendIn", { seconds: cooldown }) : sent ? t("shell.resendEmail") : t("shell.sendRecoveryEmail")}
        loading={busy}
        disabled={cooldown > 0 || !email.trim()}
        onPress={() => void submit()}
      />
      <AuthLink label={t("shell.backToLogin")} small onPress={() => router.replace("/login")} style={styles.back} />
    </AuthStage>
  );
}

const styles = StyleSheet.create({
  sent: { ...typography.body, textAlign: "center", marginBottom: spacing.xl },
  gap: { height: spacing.xl },
  back: { alignSelf: "center", marginTop: spacing.lg },
});
