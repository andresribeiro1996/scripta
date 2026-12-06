import { createContext, memo, type ReactNode, type Ref, type RefObject, useCallback, useContext, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, TextInput, type TextInputProps, View, type ViewStyle, type HostInstance, type ScrollViewInstance, type TextInputInstance } from "react-native";
import { SvgXml } from "react-native-svg";
import { Text } from "./Text";
import MenuView, { type MenuAction } from "@expo/ui/community/menu";
import PagerView from "react-native-pager-view";
import { Icon, type IconName } from "./icon";
import SegmentedControl from "@expo/ui/community/segmented-control";
import { Host, SegmentedButton, SingleChoiceSegmentedButtonRow, Text as ComposeText } from "@expo/ui/jetpack-compose";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { errorHaptic, successHaptic } from "./haptics";
import { fontStyleFor } from "./fontStyle";
import { revealOffset } from "./keyboardScroll";
import { SYSTEM_FAMILY } from "./systemFont";
import { dynamicType, minimumTouchTarget, radii, spacing, typography, useReducedMotion, useTheme } from "./theme";
import { themeDecor, withOpacity, type ThemeColors, type ThemeId } from "@scripta/shared/themes";
import { decorLayerStyle, pieceStyle } from "./decorLayout";
import { useT } from "../i18n";

const AnimatedPagerView = Animated.createAnimatedComponent(PagerView);

const DecorLayer = memo(function DecorLayer({ id, colors, top, bottom, insetTop, insetBottom }: { id: ThemeId; colors: ThemeColors; top: boolean; bottom: boolean; insetTop: number; insetBottom: number }) {
  const decor = themeDecor(id, colors);
  if (!decor) return null;
  return (
    <View pointerEvents="none" style={decorLayerStyle(top, bottom, { top: insetTop, bottom: insetBottom })}>
      {decor.frame?.lines.map((line) => (
        <View
          key={line.inset}
          style={{ position: "absolute", top: line.inset, left: line.inset, right: line.inset, bottom: line.inset, borderWidth: line.width, borderRadius: line.radius, borderColor: withOpacity(decor.frame!.color, line.opacity) }}
        />
      ))}
      {decor.pieces.map((piece, index) => (
        <SvgXml key={index} xml={piece.svg} width={piece.width === "full" ? "100%" : piece.width} height={piece.height} style={pieceStyle(piece)} />
      ))}
    </View>
  );
});

// Every screen root: paints the themed background and pays whichever safe-area
// insets nothing else is covering.
//
// `top` is false wherever a native stack header sits above the screen — the
// header already clears the status bar, and paying the inset again pushes the
// content down by it twice. `bottom` is for routes outside the tab shell, where
// no tab bar is reserving the home-indicator strip.
export function Screen({
  children,
  top = true,
  bottom = false,
  style,
}: {
  children: ReactNode;
  top?: boolean;
  bottom?: boolean;
  style?: ViewStyle;
}) {
  const { colors, id } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        { flex: 1, backgroundColor: colors.background },
        top ? { paddingTop: insets.top } : null,
        bottom ? { paddingBottom: insets.bottom } : null,
        style,
      ]}
    >
      <DecorLayer id={id} colors={colors} top={top} bottom={bottom} insetTop={insets.top} insetBottom={insets.bottom} />
      {children}
    </View>
  );
}

// Every Input inside a FormScroll asks to be shown when it takes focus. Null
// outside one — an Input in a sheet or a filter row scrolls with whatever
// contains it, and must not reach for a scroll view that isn't there.
const RevealField = createContext<((field: HostInstance) => void) | null>(null);

// A scroll view that keeps the focused field above the keyboard.
//
// KeyboardAvoidingView alone only shrinks its container, and shrinking is not
// scrolling: move to the next field while the keyboard is already up and
// nothing re-runs, so that field stays under it. Android's own
// scroll-to-focused-child lands the field flush against the keyboard's top
// edge — its hint and error text still hidden underneath — and iOS has no
// equivalent at all. So the avoiding view stays (without it a device where
// this measurement fails would have no keyboard handling at all) and the
// scroll below adds what it doesn't do. Measuring the keyboard rather than
// assuming the window resized is what makes the two compose: where the frame
// did shrink, the overlap comes out at zero and only the margin is added.
export function FormScroll({
  children,
  contentContainerStyle,
  scrollToEnd = false,
}: {
  children: ReactNode;
  contentContainerStyle?: ViewStyle;
  scrollToEnd?: boolean;
}) {
  const frame = useRef<HostInstance>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  // The content view, not the scroll view: a field's offset has to be measured
  // against what scrolls, or every measurement moves with the scroll itself.
  const content = useRef<HostInstance>(null);
  const focused = useRef<HostInstance | null>(null);
  const scrollY = useRef(0);
  const [overlap, setOverlap] = useState(0);
  const overlapRef = useRef(0);
  overlapRef.current = overlap;

  const reveal = useCallback((field: HostInstance | null) => {
    if (field) focused.current = field;
    const target = focused.current;
    if (!target || !content.current || !frame.current) return;
    frame.current.measureInWindow((_x, _y, _width, height) => {
      target.measureLayout(
        content.current!,
        (_left, top, _fieldWidth, fieldHeight) => {
          const next = revealOffset(
            { top, height: fieldHeight },
            { scrollY: scrollY.current, height: Math.max(0, height - overlapRef.current) },
            spacing.lg,
          );
          if (next !== null) scroll.current?.scrollTo({ y: next, animated: true });
        },
        () => {},
      );
    });
  }, []);

  useEffect(() => {
    if (scrollToEnd) requestAnimationFrame(() => scroll.current?.scrollToEnd({ animated: true }));
  }, [scrollToEnd]);

  useEffect(() => {
    const measureOverlap = (keyboardTop: number) => {
      frame.current?.measureInWindow((_x, y, _width, height) => {
        setOverlap(Math.max(0, Math.min(height, y + height - keyboardTop)));
        // The scroll has to wait for the padding below to exist, or there is
        // nothing to scroll into.
        requestAnimationFrame(() => reveal(null));
      });
    };
    const shown = Keyboard.addListener("keyboardDidShow", (event) => measureOverlap(event.endCoordinates.screenY));
    const hidden = Keyboard.addListener("keyboardDidHide", () => {
      focused.current = null;
      setOverlap(0);
    });
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, [reveal]);

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.grow}>
      <View ref={frame} style={styles.grow}>
        <ScrollView
          ref={scroll}
          innerViewRef={content as RefObject<HostInstance>}
          keyboardShouldPersistTaps="handled"
          onScroll={(event) => { scrollY.current = event.nativeEvent.contentOffset.y; }}
          scrollEventThrottle={16}
          contentContainerStyle={[contentContainerStyle, overlap > 0 ? { paddingBottom: overlap } : null]}
        >
          <RevealField.Provider value={reveal}>{children}</RevealField.Provider>
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
}

