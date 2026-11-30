import { Pressable, StyleSheet, View } from "react-native";
import { readerGlyphLabel } from "@scripta/shared";
import { suggestionCardInput, suggestionReason, type SuggestedReader } from "@scripta/shared/community";
import { sharedT } from "@scripta/shared/i18n";
import { Button, dynamicType, radii, spacing, typography, useTheme } from "../../ui";
import { Text } from "../../ui/Text";
import { BookCover } from "../arena/BookCover";
import { ReaderCardImage } from "../murals/ReaderCardImage";
import { AuthorAvatar, openProfile } from "./AuthorAvatar";
import { ReaderGlyph } from "./ReaderGlyph";
import { SupporterGlyph } from "../supporters/SupporterGlyph";
import { useLocale, useT } from "../../i18n";

const SIZES = { narrow: { card: 72, cover: 40 }, wide: { card: 88, cover: 48 } };
const AVATAR = 36;
const NARROW_SHELF = 140;
const BUTTON_HEIGHT = 44;

export const NARROW_CARD_HEIGHT = NARROW_SHELF + AVATAR + spacing.md * 2 + BUTTON_HEIGHT + spacing.md;
export const NARROW_CARD_MIN_WIDTH = spacing.sm * 3 + SIZES.narrow.card + SIZES.narrow.cover * 2.5;

export function SuggestionCard({ person, layout, width, busy, onToggleFollow }: { person: SuggestedReader; layout: "narrow" | "wide"; width?: number; busy: boolean; onToggleFollow: () => void }) {
  const locale = useLocale();
  const t = useT();
  const { colors } = useTheme();
  const { username } = person.user;
  const size = SIZES[layout];
  const input = suggestionCardInput(person, locale);
  const covers = person.sharedBooks.slice(0, 3);
  const glyphLabel = readerGlyphLabel(person.private ? undefined : person.user.readerGlyph, locale);
  const supporter = !person.private && person.user.supporter;
  const caption = suggestionReason(person, locale);
  const follow = person.private ? null : (
    <Button
      label={person.viewerFollows ? t("book.following") : t("book.follow")}
      accessibilityLabel={t(person.viewerFollows ? "book.unfollowUser" : "book.followUser", { username })}
      variant={person.viewerFollows ? "secondary" : "primary"}
      loading={busy}
      onPress={onToggleFollow}
    />
  );
  return (
    <View style={[styles.card, layout === "narrow" ? { width } : null, { backgroundColor: colors.surface }]}>
      <Pressable
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        onPress={() => openProfile(username)}
        style={[styles.shelf, layout === "narrow" ? styles.shelfNarrow : styles.shelfWide, { height: layout === "narrow" ? NARROW_SHELF : 156, backgroundColor: colors.surfacePressed, borderBottomColor: colors.border }]}
      >
        {input ? <ReaderCardImage input={input} width={size.card} /> : null}
        {covers.length ? (
          <View style={styles.books}>
            {covers.map((book, index) => (
              <View key={`${index}:${book.coverUrl}`} style={index > 0 ? { marginLeft: -size.cover / 4 } : undefined}>
                <BookCover cover={book.coverUrl} title={book.title} width={size.cover} height={size.cover * 1.5} />
              </View>
            ))}
          </View>
        ) : (
          <Text {...dynamicType} style={[typography.caption, styles.empty, { color: colors.textDim }]}>{sharedT(locale)("shared.helpers.noBooksInCommon")}</Text>
        )}
      </Pressable>
      <View style={styles.nameRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[t("book.openProfile", { username }), glyphLabel, supporter ? t("supporters.label") : null, caption].filter(Boolean).join(", ")}
          onPress={() => openProfile(username)}
          style={styles.who}
        >
          <AuthorAvatar username={username} avatarUrl={person.user.avatarUrl} size={AVATAR} />
          <View style={styles.text}>
            <View style={styles.nameLine}>
              <Text numberOfLines={1} {...dynamicType} style={[typography.body, styles.name, { color: colors.text }]}>{username}</Text>
              <ReaderGlyph identity={person.private ? undefined : person.user.readerGlyph} />
              {supporter ? <SupporterGlyph /> : null}
            </View>
            <Text numberOfLines={1} {...dynamicType} style={[typography.caption, { color: colors.textDim }]}>{suggestionReason(person, locale)}</Text>
          </View>
        </Pressable>
        {layout === "wide" ? follow : null}
      </View>
      {layout === "narrow" && follow ? <View style={styles.full}>{follow}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, overflow: "hidden" },
  shelf: { flexDirection: "row", alignItems: "flex-end", justifyContent: "center", borderBottomWidth: 3 },
  shelfNarrow: { gap: spacing.sm, paddingHorizontal: spacing.sm },
  shelfWide: { gap: spacing.md, paddingHorizontal: spacing.md },
  books: { flexDirection: "row", alignItems: "flex-end" },
  empty: { alignSelf: "center", fontStyle: "italic", flexShrink: 1 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, padding: spacing.md },
  who: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  text: { flex: 1 },
  nameLine: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  name: { fontWeight: "700", flexShrink: 1 },
  full: { alignSelf: "stretch", paddingHorizontal: spacing.md, paddingBottom: spacing.md },
});
