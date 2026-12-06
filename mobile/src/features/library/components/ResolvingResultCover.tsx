import { useMemo } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { useTheme } from "../../../ui/theme";
import { CoverImage } from "./CoverImage";

export function ResolvingResultCover({ title, authors, isbn, style }: { title: string; authors: string[]; isbn: string; style: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const authorLine = authors.join(", ");
  const book = useMemo(() => ({ Title: title, Attribution: authorLine, ISBN: isbn }), [title, authorLine, isbn]);
  return (
    <View style={[style, { backgroundColor: colors.border, overflow: "hidden" }]}>
      <CoverImage book={book} />
    </View>
  );
}
