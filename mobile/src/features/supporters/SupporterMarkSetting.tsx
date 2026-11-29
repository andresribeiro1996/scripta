import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { saveFailureMessage } from "@scripta/shared";
import { DEFAULT_FEED_SETTINGS, type OwnProfile } from "@scripta/shared/community";
import { Toast, ToggleSwitch, minimumTouchTarget, spacing, typography, useTheme } from "../../ui";
import { Text } from "../../ui/Text";
import { fetchOwnProfile, updateFeedSettings } from "../community/api";
import { fetchSupporterStatus, SUPPORTER_STATUS_KEY } from "./api";
import { SupporterGlyph } from "./SupporterGlyph";
import { useLocale, useT } from "../../i18n";

const OWN_PROFILE_KEY = ["community", "own-profile"] as const;

export function SupporterMarkSetting({ username }: { username: string }) {
  const locale = useLocale();
  const t = useT();
  const { colors } = useTheme();
  const client = useQueryClient();
  const { data: status } = useQuery({ queryKey: SUPPORTER_STATUS_KEY, queryFn: fetchSupporterStatus });
  const { data: profile } = useQuery({ queryKey: OWN_PROFILE_KEY, queryFn: fetchOwnProfile });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settings = profile?.feedSettings ?? DEFAULT_FEED_SETTINGS;
  const on = settings.supporterMark ?? false;
  if (!status?.supporterUntil) return null;

  const toggle = async () => {
    if (!profile) return;
    setBusy(true);
    setError(null);
    client.setQueryData<OwnProfile>(OWN_PROFILE_KEY, { ...profile, feedSettings: { ...settings, supporterMark: !on } });
    try {
      await updateFeedSettings({ ...settings, supporterMark: !on });
      void client.invalidateQueries({ queryKey: ["community", "profile", username] });
    } catch (reason) {
      client.setQueryData<OwnProfile>(OWN_PROFILE_KEY, profile);
      setError(saveFailureMessage(reason, t("supporters.markSaveFailed"), locale));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.gap}>
      <View style={styles.row}>
        <SupporterGlyph />
        <Text style={[typography.body, styles.grow, { color: colors.text }]}>{t("supporters.showMark")}</Text>
        <ToggleSwitch accessibilityLabel={t("supporters.showMark")} value={on} disabled={!profile || busy} onValueChange={() => void toggle()} />
      </View>
      {profile && !profile.published ? <Text style={[typography.caption, { color: colors.textDim }]}>{t("supporters.markAfterPublish")}</Text> : null}
      {error ? <Toast visible message={error} tone="error" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: minimumTouchTarget },
  grow: { flex: 1 },
});
