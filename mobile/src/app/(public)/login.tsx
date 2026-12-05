import { authFieldErrors, passwordHint, usernameHint } from "@scripta/shared";
import { afterSignIn, startAuthNavigation } from "../../features/auth/navigation";
import { useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View, type TextInputInstance } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withOpacity } from "@scripta/shared/themes";
import { Text } from "../../ui/Text";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { GoogleSignInCancelledError, useAuth } from "../../core/auth";
import { ApiError, apiClient } from "../../core/api";
import { BrandMark, FormScroll, Input, Screen } from "../../ui";
import { Icon } from "../../ui/icon";
import { dynamicType, minimumTouchTarget, radii, spacing, typography, useTheme } from "../../ui/theme";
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
  const [fieldFocused, setFieldFocused] = useState(false);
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
  const groupBorder = Object.values(fieldErrors).some(Boolean) ? colors.danger : fieldFocused ? withOpacity(colors.text, 0.65) : colors.border;
  const notes = [
    { error: fieldErrors.identifier },
    ...(mode === "signup" ? [{ error: fieldErrors.username, hint: usernameHint(locale) }] : []),
    { error: fieldErrors.password, hint: mode === "signup" ? passwordHint(locale) : undefined },
  ].filter((note) => note.error || note.hint);
  const focusProps = { onFocus: () => setFieldFocused(true), onBlur: () => setFieldFocused(false) };
  const divider = <View style={[styles.hairline, { backgroundColor: colors.border }]} />;

  return (
    <Screen bottom>
      <FormScroll contentContainerStyle={styles.page}>
        <View style={styles.column}>
          <View style={styles.lockup}>
            <BrandMark size={28} />
            <Text display={false} style={[styles.brand, { color: colors.text }]}>Atmyshelf</Text>
          </View>
          <Text accessibilityRole="header" display={false} style={[styles.heading, { color: withOpacity(colors.text, 0.85) }]}>
            {mode === "login" ? t("shell.loginWelcome") : t("shell.signupHeading")}
          </Text>
          {/* Only worth the user's attention when the server is actually
              unreachable — "server ok" is a developer's line, not a reader's. */}
          {health.isError ? (
            <Text accessibilityRole="alert" style={[styles.subtitle, { color: colors.danger }]}>
              {t("shell.serverUnreachableLogin")}
            </Text>
          ) : notice === "password-changed" && !noticeDismissed ? (
            <Text accessibilityLiveRegion="polite" style={[styles.subtitle, { color: colors.text }]}>
              {t("shell.passwordChanged")}
            </Text>
          ) : (
            <Text style={[styles.subtitle, { color: colors.textDim }]}>{t("shell.tagline")}</Text>
          )}

          {error ? (
            <Text accessibilityLiveRegion="polite" accessibilityRole="alert" style={[styles.serverError, { backgroundColor: colors.dangerSoft, color: colors.text }]}>{error}</Text>
          ) : null}

          <View style={[styles.group, { backgroundColor: colors.surface, borderColor: groupBorder }]}>
            <Input
              ref={identifierRef}
              {...focusProps}
              style={styles.groupedField}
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
              <>
                {divider}
                <Input
                  ref={usernameRef}
                  {...focusProps}
                  style={styles.groupedField}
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
              </>
            ) : null}
            {divider}
            <Input
              ref={passwordRef}
              key={mode}
              {...focusProps}
              style={styles.groupedField}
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
          </View>
          {notes.length ? (
            <View style={styles.notes}>
              {notes.map((note) => (
                <Text key={note.error || note.hint} accessibilityLiveRegion="polite" {...dynamicType} style={[styles.note, { color: note.error ? colors.danger : colors.textDim }]}>{note.error || note.hint}</Text>
              ))}
            </View>
          ) : null}

          {mode === "login" ? (
            <Pressable
              accessibilityRole="link"
              disabled={fieldBusy}
              onPress={() => router.push({ pathname: "/forgot-password", params: { email: identifier.includes("@") ? identifier : "" } })}
              style={({ pressed }) => [styles.forgot, { opacity: pressed ? 0.6 : 1 }]}
            >
              <Text {...dynamicType} style={[styles.link, { color: colors.text, textDecorationColor: colors.accent }]}>{t("shell.forgotPassword")}</Text>
            </Pressable>
          ) : <View style={styles.forgotSpacer} />}

          <Pill
            label={mode === "signup" ? t("shell.createAccount") : t("shell.logIn")}
            filled
            loading={busy}
            disabled={googleBusy}
            onPress={() => void onSubmit()}
          />

          {providers.data?.google ? (
            <>
              <View style={styles.orRow}>
                <View style={[styles.orLine, { backgroundColor: colors.border }]} />
                <Text {...dynamicType} style={[styles.note, { color: colors.textDim }]}>{t("shell.or")}</Text>
                <View style={[styles.orLine, { backgroundColor: colors.border }]} />
              </View>
              <Pill label={t("shell.continueWithGoogle")} loading={googleBusy} disabled={busy} onPress={() => void onGoogleSignIn()} />
            </>
          ) : null}

          <View style={styles.switchRow}>
            <Text {...dynamicType} style={[styles.small, { color: colors.textDim }]}>
              {mode === "login" ? t("shell.newToAtmyshelf") : t("shell.alreadyHaveAccount")}
            </Text>
            <Pressable accessibilityRole="button" disabled={fieldBusy} onPress={switchMode} hitSlop={spacing.sm} style={({ pressed }) => [styles.switchLink, { opacity: pressed ? 0.6 : 1 }]}>
              <Text {...dynamicType} style={[styles.small, styles.link, { color: colors.text, textDecorationColor: colors.accent }]}>
                {mode === "login" ? t("shell.createAnAccount") : t("shell.logIn")}
              </Text>
            </Pressable>
          </View>
        </View>

        <Pressable
          accessibilityRole="link"
          onPress={() => router.push("/daily")}
          style={({ pressed }) => [styles.daily, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Icon name="play" size={16} color={colors.textDim} />
          <Text {...dynamicType} style={[styles.small, { color: colors.textDim }]}>{t("shell.playTodaysChapter")}</Text>
          <Icon name="chevronRight" size={16} color={colors.textDim} />
        </Pressable>
      </FormScroll>
    </Screen>
  );
}

