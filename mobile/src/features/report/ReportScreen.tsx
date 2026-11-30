import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { Image } from "expo-image";
import { File } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import * as Updates from "expo-updates";
import { Redirect, router, Stack } from "expo-router";
import { REPORT_MESSAGE_MAX, reportBuildLine, reportFieldEntries, type ReportKind } from "@scripta/shared";
import { Text } from "../../ui/Text";
import { apiClient } from "../../core/api";
import { ApiError } from "../../core/apiClient";
import { useAuth } from "../../core/auth";
import { Button, Input, Screen, useToast } from "../../ui";
import { radii, spacing, typography, useTheme } from "../../ui/theme";
import { useT } from "../../i18n";
import { mobileReportBuild } from "./buildInfo";
import { REPORT_SCREENS } from "./reportCopy";

const build = mobileReportBuild({
  os: Platform.OS === "ios" ? "ios" : "android",
  release: Platform.OS === "android" ? Platform.constants.Release : String(Platform.Version),
  runtimeVersion: Updates.runtimeVersion ?? null,
  updateId: Updates.updateId ?? null,
  isEmbeddedLaunch: Updates.isEmbeddedLaunch || __DEV__,
});

export function ReportScreen({ kind }: { kind: ReportKind }) {
  const t = useT();
  const copy = REPORT_SCREENS[kind];
  const { user, ready } = useAuth();
  const { colors } = useTheme();
  const { show } = useToast();
  const [message, setMessage] = useState("");
  const [screenshot, setScreenshot] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (ready && !user) return <Redirect href={{ pathname: "/login", params: { returnTo: copy.route } }} />;

  const words = {
    build: t("shell.reportBugWordBuild"),
    update: t("shell.reportBugWordUpdate"),
    builtIn: t("shell.reportBugWordBuiltIn"),
    commit: t("shell.reportBugWordCommit"),
    unknown: t("shell.reportBugWordUnknown"),
  };

  async function pickScreenshot() {
    setError("");
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) { setError(t("shell.photoAccessOffAdd")); return; }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: false, quality: 0.8 });
    const asset = result.canceled ? undefined : result.assets[0];
    if (asset) setScreenshot(asset.uri);
  }

  async function send() {
    if (busy) return;
    setError(""); setBusy(true);
    try {
      const form = new FormData();
      for (const [name, value] of reportFieldEntries({ ...build, kind, message: message.trim() })) form.append(name, value);
      if (screenshot) form.append("screenshot", new File(screenshot));
      await apiClient.request<{ id: string }>("/reports", { method: "POST", body: form, auth: true });
      show(t(copy.sent), "success");
      router.back();
    } catch (reason) {
      const text = reason instanceof ApiError ? reason.message : t("shell.connectFailedShort");
      setError(text);
      show(text, "error");
    } finally { setBusy(false); }
  }

  return <Screen top={false} bottom><Stack.Screen options={{ headerShown: true, title: t(copy.title) }} />
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: spacing.xl, gap: spacing.lg }}>
        <Text style={[typography.body, { color: colors.text }]}>{t(copy.intro)}</Text>
        <Input multiline maxLength={REPORT_MESSAGE_MAX} placeholder={t(copy.placeholder)} accessibilityLabel={t(copy.title)} value={message} onChangeText={setMessage} editable={!busy} style={{ minHeight: 144 }} />
        {screenshot ? <View style={{ gap: spacing.md, alignItems: "flex-start" }}>
          <Image source={{ uri: screenshot }} contentFit="cover" style={{ width: 120, height: 120, borderRadius: radii.md }} />
          <Button label={t("shell.reportBugRemoveScreenshot")} variant="secondary" disabled={busy} onPress={() => setScreenshot(null)} />
        </View> : <Button label={t("shell.reportBugAddScreenshot")} variant="secondary" icon="image" disabled={busy} onPress={() => void pickScreenshot()} />}
        <Text style={[typography.caption, { color: colors.textDim }]}>{t("shell.reportBugAlsoSent", { build: reportBuildLine(build, words) })}</Text>
        {error ? <Text accessibilityRole="alert" selectable style={{ color: colors.danger }}>{error}</Text> : null}
        <Button label={t("shell.reportBugSend")} loading={busy} disabled={busy || !message.trim()} onPress={() => void send()} />
      </ScrollView>
    </KeyboardAvoidingView>
  </Screen>;
}
