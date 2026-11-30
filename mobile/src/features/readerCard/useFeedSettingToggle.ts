import { useState } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { saveFailureMessage } from "@scripta/shared";
import { DEFAULT_FEED_SETTINGS, type OwnProfile } from "@scripta/shared/community";
import { fetchOwnProfile, updateFeedSettings } from "../community/api";
import { useLocale } from "../../i18n";
import { useVerifyEmailPrompt } from "../auth/VerifyEmailDialog";

const OWN_PROFILE_KEY = ["community", "own-profile"] as const;
const FEED_SETTINGS_MUTATION_KEY = ["community", "feed-settings"] as const;

export function useFeedSettingToggle(key: "readerGlyph" | "supporterMark", username: string, failureMessage: string) {
  const locale = useLocale();
  const client = useQueryClient();
  const promptVerify = useVerifyEmailPrompt();
  const { data: profile } = useQuery({ queryKey: OWN_PROFILE_KEY, queryFn: fetchOwnProfile });
  const save = useMutation({
    mutationKey: FEED_SETTINGS_MUTATION_KEY,
    mutationFn: async (settings: OwnProfile["feedSettings"]) => {
      try {
        await updateFeedSettings(settings);
      } finally {
        await client.invalidateQueries({ queryKey: OWN_PROFILE_KEY });
      }
    }
  });
  const busy = useIsMutating({ mutationKey: FEED_SETTINGS_MUTATION_KEY }) > 0;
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
    await client.cancelQueries({ queryKey: OWN_PROFILE_KEY });
    setError(null);
    setKey(!previous);
    try {
      await save.mutateAsync({ ...client.getQueryData<OwnProfile>(OWN_PROFILE_KEY)!.feedSettings, [key]: !previous });
    } catch (reason) {
      setKey(previous);
      if (promptVerify(reason)) return;
      setError(saveFailureMessage(reason, failureMessage, locale));
    } finally {
      void client.invalidateQueries({ queryKey: ["community", "profile", username] });
    }
  };

  return { profile, on, busy, error, toggle };
}
