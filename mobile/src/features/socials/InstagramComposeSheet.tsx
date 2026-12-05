import { captionWithLink, INSTAGRAM_CAPTION_MAX } from "@scripta/shared";
import { Image } from "expo-image";
import { useEffect, useRef, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../../ui/Text";
import { Button, Input, Sheet, radii, spacing, typography, useTheme } from "../../ui";
import { useT } from "../../i18n";
import { onceAsync } from "./boundaries";
import { postToInstagram, type SocialMediaUpload } from "./api";

type Props = {
  visible: boolean;
  onClose: () => void;
  title: string;
  upload: SocialMediaUpload | null;
  url: string | null;
  createLink?: () => Promise<string>;
};

export function InstagramComposeSheet({ visible, onClose, title, upload, url, createLink }: Props) {
  const t = useT();
  const { colors } = useTheme();
  const [caption, setCaption] = useState("");
  const [needsLink, setNeedsLink] = useState(false);
  const [linkCreated, setLinkCreated] = useState(false);
  const ensureLink = useRef<(() => Promise<string>) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [posted, setPosted] = useState<{ postUrl?: string } | null>(null);

  useEffect(() => {
    if (!visible) return;
    setCaption(captionWithLink(title, url));
    setNeedsLink(!url && !!createLink);
    setLinkCreated(false);
    ensureLink.current = createLink ? onceAsync(createLink) : null;
    setError(null);
    setPosted(null);
  }, [visible]);

  async function post() {
    if (!upload) return;
    setBusy(true);
    setError(null);
    try {
      let text = caption;
      if (needsLink) { text = captionWithLink(caption, await ensureLink.current!(), INSTAGRAM_CAPTION_MAX); setLinkCreated(true); }
      setPosted(await postToInstagram(upload.mediaId, text));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("sharing.sharingFailed"));
    } finally { setBusy(false); }
  }

  return <Sheet visible={visible} title={t("sharing.postInstagramTitle")} onClose={() => { if (!busy) onClose(); }}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.form}>
      {upload ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
        {upload.urls.map((uri) => <Image key={uri} source={{ uri }} contentFit="contain" style={[styles.slide, { backgroundColor: colors.background }]} />)}
      </ScrollView> : null}
      {posted ? <>
        <Text accessibilityLiveRegion="polite" style={[typography.body, { color: colors.success }]}>{t("sharing.postedToInstagram")}</Text>
        {posted.postUrl ? <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(posted.postUrl!)}><Text style={[typography.body, { color: colors.accent }]}>{t("sharing.viewPost")}</Text></Pressable> : null}
        <Button label={t("library.done")} onPress={onClose} />
      </> : <>
        <Input label={t("sharing.caption")} value={caption} onChangeText={setCaption} maxLength={INSTAGRAM_CAPTION_MAX} multiline editable={!busy} />
        {needsLink && !linkCreated ? <Text style={[typography.caption, { color: colors.textDim }]}>{t("sharing.postCreatesLink")}</Text> : null}
        {error ? <Text accessibilityRole="alert" selectable style={[typography.caption, { color: colors.danger }]}>{error}</Text> : null}
        <Button label={t("sharing.post")} loading={busy} disabled={!upload} onPress={() => void post()} />
      </>}
    </ScrollView>
  </Sheet>;
}

const styles = StyleSheet.create({
  form: { gap: spacing.md, paddingBottom: spacing.sm },
  slide: { width: 120, height: 180, borderRadius: radii.lg },
});
