import { useEffect, useState } from "react";
import { muralThemeId, type Group, type Mural, type ReaderProfile } from "@scripta/shared";
import { themes } from "@scripta/shared/themes";
import { View } from "react-native";
import { Text } from "../../ui/Text";
import { Button } from "../../ui";
import { MuralThemeScope, spacing, typography, useTheme } from "../../ui/theme";
import { ContentShareSheet } from "../sharing/ContentShareSheet";
import type { GalleryImage } from "../gallery/api";
import type { Tierlist } from "../tierlists/api";
import { MuralCanvas } from "./MuralCanvas";
import { useT } from "../../i18n";

export function MuralShareSheet({ mural, books, groups, images, tierlists, profile, onClose, onEnableLink, onDisableLink, draft = false, contentReady = true, contentError, onRetryContent }: {
  mural: Mural | null;
  books: Array<Record<string, unknown>>;
  groups: Group[];
  images: GalleryImage[];
  tierlists: Tierlist[];
  profile?: ReaderProfile;
  onClose: () => void;
  onEnableLink: () => Promise<string | void>;
  onDisableLink: () => Promise<void>;
  draft?: boolean;
  contentReady?: boolean;
  contentError?: string;
  onRetryContent: () => void;
}) {
  const t = useT();
  const { colors } = useTheme();
  const [imageReady, setImageReady] = useState(false);
  useEffect(() => { setImageReady(false); }, [mural?.id]);
  return <ContentShareSheet
    visible={mural !== null}
    onClose={onClose}
    title={mural?.name ?? t("murals.mural")}
    description={draft ? t("murals.shareDraftNote") : undefined}
    url={mural?.shareUrl}
    onEnableLink={onEnableLink}
    createLinkForPost={async () => { const link = await onEnableLink(); if (!link) throw new Error(t("sharing.publicLinkFailed")); return link; }}
    enableLinkLabel={t("murals.createPublicLink")}
    onDisableLink={onDisableLink}
    imageReady={contentReady && !contentError && imageReady}
    previewControls={contentError ? <View style={{ gap: spacing.sm }}><Text accessibilityRole="alert" style={[typography.caption, { color: colors.danger }]}>{contentError}</Text><Button label={t("tierlists.retryPreview")} variant="secondary" onPress={onRetryContent} /></View> : undefined}
  >
    {mural ? <MuralThemeScope theme={muralThemeId(mural.theme)} scheme={themes[muralThemeId(mural.theme)].scheme}><View style={{ backgroundColor: themes[muralThemeId(mural.theme)].colors.background, padding: spacing.sm }}><MuralCanvas mural={mural} books={books} groups={groups} images={images} tierlists={tierlists} profile={profile} onImageReadyChange={setImageReady} /></View></MuralThemeScope> : null}
  </ContentShareSheet>;
}