export type ButtonVariant = "primary" | "secondary" | "destructive";

export function Button({
  label,
  accessibilityLabel = label,
  variant = "primary",
  icon,
  loading = false,
  disabled = false,
  numberOfLines,
  onPress,
}: {
  label: string;
  accessibilityLabel?: string;
  variant?: ButtonVariant;
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  numberOfLines?: number;
  /** Omitted when the button is only a trigger — see Menu. */
  onPress?: () => void;
}) {
  const { colors } = useTheme();
  const unavailable = disabled || loading;
  const backgroundColor = variant === "primary" ? colors.accent : variant === "destructive" ? colors.danger : colors.surface;
  const color = variant === "primary" ? colors.onAccent : variant === "destructive" ? colors.onDanger : colors.text;

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled: unavailable, busy: loading }}
      disabled={unavailable}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        icon && styles.buttonWithIcon,
        {
          backgroundColor: pressed && variant === "secondary" ? colors.surfacePressed : backgroundColor,
          borderColor: variant === "secondary" ? colors.border : backgroundColor,
          opacity: unavailable ? 0.55 : 1,
          transform: [{ scale: pressed ? 0.98 : 1 }],
        },
      ]}
    >
      {loading ? <ActivityIndicator color={color} /> : <>
        {icon ? <Icon name={icon} size={18} color={color} /> : null}
        <Text {...dynamicType} numberOfLines={numberOfLines} style={[styles.buttonText, { color }]}>{label}</Text>
      </>}
    </Pressable>
  );
}

