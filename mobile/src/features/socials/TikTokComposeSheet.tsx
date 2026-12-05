import { canPostToTikTok, captionWithLink, TIKTOK_DESCRIPTION_MAX, TIKTOK_PHOTO_TITLE_MAX, TIKTOK_TITLE_MAX } from "@scripta/shared";
import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../../ui/Text";
import { Button, Icon, Input, Sheet, ToggleSwitch, minimumTouchTarget, radii, spacing, typography, useTheme } from "../../ui";
import { useT, type MessageKey } from "../../i18n";
import { ApiError } from "../../core/apiClient";
import { onceAsync } from "./boundaries";
import { fetchTikTokCreatorInfo, fetchTikTokPostStatus, postToTikTok, type SocialMediaUpload } from "./api";

const POLL_MS = 5000;
const MAX_POLLS = 24;
const PRIVACY_LABELS: Record<string, MessageKey> = {
  PUBLIC_TO_EVERYONE: "sharing.tiktokPrivacyPUBLIC_TO_EVERYONE",
  MUTUAL_FOLLOW_FRIENDS: "sharing.tiktokPrivacyMUTUAL_FOLLOW_FRIENDS",
  FOLLOWER_OF_CREATOR: "sharing.tiktokPrivacyFOLLOWER_OF_CREATOR",
  SELF_ONLY: "sharing.tiktokPrivacySELF_ONLY",
};

type Outcome = "processing" | "published" | "failed" | "slow";

type Props = {
  visible: boolean;
  onClose: () => void;
  title: string;
  upload: SocialMediaUpload | null;
  url: string | null;
  createLink?: () => Promise<string>;
  loadVideo?: () => Promise<SocialMediaUpload>;
  poster?: string | null;
};

