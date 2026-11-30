import { useState } from "react";
import { isValidUsername, usernameHint } from "@scripta/shared";
import { Pressable, StyleSheet, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { useQuery } from "@tanstack/react-query";
import { Text } from "../../ui/Text";
import { router } from "expo-router";
import { useAuth } from "../../core/auth";
import { isExpoGo } from "../../core/expoGo";
import { API_URL } from "../../core/config";
import { ActionSheet, Button, Icon, IconButton, Input, dynamicType, minimumTouchTarget, radii, spacing, typography, useTheme } from "../../ui";
import { AuthorAvatar } from "../community/AuthorAvatar";
import { fetchOwnProfile } from "../community/api";
import { fetchSupporterStatus, SUPPORTER_STATUS_KEY } from "../supporters/api";
import { SupporterChip } from "../supporters/SupporterChip";
import { useLocale, useT } from "../../i18n";

const BADGE = 28;

export function ProfileHeader() {
  const t = useT();
  const locale = useLocale();
  const { colors } = useTheme();
  const { user, setUsername, uploadAvatar, removeAvatar } = useAuth();
  const own = useQuery({ queryKey: ["community", "own-profile"], queryFn: fetchOwnProfile });
  const supporter = useQuery({ queryKey: SUPPORTER_STATUS_KEY, queryFn: fetchSupporterStatus });
  const [draft, setDraft] = useState(user?.username ?? "");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const username = user?.username ?? "";
  const avatarUrl = user?.avatarId ? `${API_URL}/auth/avatar/${user.avatarId}/file` : null;
  const status = own.data ? t(own.data.published ? "shell.profileStatusPublished" : "shell.profileStatusPrivate", { email: user?.email ?? "" }) : user?.email;

  async function run(action: () => Promise<void>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try { await action(); return true; }
    catch (reason) { setError(reason instanceof Error ? reason.message : t("shell.somethingWentWrongSentence")); return false; }
    finally { setBusy(false); }
  }

  async function pickAvatar() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setError(t("shell.photoAccessOffChange"));
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1], quality: 0.9 });
    const asset = result.canceled ? undefined : result.assets[0];
    if (!asset) return;
    await run(() => uploadAvatar({ uri: asset.uri, name: asset.fileName ?? `avatar-${Date.now()}.jpg`, mimeType: asset.mimeType ?? "image/jpeg" }));
  }

  function cancelEdit() {
    setError(null);
    setDraft(username);
    setEditing(false);
  }

  return (
    <View style={styles.profile}>
      <View>
        <AuthorAvatar username={username} avatarUrl={avatarUrl} size={96} />
        <ActionSheet
          title={t("shell.profilePicture")}
          groups={[[
            { label: t("shell.changePicture"), icon: "image", onPress: () => void pickAvatar() },
            { label: t("shell.removePicture"), icon: "delete", destructive: true, onPress: () => void run(removeAvatar) },
          ]]}
        >
          {(open) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={avatarUrl ? t("shell.editPicture") : t("shell.addPicture")}
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              hitSlop={(minimumTouchTarget - BADGE) / 2}
              onPress={avatarUrl ? open : () => void pickAvatar()}
              style={[styles.badge, { backgroundColor: colors.surface, borderColor: colors.border, opacity: busy ? 0.55 : 1 }]}
            >
              <Icon name="camera" size={16} color={colors.textDim} />
            </Pressable>
          )}
        </ActionSheet>
      </View>
      {editing ? (
        <View style={styles.edit}>
          <Input label={t("shell.username")} value={draft} onChangeText={setDraft} autoCapitalize="none" autoCorrect={false} error={isValidUsername(draft) ? undefined : usernameHint(locale)} />
          <View style={styles.actions}>
            <Button label={t("shell.cancel")} variant="secondary" onPress={cancelEdit} />
            <Button label={t("shell.save")} loading={busy} disabled={!isValidUsername(draft)} onPress={() => void run(() => setUsername(draft.trim())).then((saved) => { if (saved) setEditing(false); })} />
          </View>
        </View>
      ) : (
        <View style={styles.nameRow}>
          <Text {...dynamicType} numberOfLines={1} style={[typography.title, styles.name, { color: colors.text }]}>@{username}</Text>
          <IconButton name="edit" accessibilityLabel={t("shell.changeUsername")} onPress={() => { setDraft(username); setEditing(true); }} />
        </View>
      )}
      {supporter.data?.supporterUntil ? <SupporterChip onPress={isExpoGo ? undefined : () => router.push("/support")} /> : null}
      <Text {...dynamicType} style={[typography.caption, styles.center, { color: colors.textDim }]}>{status}</Text>
      {error ? <Text accessibilityRole="alert" style={[typography.caption, styles.center, { color: colors.danger }]}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  profile: { alignItems: "center", gap: spacing.sm },
  center: { textAlign: "center" },
  badge: { position: "absolute", right: 0, bottom: 0, width: BADGE, height: BADGE, borderRadius: radii.full, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  nameRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs, maxWidth: "100%" },
  name: { flexShrink: 1, textAlign: "center" },
  edit: { alignSelf: "stretch", gap: spacing.sm },
  actions: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
});
