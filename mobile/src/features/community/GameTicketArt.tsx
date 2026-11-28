import { Image } from "expo-image";
import { StyleSheet, View } from "react-native";
import type { QuizPreview } from "@scripta/shared";
import type { PublishedContent } from "@scripta/shared/community";
import { API_URL } from "../../core/config";
import { Icon, radii, spacing, useTheme } from "../../ui";
import { Text } from "../../ui/Text";
import { CoverImage } from "../library/components/CoverImage";
import { coverUrlForApi } from "../library/lib/coverUrl";
import type { RowCover } from "./DiscoverRow";

export function GameTicketArt({ kind, covers, ladder, preview, color }: { kind: PublishedContent["kind"]; covers: RowCover[]; ladder?: string[]; preview?: QuizPreview; color: string }) {
  const { colors } = useTheme();
  if (kind === "quiz") {
    return <View style={styles.center} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {preview?.type === "cover_title" ? <>
        <Image source={{ uri: coverUrlForApi(preview.prompt, API_URL) }} contentFit="cover" blurRadius={18} style={[styles.mysteryCover, { backgroundColor: colors.border }]} />
        <Text allowFontScaling={false} style={[styles.question, styles.questionOverlay, { color: colors.text, backgroundColor: colors.surface }]}>?</Text>
      </> : preview ? <Icon name={preview.type === "title_cover" ? "book" : "quote"} size={28} color={color} /> : <Text allowFontScaling={false} style={[styles.question, { color }]}>?</Text>}
    </View>;
  }
  if (kind === "tournament") {
    return <View style={styles.center} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <View style={[styles.matchCover, styles.matchLeft]}><Cover cover={covers[0] ?? null} rotate={-6} /></View>
      <View style={[styles.matchCover, styles.matchRight]}><Cover cover={covers[1] ?? null} rotate={6} /></View>
    </View>;
  }
  return <View style={[styles.center, styles.ladder]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
    {(ladder?.length ? ladder : [color, color, color]).slice(0, 5).map((tier, index) => <View key={index} style={[styles.lane, { backgroundColor: tier, width: 44 - index * 5 }]} />)}
  </View>;
}

function Cover({ cover, rotate }: { cover: RowCover | null; rotate: number }) {
  const { colors } = useTheme();
  return <View style={[styles.cover, { backgroundColor: colors.surface, borderColor: colors.border, transform: [{ rotate: `${rotate}deg` }] }]}>
    {typeof cover === "string" ? <Image source={{ uri: coverUrlForApi(cover, API_URL) }} contentFit="cover" style={StyleSheet.absoluteFill} /> : cover ? <CoverImage book={cover} /> : <Icon name="book" size={16} color={colors.textDim} />}
  </View>;
}

const styles = StyleSheet.create({
  center: { width: "100%", height: "100%", alignItems: "center", justifyContent: "center" },
  cover: { width: 28, height: 42, borderRadius: 3, borderWidth: 1, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  matchCover: { position: "absolute", top: spacing.md },
  matchLeft: { left: spacing.xs },
  matchRight: { right: spacing.xs },
  ladder: { gap: 3 },
  lane: { height: 5, borderRadius: 2 },
  mysteryCover: { width: 36, height: 52, borderRadius: radii.sm, transform: [{ rotate: "-6deg" }] },
  question: { fontSize: 24, lineHeight: 28, minWidth: 28, textAlign: "center", borderRadius: radii.sm },
  questionOverlay: { position: "absolute" },
});