// An icon-only control. Exists mainly as a menu trigger and for header
// actions, where a text button would crowd the row — the accessibility label
// carries the meaning the glyph can't.
export function IconButton({
  name,
  accessibilityLabel,
  onPress,
  tone = "default",
  badge,
  disabled = false,
  label,
  framed = false,
}: {
  name: IconName;
  accessibilityLabel: string;
  label?: string;
  framed?: boolean;
  onPress?: () => void;
  tone?: "default" | "danger" | "accent";
  badge?: string | null;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  const t = useT();
  const color = tone === "danger" ? colors.danger : tone === "accent" ? colors.onAccent : colors.textDim;
  return (
    <Pressable
      accessibilityLabel={badge ? t("shell.badgeNew", { label: accessibilityLabel, badge, count: Number.parseInt(badge, 10) }) : accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => {
        const background = tone === "accent" ? (pressed ? colors.accentSoft : colors.accent) : pressed ? colors.surfacePressed : "transparent";
        return [
          styles.iconButton,
          framed && [styles.iconButtonFramed, { borderColor: tone === "accent" ? colors.accent : colors.border }],
          { backgroundColor: background, opacity: disabled ? 0.55 : 1 },
        ];
      }}
    >
      <Icon color={color} name={name} size={22} />
      {label ? <Text style={[typography.body, styles.iconButtonLabel, { color }]}>{label}</Text> : null}
      {badge ? <View style={[styles.tabBadge, styles.iconBadge, { backgroundColor: colors.accent }]}><Text style={[styles.tabBadgeText, { color: colors.onAccent }]}>{badge}</Text></View> : null}
    </Pressable>
  );
}

export function HeaderActions({ children }: { children: ReactNode }) {
  return <View style={styles.headerActions}>{children}</View>;
}

export function SaveStateButton({ busy, unsaved, onPress }: { busy: boolean; unsaved: boolean; onPress: () => void }) {
  const t = useT();
  return <IconButton disabled={busy || !unsaved} tone={unsaved ? "accent" : "default"} accessibilityLabel={busy ? t("shell.savingChanges") : unsaved ? t("shell.saveChanges") : t("shell.allChangesSaved")} name={!busy && !unsaved ? "confirm" : "save"} onPress={onPress} />;
}

export function Input({
  label,
  error,
  secureTextEntry,
  hint,
  // A leading glyph inside the field itself — for a search box, where the
  // glyph already says what a label would only repeat from the placeholder.
  icon,
  accessibilityLabel = label,
  editable = true,
  style,
  // Forwarded so a form can move focus to the next field on "next" — without
  // it there is no way to reach the underlying TextInput.
  ref,
  ...props
}: Omit<TextInputProps, "style"> & { label?: string; error?: string; hint?: string; icon?: IconName; ref?: Ref<TextInputInstance>; style?: ViewStyle }) {
  const { colors, fonts } = useTheme();
  const t = useT();
  const [visible, setVisible] = useState(false);
  const inputRef = useRef<TextInputInstance>(null);
  const fieldRef = useRef<HostInstance>(null);
  const reveal = useContext(RevealField);
  const [focused, setFocused] = useState(false);
  const clearable = props.returnKeyType === "search" && !!props.value && !!props.onChangeText;

  return (
    <View ref={fieldRef} style={styles.field}>
      {label ? <Text {...dynamicType} style={[styles.label, { color: colors.text }]}>{label}</Text> : null}
      <View style={[
        styles.inputBox,
        { backgroundColor: colors.surface, borderColor: error ? colors.danger : focused ? colors.accent : colors.border, opacity: editable ? 1 : 0.55 },
        style,
      ]}>
      {icon ? <View style={styles.inputIcon} pointerEvents="none"><Icon name={icon} size={18} color={colors.textDim} /></View> : null}
      <TextInput
        numberOfLines={props.multiline ? undefined : 1}
        {...props}
        ref={(node) => { inputRef.current = node; if (typeof ref === "function") ref(node); else if (ref) ref.current = node; }}
        secureTextEntry={secureTextEntry && !visible}
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled: !editable }}
        allowFontScaling
        editable={editable}
        onBlur={(event) => { setFocused(false); props.onBlur?.(event); }}
        onFocus={(event) => { setFocused(true); if (fieldRef.current) reveal?.(fieldRef.current); props.onFocus?.(event); }}
        placeholderTextColor={colors.textDim}
        selectionColor={colors.accent}
        style={[
          styles.input,
          { color: colors.text },
          props.multiline ? { textAlignVertical: "top" } : null,
          icon ? { paddingLeft: minimumTouchTarget } : null,
          secureTextEntry || clearable ? { paddingRight: minimumTouchTarget + spacing.sm } : null,
          fontStyleFor(fonts.text, "text", { fontSize: typography.input.fontSize }) ?? { fontFamily: SYSTEM_FAMILY },
        ]}
      />
      {secureTextEntry && <Pressable accessibilityRole="button" accessibilityLabel={visible ? t("shell.hidePassword") : t("shell.showPassword")} accessibilityState={{ disabled: !editable }}
        disabled={!editable} onPress={() => { setVisible(!visible); inputRef.current?.focus(); }}
        style={styles.inputTrailing}>
        <Icon name={visible ? "hidePassword" : "showPassword"} size={20} color={colors.textDim} />
      </Pressable>}
      {clearable ? <Pressable accessibilityRole="button" accessibilityLabel={t("shell.clearSearch")} onPress={() => props.onChangeText?.("")}
        style={styles.inputTrailing}>
        <Icon name="close" size={20} color={colors.textDim} />
      </Pressable> : null}
      </View>
      {hint && !error ? <Text {...dynamicType} style={[styles.help, { color: colors.textDim }]}>{hint}</Text> : null}
      {error ? <Text accessibilityLiveRegion="polite" {...dynamicType} style={[styles.help, { color: colors.danger }]}>{error}</Text> : null}
    </View>
  );
}

type OverlayProps = {
  visible: boolean;
  title: string;
  children: ReactNode;
  onClose: () => void;
  onDismiss?: () => void;
  closeAccessibilityLabel?: string;
};

export function SheetHeader({ title, onClose }: { title: string; onClose: () => void }) {
  const { colors } = useTheme();
  const t = useT();
  return (
    <View style={styles.overlayHeader}>
      <Text accessibilityRole="header" {...dynamicType} style={[styles.overlayTitle, { color: colors.text }]}>{title}</Text>
      <Pressable accessibilityLabel={t("shell.closeTitle", { title })} accessibilityRole="button" hitSlop={8} onPress={onClose} style={styles.closeButton}>
        <Text {...dynamicType} style={[styles.closeText, { color: colors.textDim }]}>{t("shell.close")}</Text>
      </Pressable>
    </View>
  );
}

