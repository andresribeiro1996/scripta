import { RNHostView } from "@expo/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, ScrollView, Share, StyleSheet, View, useWindowDimensions, type HostInstance } from "react-native";
import { Text } from "../../ui/Text";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { captureRef, releaseCapture } from "react-native-view-shot";
import * as Sharing from "expo-sharing";
import { requestPermissionsAsync, saveToLibraryAsync } from "expo-media-library/legacy";
import QRCode from "react-native-qrcode-svg";
import { Button, Icon, IconButton, type IconName, ListSheet, dynamicType, minimumTouchTarget, radii, spacing, typography, useDismissThen, useTheme } from "../../ui";
import { useT } from "../../i18n";
import { isEmailUnverified } from "@scripta/shared";
import { useVerifyEmailPrompt } from "../auth/VerifyEmailDialog";
import { snapshotSize } from "./shareImage";
import { useSocials } from "../socials/useSocials";
import { InstagramComposeSheet } from "../socials/InstagramComposeSheet";
import { TikTokComposeSheet } from "../socials/TikTokComposeSheet";
import { onceAsync, scaleBoundaries } from "../socials/boundaries";
import { uploadCapture } from "../socials/postMedia";
import type { SocialMediaUpload, SocialProvider } from "../socials/api";

type Props = {
  visible: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  url?: string | null;
  children?: ReactNode;
  previewControls?: ReactNode;
  linkActions?: ReactNode;
  imageReady?: boolean;
  onEnableLink?: () => Promise<string | void>;
  enableLinkLabel?: string;
  onDisableLink?: () => Promise<void>;
  linkError?: string | null;
  onRetryLink?: () => void;
  onExportVideo?: (pngUri: string) => Promise<string>;
  textMessage?: string;
  createLinkForPost?: () => Promise<string>;
  rowBoundaries?: () => number[];
};

