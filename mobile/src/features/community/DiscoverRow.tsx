import { useState, type ReactNode } from "react";
import { router } from "expo-router";
import { Image } from "expo-image";
import { Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { Text } from "../../ui/Text";
import { contentTicket, itemNoun, readerGlyphLabel, spokenTicket, ticketDots, ticketFill, type QuizPreview, type TicketModel } from "@scripta/shared";
import { ActionSheet, Icon, IconButton, dynamicType, minimumTouchTarget, radii, spacing, typography, useTheme, type IconName } from "../../ui";
import { type ContentTone, type DiscoverItem, type PublishedContent } from "@scripta/shared/community";
import { API_URL } from "../../core/config";
import { TIER_LADDER, contentTarget } from "./communityHome";
import { AuthorAvatar, openProfile } from "./AuthorAvatar";
import { ReaderGlyph } from "./ReaderGlyph";
import { SupporterGlyph } from "../supporters/SupporterGlyph";
import { GameTicketArt } from "./GameTicketArt";
import { statIconName, stubPalette, ticketIconName } from "./ticketGlyphs";
import { coverUrlForApi } from "../library/lib/coverUrl";
import { useLocale, useT } from "../../i18n";

export function DiscoverRow({ item, linkAuthor, stats, onPreviewBooks, onOpen }: { item: DiscoverItem; linkAuthor: boolean; stats?: RowStat[]; onPreviewBooks?: (tournament: { id: string; name: string; character: boolean }) => void; onOpen?: () => void }) {
  const locale = useLocale();
  const t = useT();
  const { colors } = useTheme();
  const { content, author } = item;
  const glyphLabel = [readerGlyphLabel(author.readerGlyph, locale), author.supporter ? t("supporters.label") : null].filter(Boolean).join(", ");
  const creator = <>
    <AuthorAvatar username={author.username} avatarUrl={author.avatarUrl} size={20} />
    <Text numberOfLines={1} {...dynamicType} style={[typography.caption, styles.strong, styles.metaName, { color: colors.textDim }]}>{author.username}</Text>
    <ReaderGlyph identity={author.readerGlyph} size={20} />
    {author.supporter ? <SupporterGlyph size={20} /> : null}
  </>;
  return (
    <GameRow
      kind={content.kind}
      name={content.name}
      accessibilityRole="link"
      onPress={() => { onOpen?.(); router.push(contentTarget(content) as never); }}
      covers={content.covers}
      preview={content.kind === "quiz" ? content.preview : undefined}
      ladder={content.kind === "tierlist" ? TIER_LADDER : undefined}
      ticket={contentTicket(content, locale)}
      author={
        author.unavailable || !linkAuthor ? (
          <View pointerEvents="none" style={[styles.nameRow, styles.shrink]}>
            {creator}
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={glyphLabel ? t("book.openProfileStatus", { username: author.username, status: glyphLabel }) : t("book.openProfile", { username: author.username })}
            hitSlop={authorHitSlop}
            onPress={() => openProfile(author.username)}
            style={({ pressed }) => [styles.nameRow, styles.shrink, { backgroundColor: pressed ? colors.surfacePressed : colors.surface }]}
          >
            {creator}
          </Pressable>
        )
      }
      stats={stats}
      seeBooks={content.kind === "tournament" && onPreviewBooks ? { text: t("community.seeNoun", { noun: itemNoun(content.subject, 2, locale) }), label: t("community.seeAllIn", { count: content.bookCount, noun: itemNoun(content.subject, content.bookCount, locale), name: content.name }), onPress: () => onPreviewBooks({ id: content.id, name: content.name, character: content.subject?.kind === "characters" }) } : undefined}
    />
  );
}

export type RowCover = string | Record<string, unknown>;

export type RowStat = { icon: IconName; value: string; label: string };

export type GameRowProps = {
  kind: PublishedContent["kind"];
  name: string;
  author?: ReactNode;
  ticket: TicketModel;
  stats?: RowStat[];
  covers: RowCover[];
  ladder?: string[];
  preview?: QuizPreview;
  seeBooks?: { text: string; label: string; onPress: () => void };
  accessibilityRole?: "link" | "button";
  onPress: () => void;
  onDelete?: () => void;
};

const ART_WIDTH = 56;
const ART_HEIGHT = 64;
const META_HEIGHT = 24;
const STUB_WIDTH = 56;
const NOTCH = 12;
const DOT = 6;
const MIN_AUTHOR_WIDTH = 96;
const authorHitSlop = { top: (minimumTouchTarget - META_HEIGHT) / 2, bottom: (minimumTouchTarget - META_HEIGHT) / 2, left: spacing.sm, right: spacing.sm };

export function GameRow({ kind, name, author, ticket, stats, covers, ladder, preview, seeBooks, accessibilityRole = "button", onPress, onDelete }: GameRowProps) {
  const t = useT();
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const [bodySize, setBodySize] = useState<{ width: number; height: number } | null>(null);
  const [authorWidth, setAuthorWidth] = useState(0);
  const [statsWidth, setStatsWidth] = useState(0);
  const stacked = fontScale > 1.3;
  const color = kind === "quiz" ? colors.reference : kind === "tierlist" ? colors.success : colors.accent;
  const soft = kind === "quiz" ? colors.referenceSoft : kind === "tierlist" ? colors.successSoft : colors.accentSoft;
  const rowStats: RowStat[] = stats ?? ticket.stats.map((stat) => ({ icon: statIconName(stat.icon), value: stat.value, label: stat.label }));
  const kindLabel = kind === "tierlist" ? t("book.gameTierlist") : kind === "tournament" ? t("book.gameTournament") : t("community.kindQuiz");
  const menu = [
    ...(seeBooks ? [{ label: seeBooks.text, icon: "book" as const, onPress: seeBooks.onPress }] : []),
    ...(onDelete ? [{ label: t("library.delete"), icon: "delete" as const, destructive: true, onPress: onDelete }] : []),
  ];
  const authorLeft = spacing.md + ART_WIDTH + spacing.md;
  const roomBesideStats = bodySize ? bodySize.width - authorLeft - spacing.md - statsWidth - spacing.md : Infinity;
  const statsBelow = Boolean(author) && statsWidth > 0 && roomBesideStats < MIN_AUTHOR_WIDTH;
  const authorRoom = bodySize ? Math.max(0, statsBelow ? bodySize.width - authorLeft - minimumTouchTarget - spacing.lg : Math.min(bodySize.width - authorLeft - minimumTouchTarget - spacing.lg, roomBesideStats)) : 0;
  return (
    <View style={[styles.ticket, { backgroundColor: colors.surface }]}>
      <Pressable
        accessibilityRole={accessibilityRole}
        accessibilityLabel={`${t("community.labelWithName", { label: kindLabel, name })}, ${spokenTicket(ticket, rowStats)}`}
        onPress={onPress}
        onLongPress={onDelete}
        accessibilityHint={onDelete ? t("community.longPressDelete") : undefined}
        accessibilityActions={onDelete ? [{ name: "delete", label: t("library.delete") }] : undefined}
        onAccessibilityAction={onDelete ? (event) => { if (event.nativeEvent.actionName === "delete") onDelete(); } : undefined}
      >
        {({ pressed }) => (
          <View style={stacked ? undefined : styles.row}>
            <View
              onLayout={(event) => setBodySize({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })}
              style={[styles.body, stacked ? undefined : styles.grow, { backgroundColor: pressed ? colors.surfacePressed : colors.surface }]}
            >
              <View style={styles.artWrap} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
                <View style={[styles.art, { backgroundColor: soft, borderColor: colors.border }]}><GameTicketArt kind={kind} covers={covers} ladder={ladder} preview={preview} color={color} /></View>
                {ticket.reference ? <View style={[styles.starBadge, { backgroundColor: colors.surface, borderColor: colors.border }]}><Icon name="star" size={11} color={colors.reference} /></View> : null}
              </View>
              <View style={styles.details}>
                <Text numberOfLines={2} {...dynamicType} style={[typography.body, styles.strong, menu.length > 0 && styles.titleClear, { color: colors.text }]}>
                  {name}
                </Text>
                <View style={statsBelow ? styles.metaColumn : styles.metaRow} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
                  {author ? <View style={statsBelow ? { height: META_HEIGHT } : { width: authorWidth }} /> : null}
                  <View style={[styles.stats, statsBelow && { height: META_HEIGHT }]} onLayout={(event) => setStatsWidth(event.nativeEvent.layout.width)}>
                    {rowStats.map((stat) => (
                      <View key={stat.label} style={styles.stat}>
                        <Icon name={stat.icon} size={14} color={colors.textDim} />
                        <Text {...dynamicType} style={[typography.caption, styles.strong, { color: colors.textDim }]}>{stat.value}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              </View>
            </View>
            <Perforation horizontal={stacked} />
            <Stub ticket={ticket} stacked={stacked} />
          </View>
        )}
      </Pressable>
      {bodySize && author ? (
        <View
          onLayout={(event) => setAuthorWidth(event.nativeEvent.layout.width)}
          pointerEvents="box-none"
          style={[styles.authorSlot, { left: authorLeft, top: bodySize.height - spacing.md - META_HEIGHT * (statsBelow ? 2 : 1), maxWidth: authorRoom }]}
        >
          {author}
        </View>
      ) : null}
      {bodySize && menu.length > 0 ? (
        <View style={[styles.menuSlot, { left: bodySize.width - minimumTouchTarget }]}>
          <ActionSheet title={name} groups={[menu]}>{(open) => <IconButton accessibilityLabel={t("community.moreActionsFor", { name })} name="more" onPress={open} />}</ActionSheet>
        </View>
      ) : null}
    </View>
  );
}

function Perforation({ horizontal }: { horizontal: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={horizontal ? styles.perfHorizontal : styles.perfVertical} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <View style={horizontal ? styles.lineHorizontal : styles.lineVertical}>
        <View style={[horizontal ? styles.dashHorizontal : styles.dashVertical, { borderColor: colors.border }]} />
      </View>
      <View style={[styles.notch, horizontal ? styles.notchLeft : styles.notchTop, { backgroundColor: colors.background }]} />
      <View style={[styles.notch, horizontal ? styles.notchRight : styles.notchBottom, { backgroundColor: colors.background }]} />
    </View>
  );
}

function Stub({ ticket, stacked }: { ticket: TicketModel; stacked: boolean }) {
  const { colors } = useTheme();
  const { stub } = ticket;
  const palette = stubPalette(stub.tone, colors);
  const progress = stub.progress;
  return (
    <View style={[stacked ? styles.stubStacked : styles.stub, { backgroundColor: palette.background }]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {stub.championCover ? (
        <View style={styles.championWrap}>
          <Image source={{ uri: coverUrlForApi(stub.championCover, API_URL) }} contentFit="cover" style={[styles.championCover, { borderColor: colors.border, backgroundColor: colors.surface }]} />
          <View style={[styles.championBadge, { backgroundColor: colors.successSoft, borderColor: colors.success }]}><Icon name="champion" size={11} color={colors.success} /></View>
        </View>
      ) : stub.tone === "punched" ? (
        <View style={[styles.ring, { borderColor: palette.foreground }]}><Icon name="confirm" size={18} color={palette.foreground} /></View>
      ) : (
        <Icon name={ticketIconName(stub.icon)} size={22} color={palette.foreground} />
      )}
      {progress?.kind === "rounds" ? (
        <View style={styles.dots}>
          {ticketDots(progress).map((filled, index) => (
            <View key={index} style={[styles.dot, filled ? { backgroundColor: palette.foreground, borderColor: palette.foreground } : { borderColor: palette.foreground }]} />
          ))}
        </View>
      ) : null}
      {progress?.kind === "slots" ? (
        <View style={[styles.slots, { backgroundColor: colors.border }]}>
          <View style={[styles.slotsFill, { backgroundColor: palette.foreground, width: `${ticketFill(progress) * 100}%` }]} />
        </View>
      ) : null}
    </View>
  );
}

export function StatusBadge({ label, tone }: { label: string; tone: ContentTone }) {
  const { colors } = useTheme();
  const palette = {
    neutral: { borderColor: colors.border, backgroundColor: colors.surface, color: colors.textDim },
    accent: { borderColor: colors.accent, backgroundColor: colors.accentSoft, color: colors.accent },
    info: { borderColor: colors.info, backgroundColor: colors.infoSoft, color: colors.info },
    success: { borderColor: colors.success, backgroundColor: colors.successSoft, color: colors.success },
    reference: { borderColor: colors.reference, backgroundColor: colors.referenceSoft, color: colors.reference },
  }[tone];
  return (
    <View style={[styles.badge, { borderColor: palette.borderColor, backgroundColor: palette.backgroundColor }]}>
      <Text numberOfLines={1} {...dynamicType} style={[typography.caption, styles.strong, { color: palette.color }]}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  ticket: { marginHorizontal: spacing.lg, marginVertical: spacing.sm, borderRadius: radii.xl, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "stretch" },
  grow: { flex: 1 },
  body: { flexDirection: "row", gap: spacing.md, padding: spacing.md },
  artWrap: { width: ART_WIDTH, height: ART_HEIGHT },
  art: { width: ART_WIDTH, height: ART_HEIGHT, borderWidth: 1, borderRadius: radii.md, overflow: "hidden" },
  starBadge: { position: "absolute", top: -spacing.xs, right: -spacing.xs, width: 18, height: 18, borderRadius: radii.full, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  details: { flex: 1, minHeight: ART_HEIGHT, justifyContent: "space-between" },
  titleClear: { paddingRight: minimumTouchTarget - spacing.md },
  shrink: { flexShrink: 1 },
  strong: { fontWeight: "600" },
  metaRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, height: META_HEIGHT },
  metaColumn: { alignItems: "flex-start" },
  nameRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs, height: META_HEIGHT, borderRadius: radii.sm },
  metaName: { flexShrink: 1 },
  stats: { flexDirection: "row", alignItems: "center", gap: spacing.md, flexShrink: 0 },
  stat: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  authorSlot: { position: "absolute", flexDirection: "row", alignItems: "flex-start" },
  menuSlot: { position: "absolute", top: 0 },
  perfVertical: { width: NOTCH, alignItems: "center" },
  perfHorizontal: { height: NOTCH, justifyContent: "center" },
  lineVertical: { width: 1, flex: 1, overflow: "hidden" },
  lineHorizontal: { height: 1, overflow: "hidden" },
  dashVertical: { width: 2, height: "100%", borderWidth: 1, borderStyle: "dashed" },
  dashHorizontal: { height: 2, width: "100%", borderWidth: 1, borderStyle: "dashed" },
  notch: { position: "absolute", width: NOTCH, height: NOTCH, borderRadius: radii.full },
  notchTop: { top: -NOTCH / 2 },
  notchBottom: { bottom: -NOTCH / 2 },
  notchLeft: { left: -NOTCH / 2 },
  notchRight: { right: -NOTCH / 2 },
  stub: { width: STUB_WIDTH, alignItems: "center", justifyContent: "center", gap: spacing.xs, paddingHorizontal: spacing.xs },
  stubStacked: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.md, minHeight: minimumTouchTarget, paddingHorizontal: spacing.md },
  ring: { width: 32, height: 32, borderRadius: radii.full, borderWidth: 1, borderStyle: "dashed", alignItems: "center", justifyContent: "center" },
  championWrap: { width: 32, height: 44 },
  championCover: { width: 32, height: 44, borderRadius: 3, borderWidth: 1 },
  championBadge: { position: "absolute", right: -6, bottom: -4, width: 16, height: 16, borderRadius: radii.full, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  dots: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 2 },
  dot: { width: DOT, height: DOT, borderRadius: radii.full, borderWidth: 1 },
  slots: { width: 36, height: 4, borderRadius: radii.full, overflow: "hidden" },
  slotsFill: { height: 4 },
  badge: { borderWidth: 1, borderRadius: radii.full, paddingHorizontal: spacing.sm },
});