function Pill({ label, filled = false, loading, disabled, onPress }: { label: string; filled?: boolean; loading: boolean; disabled: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  const color = filled ? colors.background : colors.text;
  const unavailable = disabled || loading;
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: unavailable, busy: loading }}
      disabled={unavailable}
      onPress={onPress}
      style={({ pressed }) => [
        styles.pill,
        filled
          ? { backgroundColor: colors.text, borderColor: colors.text }
          : { backgroundColor: pressed ? colors.surfacePressed : colors.surface, borderColor: colors.border },
        { opacity: unavailable ? 0.55 : filled && pressed ? 0.85 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] },
      ]}
    >
      {loading ? <ActivityIndicator color={color} /> : <>
        {filled ? null : <GoogleLogo />}
        <Text {...dynamicType} style={[styles.pillText, { color }]}>{label}</Text>
        {filled ? <Icon name="arrowForward" size={18} color={color} /> : null}
      </>}
    </Pressable>
  );
}

function GoogleLogo() {
  return (
    <Svg width={18} height={18} viewBox="0 0 18 18" accessibilityElementsHidden importantForAccessibility="no">
      <Path fill="#4285F4" d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.874 2.684-6.615z" />
      <Path fill="#34A853" d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z" />
      <Path fill="#FBBC05" d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" />
      <Path fill="#EA4335" d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z" />
    </Svg>
  );
}

const styles = StyleSheet.create({
  center: { flexGrow: 1, justifyContent: "center", alignItems: "center", padding: spacing.xxl },
  page: { flexGrow: 1, alignItems: "center", paddingHorizontal: spacing.xxl, paddingTop: spacing.huge, paddingBottom: spacing.lg },
  column: { flex: 1, width: "100%", maxWidth: 400, justifyContent: "center" },
  lockup: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm, marginBottom: spacing.huge },
  brand: { fontSize: 18, lineHeight: 24, fontWeight: "700" },
  heading: { fontSize: 30, lineHeight: 36, fontWeight: "200", letterSpacing: -0.45, textAlign: "center" },
  subtitle: { ...typography.body, marginTop: spacing.sm, marginBottom: spacing.xxl + spacing.xs, textAlign: "center" },
  serverError: { ...typography.body, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm + 2, marginBottom: spacing.xl },
  group: { borderWidth: 1, borderRadius: 24, overflow: "hidden" },
  groupedField: { borderWidth: 0, borderRadius: 0, backgroundColor: "transparent", minHeight: 56, justifyContent: "center" },
  hairline: { height: StyleSheet.hairlineWidth },
  notes: { gap: spacing.xs, marginTop: spacing.md, paddingHorizontal: spacing.xs },
  note: { ...typography.caption },
  forgot: { alignSelf: "flex-end", minHeight: minimumTouchTarget, justifyContent: "center", marginTop: spacing.xs, marginBottom: spacing.md },
  forgotSpacer: { height: spacing.xl },
  link: { textDecorationLine: "underline" },
  small: { fontSize: 13, lineHeight: 18 },
  pill: { minHeight: 52, borderRadius: radii.full, borderWidth: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.md, paddingHorizontal: spacing.lg },
  pillText: { ...typography.body, fontWeight: "500" },
  orRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, marginVertical: spacing.xl },
  orLine: { flex: 1, height: StyleSheet.hairlineWidth },
  switchRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center", columnGap: spacing.xs, marginTop: spacing.xl },
  switchLink: { minHeight: minimumTouchTarget, justifyContent: "center" },
  daily: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: minimumTouchTarget, paddingHorizontal: spacing.md, marginTop: spacing.xxl },
});
