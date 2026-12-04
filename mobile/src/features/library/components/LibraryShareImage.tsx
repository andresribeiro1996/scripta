import { memo, useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { bookKey, calculateShelfTheme, effectiveCardStyle, genreLabel, statusCounts, type Group, type LibraryBook, type LibraryStyleSettings, type PerCardStyle } from "@scripta/shared";
import { useWindowDimensions, View } from "react-native";
import { Text } from "../../../ui/Text";
import { radii, spacing, typography, useTheme } from "../../../ui";
import { TierCover } from "../../tierlists/TierBoard";
import { libraryGridColumns } from "../lib/gridColumns";
import { newestFinished, readingNow, summaryCoverBooks, wallColumns, type LibraryShareLayout } from "../lib/libraryShareBooks";
import { BookCard } from "./BookCard";
import { shareImageReady } from "./shareImageReady";
import { useLocale, useT } from "../../../i18n";

const WALL_GAP = 2;
const FAN_ROTATIONS = ["-10deg", "-3deg", "4deg", "11deg"] as const;
const FAN_COVER = { width: 84, height: 126 };

function coverKey(section: string, book: LibraryBook, index: number) {
  return `${section}:${index}:${String(book.ContentID ?? "")}:${String(book._coverUrl ?? "")}`;
}

const ShareCover = memo(function ShareCover({ book, id, width, height, marginLeft, zIndex, rotate, onLoaded }: {
  book: LibraryBook;
  id: string;
  width: number;
  height: number;
  marginLeft?: number;
  zIndex?: number;
  rotate?: string;
  onLoaded: (key: string) => void;
}) {
  return <TierCover book={book} style={{ width, height, marginLeft, zIndex, transform: rotate ? [{ rotate }] : undefined }} onLoadEnd={() => onLoaded(id)} />;
});

const ShareShelfCard = memo(function ShareShelfCard({ book, id, width, style, seriesStyle, onLoaded, onBounds }: {
  book: LibraryBook;
  id: string;
  width: number;
  style: LibraryStyleSettings;
  seriesStyle: Partial<PerCardStyle> | undefined;
  onLoaded: (key: string) => void;
  onBounds: (key: string, y: number, bottom: number) => void;
}) {
  return <View style={{ width }} onLayout={(event) => onBounds(id, event.nativeEvent.layout.y, event.nativeEvent.layout.y + event.nativeEvent.layout.height)}>
    <BookCard book={book} style={effectiveCardStyle(style, seriesStyle, book._style as PerCardStyle | undefined)} onPress={() => {}} onLoadEnd={() => onLoaded(id)} />
  </View>;
});

export function LibraryShareImage({ layout, name, ordered, shelf, style, seriesGroups, onReadyChange, onRowBoundaries }: {
  layout: LibraryShareLayout;
  name: string;
  ordered: LibraryBook[];
  shelf: { label: string; query: string; books: LibraryBook[] } | null;
  style: LibraryStyleSettings;
  seriesGroups: Map<string, Group>;
  onReadyChange: (ready: boolean) => void;
  onRowBoundaries?: (ys: number[]) => void;
}): ReactElement {
  const locale = useLocale();
  const t = useT();
  const { colors } = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const [loaded, setLoaded] = useState<Set<string>>(() => new Set());
  const cardBounds = useRef(new Map<string, { y: number; bottom: number }>());

  const fan = layout === "summary" ? summaryCoverBooks(ordered) : [];
  const reading = layout === "reading" ? readingNow(ordered) : [];
  const finished = layout === "reading" ? newestFinished(ordered, 5) : [];
  const wall = layout === "wall" ? ordered : [];
  const shelfBooks = layout === "shelf" && shelf ? shelf.books : [];
  const expected = [
    ...wall.map((book, index) => coverKey("wall", book, index)),
    ...fan.map((book, index) => coverKey("fan", book, index)),
    ...reading.map((book, index) => coverKey("reading", book, index)),
    ...finished.map((book, index) => coverKey("finished", book, index)),
    ...shelfBooks.map((book, index) => coverKey("shelf", book, index)),
  ];
  const renderable = layout !== "shelf" || shelf !== null;
  useEffect(() => {
    onReadyChange(shareImageReady(renderable, expected, loaded));
  }, [loaded, onReadyChange, renderable, expected.join("|")]);

  const markLoaded = useCallback((key: string) => setLoaded((current) => current.has(key) ? current : new Set(current).add(key)), []);

  const bodyTop = useRef(0);
  const publish = useRef(() => {});
  const markBounds = useCallback((key: string, y: number, bottom: number) => { cardBounds.current.set(key, { y, bottom }); publish.current(); }, []);

  function rowBoundaries(top: number) {
    if (layout === "wall" && width > 0 && wall.length) {
      const perRow = wallColumns(wall.length);
      const height = Math.round(Math.floor((width - WALL_GAP * (perRow - 1)) / perRow) * 1.5);
      return Array.from({ length: Math.ceil(wall.length / perRow) }, (_, row) => top + (row + 1) * height + row * WALL_GAP);
    }
    const rows = new Map<number, number>();
    shelfBooks.forEach((book, index) => {
      const bounds = cardBounds.current.get(coverKey("shelf", book, index));
      if (bounds) rows.set(bounds.y, Math.max(rows.get(bounds.y) ?? 0, bounds.bottom));
    });
    return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, bottom]) => top + bottom);
  }

  function covers(section: string, books: LibraryBook[], perRow: number, gap: number) {
    if (width <= 0) return null;
    const cell = Math.floor((width - gap * (perRow - 1)) / perRow);
    return <View style={{ flexDirection: "row", flexWrap: "wrap", gap }}>
      {books.map((book, index) => {
        const key = coverKey(section, book, index);
        return <ShareCover key={key} id={key} book={book} width={cell} height={Math.round(cell * 1.5)} onLoaded={markLoaded} />;
      })}
    </View>;
  }

  function sectionLabel(label: string) {
    return <Text style={[typography.caption, { color: colors.textDim }]}>{label}</Text>;
  }

  function stat(value: number, label: string, tint: string) {
    return <View key={label} style={{ flex: 1, padding: spacing.md, borderRadius: radii.lg, backgroundColor: tint, gap: spacing.xs }}>
      <Text display={false} style={[typography.heading, { color: colors.text, fontWeight: "700", fontVariant: ["tabular-nums"] }]}>{value}</Text>
      <Text style={[typography.caption, { color: colors.textDim }]}>{label}</Text>
    </View>;
  }

  function shelfGrid() {
    if (!shelf) return null;
    if (!shelf.books.length) return sectionLabel(t("library.shelfIsEmpty"));
    if (width <= 0) return null;
    const contentWidth = width - 2 * style.contentPaddingX;
    const columns = libraryGridColumns(windowWidth, contentWidth, style);
    const cellWidth = Math.floor((contentWidth - style.cardGap * (columns - 1)) / columns);
    return <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: style.cardGap, rowGap: style.rowGap, paddingHorizontal: style.contentPaddingX, paddingVertical: style.contentPaddingY, backgroundColor: style.backgroundColor ?? undefined }}>
      {shelf.books.map((book, index) => {
        const key = coverKey("shelf", book, index);
        return <ShareShelfCard key={key} id={key} book={book} width={cellWidth} style={style} seriesStyle={seriesGroups.get(bookKey(book))?.style} onLoaded={markLoaded} onBounds={markBounds} />;
      })}
    </View>;
  }

  function body() {
    if (layout === "wall") return wall.length ? covers("wall", wall, wallColumns(wall.length), WALL_GAP) : sectionLabel(t("library.libraryIsEmpty"));
    if (layout === "summary") {
      const genres = calculateShelfTheme(ordered, 3).genres;
      const counts = statusCounts(ordered);
      return <>
        <View style={{ flexDirection: "row", justifyContent: "center", paddingVertical: spacing.md }}>
          {fan.map((book, index) => {
            const key = coverKey("fan", book, index);
            return <ShareCover key={key} id={key} book={book} {...FAN_COVER} marginLeft={index === 0 ? 0 : -28} zIndex={index} rotate={FAN_ROTATIONS[index] ?? "0deg"} onLoaded={markLoaded} />;
          })}
        </View>
        <View style={{ flexDirection: "row", gap: spacing.sm }}>
          {stat(counts.all, t("library.statBooks"), colors.accentSoft)}
          {stat(counts.finished, t("library.statFinished"), colors.surface)}
          {stat(counts.reading, t("library.statReading"), colors.surface)}
        </View>
        {genres.length ? <View style={{ gap: spacing.sm }}>
          {sectionLabel(t("library.topGenres"))}
          {genres.map((genre, index) => <View key={genre} style={{ flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface }}>
            <Text style={[typography.title, { color: colors.accent, fontWeight: "700", fontVariant: ["tabular-nums"] }]}>{index + 1}</Text>
            <Text style={[typography.body, { color: colors.text, fontWeight: "600" }]}>{genreLabel(genre, locale)}</Text>
          </View>)}
        </View> : null}
      </>;
    }
    if (layout === "reading") {
      if (!reading.length && !finished.length) return sectionLabel(t("library.nothingReading"));
      return <>
        {reading.length ? <View style={{ gap: spacing.sm }}>{sectionLabel(t("library.readingNow"))}{covers("reading", reading, 4, spacing.sm)}</View> : null}
        {finished.length ? <View style={{ gap: spacing.sm }}>{sectionLabel(t("library.recentlyFinished"))}{covers("finished", finished, 5, spacing.sm)}</View> : null}
      </>;
    }
    return shelfGrid();
  }

  publish.current = () => onRowBoundaries?.(rowBoundaries(bodyTop.current));

  const subtitle = layout === "wall" ? t("library.bookCount", { count: ordered.length })
    : layout === "shelf" && shelf ? [shelf.label, shelf.query.trim() ? `“${shelf.query.trim()}”` : "", t("library.bookCount", { count: shelf.books.length })].filter(Boolean).join(" · ")
    : null;

  return <View style={{ width: "100%", padding: spacing.md, gap: spacing.md, backgroundColor: colors.background }}>
    <View style={{ gap: spacing.xs }}>
      <Text style={[typography.title, { color: colors.text, fontWeight: "600" }]}>{name}</Text>
      {subtitle ? <Text style={[typography.caption, { color: colors.textDim }]}>{subtitle}</Text> : null}
    </View>
    <View style={{ gap: spacing.md }} onLayout={(event) => { setWidth(event.nativeEvent.layout.width); bodyTop.current = event.nativeEvent.layout.y; publish.current(); }}>{renderable ? body() : null}</View>
    <View style={{ borderTopWidth: 1, borderColor: colors.border, paddingTop: spacing.md }}>
      <Text style={[typography.caption, { color: colors.textDim, textAlign: "right" }]}>{t("library.createdWith")} <Text style={{ color: colors.text, fontWeight: "600" }}>Atmyshelf</Text></Text>
    </View>
  </View>;
}
