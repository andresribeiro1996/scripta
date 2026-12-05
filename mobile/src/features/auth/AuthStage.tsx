import { Children, createContext, Fragment, isValidElement, useContext, useState, type ComponentProps, type ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View, type ViewStyle } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withOpacity } from "@scripta/shared/themes";
import { Text } from "../../ui/Text";
import { BrandMark, FormScroll, Input, Screen } from "../../ui";
import { Icon } from "../../ui/icon";
import { dynamicType, minimumTouchTarget, radii, spacing, typography, useTheme } from "../../ui/theme";

export function AuthStage({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  const { colors } = useTheme();
  return (
    <Screen bottom>
      <FormScroll contentContainerStyle={styles.page}>
        <View style={styles.column}>
          <View style={styles.lockup}>
            <BrandMark size={28} />
            <Text display={false} style={[styles.brand, { color: colors.text }]}>Atmyshelf</Text>
          </View>
          {children}
        </View>
        {footer}
      </FormScroll>
    </Screen>
  );
}

export function AuthHeading({ title, subtitle, tone = "dim" }: { title: string; subtitle?: string; tone?: "dim" | "text" | "danger" }) {
  const { colors } = useTheme();
  return (
    <View style={styles.headingBlock}>
      <Text accessibilityRole="header" display={false} style={[styles.heading, { color: withOpacity(colors.text, 0.85) }]}>{title}</Text>
      {subtitle ? (
        <Text
          accessibilityRole={tone === "danger" ? "alert" : undefined}
          accessibilityLiveRegion={tone === "text" ? "polite" : undefined}
          style={[styles.subtitle, { color: tone === "danger" ? colors.danger : tone === "text" ? colors.text : colors.textDim }]}
        >
          {subtitle}
        </Text>
      ) : null}
    </View>
  );
}

export function AuthServerError({ message }: { message: string | null }) {
  const { colors } = useTheme();
  if (!message) return null;
  return (
    <Text accessibilityLiveRegion="polite" accessibilityRole="alert" selectable style={[styles.serverError, { backgroundColor: colors.dangerSoft, color: colors.text }]}>{message}</Text>
  );
}

const GroupFocus = createContext<(focused: boolean) => void>(() => {});

export function AuthFieldGroup({ invalid, children }: { invalid: boolean; children: ReactNode }) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  const borderColor = invalid ? colors.danger : focused ? withOpacity(colors.text, 0.65) : colors.border;
  return (
    <GroupFocus.Provider value={setFocused}>
      <View style={[styles.group, { backgroundColor: colors.surface, borderColor }]}>
        {Children.toArray(children).filter(isValidElement).map((child, index) => (
          <Fragment key={child.key}>
            {index ? <View style={[styles.hairline, { backgroundColor: colors.border }]} /> : null}
            {child}
          </Fragment>
        ))}
      </View>
    </GroupFocus.Provider>
  );
}

export function AuthField({ onFocus, onBlur, ...props }: Omit<ComponentProps<typeof Input>, "label" | "error" | "hint" | "style">) {
  const setFocused = useContext(GroupFocus);
  return (
    <Input
      {...props}
      style={styles.groupedField}
      onFocus={(event) => { setFocused(true); onFocus?.(event); }}
      onBlur={(event) => { setFocused(false); onBlur?.(event); }}
    />
  );
}

export function AuthNotes({ notes }: { notes: { error?: string; hint?: string }[] }) {
  const { colors } = useTheme();
  const shown = notes.filter((note) => note.error || note.hint);
  if (!shown.length) return null;
  return (
    <View style={styles.notes}>
      {shown.map((note) => (
        <Text key={note.error || note.hint} accessibilityLiveRegion="polite" {...dynamicType} style={[styles.note, { color: note.error ? colors.danger : colors.textDim }]}>{note.error || note.hint}</Text>
      ))}
    </View>
  );
}

export function AuthPill({ label, kind = "submit", loading = false, disabled = false, onPress }: { label: string; kind?: "submit" | "google"; loading?: boolean; disabled?: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  const submit = kind === "submit";
  const color = submit ? colors.background : colors.text;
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
        submit
          ? { backgroundColor: colors.text, borderColor: colors.text }
          : { backgroundColor: pressed ? colors.surfacePressed : colors.surface, borderColor: colors.border },
        { opacity: unavailable ? 0.55 : submit && pressed ? 0.85 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] },
      ]}
    >
      {loading ? <ActivityIndicator color={color} /> : <>
        {submit ? null : <GoogleLogo />}
        <Text {...dynamicType} style={[styles.pillText, { color }]}>{label}</Text>
        {submit ? <Icon name="arrowForward" size={18} color={color} /> : null}
      </>}
    </Pressable>
  );
}

export function AuthLink({ label, onPress, disabled = false, small = false, role = "link", style }: { label: string; onPress: () => void; disabled?: boolean; small?: boolean; role?: "link" | "button"; style?: ViewStyle }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole={role}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.link, style, { opacity: disabled ? 0.55 : pressed ? 0.6 : 1 }]}
    >
      <Text {...dynamicType} style={[small ? styles.small : typography.body, styles.underline, { color: colors.text, textDecorationColor: colors.accent }]}>{label}</Text>
    </Pressable>
  );
}

export function AuthDivider({ label }: { label: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.dividerRow}>
      <View style={[styles.dividerLine, { backgroundColor: colors.border }]} />
      <Text {...dynamicType} style={[styles.note, { color: colors.textDim }]}>{label}</Text>
      <View style={[styles.dividerLine, { backgroundColor: colors.border }]} />
    </View>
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

export const authSmallText = { fontSize: 13, lineHeight: 18 };

const styles = StyleSheet.create({
  page: { flexGrow: 1, alignItems: "center", paddingHorizontal: spacing.xxl, paddingTop: spacing.huge, paddingBottom: spacing.lg },
  column: { flex: 1, width: "100%", maxWidth: 400, justifyContent: "center" },
  lockup: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm, marginBottom: spacing.huge },
  brand: { fontSize: 18, lineHeight: 24, fontWeight: "700" },
  headingBlock: { marginBottom: spacing.xxl + spacing.xs },
  heading: { fontSize: 30, lineHeight: 36, fontWeight: "200", letterSpacing: -0.45, textAlign: "center" },
  subtitle: { ...typography.body, marginTop: spacing.sm, textAlign: "center" },
  serverError: { ...typography.body, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm + 2, marginBottom: spacing.xl },
  group: { borderWidth: 1, borderRadius: 24, overflow: "hidden" },
  groupedField: { borderWidth: 0, borderRadius: 0, backgroundColor: "transparent", minHeight: 56, justifyContent: "center" },
  hairline: { height: StyleSheet.hairlineWidth },
  notes: { gap: spacing.xs, marginTop: spacing.md, paddingHorizontal: spacing.xs },
  note: { ...typography.caption },
  small: authSmallText,
  link: { minHeight: minimumTouchTarget, justifyContent: "center" },
  underline: { textDecorationLine: "underline" },
  pill: { minHeight: 52, borderRadius: radii.full, borderWidth: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.md, paddingHorizontal: spacing.lg },
  pillText: { ...typography.body, fontWeight: "500" },
  dividerRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, marginVertical: spacing.xl },
  dividerLine: { flex: 1, height: StyleSheet.hairlineWidth },
});
