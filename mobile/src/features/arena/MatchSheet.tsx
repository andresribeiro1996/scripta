import { useEffect, useState } from "react";
import { router, useSegments } from "expo-router";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../../ui/Text";
import { duelWinner, sharePercent, type Duel, type DuelSide } from "@scripta/shared";
import { Button, Icon, Sheet, captionHitSlop, dynamicType, minimumTouchTarget, radii, spacing, typography, useTheme } from "../../ui";
import { workPath } from "../works/workPath";
import { BookCover } from "./BookCover";
import { matchStatus, nextTie, tiebreakQueue } from "./arenaView";
import { useLocale, useT } from "../../i18n";

const MAX_DOTS = 8;

function SideRow({ side, duel, character, onClose, onChoose, chosen, busy }: { side: DuelSide; duel: Duel; character: boolean; onClose: () => void; onChoose?: () => void; chosen: boolean; busy: boolean }) {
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
      style={({ pressed }) => [styles.side, { borderColor: chosen ? colors.accent : duelWinner(duel) === side ? colors.success : colors.border, backgroundColor: chosen ? colors.accentSoft : pressed ? colors.surfacePressed : "transparent" }]}
    >
      <BookCover cover={side.cover} title={side.title} width={56} height={84} />
      <View style={styles.grow}>
        <Text numberOfLines={2} {...dynamicType} style={[typography.body, styles.strong, { color: colors.text }]}>{side.title}</Text>
        {character ? null : <Text numberOfLines={1} {...dynamicType} style={[typography.caption, { color: colors.textDim }]}>{side.author}</Text>}
        <Text {...dynamicType} style={[typography.caption, { color: colors.textDim }]}>{percent === null ? t("arena.votesLine", { count: side.votes }) : t("arena.votesLinePercent", { count: side.votes, percent })}</Text>
      </View>
      {onChoose ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("arena.chooseTitle", { title: side.title })}
          accessibilityState={{ selected: chosen, disabled: busy }}
          disabled={busy}
          hitSlop={captionHitSlop}
          onPress={onChoose}
          style={({ pressed }) => [styles.pill, { backgroundColor: chosen ? colors.accent : pressed ? colors.accentFill : colors.accentSoft, opacity: busy ? 0.5 : 1 }]}
        >
          {chosen ? <Icon name="confirm" size={14} color={colors.onAccent} /> : null}
          <Text {...dynamicType} style={[typography.caption, styles.strong, { color: chosen ? colors.onAccent : colors.text }]}>{t("arena.choose")}</Text>
        </Pressable>
      ) : linked ? <Icon name="chevronRight" size={20} color={colors.textDim} /> : null}
    </Pressable>
  );
}

function TextAction({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.textAction, { opacity: disabled ? 0.5 : 1 }]}>
      <Text {...dynamicType} style={[typography.body, styles.semibold, styles.underline, { color: colors.text, textDecorationColor: colors.accent }]}>{label}</Text>
    </Pressable>
  );
}

