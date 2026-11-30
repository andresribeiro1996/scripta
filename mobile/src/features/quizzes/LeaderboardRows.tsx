import { playDurationLabel, playerLabel, type ResultPlay } from "@scripta/shared";
import { StyleSheet, View } from "react-native";
import { Text } from "../../ui/Text";
import { dynamicType, minimumTouchTarget, radii, spacing, typography, useTheme } from "../../ui";
import { AuthorAvatar } from "../community/AuthorAvatar";
import { SupporterGlyph } from "../supporters/SupporterGlyph";
import { useLocale, useT } from "../../i18n";

export function LeaderboardRows({ plays, questionCount }: { plays: ReadonlyArray<Omit<ResultPlay, "playId">>; questionCount: number }) {
  const t = useT();
  const locale = useLocale();
  const { colors } = useTheme();
  return <>
    {plays.map((play, i) => {
      const { name, guest } = playerLabel(play, locale);
      const time = playDurationLabel(play.durationMs, locale);
      const label = [play.isYou ? t("quizzes.you") : null, name, guest ? t("quizzes.guest") : null, play.supporter ? t("supporters.label") : null, t("quizzes.scoreLabel", { score: play.score, total: questionCount }), time].filter(Boolean).join(", ");
      return <View key={`${play.playerName ?? "Guest"}-${i}`} accessible accessibilityLabel={label} style={[styles.leaderRow, { borderColor: colors.border }, play.isYou && [styles.ownRow, { backgroundColor: colors.accentSoft }]]}>
        <Text {...dynamicType} style={[typography.body, styles.rank, i === 0 ? [styles.strong, { color: colors.accent }] : { color: colors.textDim }]}>{i + 1}</Text>
        <View style={[styles.avatarRing, { borderColor: play.isYou ? colors.accent : "transparent" }]}>
          <AuthorAvatar username={name} avatarUrl={play.avatarUrl} size={28} />
        </View>
        <View style={styles.grow}>
          <View style={styles.nameRow}><Text {...dynamicType} style={[typography.body, styles.strong, styles.name, { color: colors.text }]}>{name}</Text>{play.supporter ? <SupporterGlyph /> : null}</View>
          {guest ? <Text {...dynamicType} style={[typography.caption, { color: colors.textDim }]}>{t("quizzes.guest")}</Text> : null}
        </View>
        <View style={styles.leaderScore}>
          <Text {...dynamicType} numberOfLines={1} style={[typography.body, styles.strong, { color: colors.text }]}>{play.score}/{questionCount}</Text>
          <Text {...dynamicType} numberOfLines={1} style={[typography.caption, { color: colors.textDim }]}>{time}</Text>
        </View>
      </View>;
    })}
  </>;
}

const styles = StyleSheet.create({
  leaderRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: minimumTouchTarget, paddingVertical: spacing.sm, paddingHorizontal: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  ownRow: { borderRadius: radii.md },
  avatarRing: { borderWidth: 1, borderRadius: radii.full },
  rank: { minWidth: spacing.xl },
  leaderScore: { alignItems: "flex-end" },
  strong: { fontWeight: "700" },
  grow: { flex: 1 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  name: { flexShrink: 1 },
});