export function ContentShareSheet({ visible, onClose, title, description, url, children, previewControls, linkActions, imageReady = true, onEnableLink, enableLinkLabel, onDisableLink, linkError, onRetryLink, onExportVideo, textMessage, createLinkForPost, rowBoundaries }: Props) {
  const t = useT();
  const promptVerify = useVerifyEmailPrompt();
  const dismiss = useDismissThen(visible, onClose);
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const capture = useRef<HostInstance>(null);
  const size = useRef({ width: 0, height: 0 });
  const [view, setView] = useState<"actions" | "image" | "qr">("actions");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const shareUrl = url || createdUrl;
  const { data: socials = [] } = useSocials();
  const [compose, setCompose] = useState<{ provider: "instagram" | "tiktok"; upload: SocialMediaUpload; title: string; url: string | null; createLink?: () => Promise<string>; png: string | null; loadVideo?: () => Promise<SocialMediaUpload> } | null>(null);
  const closeCompose = () => { if (compose?.png) releaseCapture(compose.png); setCompose(null); };
  const canPostTo = (provider: SocialProvider) => socials.some((status) => status.provider === provider && status.connected && !status.needsReconnect);

  useEffect(() => {
    if (!visible) {
      setView("actions");
      setError(null);
      setNotice(null);
      setCreatedUrl(null);
    }
  }, [visible]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try { await action(); }
    catch (reason) {
      if (isEmailUnverified(reason)) { dismiss.then(() => promptVerify(reason)); return; }
      setError(reason instanceof Error ? reason.message : t("sharing.sharingFailed"));
    }
    finally { setBusy(false); }
  }

  async function exportImage(mode: "save" | "send" | "video") {
    if (!imageReady || !capture.current) throw new Error(t("sharing.waitForImage"));
    if (mode === "save") {
      const deniedMessage = t("sharing.allowSavingPhotos");
      let permission;
      try { permission = await requestPermissionsAsync(true, ["photo"]); }
      catch (reason) { throw new Error(deniedMessage, { cause: reason }); }
      if (!permission.granted) throw new Error(deniedMessage);
    } else if (!await Sharing.isAvailableAsync()) {
      throw new Error(t("sharing.sharingUnavailable"));
    }
    const uri = await captureRef(capture, { format: "png", result: "tmpfile", ...snapshotSize(size.current.width, size.current.height) });
    try {
      if (mode === "save") {
        await saveToLibraryAsync(uri);
        setNotice(t("sharing.imageSaved"));
      } else if (mode === "video") {
        await Sharing.shareAsync(await onExportVideo!(uri), { mimeType: "video/mp4", UTI: "public.mpeg-4", dialogTitle: title });
      } else {
        await Sharing.shareAsync(uri, { mimeType: "image/png", UTI: "public.png", dialogTitle: title });
      }
    } finally { releaseCapture(uri); }
  }

  async function postImage(provider: "instagram" | "tiktok") {
    if (!imageReady || !capture.current) throw new Error(t("sharing.waitForImage"));
    const { width: viewWidth, height: viewHeight } = size.current;
    const pixels = snapshotSize(viewWidth, viewHeight);
    const uri = await captureRef(capture, { format: "png", result: "tmpfile", ...pixels });
    const keep = provider === "tiktok" && !!onExportVideo;
    let kept = false;
    try {
      const upload = await uploadCapture(uri, scaleBoundaries(rowBoundaries?.() ?? [], viewHeight, pixels.height));
      const loadVideo = keep ? onceAsync(async () => uploadCapture(await onExportVideo(uri), [])) : undefined;
      kept = keep;
      dismiss.then(() => setCompose({ provider, upload, title, url: shareUrl || null, createLink: createLinkForPost, png: keep ? uri : null, loadVideo }));
    } finally { if (!kept) releaseCapture(uri); }
  }

  return <>
  <ListSheet isPresented={visible} onDismiss={() => { if (!busy) onClose(); dismiss.onDismiss(); }} containerColor={colors.surface} dismissible={!busy}>
    <RNHostView>
      <View pointerEvents={busy ? "none" : "auto"} style={{ width: Math.min(width, 560), alignSelf: "center", flexGrow: 1, height: 0, paddingHorizontal: spacing.xl, paddingTop: spacing.sm, paddingBottom: Math.max(insets.bottom, spacing.lg), gap: spacing.lg }}>
        <View style={styles.header}>
          {view !== "actions" ? <Pressable accessibilityRole="button" accessibilityLabel={t("sharing.backToShareOptions")} accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => { setView("actions"); setError(null); setNotice(null); }} style={({ pressed }) => [styles.iconAction, { backgroundColor: pressed ? colors.border : colors.background, opacity: busy ? 0.5 : 1 }]}><Icon name="back" size={20} color={colors.text} /></Pressable> : null}
          {view === "actions" ? <View style={{ flex: 1 }} /> : <Text accessibilityRole="header" {...dynamicType} style={[typography.title, { color: colors.text, flex: 1, textAlign: "center", fontWeight: "600" }]}>{view === "image" ? t("sharing.imagePreview") : t("sharing.scanToOpen")}</Text>}
          <Pressable accessibilityRole="button" accessibilityLabel={t("sharing.closeShareSheet")} accessibilityState={{ disabled: busy }} disabled={busy} onPress={onClose} style={({ pressed }) => [styles.iconAction, { backgroundColor: pressed ? colors.border : colors.background, opacity: busy ? 0.5 : 1 }]}><Icon name="close" size={18} color={colors.textDim} /></Pressable>
        </View>
        {view === "image" ? <>
          {description ? <Text style={[typography.caption, { color: colors.textDim }]}>{description}</Text> : null}
          <ScrollView style={{ flex: 1, borderRadius: radii.xl, backgroundColor: colors.background }} contentContainerStyle={{ padding: spacing.sm }} removeClippedSubviews={false}>
            <View ref={capture} collapsable={false} onLayout={(event) => { size.current = event.nativeEvent.layout; }} style={{ backgroundColor: colors.background }}>
              {children}
            </View>
          </ScrollView>
          {previewControls}
          <View style={{ gap: spacing.md }}>
            <View style={styles.header}>
              {!imageReady || busy ? <ActivityIndicator size="small" color={colors.accent} /> : <Icon name="confirm" size={16} color={colors.textDim} />}
              <Text accessibilityLiveRegion="polite" style={[typography.caption, { color: colors.textDim, flex: 1 }]}>{busy ? t("sharing.preparingShare") : imageReady ? t("sharing.fullImageReady") : t("sharing.loadingImage")}</Text>
            </View>
            <View style={styles.actions}>
              <IconButton framed name="save" accessibilityLabel={t("sharing.saveImage")} disabled={busy || !imageReady} onPress={() => void run(() => exportImage("save"))} />
              <View style={styles.rowItem}><Button label={t("sharing.shareImage")} icon="share" numberOfLines={1} disabled={busy || !imageReady} onPress={() => void run(() => exportImage("send"))} /></View>
              {canPostTo("instagram") ? <View style={styles.rowItem}><Button label={t("sharing.postToInstagram")} variant="secondary" numberOfLines={1} disabled={busy || !imageReady} onPress={() => void run(() => postImage("instagram"))} /></View> : null}
              {canPostTo("tiktok") ? <View style={styles.rowItem}><Button label={t("sharing.postToTikTok")} variant="secondary" numberOfLines={1} disabled={busy || !imageReady} onPress={() => void run(() => postImage("tiktok"))} /></View> : null}
              {onExportVideo ? <View style={styles.rowItem}><Button label={t("sharing.sendVideo")} variant="secondary" disabled={busy || !imageReady} onPress={() => void run(() => exportImage("video"))} /></View> : null}
            </View>
          </View>
        </> : <ScrollView key={view} contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.sm }}>
          <View style={{ gap: spacing.sm }}>
            <Text numberOfLines={3} {...dynamicType} style={[typography.title, { color: colors.text, fontWeight: "700" }]}>{title}</Text>
            <Text {...dynamicType} style={[typography.body, { color: colors.textDim }]}>{view === "qr" ? t("sharing.qrSubtitle") : children ? t("sharing.pictureAndLink") : t("sharing.inviteToExplore")}</Text>
          </View>
          {description ? <View style={[styles.note, { backgroundColor: colors.background }]}><Text style={[typography.caption, { color: colors.textDim }]}>{description}</Text></View> : null}
          {linkError ? <Text accessibilityRole="alert" selectable style={{ color: colors.danger }}>{linkError}</Text> : null}
          {linkError && onRetryLink ? <Button label={t("sharing.retryLink")} variant="secondary" disabled={busy} onPress={onRetryLink} /> : null}
          {view === "qr" && shareUrl ? <>
            <View style={[styles.qr, { backgroundColor: colors.background }]}>
              <View style={{ padding: spacing.md, backgroundColor: "white", borderRadius: radii.xl }}>
                <QRCode value={shareUrl} size={Math.min(220, width - 120)} quietZone={8} backgroundColor="white" color="black" />
              </View>
              <Text style={[typography.caption, { color: colors.textDim, alignSelf: "stretch", textAlign: "center" }]}>{t("sharing.openInAtmyshelf")}</Text>
            </View>
            <Text numberOfLines={1} ellipsizeMode="middle" style={[typography.caption, { color: colors.textDim, textAlign: "center" }]}>{shareUrl}</Text>
            <Button label={t("sharing.sendLinkInstead")} disabled={busy} onPress={() => void run(async () => { await Share.share({ message: shareUrl, title }); })} />
          </> : <>
            {children ? <ShareChoice icon="image" label={t("sharing.shareAsImage")} detail={t("sharing.shareAsImageDetail")} primary disabled={busy} onPress={() => setView("image")} /> : null}
            {shareUrl ? <>
              <View style={styles.actions}>
                <View style={styles.rowItem}><ShareChoice icon="link" label={t("sharing.sendLink")} detail={t("sharing.sendLinkDetail")} disabled={busy} onPress={() => void run(async () => { await Share.share({ message: shareUrl, title }); })} /></View>
                <View style={styles.rowItem}><ShareChoice icon="qr" label={t("sharing.qrCode")} detail={t("sharing.qrCodeDetail")} disabled={busy} onPress={() => setView("qr")} /></View>
              </View>
              {linkActions}
            </> : onEnableLink ? <ShareChoice icon="link" label={enableLinkLabel ?? t("sharing.createShareLink")} detail={t("sharing.enableLinkDetail")} disabled={busy} onPress={() => void run(async () => { const next = await onEnableLink(); if (next) setCreatedUrl(next); })} /> : null}
            {textMessage ? <ShareChoice icon="share" label={t("sharing.sendAsText")} detail={t("sharing.sendAsTextDetail")} disabled={busy} onPress={() => void run(async () => { await Share.share({ message: textMessage, title }); })} /> : null}
            {children ? <Text style={[typography.caption, { color: colors.textDim, textAlign: "center" }]}>{t("sharing.imageKeepsVisibility")}</Text> : null}
            {shareUrl && onDisableLink ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => void run(async () => { await onDisableLink(); setCreatedUrl(null); })} style={({ pressed }) => [styles.textAction, { opacity: busy || pressed ? 0.5 : 1 }]}><Text {...dynamicType} style={[typography.caption, { color: colors.danger, alignSelf: "stretch", textAlign: "center" }]}>{t("sharing.stopSharingLink")}</Text></Pressable> : null}
          </>}
          {busy ? <ActivityIndicator accessibilityLabel={t("sharing.working")} color={colors.accent} /> : null}
        </ScrollView>}
        {error ? <View style={[styles.note, { backgroundColor: colors.dangerSoft }]}><Text accessibilityRole="alert" selectable style={{ color: colors.text }}>{error}</Text></View> : null}
        {notice ? <View style={[styles.note, { backgroundColor: colors.successSoft }]}><Text accessibilityLiveRegion="polite" style={{ color: colors.text }}>{notice}</Text></View> : null}
      </View>
    </RNHostView>
  </ListSheet>
  <InstagramComposeSheet visible={compose?.provider === "instagram"} onClose={closeCompose} title={compose?.title ?? title} upload={compose?.upload ?? null} url={compose?.url ?? null} createLink={compose?.createLink} />
  <TikTokComposeSheet visible={compose?.provider === "tiktok"} onClose={closeCompose} title={compose?.title ?? title} upload={compose?.upload ?? null} url={compose?.url ?? null} createLink={compose?.createLink} loadVideo={compose?.loadVideo} poster={compose?.png ?? null} />
  </>;
}

