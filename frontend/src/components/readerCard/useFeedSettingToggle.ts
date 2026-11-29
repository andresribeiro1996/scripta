import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { saveFailureMessage } from "@scripta/shared";
import { DEFAULT_FEED_SETTINGS, type OwnProfile } from "@scripta/shared/community";
import { fetchOwnProfile, updateFeedSettings } from "../../api/community";
import { useToast } from "../Toaster";
import { getLocale } from "../../i18n";

const OWN_PROFILE_KEY = ["community", "own-profile"] as const;

export function useFeedSettingToggle(key: "readerGlyph" | "supporterMark", username: string, failureMessage: string) {
  const client = useQueryClient();
  const toast = useToast();
  const { data: profile } = useQuery({ queryKey: OWN_PROFILE_KEY, queryFn: fetchOwnProfile });
  const [busy, setBusy] = useState(false);
  const on = (profile?.feedSettings ?? DEFAULT_FEED_SETTINGS)[key] ?? false;

  const setKey = (value: boolean) => {
    const current = client.getQueryData<OwnProfile>(OWN_PROFILE_KEY);
    if (current) client.setQueryData<OwnProfile>(OWN_PROFILE_KEY, { ...current, feedSettings: { ...current.feedSettings, [key]: value } });
  };

  const toggle = async (next: boolean) => {
    const current = client.getQueryData<OwnProfile>(OWN_PROFILE_KEY);
    if (!current) return;
    const previous = current.feedSettings[key] ?? false;
    setBusy(true);
    setKey(next);
    try {
      await updateFeedSettings({ ...client.getQueryData<OwnProfile>(OWN_PROFILE_KEY)!.feedSettings, [key]: next });
    } catch (error) {
      setKey(previous);
      toast({ message: saveFailureMessage(error, failureMessage, getLocale()), kind: "error" });
    } finally {
      void client.invalidateQueries({ queryKey: OWN_PROFILE_KEY });
      void client.invalidateQueries({ queryKey: ["community", "profile", username] });
      setBusy(false);
    }
  };

  return { profile, on, busy, toggle };
}
