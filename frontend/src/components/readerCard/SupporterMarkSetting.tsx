import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { saveFailureMessage } from "@scripta/shared";
import { DEFAULT_FEED_SETTINGS, type OwnProfile } from "@scripta/shared/community";
import { fetchOwnProfile, updateFeedSettings } from "../../api/community";
import { fetchSupporterStatus, SUPPORTER_STATUS_KEY } from "../../api/supporters";
import { SupporterGlyph } from "../SupporterGlyph";
import { useToast } from "../Toaster";
import { PANEL_HEADING } from "../page/surfaceClasses";
import { ToggleSwitch } from "../ToggleSwitch";
import { getLocale, useT } from "../../i18n";

const OWN_PROFILE_KEY = ["community", "own-profile"] as const;

export function SupporterMarkSetting({ username }: { username: string }) {
  const t = useT();
  const client = useQueryClient();
  const toast = useToast();
  const { data: status } = useQuery({ queryKey: SUPPORTER_STATUS_KEY, queryFn: fetchSupporterStatus });
  const { data: profile } = useQuery({ queryKey: OWN_PROFILE_KEY, queryFn: fetchOwnProfile });
  const [busy, setBusy] = useState(false);
  const settings = profile?.feedSettings ?? DEFAULT_FEED_SETTINGS;
  if (!status?.supporterUntil) return null;

  const toggle = async (supporterMark: boolean) => {
    if (!profile) return;
    setBusy(true);
    client.setQueryData<OwnProfile>(OWN_PROFILE_KEY, { ...profile, feedSettings: { ...settings, supporterMark } });
    try {
      await updateFeedSettings({ ...settings, supporterMark });
      void client.invalidateQueries({ queryKey: ["community", "profile", username] });
    } catch (error) {
      client.setQueryData<OwnProfile>(OWN_PROFILE_KEY, profile);
      toast({ message: saveFailureMessage(error, t("supporters.markSaveFailed"), getLocale()), kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <div className="flex items-center justify-between gap-3">
        <h3 className={`${PANEL_HEADING} flex items-center gap-1.5`}>
          <SupporterGlyph />
          {t("supporters.showMark")}
        </h3>
        <ToggleSwitch checked={settings.supporterMark ?? false} disabled={!profile || busy} label={t("supporters.showMark")} onChange={(next) => void toggle(next)} />
      </div>
      {profile && !profile.published ? <p className="mt-1 text-xs text-(--color-text-dim)">{t("supporters.markAfterPublish")}</p> : null}
    </section>
  );
}
