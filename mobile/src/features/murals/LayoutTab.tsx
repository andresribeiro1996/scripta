import { GRID_COLUMNS, type BlockLayout, type MuralBlock } from "@scripta/shared";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../../ui/Text";
import { minimumTouchTarget, radii, spacing, typography, useTheme } from "../../ui/theme";
import { WIDTH_PRESETS, layoutStepBlocked, widthPresetPatch, type LayoutStepBlock } from "./layout";
import { useT, type MessageKey } from "../../i18n";

const REASON_KEYS = { edge: "murals.reasonEdge", overlap: "murals.reasonOverlap" } as const;

const WIDTH_LABELS: Record<(typeof WIDTH_PRESETS)[number]["key"], MessageKey> = {
  quarter: "murals.widthQuarter",
  third: "murals.widthThird",
  half: "murals.widthHalf",
  twoThirds: "murals.widthTwoThirds",
  full: "murals.widthFull",
};

const WIDTH_GLYPHS = { quarter: "¼", third: "⅓", half: "½", twoThirds: "⅔" } as const;

const TRACK_WIDTH = 32;

export function LayoutTab({ block, blocks, disabled = false, fillBlocked, onToggleExpansion, onChange }: { block: MuralBlock; blocks: MuralBlock[]; disabled?: boolean; fillBlocked: boolean; onToggleExpansion: (axis: "h") => void; onChange: (patch: Partial<BlockLayout>) => void }) {
  const t = useT();
  const { colors } = useTheme();
  const height = t("murals.height");
  const h = block.layout.h;
  const expanded = Boolean(block.expandedFrom?.h);
  const decrease = layoutStepBlocked(blocks, block.id, { h: h - 1 });
  const increase = layoutStepBlocked(blocks, block.id, { h: h + 1 });
  const reason = increase && increase !== "minimum" ? t(REASON_KEYS[increase]) : undefined;
  const stepButton = (delta: number, blocked: LayoutStepBlock | null, glyph: string, labelKey: "library.decrease" | "library.increase") => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t(labelKey, { label: height.toLowerCase() })}
      accessibilityState={{ disabled: disabled || blocked !== null }}
      disabled={disabled || blocked !== null}
      onPress={() => onChange({ h: h + delta })}
      style={({ pressed }) => [styles.step, { opacity: disabled || blocked ? 0.4 : 1, backgroundColor: pressed ? colors.surfacePressed : "transparent" }]}
    >
      <Text style={[typography.title, { color: blocked ? colors.textDim : colors.accent }]}>{glyph}</Text>
    </Pressable>
  );
  return (
    <View style={styles.tab}>
      <View style={styles.section}>
        <View style={styles.heading}>
          <Text style={[typography.body, { color: colors.text, fontWeight: "600" }]}>{t("library.width")}</Text>
          <Text style={[typography.caption, { color: colors.textDim }]}>{`${block.layout.w} ${t("murals.ofColumns", { count: GRID_COLUMNS })}`}</Text>
        </View>
        <View style={[styles.segments, { borderColor: colors.border }]}>
          {WIDTH_PRESETS.map((p, index) => {
            const selected = block.layout.w === p.w;
            return (
              <Pressable
                key={p.key}
                accessibilityRole="button"
                accessibilityLabel={t(WIDTH_LABELS[p.key])}
                accessibilityState={{ selected, disabled }}
                disabled={disabled}
                onPress={() => onChange(widthPresetPatch(block.layout, p.w))}
                style={({ pressed }) => [styles.segment, { opacity: disabled ? 0.55 : 1, borderLeftWidth: index === 0 ? 0 : 1, borderLeftColor: colors.border, backgroundColor: selected ? colors.accentFill : pressed ? colors.surfacePressed : colors.surface }]}
              >
                <View style={[styles.track, { backgroundColor: colors.border }]}>
                  <View style={[styles.fill, { width: (TRACK_WIDTH * p.w) / GRID_COLUMNS, backgroundColor: colors.accent }]} />
                </View>
                <Text numberOfLines={1} style={[typography.body, { color: colors.text }]}>{p.key === "full" ? t("murals.widthFullShort") : WIDTH_GLYPHS[p.key]}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <View style={[styles.divider, { backgroundColor: colors.border }]} />
      <View style={styles.section}>
        <View style={styles.heightRow}>
          <View style={styles.heightHeading}>
            <Text style={[typography.body, { color: colors.text, fontWeight: "600" }]}>{height}</Text>
            <Text style={[typography.caption, { color: colors.textDim }]}>{`${h} ${t("murals.rowUnit", { count: h })}`}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t(expanded ? "murals.restoreSize" : "murals.expandSize", { label: height.toLowerCase() })}
            accessibilityHint={fillBlocked ? t("murals.noRoomToExpand") : undefined}
            accessibilityState={{ disabled: disabled || fillBlocked }}
            disabled={disabled || fillBlocked}
            onPress={() => onToggleExpansion("h")}
            style={[styles.textButton, { opacity: disabled || fillBlocked ? 0.4 : 1 }]}
          >
            <Text style={[typography.body, styles.textButtonLabel, { color: fillBlocked ? colors.textDim : colors.accent, borderBottomColor: fillBlocked ? colors.textDim : colors.accent }]}>{t(expanded ? "murals.restore" : "murals.fill")}</Text>
          </Pressable>
          <View style={[styles.stepper, { borderColor: colors.border, backgroundColor: colors.background }]}>
            {stepButton(-1, decrease, "−", "library.decrease")}
            <Text style={[typography.body, styles.value, { color: colors.text, fontWeight: "600" }]}>{h}</Text>
            {stepButton(1, increase, "+", "library.increase")}
          </View>
        </View>
        {reason ? <Text style={[typography.caption, { color: colors.textDim }]}>{reason}</Text> : null}
      </View>
      <Text style={[typography.caption, { color: colors.textDim }]}>{t("murals.moveHint")}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tab: { gap: spacing.md },
  section: { gap: spacing.sm },
  divider: { height: StyleSheet.hairlineWidth },
  heading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  segments: { flexDirection: "row", borderWidth: 1, borderRadius: radii.md, overflow: "hidden" },
  segment: { flex: 1, minHeight: minimumTouchTarget, alignItems: "center", justifyContent: "center", gap: spacing.xs, paddingVertical: spacing.sm },
  track: { width: TRACK_WIDTH, height: 6, borderRadius: radii.full, overflow: "hidden" },
  fill: { height: 6 },
  heightRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.md },
  heightHeading: { flexGrow: 1, flexShrink: 1, flexBasis: 120, gap: spacing.xs },
  textButton: { minWidth: minimumTouchTarget, minHeight: minimumTouchTarget, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.sm },
  textButtonLabel: { borderBottomWidth: 1 },
  stepper: { flexDirection: "row", alignItems: "center", borderWidth: 1, borderRadius: radii.full, overflow: "hidden" },
  step: { width: minimumTouchTarget, height: minimumTouchTarget, alignItems: "center", justifyContent: "center", flexShrink: 0 },
  value: { minWidth: 28, textAlign: "center" },
});
