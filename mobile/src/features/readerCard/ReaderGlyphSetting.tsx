import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { ownGlyphPreview, readerIdentity, type Group } from "@scripta/shared";
import { Toast, ToggleSwitch, minimumTouchTarget, spacing, typography, useTheme } from "../../ui";
import { Text } from "../../ui/Text";
import { ReaderGlyph } from "../community/ReaderGlyph";
import { useLocale, useT } from "../../i18n";
import { useFeedSettingToggle } from "./useFeedSettingToggle";

export function ReaderGlyphSetting({ username, books, groups }: { username: string; books: Array<Record<string, unknown>>; groups: Group[] }) {
  const locale = useLocale();
  const t = useT();
  const { colors } = useTheme();
  const { profile, on, busy, error, toggle } = useFeedSettingToggle("readerGlyph", username, t("readerCard.glyphSaveFailed"));
  const preview = useMemo(() => ownGlyphPreview(readerIdentity(books, groups, locale), locale), [books, groups, locale]);

  return (
    <View style={styles.gap}>
      <View style={styles.row}>
        <Text style={[typography.body, styles.grow, { color: colors.text }]}>{t("readerCard.glyphToggle")}</Text>
        <ToggleSwitch accessibilityLabel={t("readerCard.glyphToggle")} value={on} disabled={!profile || busy} onValueChange={() => void toggle()} />
      </View>
      <View accessible accessibilityLabel={preview.line} style={styles.preview}>
        <ReaderGlyph identity={preview.glyph ?? undefined} />
        <Text style={[typography.caption, styles.grow, { color: colors.textDim }]}>{preview.line}</Text>
      </View>
      {profile && !profile.published ? <Text style={[typography.caption, { color: colors.textDim }]}>{t("readerCard.glyphAfterPublish")}</Text> : null}
      {error ? <Toast visible message={error} tone="error" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: minimumTouchTarget },
  preview: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  grow: { flex: 1 },
});