function ShareChoice({ icon, label, detail, primary = false, disabled, onPress }: { icon: IconName; label: string; detail: string; primary?: boolean; disabled: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  const foreground = primary ? colors.onAccent : colors.text;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={detail} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.choice, { backgroundColor: primary ? colors.accent : pressed ? colors.surfacePressed : colors.background, opacity: disabled ? 0.5 : pressed ? 0.85 : 1 }]}>
    <View style={styles.header}>
      <View style={[styles.choiceIcon, { backgroundColor: primary ? colors.onAccent : colors.surface }]}><Icon name={icon} size={24} color={colors.accent} /></View>
      {primary ? <View style={{ flex: 1, alignItems: "flex-end" }}><Icon name="chevronRight" size={20} color={foreground} /></View> : null}
    </View>
    <View style={{ gap: spacing.xs }}>
      <Text {...dynamicType} display={false} style={[primary ? typography.title : typography.body, { color: foreground, fontWeight: "600" }]}>{label}</Text>
      <Text {...dynamicType} style={[typography.caption, { color: primary ? foreground : colors.textDim }]}>{detail}</Text>
    </View>
  </Pressable>;
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.md },
  rowItem: { flex: 1, minWidth: 120 },
  iconAction: { width: minimumTouchTarget, height: minimumTouchTarget, borderRadius: radii.full, alignItems: "center", justifyContent: "center" },
  textAction: { minHeight: minimumTouchTarget, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.sm },
  choice: { flexGrow: 1, padding: spacing.md, gap: spacing.sm, borderRadius: radii.xl, borderCurve: "continuous" },
  choiceIcon: { width: minimumTouchTarget, height: minimumTouchTarget, borderRadius: radii.lg, alignItems: "center", justifyContent: "center" },
  note: { padding: spacing.md, borderRadius: radii.lg },
  qr: { alignItems: "center", gap: spacing.xs, paddingVertical: spacing.md, borderRadius: radii.xl },
});
