import { useEffect, useRef, useState } from "react";
import { aggregationModes, booksByWork, type AggregationMode, type CharacterSubject, type HistogramCell, type TierlistData } from "@scripta/shared";
import { View } from "react-native";
import { Text } from "../../ui/Text";
import { radii, spacing, typography, useTheme } from "../../ui";
import { CharacterHeader } from "../characters/CharacterHeader";
import { TierCover } from "./TierBoard";
import type { TierBook } from "./tierBook";
import { tierlistShareRows } from "./tierlistShareData";
import { intlLocale } from "@scripta/shared/i18n";
import { useLocale, useT } from "../../i18n";

export function TierlistShareImage({ title, subject, data, books, community, histogram, ballotCount, mode = "average", onReadyChange, onRowBoundaries }: {
  title: string;
  subject?: CharacterSubject | null;
  data: TierlistData;
  books: TierBook[];
  community?: boolean;
  histogram?: HistogramCell[];
  ballotCount?: number;
  mode?: AggregationMode;
  onReadyChange?: (ready: boolean) => void;
  onRowBoundaries?: (ys: number[]) => void;
}) {
  const rowBottoms = useRef<number[]>([]);
  const rowsTop = useRef(0);
  const publish = () => onRowBoundaries?.(rowBottoms.current.slice(0, rows.length).filter((bottom) => bottom !== undefined).map((bottom) => rowsTop.current + bottom));
  const locale = useLocale();
  const t = useT();
  const { colors } = useTheme();
  const [loaded, setLoaded] = useState<Set<string>>(() => new Set());
  const modes = aggregationModes(locale);
  const byWork = booksByWork(books);
  const { tiers: rows, extra } = tierlistShareRows(data, community ? histogram : undefined, mode);
  const expected = new Set([...rows.flatMap((row) => row.workIds), ...extra].filter((id) => byWork.has(id)));
  useEffect(() => { onReadyChange?.([...expected].every((id) => loaded.has(id))); }, [loaded, onReadyChange, [...expected].join("|")]);
  const cover = (id: string) => byWork.has(id) ? <TierCover key={id} book={byWork.get(id)!} style={{ width: 56, height: 84 }} onLoadEnd={() => setLoaded((current) => current.has(id) ? current : new Set(current).add(id))} /> : <View key={id} style={{ width: 56, height: 84, justifyContent: "center", backgroundColor: colors.accentSoft, padding: 2 }}><Text style={{ color: colors.textDim, fontSize: 8, textAlign: "center" }}>{t("tierlists.bookUnavailable")}</Text></View>;

  return <View style={{ width: "100%", padding: spacing.md, gap: spacing.md, backgroundColor: colors.background }}>
    <View style={{ gap: spacing.xs }}>
      <Text style={[typography.title, { color: colors.text, fontWeight: "600" }]}>{title}</Text>
      {subject ? <CharacterHeader subject={subject} /> : null}
      {community ? <>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: spacing.sm }}>
          <Text style={[typography.caption, { color: colors.textDim }]}>{t("tierlists.communityRanking")}</Text>
          <Text style={[typography.caption, { color: colors.textDim, marginLeft: "auto", textAlign: "right" }]}>{new Date().toLocaleDateString(intlLocale(locale))}</Text>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.sm }}>
          <View style={{ flexGrow: 1, padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.accentSoft, gap: spacing.xs }}>
            <Text display={false} style={[typography.heading, { color: colors.text, fontWeight: "700", fontVariant: ["tabular-nums"] }]}>{ballotCount ?? 0}</Text>
            <Text style={[typography.caption, { color: colors.textDim }]}>{t("tierlists.voteCast", { count: ballotCount ?? 0 })}</Text>
          </View>
          <View style={{ flexGrow: 1, padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface, gap: spacing.xs, justifyContent: "center", borderLeftWidth: 3, borderLeftColor: colors.accent }}>
            <Text display={false} style={[typography.title, { color: colors.text, fontWeight: "600" }]}>{modes.find((item) => item.mode === mode)?.label ?? modes[0]!.label}</Text>
            <Text style={[typography.caption, { color: colors.textDim }]}>{t("tierlists.rankingMethod")}</Text>
          </View>
        </View>
      </> : null}
    </View>
    <View style={{ borderRadius: radii.md, overflow: "hidden" }} onLayout={(event) => { rowsTop.current = event.nativeEvent.layout.y; publish(); }}>
      {rows.map((tier, index) => <View key={tier.id} onLayout={(event) => { rowBottoms.current[index] = event.nativeEvent.layout.y + event.nativeEvent.layout.height; publish(); }} style={{ flexDirection: "row", minHeight: 84, backgroundColor: colors.surface }}>
        <View style={{ width: 42, backgroundColor: tier.color, alignItems: "center", justifyContent: "center", padding: 2 }}><Text numberOfLines={3} style={[typography.caption, { color: "#fff", fontWeight: "700", textAlign: "center" }]}>{tier.label}</Text></View>
        <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 2 }}>{tier.workIds.map(cover)}</View>
      </View>)}
    </View>
    {extra.length ? <View style={{ gap: spacing.xs }}>
      <Text style={[typography.caption, { color: colors.textDim }]}>{t(community ? "tierlists.noVotesCount" : "tierlists.unrankedCount", { count: extra.length })}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 2 }}>{extra.map(cover)}</View>
    </View> : null}
    <View style={{ borderTopWidth: 1, borderColor: colors.border, paddingTop: spacing.md }}>
      <Text style={[typography.caption, { color: colors.textDim, textAlign: "right" }]}>{t("tierlists.createdWith")} <Text style={{ color: colors.text, fontWeight: "600" }}>Atmyshelf</Text></Text>
    </View>
  </View>;
}
