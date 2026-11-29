import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { saveFailureMessage } from "@scripta/shared";
import { DEFAULT_FEED_SETTINGS, type OwnProfile } from "@scripta/shared/community";
import { fetchOwnProfile, updateFeedSettings } from "../community/api";
import { useLocale } from "../../i18n";

const OWN_PROFILE_KEY = ["community", "own-profile"] as const;

export function useFeedSettingToggle(key: "readerGlyph" | "supporterMark", username: string, failureMessage: string) {
  const locale = useLocale();
  const client = useQueryClient();
  const { data: profile } = useQuery({ queryKey: OWN_PROFILE_KEY, queryFn: fetchOwnProfile });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const on = (profile?.feedSettings ?? DEFAULT_FEED_SETTINGS)[key] ?? false;

  const setKey = (value: boolean) => {
    const current = client.getQueryData<OwnProfile>(OWN_PROFILE_KEY);
    if (current) client.setQueryData<OwnProfile>(OWN_PROFILE_KEY, { ...current, feedSettings: { ...current.feedSettings, [key]: value } });
  };

  const toggle = async () => {
    const current = client.getQueryData<OwnProfile>(OWN_PROFILE_KEY);
    if (!current) return;
    const previous = current.feedSettings[key] ?? false;
    setBusy(true);
    setError(null);
    setKey(!previous);
    try {
      await updateFeedSettings({ ...client.getQueryData<OwnProfile>(OWN_PROFILE_KEY)!.feedSettings, [key]: !previous });
    } catch (reason) {
      setKey(previous);
      setError(saveFailureMessage(reason, failureMessage, locale));
    } finally {
      void client.invalidateQueries({ queryKey: OWN_PROFILE_KEY });
      void client.invalidateQueries({ queryKey: ["community", "profile", username] });
      setBusy(false);
    }
  };

  return { profile, on, busy, error, toggle };
}
