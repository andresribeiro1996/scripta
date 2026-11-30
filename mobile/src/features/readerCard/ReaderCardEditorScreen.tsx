import { useEffect, useMemo, useState } from "react";
import { BackHandler, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { hasChosen, readerCardInputOf, saveFailureMessage, type ReaderCardPage, type ReaderCardStylePatch } from "@scripta/shared";
import { useAuth } from "../../core/auth";
import { Button, Toast, minimumTouchTarget, spacing, typography, useTheme } from "../../ui";
import { Text } from "../../ui/Text";
import { useLibrary } from "../library/hooks/useLibrary";
import { NO_GROUPS } from "../murals/MuralCanvas";
import { PLATE_RATIO } from "../murals/ReaderCardImage";
import { ReaderCardTurner } from "../murals/ReaderCardTurner";
import { HighlightChoice, SignatureChoice } from "./ReaderCardChoices";
import { FrontOptions, GroupHeader, LayoutOption, ReaderCardPanel, useMotto, type PanelId } from "./ReaderCardOptions";
import { ReaderGlyphSetting } from "./ReaderGlyphSetting";
import { SupporterMarkSetting } from "../supporters/SupporterMarkSetting";
import { useOwnCardStyle, useReaderCardStyle, useSaveReaderCardStyle } from "./useReaderCardStyle";
import { useLocale, useT } from "../../i18n";

const NO_BOOKS: Array<Record<string, unknown>> = [];
const PREVIEW_MAX = 280;
const PIN_SHARE = 0.4;
const pageFor = (patch: ReaderCardStylePatch): ReaderCardPage => ("layout" in patch || "signature" in patch || "highlight" in patch ? "chosen" : "front");
const PIN_CHROME = minimumTouchTarget + spacing.md + spacing.sm * 2;

export function ReaderCardEditorScreen() {
  const locale = useLocale();
  const t = useT();
  const { colors } = useTheme();
  const { user } = useAuth();
  const readerName = user?.username ?? t("community.readerFallback");
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const { data: library } = useLibrary();
  const books = library?.data.books ?? NO_BOOKS;
  const groups = library?.data.groups ?? NO_GROUPS;
  const { data: style, isPending, refetch } = useReaderCardStyle();
  const save = useSaveReaderCardStyle();
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<PanelId | null>(null);
  const [face, setFace] = useState<{ page: ReaderCardPage } | undefined>();
  const own = useOwnCardStyle();
  const input = useMemo(() => readerCardInputOf(books, groups, readerName, locale, undefined, own), [books, groups, readerName, locale, own]);
  const width = Math.min(windowWidth - spacing.xl * 2, PREVIEW_MAX, (windowHeight * PIN_SHARE - PIN_CHROME) / PLATE_RATIO);

  const change = async (patch: ReaderCardStylePatch) => {
    setError(null);
    setFace({ page: pageFor(patch) });
    try {
      await save(patch);
      return true;
    } catch (reason) {
      setError(saveFailureMessage(reason, t("readerCard.saveFailed"), locale));
      return false;
    }
  };

  const motto = useMotto(input, change);

  useEffect(() => {
    if (panel === null) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setPanel(null);
      return true;
    });
    return () => subscription.remove();
  }, [panel]);

  const openPanel = (next: PanelId) => {
    setPanel(next);
    setFace({ page: "front" });
  };

  if (!style) {
    if (isPending) return <Text style={[typography.body, styles.pad, { color: colors.textDim }]}>{t("readerCard.loading")}</Text>;
    return <View style={styles.pad}><Button label={t("readerCard.loadFailed")} onPress={() => void refetch()} /></View>;
  }

  return (
    <View style={styles.screen}>
      <View style={[styles.pinned, { backgroundColor: colors.background }]}>
        <ReaderCardTurner key={`${input.view}-${input.style.layout}-${hasChosen(input.card.chosen)}`} input={input} width={width} page={face} />
      </View>
      {error ? <View style={styles.notice}><Toast visible message={error} tone="error" /></View> : null}
      <View style={styles.options}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page} accessibilityElementsHidden={panel !== null} importantForAccessibility={panel === null ? "auto" : "no-hide-descendants"}>
          {input.card.state === "unwritten" && input.missing ? <Text style={[typography.body, { color: colors.textDim }]}>{input.missing}</Text> : null}
          <GroupHeader title={t("readerCard.groupFront")} />
          <FrontOptions input={input} motto={motto} onChange={change} onOpen={openPanel} />
          <GroupHeader title={t("readerCard.groupBack")} />
          <LayoutOption layout={input.style.layout} onChange={change} />
          <SignatureChoice books={books} signature={style.signature} chosen={input.card.chosen?.signature} onChange={change} />
          <HighlightChoice books={books} highlight={style.highlight} chosen={input.card.chosen?.highlight} onChange={change} />
          <GroupHeader title={t("readerCard.yourGlyph")} />
          <ReaderGlyphSetting username={readerName} books={books} groups={groups} />
          <SupporterMarkSetting username={readerName} />
        </ScrollView>
        {panel === null ? null : <ReaderCardPanel panel={panel} input={input} motto={motto} onChange={change} onClose={() => setPanel(null)} />}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  pinned: { paddingTop: spacing.sm, paddingBottom: spacing.sm },
  notice: { paddingHorizontal: spacing.xl },
  options: { flex: 1 },
  page: { padding: spacing.xl, gap: spacing.lg, paddingBottom: spacing.huge },
  pad: { padding: spacing.xl },
});
