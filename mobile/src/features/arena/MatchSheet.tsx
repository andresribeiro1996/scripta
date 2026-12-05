import { router, useSegments } from "expo-router";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../../ui/Text";
import { duelWinner, sharePercent, type Duel, type DuelSide } from "@scripta/shared";
import { Button, Icon, Sheet, dynamicType, radii, spacing, typography, useTheme } from "../../ui";
import { workPath } from "../works/workPath";
import { BookCover } from "./BookCover";
import { matchStatus } from "./arenaView";
import { useLocale, useT } from "../../i18n";

function SideRow({ side, duel, character, onClose }: { side: DuelSide; duel: Duel; character: boolean; onClose: () => void }) {
  const t = useT();
  const { colors } = useTheme();
  const segments = useSegments();
  const percent = sharePercent(side.votes, duel);
  const linked = side.workId !== null && !character;
  return (
    <Pressable
      accessibilityRole={linked ? "link" : undefined}
      accessibilityLabel={character ? side.title : t("arena.titleByAuthor", { title: side.title, author: side.author })}
      accessibilityHint={linked ? t("arena.aboutTitle", { title: side.title }) : undefined}
      disabled={!linked}
      onPress={() => { onClose(); router.push(workPath(side.workId!, segments) as never); }}
      style={({ pressed }) => [styles.side, { borderColor: duelWinner(duel) === side ? colors.success : colors.border, backgroundColor: pressed ? colors.surfacePressed : "transparent" }]}
    >
      <BookCover cover={side.cover} title={side.title} width={56} height={84} />
      <View style={styles.grow}>
        <Text numberOfLines={2} {...dynamicType} style={[typography.body, styles.strong, { color: colors.text }]}>{side.title}</Text>
        {character ? null : <Text numberOfLines={1} {...dynamicType} style={[typography.caption, { color: colors.textDim }]}>{side.author}</Text>}
        <Text {...dynamicType} style={[typography.caption, { color: colors.textDim }]}>{percent === null ? t("arena.votesLine", { count: side.votes }) : t("arena.votesLinePercent", { count: side.votes, percent })}</Text>
      </View>
      {linked ? <Icon name="chevronRight" size={20} color={colors.textDim} /> : null}
    </Pressable>
  );
}

export function MatchSheet({ duel, character, isOwner, busy, onTiebreak, onClose }: { duel: Duel | null; character: boolean; isOwner: boolean; busy: boolean; onTiebreak: (duelId: string, workId: string) => void; onClose: () => void }) {
  const t = useT();
  const locale = useLocale();
  const { colors } = useTheme();
  const tiebreak = duel !== null && isOwner && duel.status === "tied_pending_tiebreak";
  return (
    <Sheet visible={duel !== null} title={duel ? t("arena.matchTitle", { round: duel.roundNumber, match: duel.duelIndex + 1 }) : ""} onClose={onClose}>
      {duel ? (
        <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
          <Text {...dynamicType} style={[typography.body, { color: tiebreak ? colors.text : colors.textDim }]}>{matchStatus(duel, isOwner, locale)}</Text>
          <SideRow side={duel.bookA} duel={duel} character={character} onClose={onClose} />
          <SideRow side={duel.bookB} duel={duel} character={character} onClose={onClose} />
          {tiebreak ? (
            <View style={styles.actions}>
              {[duel.bookA, duel.bookB].map((side) => side.workId ? (
                <Button key={side.workId} variant="secondary" numberOfLines={1} label={t("arena.sendThrough", { title: side.title })} accessibilityLabel={t("arena.winsTiebreak", { title: side.title })} loading={busy} onPress={() => onTiebreak(duel.id, side.workId!)} />
              ) : null)}
            </View>
          ) : null}
        </ScrollView>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  scroll: { maxHeight: 520 },
  body: { gap: spacing.md, paddingBottom: spacing.sm },
  grow: { flex: 1, gap: 2 },
  strong: { fontWeight: "700" },
  side: { borderWidth: 1, borderRadius: radii.md, padding: spacing.sm, flexDirection: "row", gap: spacing.md, alignItems: "center" },
  actions: { gap: spacing.sm, paddingTop: spacing.xs },
});