export function MatchSheet({ duels, openId, character, isOwner, busyDuelId, error, onTiebreak, onNavigate, onClose }: { duels: Duel[]; openId: string | null; character: boolean; isOwner: boolean; busyDuelId: string | null; error: string | null; onTiebreak: (duelId: string, workId: string) => void; onNavigate: (duelId: string) => void; onClose: () => void }) {
  const t = useT();
  const locale = useLocale();
  const { colors } = useTheme();
  const duel = openId ? (duels.find((candidate) => candidate.id === openId) ?? null) : null;
  const tied = duel?.status === "tied_pending_tiebreak";
  const [queue, setQueue] = useState<string[] | null>(null);
  const [attempted, setAttempted] = useState<string | null>(null);
  const [choice, setChoice] = useState<{ duelId: string; workId: string } | null>(null);
  if (openId === null && queue !== null) setQueue(null);
  if (openId === null && choice !== null) setChoice(null);
  if (attempted !== null && attempted !== openId) setAttempted(null);
  if (openId !== null && queue === null && isOwner && tied) setQueue(tiebreakQueue(duels));

  useEffect(() => {
    if (!queue || !duel || duel.status === "tied_pending_tiebreak") return;
    const next = nextTie(queue, duels, duel.id);
    if (next) onNavigate(next);
    else onClose();
  }, [duel?.status]);

  const running = queue !== null && duel !== null && tied;
  const busy = busyDuelId !== null;
  const skipTo = running ? nextTie(queue, duels, duel.id) : null;
  const chosenId = choice && duel && choice.duelId === duel.id ? choice.workId : null;
  const chosenSide = chosenId === null || !duel ? null : [duel.bookA, duel.bookB].find((side) => side.workId === chosenId) ?? null;
  const choose = (side: DuelSide) => (running && side.workId ? () => setChoice({ duelId: duel.id, workId: side.workId! }) : undefined);
  const title = !duel ? "" : running && queue.length > 1 ? t("arena.tiebreakOf", { number: queue.indexOf(duel.id) + 1, total: queue.length }) : running ? t("arena.tiebreak") : t("arena.matchTitle", { round: duel.roundNumber, match: duel.duelIndex + 1 });

  function resolve(workId: string) {
    setAttempted(duel!.id);
    onTiebreak(duel!.id, workId);
  }

  function pickForMe() {
    const sides = [duel!.bookA, duel!.bookB].filter((side) => side.workId);
    const side = sides[Math.floor(Math.random() * sides.length)];
    if (side) setChoice({ duelId: duel!.id, workId: side.workId! });
  }

  return (
    <Sheet visible={duel !== null} title={title} onClose={onClose}>
      {duel ? (
        <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
          {running ? (
            <View style={styles.between}>
              <Text {...dynamicType} style={[typography.caption, styles.grow, { color: colors.textDim }]}>{t("arena.tiedLine", { round: duel.roundNumber, match: duel.duelIndex + 1, a: duel.bookA.votes, b: duel.bookB.votes })}</Text>
              {queue.length > 1 && queue.length <= MAX_DOTS ? (
                <View style={styles.dots} importantForAccessibility="no-hide-descendants">
                  {queue.map((id) => {
                    const current = id === duel.id;
                    const done = duels.find((candidate) => candidate.id === id)?.status !== "tied_pending_tiebreak";
                    return <View key={id} style={[styles.dot, current && styles.dotCurrent, { backgroundColor: current || done ? colors.accent : colors.border }]} />;
                  })}
                </View>
              ) : null}
            </View>
          ) : (
            <Text {...dynamicType} style={[typography.body, { color: colors.textDim }]}>{matchStatus(duel, locale)}</Text>
          )}
          <SideRow side={duel.bookA} duel={duel} character={character} busy={busy} chosen={running && chosenId !== null && chosenId === duel.bookA.workId} onChoose={choose(duel.bookA)} onClose={onClose} />
          <SideRow side={duel.bookB} duel={duel} character={character} busy={busy} chosen={running && chosenId !== null && chosenId === duel.bookB.workId} onChoose={choose(duel.bookB)} onClose={onClose} />
          {running && chosenSide ? <Button numberOfLines={1} label={t("arena.sendThrough", { title: chosenSide.title })} accessibilityLabel={t("arena.winsTiebreak", { title: chosenSide.title })} loading={busy && attempted === duel.id} disabled={busy} onPress={() => resolve(chosenSide.workId!)} /> : null}
          {running && error && attempted === duel.id ? <Text accessibilityLiveRegion="polite" {...dynamicType} style={[typography.caption, { color: colors.danger }]}>{error}</Text> : null}
          {running ? (
            <View style={styles.between}>
              <TextAction label={t("arena.pickForMe")} disabled={busy} onPress={pickForMe} />
              {skipTo ? <TextAction label={t("arena.skipTie")} disabled={busy} onPress={() => onNavigate(skipTo)} /> : null}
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
  semibold: { fontWeight: "600" },
  underline: { textDecorationLine: "underline" },
  side: { borderWidth: 1, borderRadius: radii.md, padding: spacing.sm, flexDirection: "row", gap: spacing.md, alignItems: "center" },
  pill: { flexDirection: "row", alignItems: "center", gap: spacing.xs, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radii.full },
  between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  textAction: { minHeight: minimumTouchTarget, justifyContent: "center", paddingHorizontal: spacing.xs },
  dots: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  dot: { width: 8, height: 8, borderRadius: radii.full },
  dotCurrent: { width: 20 },
});