export function TikTokComposeSheet({ visible, onClose, title, upload: photoUpload, url, createLink, loadVideo, poster }: Props) {
  const t = useT();
  const { colors } = useTheme();
  const info = useQuery({ queryKey: ["tiktok-creator-info"], queryFn: fetchTikTokCreatorInfo, enabled: visible, gcTime: 0, staleTime: 0 });
  const [kind, setKind] = useState<"photo" | "video">("photo");
  const [videoUpload, setVideoUpload] = useState<SocialMediaUpload | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const loadToken = useRef(0);
  const upload = kind === "video" ? videoUpload : photoUpload;
  const video = upload?.kind === "video";
  const [postTitle, setPostTitle] = useState("");
  const [description, setDescription] = useState("");
  const [privacyLevel, setPrivacyLevel] = useState<string | undefined>();
  const [allowComments, setAllowComments] = useState(false);
  const [allowDuet, setAllowDuet] = useState(false);
  const [allowStitch, setAllowStitch] = useState(false);
  const [commercial, setCommercial] = useState({ on: false, yourBrand: false, brandedContent: false });
  const [needsLink, setNeedsLink] = useState(false);
  const [linkCreated, setLinkCreated] = useState(false);
  const ensureLink = useRef<(() => Promise<string>) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [publishId, setPublishId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [reason, setReason] = useState<string | null>(null);

  useEffect(() => {
    loadToken.current += 1;
    setKind("photo");
    setVideoUpload(null);
    setPreparing(false);
    setVideoError(null);
  }, [visible, loadVideo]);

  useEffect(() => {
    if (!visible) { setPublishId(null); return; }
    setPostTitle(video ? captionWithLink(title, url) : title.slice(0, TIKTOK_PHOTO_TITLE_MAX));
    setDescription(url ?? "");
    setPrivacyLevel(undefined);
    setAllowComments(false);
    setAllowDuet(false);
    setAllowStitch(false);
    setCommercial({ on: false, yourBrand: false, brandedContent: false });
    setNeedsLink(!url && !!createLink);
    setLinkCreated(false);
    ensureLink.current = createLink ? onceAsync(createLink) : null;
    setError(null);
    setOutcome(null);
    setReason(null);
  }, [visible, video]);

  useEffect(() => {
    if (!publishId) return;
    let cancelled = false;
    let polls = 0;
    const timer = setInterval(() => {
      polls += 1;
      if (polls > MAX_POLLS) { cancelled = true; clearInterval(timer); setOutcome("slow"); return; }
      fetchTikTokPostStatus(publishId).then((status) => {
        if (cancelled) return;
        if (status.status === "processing") return;
        cancelled = true;
        clearInterval(timer);
        setOutcome(status.status);
        setReason(status.reason ?? null);
      }, (failure) => {
        if (cancelled) return;
        cancelled = true;
        clearInterval(timer);
        if (failure instanceof ApiError && failure.status >= 400 && failure.status < 500) {
          setOutcome("failed");
          setReason(failure.message);
        } else setOutcome("slow");
      });
    }, POLL_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [publishId]);

  const working = busy || preparing;
  const input = { title: postTitle, description, privacyLevel, allowComments, allowDuet, allowStitch, commercial };
  const canPost = !!upload && !!info.data && canPostToTikTok(input, info.data) && postTitle.trim().length > 0;

  function choose(next: "photo" | "video") {
    setKind(next);
    setVideoError(null);
    if (next === "photo" || videoUpload || preparing || !loadVideo) return;
    const token = loadToken.current;
    setPreparing(true);
    loadVideo().then((loaded) => {
      if (token === loadToken.current) setVideoUpload(loaded);
    }, (failure) => {
      if (token !== loadToken.current) return;
      setKind("photo");
      setVideoError(failure instanceof Error ? failure.message : t("sharing.sharingFailed"));
    }).finally(() => {
      if (token === loadToken.current) setPreparing(false);
    });
  }

  async function post() {
    if (!upload || !privacyLevel) return;
    setBusy(true);
    setError(null);
    try {
      const link = needsLink ? await ensureLink.current!() : null;
      if (link) setLinkCreated(true);
      const result = await postToTikTok(upload.mediaId, {
        ...input,
        privacyLevel,
        title: video && link ? captionWithLink(postTitle, link, TIKTOK_TITLE_MAX) : postTitle,
        description: video ? "" : link ? (description ? captionWithLink(description, link, TIKTOK_DESCRIPTION_MAX) : link) : description,
      });
      setOutcome("processing");
      setPublishId(result.publishId);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("sharing.sharingFailed"));
    } finally { setBusy(false); }
  }

  const message = outcome === "published" ? t("sharing.postedToTikTok") : outcome === "failed" ? (reason ?? t("sharing.tiktokFailed")) : outcome === "slow" ? t("sharing.tiktokStillProcessing") : t("sharing.tiktokProcessing");

  return <Sheet visible={visible} title={t("sharing.postTikTokTitle")} onClose={() => { if (!working) onClose(); }}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.form}>
      {outcome ? <>
        {outcome === "processing" ? <ActivityIndicator color={colors.accent} /> : null}
        <Text accessibilityLiveRegion="polite" style={[typography.body, { color: outcome === "failed" ? colors.danger : outcome === "published" ? colors.success : colors.text }]}>{message}</Text>
        {error ? <Text accessibilityRole="alert" selectable style={[typography.caption, { color: colors.danger }]}>{error}</Text> : null}
        {outcome !== "processing" ? <Button label={t("library.done")} onPress={onClose} /> : null}
      </> : info.isPending || info.isFetching ? <ActivityIndicator color={colors.accent} /> : info.isError ? <Text accessibilityRole="alert" selectable style={[typography.caption, { color: colors.danger }]}>{info.error.message}</Text> : <>
        <View style={styles.creator}>
          {info.data.avatarUrl ? <Image source={{ uri: info.data.avatarUrl }} style={styles.avatar} /> : null}
          <Text style={[typography.body, { color: colors.text, fontWeight: "600", flex: 1 }]}>{t("sharing.tiktokPostingAs", { nickname: info.data.nickname })}</Text>
        </View>
        {loadVideo ? <View style={{ gap: spacing.xs }}>
          <ChoiceRow role="radio" label={t("sharing.tiktokPhoto")} checked={kind === "photo"} disabled={working} onPress={() => choose("photo")} />
          <ChoiceRow role="radio" label={t("sharing.tiktokVideo")} checked={kind === "video"} disabled={working} onPress={() => choose("video")} />
          {preparing ? <View style={styles.row}><ActivityIndicator color={colors.accent} /><Text accessibilityLiveRegion="polite" style={[typography.caption, { color: colors.textDim }]}>{t("sharing.tiktokPreparingVideo")}</Text></View> : null}
          {videoError ? <Text accessibilityRole="alert" selectable style={[typography.caption, { color: colors.danger }]}>{videoError}</Text> : null}
        </View> : null}
        {video && poster ? <View style={styles.slide}>
          <Image source={{ uri: poster }} contentFit="contain" style={[styles.slide, { backgroundColor: colors.background }]} />
          <View style={[styles.badge, { backgroundColor: colors.surface }]}><Icon name="play" size={14} color={colors.text} /><Text style={[typography.caption, { color: colors.text }]}>{t("sharing.tiktokVideo")}</Text></View>
        </View> : null}
        {upload && !video ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
          {upload.urls.map((uri) => <Image key={uri} source={{ uri }} contentFit="contain" style={[styles.slide, { backgroundColor: colors.background }]} />)}
        </ScrollView> : null}
        <Input label={t("sharing.tiktokTitle")} value={postTitle} onChangeText={setPostTitle} maxLength={video ? TIKTOK_TITLE_MAX : TIKTOK_PHOTO_TITLE_MAX} editable={!working} />
        {video ? null : <Input label={t("sharing.tiktokDescription")} value={description} onChangeText={setDescription} maxLength={TIKTOK_DESCRIPTION_MAX} multiline editable={!working} />}
        {needsLink && !linkCreated ? <Text style={[typography.caption, { color: colors.textDim }]}>{t("sharing.postCreatesLink")}</Text> : null}
        <View style={{ gap: spacing.xs }}>
          <Text style={[typography.caption, { color: colors.textDim }]}>{t("sharing.tiktokWho")}</Text>
          {info.data.privacyLevelOptions.map((option) => <ChoiceRow key={option} role="radio" label={PRIVACY_LABELS[option] ? t(PRIVACY_LABELS[option]) : option} checked={privacyLevel === option} disabled={working || (option === "SELF_ONLY" && commercial.brandedContent)} onPress={() => setPrivacyLevel(option)} />)}
          {commercial.brandedContent ? <Text style={[typography.caption, { color: colors.textDim }]}>{t("sharing.tiktokBrandedNotPrivate")}</Text> : null}
        </View>
        <SwitchRow label={t("sharing.allowComments")} value={allowComments && !info.data.commentDisabled} disabled={working || info.data.commentDisabled} onPress={() => setAllowComments(!allowComments)} />
        {video ? <>
          <SwitchRow label={t("sharing.allowDuet")} value={allowDuet && !info.data.duetDisabled} disabled={working || info.data.duetDisabled} onPress={() => setAllowDuet(!allowDuet)} />
          <SwitchRow label={t("sharing.allowStitch")} value={allowStitch && !info.data.stitchDisabled} disabled={working || info.data.stitchDisabled} onPress={() => setAllowStitch(!allowStitch)} />
        </> : null}
        <SwitchRow label={t("sharing.discloseCommercial")} value={commercial.on} disabled={working} onPress={() => setCommercial({ on: !commercial.on, yourBrand: false, brandedContent: false })} />
        {commercial.on ? <>
          <ChoiceRow role="checkbox" label={t("sharing.yourBrand")} checked={commercial.yourBrand} disabled={working} onPress={() => setCommercial({ ...commercial, yourBrand: !commercial.yourBrand })} />
          <ChoiceRow role="checkbox" label={t("sharing.brandedContent")} checked={commercial.brandedContent} disabled={working} onPress={() => { if (!commercial.brandedContent && privacyLevel === "SELF_ONLY") setPrivacyLevel(undefined); setCommercial({ ...commercial, brandedContent: !commercial.brandedContent }); }} />
          {commercial.yourBrand || commercial.brandedContent ? <Text style={[typography.caption, { color: colors.textDim }]}>{t(commercial.brandedContent ? (video ? "sharing.tiktokPaidPartnershipVideo" : "sharing.tiktokPaidPartnershipPhoto") : (video ? "sharing.tiktokPromotionalVideo" : "sharing.tiktokPromotionalPhoto"))}</Text> : <Text style={[typography.caption, { color: colors.danger }]}>{t("sharing.tiktokDisclosureIncomplete")}</Text>}
        </> : null}
        <Text style={[typography.caption, { color: colors.textDim }]}>{t(commercial.on && commercial.brandedContent ? "sharing.tiktokBrandedConsent" : "sharing.tiktokMusicConsent")}</Text>
        {error ? <Text accessibilityRole="alert" selectable style={[typography.caption, { color: colors.danger }]}>{error}</Text> : null}
        <Button label={t("sharing.post")} loading={busy} disabled={!canPost} onPress={() => void post()} />
      </>}
    </ScrollView>
  </Sheet>;
}

function SwitchRow({ label, value, disabled, onPress }: { label: string; value: boolean; disabled: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return <View style={[styles.row, { opacity: disabled ? 0.5 : 1 }]}>
    <Text style={[typography.body, { color: colors.text, flex: 1 }]}>{label}</Text>
    <ToggleSwitch accessibilityLabel={label} value={value} disabled={disabled} onValueChange={onPress} />
  </View>;
}

function ChoiceRow({ role, label, checked, disabled, onPress }: { role: "radio" | "checkbox"; label: string; checked: boolean; disabled: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole={role} accessibilityLabel={label} accessibilityState={{ checked, disabled }} disabled={disabled} onPress={onPress} style={[styles.row, { opacity: disabled ? 0.5 : 1 }]}>
    <View style={[styles.mark, { borderColor: checked ? colors.accent : colors.border, backgroundColor: checked ? colors.accent : "transparent", borderRadius: role === "radio" ? radii.full : radii.sm }]}>
      {checked ? <Icon name="confirm" size={14} color={colors.onAccent} /> : null}
    </View>
    <Text style={[typography.body, { color: colors.text, flex: 1 }]}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  form: { gap: spacing.md, paddingBottom: spacing.sm },
  creator: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  avatar: { width: 40, height: 40, borderRadius: radii.full },
  slide: { width: 120, height: 180, borderRadius: radii.lg },
  badge: { position: "absolute", left: spacing.sm, bottom: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.xs, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radii.full },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: minimumTouchTarget },
  mark: { width: 24, height: 24, borderWidth: 2, alignItems: "center", justifyContent: "center" },
});
