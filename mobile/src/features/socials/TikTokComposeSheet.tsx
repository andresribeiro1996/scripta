import { canPostToTikTok, captionWithLink } from "@scripta/shared";
import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../../ui/Text";
import { Button, Icon, Input, Sheet, ToggleSwitch, minimumTouchTarget, radii, spacing, typography, useTheme } from "../../ui";
import { useT, type MessageKey } from "../../i18n";
import { onceAsync } from "./boundaries";
import { fetchTikTokCreatorInfo, fetchTikTokPostStatus, postToTikTok, type SocialMediaUpload } from "./api";

const POLL_MS = 5000;
const MAX_POLLS = 24;
const PHOTO_TITLE_MAX = 90;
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
};

export function TikTokComposeSheet({ visible, onClose, title, upload, url, createLink }: Props) {
  const t = useT();
  const { colors } = useTheme();
  const info = useQuery({ queryKey: ["tiktok-creator-info"], queryFn: fetchTikTokCreatorInfo, enabled: visible, gcTime: 0 });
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
    if (!visible) { setPublishId(null); return; }
    setPostTitle(video ? captionWithLink(title, url) : title.slice(0, PHOTO_TITLE_MAX));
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
  }, [visible]);

  useEffect(() => {
    if (!publishId) return;
    let cancelled = false;
    let polls = 0;
    const timer = setInterval(() => {
      polls += 1;
      fetchTikTokPostStatus(publishId).then((status) => {
        if (cancelled) return;
        if (status.status === "processing") {
          if (polls >= MAX_POLLS) { clearInterval(timer); setOutcome("slow"); }
          return;
        }
        clearInterval(timer);
        setOutcome(status.status);
        setReason(status.reason ?? null);
      }, () => {
        if (cancelled) return;
        clearInterval(timer);
        setOutcome("slow");
      });
    }, POLL_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [publishId]);

  const input = { title: postTitle, description, privacyLevel, allowComments, allowDuet, allowStitch, commercial };
  const canPost = !!upload && !!info.data && canPostToTikTok(input, info.data) && postTitle.trim().length > 0;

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
        title: video && link ? captionWithLink(postTitle, link) : postTitle,
        description: video ? "" : link ? (description ? captionWithLink(description, link) : link) : description,
      });
      setOutcome("processing");
      setPublishId(result.publishId);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("sharing.sharingFailed"));
    } finally { setBusy(false); }
  }

  const message = outcome === "published" ? t("sharing.postedToTikTok") : outcome === "failed" ? (reason ?? t("sharing.tiktokFailed")) : outcome === "slow" ? t("sharing.tiktokStillProcessing") : t("sharing.tiktokProcessing");

  return <Sheet visible={visible} title={t("sharing.postTikTokTitle")} onClose={() => { if (!busy) onClose(); }}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.form}>
      {outcome ? <>
        {outcome === "processing" ? <ActivityIndicator color={colors.accent} /> : null}
        <Text accessibilityLiveRegion="polite" style={[typography.body, { color: outcome === "failed" ? colors.danger : outcome === "published" ? colors.success : colors.text }]}>{message}</Text>
        {error ? <Text accessibilityRole="alert" selectable style={[typography.caption, { color: colors.danger }]}>{error}</Text> : null}
        {outcome !== "processing" ? <Button label={t("library.done")} onPress={onClose} /> : null}
      </> : info.isPending ? <ActivityIndicator color={colors.accent} /> : info.isError ? <Text accessibilityRole="alert" selectable style={[typography.caption, { color: colors.danger }]}>{info.error.message}</Text> : <>
        <View style={styles.creator}>
          {info.data.avatarUrl ? <Image source={{ uri: info.data.avatarUrl }} style={styles.avatar} /> : null}
          <Text style={[typography.body, { color: colors.text, fontWeight: "600", flex: 1 }]}>{t("sharing.tiktokPostingAs", { nickname: info.data.nickname })}</Text>
        </View>
        {upload && !video ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
          {upload.urls.map((uri) => <Image key={uri} source={{ uri }} contentFit="contain" style={[styles.slide, { backgroundColor: colors.background }]} />)}
        </ScrollView> : null}
        <Input label={t("sharing.tiktokTitle")} value={postTitle} onChangeText={setPostTitle} maxLength={video ? 2200 : PHOTO_TITLE_MAX} editable={!busy} />
        {video ? null : <Input label={t("sharing.tiktokDescription")} value={description} onChangeText={setDescription} maxLength={4000} multiline editable={!busy} />}
        {needsLink && !linkCreated ? <Text style={[typography.caption, { color: colors.textDim }]}>{t("sharing.postCreatesLink")}</Text> : null}
        <View style={{ gap: spacing.xs }}>
          <Text style={[typography.caption, { color: colors.textDim }]}>{t("sharing.tiktokWho")}</Text>
          {info.data.privacyLevelOptions.map((option) => <ChoiceRow key={option} role="radio" label={PRIVACY_LABELS[option] ? t(PRIVACY_LABELS[option]) : option} checked={privacyLevel === option} disabled={busy} onPress={() => setPrivacyLevel(option)} />)}
        </View>
        <SwitchRow label={t("sharing.allowComments")} value={allowComments && !info.data.commentDisabled} disabled={busy || info.data.commentDisabled} onPress={() => setAllowComments(!allowComments)} />
        {video ? <>
          <SwitchRow label={t("sharing.allowDuet")} value={allowDuet && !info.data.duetDisabled} disabled={busy || info.data.duetDisabled} onPress={() => setAllowDuet(!allowDuet)} />
          <SwitchRow label={t("sharing.allowStitch")} value={allowStitch && !info.data.stitchDisabled} disabled={busy || info.data.stitchDisabled} onPress={() => setAllowStitch(!allowStitch)} />
        </> : null}
        <SwitchRow label={t("sharing.discloseCommercial")} value={commercial.on} disabled={busy} onPress={() => setCommercial({ on: !commercial.on, yourBrand: false, brandedContent: false })} />
        {commercial.on ? <>
          <ChoiceRow role="checkbox" label={t("sharing.yourBrand")} checked={commercial.yourBrand} disabled={busy} onPress={() => setCommercial({ ...commercial, yourBrand: !commercial.yourBrand })} />
          <ChoiceRow role="checkbox" label={t("sharing.brandedContent")} checked={commercial.brandedContent} disabled={busy} onPress={() => setCommercial({ ...commercial, brandedContent: !commercial.brandedContent })} />
        </> : null}
        <Text style={[typography.caption, { color: colors.textDim }]}>{t("sharing.tiktokMusicConsent")}</Text>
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
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: minimumTouchTarget },
  mark: { width: 24, height: 24, borderWidth: 2, alignItems: "center", justifyContent: "center" },
});
