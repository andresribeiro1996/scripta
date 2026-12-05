import { authDestination, startAuthNavigation } from "../features/auth/navigation";
import { useState } from "react";
import { isValidUsername, usernameHint } from "@scripta/shared";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Redirect, useLocalSearchParams } from "expo-router";
import { useAuth } from "../core/auth";
import { Screen } from "../ui";
import { spacing, useTheme } from "../ui/theme";
import { useLocale, useT } from "../i18n";
import { AuthField, AuthFieldGroup, AuthHeading, AuthNotes, AuthPill, AuthStage } from "../features/auth/AuthStage";

/** A Google sign-in with no username yet (`user.username === null`) is
 *  routed here by (app)/_layout.tsx's own guard before it's treated as
 *  fully signed in — the mobile equivalent of the PWA's RequireUsername
 *  (see backend/README's auth section: "the caller is expected to prompt
 *  for one via POST /auth/username before treating the account as fully
 *  set up"). A top-level route, not nested under (app)'s Tabs, so it
 *  never shows up as a tab. */
export default function ChooseUsernamePage() {
  const locale = useLocale();
  const t = useT();
  const { returnTo } = useLocalSearchParams<{ returnTo?: string }>();
  const { ready, user, setUsername } = useAuth();
  const { colors } = useTheme();
  const [continueToAvatar, setContinueToAvatar] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!ready) {
    return (
      <Screen bottom style={styles.center}>
        <ActivityIndicator size="large" color={colors.accent} />
      </Screen>
    );
  }
  if (!user) return <Redirect href="/(public)/login" />;
  if (user.username) return <Redirect href={(continueToAvatar ? "/welcome-avatar" : authDestination()) as never} withAnchor={!continueToAvatar} />;

  const trimmed = value.trim();
  const invalid = !isValidUsername(value);
  const onSubmit = async () => {
    if (busy) return;
    startAuthNavigation(returnTo ?? authDestination(), true);
    setBusy(true);
    setError(null);
    setContinueToAvatar(true);
    try {
      await setUsername(trimmed);
    } catch (e) {
      setError(e instanceof TypeError ? t("shell.connectFailedShort") : e instanceof Error ? e.message : t("shell.usernameSaveFailed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthStage>
      <AuthHeading title={t("shell.chooseUsername")} subtitle={t("shell.chooseUsernameHint")} />
      <AuthFieldGroup invalid={!!error}>
        <AuthField
          key="username"
          accessibilityLabel={t("shell.username")}
          accessibilityHint={error ?? usernameHint(locale)}
          value={value}
          onChangeText={(next) => { setValue(next); setError(null); }}
          editable={!busy}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username-new"
          textContentType="username"
          returnKeyType="done"
          onSubmitEditing={() => { if (!invalid && !busy) void onSubmit(); }}
          placeholder={t("shell.usernamePlaceholder")}
        />
      </AuthFieldGroup>
      <AuthNotes notes={[{ error: error ?? undefined, hint: usernameHint(locale) }]} />
      <View style={styles.gap} />
      <AuthPill label={t("shell.continue")} loading={busy} disabled={invalid} onPress={() => void onSubmit()} />
    </AuthStage>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: "center", alignItems: "center", padding: spacing.xxl },
  gap: { height: spacing.xl },
});