function Overlay({ visible, title, children, onClose, onDismiss, closeAccessibilityLabel, sheet }: OverlayProps & { sheet: boolean }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const t = useT();
  const keyboardHiddenAt = useRef(0);
  const [keyboardUp, setKeyboardUp] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", () => setKeyboardUp(true));
    const hidden = Keyboard.addListener("keyboardDidHide", () => { keyboardHiddenAt.current = Date.now(); setKeyboardUp(false); });
    return () => { shown.remove(); hidden.remove(); };
  }, []);
  const requestClose = useCallback(() => {
    if (Keyboard.isVisible() || Date.now() - keyboardHiddenAt.current < 300) return;
    onClose();
  }, [onClose]);

  return (
    <Modal
      animationType={reducedMotion ? "none" : sheet ? "slide" : "fade"}
      onDismiss={onDismiss}
      onRequestClose={requestClose}
      transparent
      visible={visible}
    >
      <View style={[styles.overlay, sheet ? styles.sheetOverlay : styles.dialogOverlay]}>
        <Pressable
          accessibilityLabel={closeAccessibilityLabel ?? t("shell.closeTitle", { title })}
          accessibilityRole="button"
          onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]}
        />
        <View
          accessibilityViewIsModal
          style={[
            sheet ? styles.sheet : styles.dialog,
            { backgroundColor: colors.surface, borderColor: colors.border },
            // A sheet is flush to the bottom edge, so its own content has to
            // clear the home indicator — spacing.xxxl was a fixed guess at it.
            sheet ? { paddingBottom: (keyboardUp ? 0 : insets.bottom) + spacing.xl } : null,
          ]}
        >
          <SheetHeader title={title} onClose={onClose} />
          {children}
        </View>
      </View>
    </Modal>
  );
}

export function Sheet(props: OverlayProps) {
  return <Overlay {...props} sheet />;
}

export type ActionItem = { label: string; icon: IconName; destructive?: boolean; onPress: () => void };

export function useDismissThen(visible: boolean, onClose: () => void) {
  const pending = useRef<(() => void) | null>(null);
  const running = useRef(false);
  useEffect(() => {
    if (visible) running.current = false;
  }, [visible]);
  const then = (action: () => void) => {
    if (running.current) return;
    running.current = true;
    onClose();
    if (Platform.OS === "ios") pending.current = action;
    else action();
  };
  const onDismiss = () => {
    const action = pending.current;
    pending.current = null;
    action?.();
  };
  return { then, onDismiss };
}

export function ActionSheet({ title, groups, children }: {
  title: string;
  groups: ActionItem[][];
  children: (open: () => void) => ReactNode;
}) {
  const { colors } = useTheme();
  const [visible, setVisible] = useState(false);
  const close = useCallback(() => setVisible(false), []);
  const open = useCallback(() => setVisible(true), []);
  const { then, onDismiss } = useDismissThen(visible, close);
  return (
    <>
      {children(open)}
      <Sheet visible={visible} title={title} onClose={close} onDismiss={onDismiss}>
        <ScrollView style={styles.actionRows}>
          {groups.filter((group) => group.length > 0).map((group, index) => (
            <View key={index}>
              {index > 0 ? <View style={[styles.actionDivider, { backgroundColor: colors.border }]} /> : null}
              {group.map((item) => (
                <Pressable
                  key={item.label}
                  accessibilityRole="button"
                  onPress={() => then(item.onPress)}
                  style={({ pressed }) => [styles.actionRow, { backgroundColor: pressed ? colors.surfacePressed : "transparent" }]}
                >
                  <View style={[styles.actionTile, { backgroundColor: item.destructive ? colors.dangerSoft : colors.accentSoft }]}>
                    <Icon name={item.icon} size={18} color={item.destructive ? colors.danger : colors.accent} />
                  </View>
                  <Text {...dynamicType} style={[typography.body, styles.actionLabel, { color: item.destructive ? colors.danger : colors.text }]}>{item.label}</Text>
                </Pressable>
              ))}
            </View>
          ))}
        </ScrollView>
      </Sheet>
    </>
  );
}

export function Dialog(props: OverlayProps) {
  return <Overlay {...props} sheet={false} />;
}

export function ConfirmDialog({ visible, title, body, confirmLabel, cancelLabel, destructive = false, loading = false, error, onConfirm, onCancel }: { visible: boolean; title: string; body?: string; confirmLabel: string; cancelLabel?: string; destructive?: boolean; loading?: boolean; error?: string; onConfirm: () => void; onCancel: () => void }) {
  const { colors } = useTheme();
  const t = useT();
  return (
    <Dialog visible={visible} title={title} onClose={onCancel}>
      <View style={styles.confirm}>
        {body ? <Text {...dynamicType} style={[typography.body, { color: colors.textDim }]}>{body}</Text> : null}
        {error ? <Text accessibilityRole="alert" {...dynamicType} style={[typography.body, { color: colors.danger }]}>{error}</Text> : null}
        <Button label={confirmLabel} variant={destructive ? "destructive" : "primary"} loading={loading} onPress={onConfirm} />
        <Button label={cancelLabel ?? t("shell.cancel")} variant="secondary" disabled={loading} onPress={onCancel} />
      </View>
    </Dialog>
  );
}

export function ToggleSwitch({ value, onValueChange, accessibilityLabel, disabled = false }: { value: boolean; onValueChange: () => void; accessibilityLabel: string; disabled?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={onValueChange}
      style={[toggleStyles.switch, { backgroundColor: value ? colors.accent : colors.border }]}
    >
      <View style={[toggleStyles.thumb, { alignSelf: value ? "flex-end" : "flex-start" }]} />
    </Pressable>
  );
}

