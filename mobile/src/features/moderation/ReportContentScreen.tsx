import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { router, Stack, useNavigation } from "expo-router";
import { REPORT_NOTE_MAX, REPORT_REASONS, type ReportReason, type ReportTargetType } from "@scripta/shared/moderation";
import { Text } from "../../ui/Text";
import { ApiError } from "../../core/apiClient";
import { useAuth } from "../../core/auth";
import { ActionSheet, Button, Icon, IconButton, Input, Screen, dynamicType, minimumTouchTarget, spacing, typography, useTheme, useToast } from "../../ui";
import { useT } from "../../i18n";
import { submitContentReport } from "./api";
import { useBlockPerson } from "./useBlockPerson";

export function openReport(targetType: ReportTargetType, targetKey: string) {
  router.push({ pathname: "/report-content", params: { type: targetType, key: targetKey } } as never);
}

function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace("/");
}

export function ReportMenu({ targetType, targetKey, title, blockUsername }: { targetType: ReportTargetType; targetKey: string; title: string; blockUsername?: string }) {
  const t = useT();
  const { ask, busy, dialog } = useBlockPerson();
  return (
    <ActionSheet
      title={title}
      groups={[[
        { label: t("community.report"), icon: "info", onPress: () => openReport(targetType, targetKey) },
        ...(blockUsername && !busy ? [{ label: t("community.block"), icon: "close" as const, destructive: true, onPress: () => ask(blockUsername, goBack) }] : []),
      ]]}
    >
      {(open) => <>{dialog}<IconButton accessibilityLabel={t("community.reportMenu")} name="more" onPress={open} /></>}
    </ActionSheet>
  );
}

export function ReportContentScreen({ targetType, targetKey }: { targetType: ReportTargetType; targetKey: string }) {
  const t = useT();
  const { colors } = useTheme();
  const { show } = useToast();
  const navigation = useNavigation();
  const { user } = useAuth();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send() {
    if (!reason || busy) return;
    setError("");
    setBusy(true);
    try {
      await submitContentReport({
        targetType,
        targetKey,
        reason,
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(!user && email.trim() ? { email: email.trim() } : {}),
      });
      show(t("community.reportSent"), "success");
      if (navigation.isFocused()) goBack();
      else setBusy(false);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : t("shell.connectFailedShort"));
      setBusy(false);
    }
  }

  return (
    <Screen top={false} bottom>
      <Stack.Screen options={{ headerShown: true, title: t("community.reportTitle") }} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
          <Text {...dynamicType} style={[typography.body, { color: colors.text }]}>{t("community.reportIntro")}</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel={t("community.reportReasonLabel")}>
            {REPORT_REASONS.map((value) => (
              <Pressable key={value} accessibilityRole="radio" accessibilityState={{ selected: reason === value, disabled: busy }} disabled={busy} onPress={() => setReason(value)} style={styles.reason}>
                {reason === value ? <Icon name="confirm" size={20} color={colors.accent} /> : <View style={[styles.radio, { borderColor: colors.textDim }]} />}
                <Text {...dynamicType} style={[typography.body, { color: colors.text }]}>{t(`community.reportReason.${value}`)}</Text>
              </Pressable>
            ))}
          </View>
          <Input multiline maxLength={REPORT_NOTE_MAX} placeholder={t("community.reportNote")} accessibilityLabel={t("community.reportNote")} value={note} onChangeText={setNote} editable={!busy} style={styles.note} />
          {!user ? <Input keyboardType="email-address" autoCapitalize="none" autoComplete="email" placeholder={t("community.reportEmail")} accessibilityLabel={t("community.reportEmail")} value={email} onChangeText={setEmail} editable={!busy} /> : null}
          {error ? <Text accessibilityRole="alert" selectable style={{ color: colors.danger }}>{error}</Text> : null}
          <Button label={t("community.reportSend")} loading={busy} disabled={busy || !reason} onPress={() => void send()} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: spacing.xl, gap: spacing.lg },
  reason: { minHeight: minimumTouchTarget, flexDirection: "row", alignItems: "center", gap: spacing.md },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2 },
  note: { minHeight: 120 },
});
