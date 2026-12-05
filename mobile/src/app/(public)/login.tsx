import { authFieldErrors, passwordHint, usernameHint } from "@scripta/shared";
import { afterSignIn, startAuthNavigation } from "../../features/auth/navigation";
import { useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View, type TextInputInstance } from "react-native";
import { Text } from "../../ui/Text";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { GoogleSignInCancelledError, useAuth } from "../../core/auth";
import { ApiError, apiClient } from "../../core/api";
import { Screen } from "../../ui";
import { Icon } from "../../ui/icon";
import { dynamicType, minimumTouchTarget, spacing, useTheme } from "../../ui/theme";
import { AuthDivider, AuthField, AuthFieldGroup, AuthHeading, AuthLink, AuthNotes, AuthPill, AuthServerError, AuthStage, authSmallText } from "../../features/auth/AuthStage";
import { useLocale, useT } from "../../i18n";

export default function LoginPage() {
  const locale = useLocale();
  const t = useT();
  const { returnTo, notice } = useLocalSearchParams<{ returnTo?: string; notice?: string }>();
  const { ready, user, signUp, signIn, signInWithGoogle } = useAuth();
  const { colors } = useTheme();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [identifier, setIdentifier] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const locked = useRef(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [noticeDismissed, setNoticeDismissed] = useState(false);
  const identifierRef = useRef<TextInputInstance>(null);
  const usernameRef = useRef<TextInputInstance>(null);
  const passwordRef = useRef<TextInputInstance>(null);

  const health = useQuery({
    queryKey: ["health"],
    queryFn: () => apiClient.request<{ status: string }>("/health"),
    retry: false,
  });

  // Same "let the backend say whether Google sign-in is configured"
  // pattern as the PWA's LoginPage — no hardcoded assumption here either.
  const providers = useQuery({
    queryKey: ["auth-providers"],
    queryFn: () => apiClient.request<{ google: boolean }>("/auth/providers"),
    retry: false,
  });

  if (!ready) {
    return (
      <Screen bottom style={styles.center}>
        <ActivityIndicator size="large" color={colors.accent} />
      </Screen>
    );
  }
  if (user) {
    const next = afterSignIn(user.username);
    return <Redirect href={next.href as never} withAnchor={next.withAnchor} />;
  }

  const onSubmit = async () => {
    if (locked.current) return;
    const errors = authFieldErrors(mode, identifier, username, password, locale);
    setFieldErrors(errors);
    if (Object.keys(errors).length) {
      if (errors.identifier) identifierRef.current?.focus();
      else if (errors.username) usernameRef.current?.focus();
      else passwordRef.current?.focus();
      return;
    }
    locked.current = true;
    setNoticeDismissed(true);
    startAuthNavigation(returnTo, mode === "signup");
    setBusy(true);
    setError(null);
    try {
      if (mode === "signup") await signUp(identifier.trim(), username.trim(), password);
      else await signIn(identifier.trim(), password);
    } catch (e) {
      if (e instanceof ApiError && e.field) setFieldErrors({ [e.field]: e.message });
      else setError(e instanceof TypeError ? t("shell.connectFailed") : e instanceof Error ? e.message : t("shell.signInFailed"));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };

  const onGoogleSignIn = async () => {
    if (locked.current) return;
    locked.current = true;
    startAuthNavigation(returnTo, false);
    setGoogleBusy(true);
    setError(null);
    try {
      await signInWithGoogle();
    } catch (e) {
      if (!(e instanceof GoogleSignInCancelledError)) {
        setError(e instanceof Error ? e.message : t("shell.googleSignInFailed"));
      }
    } finally {
      locked.current = false;
      setGoogleBusy(false);
    }
  };

  const switchMode = () => {
    if (locked.current) return;
    setMode(mode === "login" ? "signup" : "login");
    setNoticeDismissed(true);
    setError(null);
    setFieldErrors({});
  };
  const fieldBusy = busy || googleBusy;

  return (
    <AuthStage
      footer={
        <Pressable
          accessibilityRole="link"
          onPress={() => router.push("/daily")}
          style={({ pressed }) => [styles.daily, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Icon name="play" size={16} color={colors.textDim} />
          <Text {...dynamicType} style={[authSmallText, { color: colors.textDim }]}>{t("shell.playTodaysChapter")}</Text>
          <Icon name="chevronRight" size={16} color={colors.textDim} />
        </Pressable>
      }
    >
      {/* Only worth the user's attention when the server is actually
          unreachable — "server ok" is a developer's line, not a reader's. */}
      <AuthHeading
        title={mode === "login" ? t("shell.loginWelcome") : t("shell.signupHeading")}
        {...(health.isError
          ? { subtitle: t("shell.serverUnreachableLogin"), tone: "danger" as const }
          : notice === "password-changed" && !noticeDismissed
            ? { subtitle: t("shell.passwordChanged"), tone: "text" as const }
            : { subtitle: t("shell.tagline") })}
      />
      <AuthServerError message={error} />

      <AuthFieldGroup invalid={Object.values(fieldErrors).some(Boolean)}>
        <AuthField
          key="identifier"
          ref={identifierRef}
          editable={!fieldBusy}
          accessibilityLabel={mode === "signup" ? t("shell.email") : t("shell.emailOrUsername")}
          accessibilityHint={fieldErrors.identifier || undefined}
          value={identifier}
          onChangeText={(value) => { setIdentifier(value); setFieldErrors({ ...fieldErrors, identifier: "" }); }}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete={mode === "signup" ? "email" : "username"}
          textContentType={mode === "signup" ? "emailAddress" : "username"}
          keyboardType={mode === "signup" ? "email-address" : "default"}
          returnKeyType="next"
          onSubmitEditing={() => (mode === "signup" ? usernameRef : passwordRef).current?.focus()}
          submitBehavior="submit"
          placeholder={mode === "signup" ? t("shell.emailPlaceholder") : t("shell.emailOrUsername")}
        />
        {mode === "signup" ? (
          <AuthField
            key="username"
            ref={usernameRef}
            editable={!fieldBusy}
            accessibilityLabel={t("shell.username")}
            accessibilityHint={fieldErrors.username || usernameHint(locale)}
            value={username}
            onChangeText={(value) => { setUsername(value); setFieldErrors({ ...fieldErrors, username: "" }); }}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username-new"
            textContentType="username"
            returnKeyType="next"
            onSubmitEditing={() => passwordRef.current?.focus()}
            submitBehavior="submit"
            placeholder={t("shell.usernamePlaceholder")}
          />
        ) : null}
        <AuthField
          key={`password-${mode}`}
          ref={passwordRef}
          editable={!fieldBusy}
          accessibilityLabel={t("shell.password")}
          accessibilityHint={fieldErrors.password || (mode === "signup" ? passwordHint(locale) : undefined)}
          value={password}
          onChangeText={(value) => { setPassword(value); setFieldErrors({ ...fieldErrors, password: "" }); }}
          secureTextEntry
          // Without these, iOS offers neither Keychain autofill nor
          // "save this password" after a successful sign-in.
          autoComplete={mode === "signup" ? "new-password" : "current-password"}
          textContentType={mode === "signup" ? "newPassword" : "password"}
          returnKeyType="go"
          onSubmitEditing={() => void onSubmit()}
          placeholder={mode === "signup" ? t("shell.passwordPlaceholder") : t("shell.password")}
        />
      </AuthFieldGroup>
      <AuthNotes
        notes={[
          { error: fieldErrors.identifier },
          ...(mode === "signup" ? [{ error: fieldErrors.username, hint: usernameHint(locale) }] : []),
          { error: fieldErrors.password, hint: mode === "signup" ? passwordHint(locale) : undefined },
        ]}
      />

      {mode === "login" ? (
        <AuthLink
          label={t("shell.forgotPassword")}
          small
          disabled={fieldBusy}
          onPress={() => router.push({ pathname: "/forgot-password", params: { email: identifier.includes("@") ? identifier : "" } })}
          style={styles.forgot}
        />
      ) : <View style={styles.forgotSpacer} />}

      <AuthPill
        label={mode === "signup" ? t("shell.createAccount") : t("shell.logIn")}
        loading={busy}
        disabled={googleBusy}
        onPress={() => void onSubmit()}
      />

      {providers.data?.google ? (
        <>
          <AuthDivider label={t("shell.or")} />
          <AuthPill kind="google" label={t("shell.continueWithGoogle")} loading={googleBusy} disabled={busy} onPress={() => void onGoogleSignIn()} />
        </>
      ) : null}

      <View style={styles.switchRow}>
        <Text {...dynamicType} style={[authSmallText, { color: colors.textDim }]}>
          {mode === "login" ? t("shell.newToAtmyshelf") : t("shell.alreadyHaveAccount")}
        </Text>
        <AuthLink label={mode === "login" ? t("shell.createAnAccount") : t("shell.logIn")} small role="button" disabled={fieldBusy} onPress={switchMode} />
      </View>
    </AuthStage>
  );
}

const styles = StyleSheet.create({
  center: { flexGrow: 1, justifyContent: "center", alignItems: "center", padding: spacing.xxl },
  forgot: { alignSelf: "flex-end", marginTop: spacing.xs, marginBottom: spacing.md },
  forgotSpacer: { height: spacing.xl },
  switchRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center", columnGap: spacing.xs, marginTop: spacing.xl },
  daily: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: minimumTouchTarget, paddingHorizontal: spacing.md, marginTop: spacing.xxl },
});