const toggleStyles = StyleSheet.create({
  switch: { width: 48, height: 28, borderRadius: radii.full, padding: 3, justifyContent: "center" },
  thumb: { width: 22, height: 22, borderRadius: radii.full, backgroundColor: "white" },
});

// The native segmented control — SwiftUI's segmented Picker on iOS, Compose's
// SingleChoiceSegmentedButtonRow on Android. Replaces the pairs of Buttons that
// were standing in for one.
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
}: {
  options: readonly { readonly value: T; readonly label: string }[];
  value: T;
  onChange: (value: T) => void;
  accessibilityLabel?: string;
}) {
  const { colors, mode } = useTheme();
  const index = Math.max(0, options.findIndex((option) => option.value === value));

  if (Platform.OS === "android") {
    const segmentColors = {
      activeContainerColor: colors.accentFill,
      activeContentColor: colors.text,
      inactiveContainerColor: colors.surface,
      inactiveContentColor: colors.text,
      activeBorderColor: colors.border,
      inactiveBorderColor: colors.border,
    };
    return (
      <View accessibilityLabel={accessibilityLabel} accessibilityRole="tablist">
        <Host matchContents={{ vertical: true }} colorScheme={mode}>
          <SingleChoiceSegmentedButtonRow>
            {options.map((option, position) => (
              <SegmentedButton key={option.value} selected={position === index} onClick={() => onChange(option.value)} colors={segmentColors}>
                <SegmentedButton.Label>
                  <ComposeText maxLines={1} overflow="ellipsis" softWrap={false}>{option.label}</ComposeText>
                </SegmentedButton.Label>
              </SegmentedButton>
            ))}
          </SingleChoiceSegmentedButtonRow>
        </Host>
      </View>
    );
  }

  return (
    <View accessibilityLabel={accessibilityLabel} accessibilityRole="tablist">
      <SegmentedControl
        appearance={mode}
        onValueChange={(label) => {
          const picked = options.find((option) => option.label === label);
          if (picked) onChange(picked.value);
        }}
        selectedIndex={index}
        tintColor={colors.accent}
        values={options.map((option) => option.label)}
      />
    </View>
  );
}

// Panes of content, swiped or tapped. A segmented control is the wrong
// component for this: on both platforms it selects an option or a filter —
// hence the checkmark Android draws in it — while moving between panes is what
// tabs are for, and tabs bring an indicator that tracks the finger mid-drag.
//
// The tab row stays visible because the swipe is an accelerator, never the only
// path: a gesture-only switch is invisible to a first-time user and unreachable
// with a screen reader or limited motor control.
//
// Android consumes swipes that start within a few dp of either screen edge as
// its back gesture. That is the platform's call, not a bug here.
export function SwipeableTabs<T extends string>({
  options,
  value,
  onChange,
  renderPage,
  accessibilityLabel,
}: {
  options: readonly { readonly value: T; readonly label: string; readonly badge?: number | string; readonly accessibilityLabel?: string }[];
  value: T;
  onChange: (value: T) => void;
  renderPage: (value: T, active: boolean) => ReactNode;
  accessibilityLabel?: string;
}) {
  const { colors } = useTheme();
  const t = useT();
  const reducedMotion = useReducedMotion();
  const pager = useRef<PagerView>(null);
  const [tabLayouts, setTabLayouts] = useState<readonly ({ x: number; width: number } | undefined)[]>([]);
  const index = Math.max(0, options.findIndex((option) => option.value === value));
  // position and offset arrive as separate keys on one native event, so they
  // are two values added together rather than one.
  //
  // Seeded with the mount index, NOT 0: these only ever move on a native page
  // scroll, and mounting straight onto a non-first page never fires one. Left
  // at 0, the indicator sat under the first tab while the pager, the value and
  // the page itself were all somewhere else, until the first swipe knocked it
  // into place.
  const position = useRef(new Animated.Value(index)).current;
  const offset = useRef(new Animated.Value(0)).current;
  const measured = options.length > 1 && options.every((_, optionIndex) => tabLayouts[optionIndex]);
  const progress = Animated.add(position, offset);
  const indicatorInput = options.map((_, optionIndex) => optionIndex);

  // The pager is the source of truth for which page is showing; tapping a tab
  // asks it to move and the selection follows from onPageSelected, so a tap and
  // a swipe land in exactly the same state.
  useEffect(() => {
    if (!pager.current) return;
    if (reducedMotion) pager.current.setPageWithoutAnimation(index);
    else pager.current.setPage(index);
  }, [index, reducedMotion]);

  return (
    <View style={styles.grow}>
      <View
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="tablist"
        style={[styles.tabRow, { borderBottomColor: colors.border }]}
      >
        {options.map((option, optionIndex) => {
          const selected = option.value === value;
          return (
            <Pressable
              accessibilityLabel={option.accessibilityLabel ?? (option.badge ? t("shell.badgeRemaining", { label: option.label, badge: option.badge, count: Number.parseInt(String(option.badge), 10) }) : option.label)}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              key={option.value}
              onLayout={(event) => {
                const { x, width } = event.nativeEvent.layout;
                setTabLayouts((previous) => previous[optionIndex]?.x === x && previous[optionIndex]?.width === width ? previous : Object.assign([...previous], { [optionIndex]: { x, width } }));
              }}
              onPress={() => reducedMotion ? pager.current?.setPageWithoutAnimation(optionIndex) : pager.current?.setPage(optionIndex)}
              style={({ pressed }) => [
                styles.tab,
                { backgroundColor: pressed ? colors.surfacePressed : "transparent" },
              ]}
            >
              <Text
                {...dynamicType}
                numberOfLines={1}
                style={[typography.body, styles.tabLabel, { color: selected ? colors.accent : colors.textDim }]}
              >
                {option.label}
              </Text>
              {option.badge ? <View style={[styles.tabBadge, { backgroundColor: colors.accent }]}><Text style={[styles.tabBadgeText, { color: colors.onAccent }]}>{option.badge}</Text></View> : null}
            </Pressable>
          );
        })}
        {measured ? (
          <Animated.View
            style={[
              styles.tabIndicator,
              {
                backgroundColor: colors.accent,
                transform: [
                  { translateX: progress.interpolate({ inputRange: indicatorInput, outputRange: options.map((_, optionIndex) => tabLayouts[optionIndex]!.x + tabLayouts[optionIndex]!.width / 2 - 0.5) }) },
                  { scaleX: progress.interpolate({ inputRange: indicatorInput, outputRange: options.map((_, optionIndex) => tabLayouts[optionIndex]!.width) }) },
                ],
              },
            ]}
          />
        ) : null}
      </View>
      <View style={styles.grow}>
        <AnimatedPagerView
          initialPage={index}
          onPageScroll={Animated.event([{ nativeEvent: { position, offset } }], { useNativeDriver: true })}
          onPageSelected={(event) => {
            const picked = options[event.nativeEvent.position];
            if (picked && picked.value !== value) onChange(picked.value);
          }}
          ref={pager}
          style={styles.grow}
        >
          {options.map((option) => (
            <View collapsable={false} key={option.value} style={styles.grow}>
              {renderPage(option.value, option.value === value)}
            </View>
          ))}
        </AnimatedPagerView>
      </View>
    </View>
  );
}

