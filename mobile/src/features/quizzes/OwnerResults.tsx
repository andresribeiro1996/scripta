import { ownerResultsModel, type QuestionStat, type QuizData, type ResultPlay } from "@scripta/shared";
import { Image } from "expo-image";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../../ui/Text";
import { API_URL } from "../../core/config";
import { dynamicType, radii, spacing, typography, useTheme } from "../../ui";
import { coverUrlForApi } from "../library/lib/coverUrl";
import { LeaderboardRows } from "./LeaderboardRows";
import { quizTypeLabel } from "./quizTypeLabel";
import { useLocale, useT } from "../../i18n";

type Results = { plays: ResultPlay[]; stats: QuestionStat[]; questionCount: number };

export function OwnerResults({ data, results, refreshing, onRefresh }: { data: QuizData; results: Results; refreshing: boolean; onRefresh: () => void }) {
  const t = useT();
  const locale = useLocale();
  const { colors } = useTheme();
  const model = ownerResultsModel(data, results, locale);
  const tiles = [
    { key: "players", value: String(model.players), caption: t("quizzes.ownerPlayers", { count: model.players }), spoken: t("quizzes.ownerPlayersSpoken", { count: model.players }) },
    { key: "average", value: model.average, caption: t("quizzes.ownerAverage", { total: results.questionCount }), spoken: t("quizzes.ownerAverageSpoken", { average: model.average, total: results.questionCount }) },
    ...(model.hardest ? [{ key: "hardest", value: model.hardest.label, caption: t("quizzes.ownerHardest"), spoken: t("quizzes.ownerHardestSpoken", { number: model.hardest.number }) }] : []),
  ];
  return <ScrollView contentContainerStyle={styles.screen} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
    <View style={styles.tiles}>
      {tiles.map((tile) => <View key={tile.key} accessible accessibilityLabel={tile.spoken} style={[styles.tile, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text {...dynamicType} numberOfLines={1} style={[typography.heading, styles.tileValue, { color: colors.accent }]}>{tile.value}</Text>
        <Text {...dynamicType} numberOfLines={2} style={[typography.caption, { color: colors.textDim }]}>{tile.caption}</Text>
      </View>)}
    </View>
    <Text {...dynamicType} accessibilityRole="header" style={[typography.title, styles.strong, { color: colors.text }]}>{t("quizzes.ownerPlayersHeading")}</Text>
    <View><LeaderboardRows plays={results.plays} questionCount={results.questionCount} /></View>
    <Text {...dynamicType} accessibilityRole="header" style={[typography.title, styles.strong, { color: colors.text }]}>{t("quizzes.ownerHardestFirst")}</Text>
    {model.cards.map((card) => {
      const type = quizTypeLabel(card.type, locale);
      return <View key={card.questionId} style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View accessible accessibilityLabel={[card.answerCount === 0 ? t("quizzes.ownerCardUnansweredSpoken", { number: card.number, type }) : t("quizzes.ownerCardSpoken", { number: card.number, type, correct: card.correctCount, answered: card.answerCount }), card.prompt?.kind === "text" ? card.prompt.text : null].filter(Boolean).join(", ")} style={styles.header}>
          {card.prompt?.kind === "cover"
            ? <Image source={{ uri: coverUrlForApi(card.prompt.url, API_URL) }} contentFit="contain" style={styles.thumb} alt="" />
            : null}
          <View style={styles.headerText}>
            <Text {...dynamicType} style={[typography.caption, { color: colors.textDim }]}>{t("quizzes.ownerQuestionCaption", { number: card.numberLabel, type })}</Text>
            {card.prompt?.kind === "text"
              ? <Text {...dynamicType} numberOfLines={2} style={[typography.body, { color: colors.text }, card.prompt.quoted && styles.quoted]}>{card.prompt.text}</Text>
              : null}
          </View>
          {card.answerCount > 0
            ? <View style={[styles.pill, { backgroundColor: card.low ? colors.dangerSoft : colors.accentSoft }]}>
              <Text {...dynamicType} numberOfLines={1} style={[typography.caption, styles.strong, { color: card.low ? colors.danger : colors.accent }]}>{t("quizzes.ownerRight", { correct: card.correctCount, answered: card.answerCount })}</Text>
            </View>
            : null}
        </View>
        {card.choices.map((choice, i) => <View key={i} accessible accessibilityLabel={t(choice.correct ? "quizzes.ownerChoiceRightSpoken" : "quizzes.ownerChoiceSpoken", { label: choice.label, count: choice.count })} style={styles.choice}>
          <Text {...dynamicType} numberOfLines={2} style={[typography.caption, styles.choiceLabel, choice.correct ? [styles.strong, { color: colors.success }] : { color: colors.textDim }]}>{choice.correct ? "✓ " : ""}{choice.label}</Text>
          <View style={[styles.track, { backgroundColor: colors.border }]}>
            <View style={[styles.fill, { width: `${choice.share * 100}%`, backgroundColor: choice.correct ? colors.success : colors.textDim, opacity: choice.correct ? 1 : 0.55 }]} />
          </View>
          <Text {...dynamicType} style={[typography.caption, styles.count, choice.correct ? [styles.strong, { color: colors.success }] : { color: colors.textDim }]}>{choice.count}</Text>
        </View>)}
      </View>;
    })}
  </ScrollView>;
}

const styles = StyleSheet.create({
  screen: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xl },
  tiles: { flexDirection: "row", gap: spacing.sm },
  tile: { flex: 1, borderWidth: 1, borderRadius: radii.lg, padding: spacing.md, gap: spacing.xs },
  tileValue: { fontVariant: ["lining-nums", "tabular-nums"] },
  card: { borderWidth: 1, borderRadius: radii.lg, padding: spacing.md, gap: spacing.sm },
  header: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  headerText: { flex: 1, minWidth: 0, gap: spacing.xs },
  thumb: { width: 30, height: 44, borderRadius: radii.sm },
  quoted: { fontStyle: "italic" },
  pill: { flexShrink: 0, borderRadius: radii.full, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  choice: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  choiceLabel: { flex: 1 },
  track: { width: 84, height: 6, borderRadius: radii.full, overflow: "hidden" },
  fill: { height: 6, borderRadius: radii.full },
  count: { minWidth: spacing.xl, textAlign: "right" },
  strong: { fontWeight: "700" },
});
