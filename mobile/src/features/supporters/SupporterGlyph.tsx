import { View } from "react-native";
import { SvgXml } from "react-native-svg";
import { supporterGlyphSvg } from "@scripta/shared/supporters";
import { useTheme } from "../../ui";

export function SupporterGlyph({ size = 16 }: { size?: number }) {
  const { colors } = useTheme();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }}>
      <SvgXml xml={supporterGlyphSvg(colors.accent, size)} width={size} height={size} />
    </View>
  );
}