// The screen's one primary action, in the thumb arc rather than above the
// content. Extended — the label is the affordance; a bare + on a screen that
// can create two different things says nothing about which.
export function Fab({
  label,
  icon = "add",
  onPress,
  loading = false,
  accessibilityLabel,
}: {
  label: string;
  icon?: IconName;
  onPress: () => void;
  loading?: boolean;
  /** Verbose variant for screen readers when the visible label is shortened. */
  accessibilityLabel?: string;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityRole="button"
      accessibilityState={{ busy: loading, disabled: loading }}
      disabled={loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.fab,
        { backgroundColor: pressed ? colors.accentSoft : colors.accent },
      ]}
    >
      {loading
        ? <ActivityIndicator color={colors.onAccent} />
        : <Icon color={colors.onAccent} name={icon} size={22} />}
      <Text {...dynamicType} numberOfLines={1} style={[typography.body, styles.fabLabel, { color: colors.onAccent }]}>{label}</Text>
    </Pressable>
  );
}

export type MenuItem = {
  label: string;
  accessibilityLabel?: string;
  destructive?: boolean;
  disabled?: boolean;
  /** Draws a checkmark. Use for the current choice in a one-of-N group. */
  selected?: boolean;
  /** Nested choices — renders a real submenu on both platforms. */
  items?: MenuItem[];
  /** Omitted on a row whose only job is to open a submenu. */
  onPress?: () => void;
};

/** Ids are the item's path through the tree ("2", "0.1") rather than its
 *  label: the id is what comes back on press, and a label can repeat across
 *  groups ("Title A–Z" could plausibly appear under two of them). */
function toAction(item: MenuItem, id: string): MenuAction {
  return {
    id,
    title: item.label,
    attributes: { destructive: item.destructive, disabled: item.disabled },
    // Only send `state` for rows that belong to a choice group. Sending "off"
    // everywhere indents every other row to leave space for a tick that never
    // comes.
    ...(item.selected === undefined ? null : { state: item.selected ? "on" : "off" }),
    ...(item.items ? { subactions: item.items.map((child, i) => toAction(child, `${id}.${i}`)) } : null),
  };
}

function itemAt(items: MenuItem[], path: string): MenuItem | undefined {
  let level = items;
  let found: MenuItem | undefined;
  for (const step of path.split(".")) {
    found = level[Number(step)];
    if (!found) return undefined;
    level = found.items ?? [];
  }
  return found;
}

/**
 * The platform's own menu — SwiftUI `Menu` on iOS, Compose `DropdownMenu` on
 * Android — anchored to whatever trigger you wrap.
 *
 * This is trigger-based, not visibility-controlled: the native menu owns its
 * own open state and neither platform exposes a programmatic open, so there is
 * no `visible` prop to drive. Pass the control that opens it as `children`; its
 * own `onPress` is not called, because the native menu intercepts the tap.
 */
