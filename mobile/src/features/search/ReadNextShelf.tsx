import { Pressable, ScrollView, StyleSheet } from "react-native";
import { Text } from "../../ui/Text";
import { dynamicType, spacing, typography, useTheme } from "../../ui";
import { useLocale, useT } from "../../i18n";
import { BookCover } from "../arena/BookCover";
import { genreName } from "../topShelf/topShelfModel";
import { SectionTitle } from "./SearchResultRow";
import type { ReadNextRow } from "./readNextModel";

export function ReadNextShelf({ row, onOpen, onSeeAll }: { row: ReadNextRow; onOpen: (workId: string) => void; onSeeAll?: () => void }) {
  const t = useT();
  const locale = useLocale();
  const { colors } = useTheme();
  const title = row.key === "genre" ? t("book.readNextGenre", { genre: genreName(row.genre ?? "", locale) }) : t(`book.readNext${row.key[0].toUpperCase()}${row.key.slice(1)}` as "book.readNextSeries");
  return (
    <>
      <SectionTitle title={title} action={onSeeAll ? { label: t("book.seeAll"), onPress: onSeeAll } : undefined} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
        {row.books.map((book) => (
          <Pressable key={book.workId} accessibilityRole="button" accessibilityLabel={book.caption ? `${book.title}, ${book.caption}` : book.title} onPress={() => onOpen(book.workId)} style={styles.card}>
            <BookCover cover={book.coverUrl} title={book.title} width={96} height={144} />
            <Text numberOfLines={2} {...dynamicType} style={[typography.caption, { color: colors.text }]}>{book.title}</Text>
            {book.caption ? <Text numberOfLines={1} {...dynamicType} style={[typography.caption, { color: colors.textDim }]}>{book.caption}</Text> : null}
          </Pressable>
        ))}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  strip: { gap: spacing.sm, paddingHorizontal: spacing.lg },
  card: { width: 96, gap: spacing.xs },
});