export function Menu({ title, items, children }: { title?: string; items: MenuItem[]; children: ReactNode }) {
  return (
    <MenuView
      actions={items.map((item, index) => toAction(item, String(index)))}
      onPressAction={({ nativeEvent }) => {
        const item = itemAt(items, nativeEvent.event);
        if (item && !item.disabled) item.onPress?.();
      }}
      title={title}
    >
      {/* The trigger must not be a touch responder of its own. On Android
          MenuView anchors the menu to a Pressable it wraps around these
          children, and a nested Pressable (IconButton is one) captures the
          touch first, so the anchor never fires and the menu never opens.
          iOS doesn't hit this — SwiftUI's Menu intercepts above the RN host
          view — which is exactly why it needed a device to catch.

          That same pointerEvents is why this View, not the child, has to carry
          the touch target: a non-responder can't grow one, so IconButton's own
          hitSlop is dead here, and MenuView sizes its Pressable to whatever
          this box measures. Left at the glyph's size that came to 44pt of icon
          with no slop at all, in the very corner of the screen — reliably
          missable, and reported as such. */}
      <View pointerEvents="none" style={styles.menuTrigger}>{children}</View>
    </MenuView>
  );
}

export function Toast({ visible, message, tone = "default" }: { visible: boolean; message: string; tone?: "default" | "error" | "success" }) {
  const { colors } = useTheme();
  const reducedMotion = useReducedMotion();
  const opacity = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const wasVisible = useRef(visible);

  // Once per appearance, and only for an outcome the user was waiting on — a
  // neutral toast is information, not a result.
  useEffect(() => {
    if (visible && !wasVisible.current) {
      if (tone === "success") successHaptic();
      else if (tone === "error") errorHaptic();
    }
    wasVisible.current = visible;
  }, [tone, visible]);

  useEffect(() => {
    if (reducedMotion) {
      opacity.setValue(visible ? 1 : 0);
      return;
    }
    Animated.timing(opacity, { duration: 180, toValue: visible ? 1 : 0, useNativeDriver: true }).start();
  }, [opacity, reducedMotion, visible]);

  if (!visible) return null;
  const backgroundColor = tone === "error" ? colors.dangerSoft : tone === "success" ? colors.successSoft : colors.surface;
  const color = tone === "success" ? colors.success : colors.text;
  return (
    <Animated.View accessibilityLiveRegion="polite" accessibilityRole="alert" style={[styles.toast, { backgroundColor, borderColor: colors.border, opacity }]}>
      <Text {...dynamicType} style={[typography.body, { color }]}>{message}</Text>
    </Animated.View>
  );
}

export function Skeleton({ width = "100%", height = 16, radius = radii.sm, accessibilityLabel }: { width?: ViewStyle["width"]; height?: number; radius?: number; accessibilityLabel?: string }) {
  const { colors } = useTheme();
  const t = useT();
  const reducedMotion = useReducedMotion();
  const opacity = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    if (reducedMotion) {
      opacity.setValue(0.65);
      return;
    }
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(opacity, { duration: 700, toValue: 0.9, useNativeDriver: true }),
      Animated.timing(opacity, { duration: 700, toValue: 0.45, useNativeDriver: true }),
    ]));
    animation.start();
    return () => animation.stop();
  }, [opacity, reducedMotion]);

  return <Animated.View accessibilityLabel={accessibilityLabel ?? t("shell.loading")} accessibilityRole="progressbar" style={{ width, height, borderRadius: radius, backgroundColor: colors.border, opacity }} />;
}

function StatePanel({ title, body, actionLabel, onAction, secondaryActionLabel, onSecondaryAction, error }: { title: string; body?: string; actionLabel?: string; onAction?: () => void; secondaryActionLabel?: string; onSecondaryAction?: () => void; error?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={styles.state}>
      <View style={error ? [styles.errorCard, { backgroundColor: colors.dangerSoft }] : styles.emptyCard}>
        <Text accessibilityRole="header" {...dynamicType} style={[styles.stateTitle, { color: error ? colors.danger : colors.text }]}>{title}</Text>
        {body ? <Text {...dynamicType} style={[typography.body, styles.centerText, { color: error ? colors.text : colors.textDim }]}>{body}</Text> : null}
        {actionLabel && onAction ? <Button label={actionLabel} onPress={onAction} variant={error ? "destructive" : "primary"} /> : null}
        {secondaryActionLabel && onSecondaryAction ? <Button label={secondaryActionLabel} onPress={onSecondaryAction} variant="secondary" /> : null}
      </View>
    </View>
  );
}

export function EmptyState(props: { title: string; body?: string; actionLabel?: string; onAction?: () => void; secondaryActionLabel?: string; onSecondaryAction?: () => void }) {
  return <StatePanel {...props} />;
}

export function ErrorState(props: { title?: string; body?: string; actionLabel?: string; onAction?: () => void }) {
  const t = useT();
  return <StatePanel title={t("shell.somethingWentWrong")} {...props} error />;
}

export function EditorHeading({ name, onRename, accessibilityLabel }: { name: string; onRename?: () => void; accessibilityLabel?: string }) {
  const { colors } = useTheme();
  const t = useT();
  const title = <Text display numberOfLines={2} style={[typography.title, styles.headingText, { color: colors.text }]}>{name}</Text>;
  if (!onRename) return <View accessibilityRole="header" style={styles.heading}>{title}</View>;
  return (
    <Pressable accessibilityLabel={accessibilityLabel ?? t("shell.rename", { name })} accessibilityRole="button" hitSlop={spacing.sm} onPress={onRename} style={styles.heading}>
      {title}
      <Icon color={colors.textDim} name="edit" size={18} />
    </Pressable>
  );
}

export function OfflineBanner({ message }: { message?: string }) {
  const { colors } = useTheme();
  const t = useT();
  return (
    <View accessibilityLiveRegion="polite" accessibilityRole="alert" style={[styles.banner, { backgroundColor: colors.accentSoft }]}>
      <Text {...dynamicType} style={[typography.body, styles.bannerText, { color: colors.text }]}>{message ?? t("shell.offline")}</Text>
    </View>
  );
}

export function ModalBody({ children }: { children: ReactNode }) {
  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalBody}>{children}</ScrollView>;
}

const styles = StyleSheet.create({
  button: { minHeight: minimumTouchTarget, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderRadius: radii.md, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  buttonWithIcon: { flexDirection: "row", gap: spacing.sm },
  buttonText: { ...typography.body, fontWeight: "600", textAlign: "center", alignSelf: "stretch" },
  // 48 is Material's minimum and clears HIG's 44. It is also the ceiling here:
  // padding past it measured as having no effect, because the native header
  // clamps its subview's width — verified by probing taps either side of the
  // edge on a device, not assumed.
  menuTrigger: { minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center" },
  grow: { flex: 1 },
  heading: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.sm, marginBottom: spacing.sm },
  headingText: { flex: 1, fontWeight: "700" },
  tabRow: { flexDirection: "row", borderBottomWidth: 1 },
  tab: { flexGrow: 1, flexShrink: 1, flexBasis: "auto", minHeight: minimumTouchTarget, flexDirection: "row", gap: spacing.xs, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.sm },
  tabLabel: { fontWeight: "700" },
  tabBadge: { minWidth: 20, height: 20, paddingHorizontal: spacing.xs, borderRadius: radii.full, alignItems: "center", justifyContent: "center" },
  tabBadgeText: { fontSize: 12, lineHeight: 16, fontWeight: "700" },
  iconBadge: { position: "absolute", top: 0, right: 0 },
  tabIndicator: { position: "absolute", left: 0, bottom: 0, height: 3, width: 1 },
  fab: { position: "absolute", right: spacing.lg, bottom: spacing.lg, minHeight: 56, flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.lg, borderRadius: radii.full, elevation: 6, shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 } },
  fabLabel: { fontWeight: "700" },
  headerActions: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  iconButtonFramed: { flexDirection: "row", gap: spacing.xs, paddingHorizontal: spacing.md, borderWidth: 1 },
  iconButtonLabel: { fontWeight: "600" },
  iconButton: { minHeight: minimumTouchTarget, minWidth: minimumTouchTarget, alignItems: "center", justifyContent: "center", borderRadius: radii.full },
  field: { gap: spacing.xs },
  label: { ...typography.body, fontWeight: "600" },
  inputBox: { position: "relative", minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md },
  input: { flexGrow: 1, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, ...typography.input },
  inputTrailing: { position: "absolute", right: 0, top: 0, bottom: 0, minWidth: minimumTouchTarget, minHeight: minimumTouchTarget, alignItems: "center", justifyContent: "center" },
  inputIcon: { position: "absolute", left: 0, top: 0, bottom: 0, width: minimumTouchTarget, alignItems: "center", justifyContent: "center", zIndex: 1 },
  help: { ...typography.caption },
  overlay: { flex: 1 },
  sheetOverlay: { justifyContent: "flex-end" },
  dialogOverlay: { justifyContent: "center", padding: spacing.lg },
  sheet: { maxHeight: "90%", padding: spacing.xl, borderWidth: 1, borderBottomWidth: 0, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl },
  dialog: { maxHeight: "90%", padding: spacing.xl, borderWidth: 1, borderRadius: radii.lg },
  confirm: { gap: spacing.md },
  overlayHeader: { minHeight: minimumTouchTarget, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  overlayTitle: { ...typography.title, fontWeight: "700", flex: 1 },
  closeButton: { minHeight: minimumTouchTarget, minWidth: minimumTouchTarget, alignItems: "center", justifyContent: "center" },
  closeText: { ...typography.body, fontWeight: "600" },
  actionRows: { flexShrink: 1, marginHorizontal: -spacing.xl },
  actionRow: { minHeight: minimumTouchTarget, flexDirection: "row", alignItems: "center", gap: spacing.md, paddingHorizontal: spacing.xl },
  actionTile: { width: 32, height: 32, borderRadius: radii.md, alignItems: "center", justifyContent: "center" },
  actionLabel: { flex: 1, fontWeight: "600" },
  actionDivider: { height: StyleSheet.hairlineWidth, marginVertical: spacing.xs },
  toast: { borderRadius: radii.md, borderWidth: 1, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  state: { flexGrow: 1, justifyContent: "center", paddingVertical: spacing.xxl, paddingHorizontal: spacing.lg },
  emptyCard: { alignItems: "stretch", gap: spacing.md },
  errorCard: { alignItems: "stretch", gap: spacing.md, borderRadius: radii.lg, padding: spacing.lg },
  stateTitle: { ...typography.title, fontWeight: "700", textAlign: "center", alignSelf: "stretch" },
  centerText: { textAlign: "center" },
  banner: { minHeight: minimumTouchTarget, justifyContent: "center", paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  bannerText: { fontWeight: "600", textAlign: "center" },
  modalBody: { gap: spacing.md, paddingTop: spacing.sm },
});
