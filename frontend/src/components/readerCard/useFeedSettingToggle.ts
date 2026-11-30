import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { saveFailureMessage } from "@scripta/shared";
import { DEFAULT_FEED_SETTINGS, type OwnProfile } from "@scripta/shared/community";
import { fetchOwnProfile, updateFeedSettings } from "../../api/community";
import { useToast } from "../Toaster";
import { useVerifyEmailPrompt } from "../../auth/VerifyEmailDialog";
import { getLocale } from "../../i18n";

const OWN_PROFILE_KEY = ["community", "own-profile"] as const;
const FEED_SETTINGS_MUTATION_KEY = ["community", "feed-settings"] as const;

export function useFeedSettingToggle(key: "readerGlyph" | "supporterMark", username: string, failureMessage: string) {
  const client = useQueryClient();
  const toast = useToast();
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
  const on = (profile?.feedSettings ?? DEFAULT_FEED_SETTINGS)[key] ?? false;

  const setKey = (value: boolean) => {
    const current = client.getQueryData<OwnProfile>(OWN_PROFILE_KEY);
    if (current) client.setQueryData<OwnProfile>(OWN_PROFILE_KEY, { ...current, feedSettings: { ...current.feedSettings, [key]: value } });
  };

  const toggle = async (next: boolean) => {
    const current = client.getQueryData<OwnProfile>(OWN_PROFILE_KEY);
    if (!current) return;
    const previous = current.feedSettings[key] ?? false;
    await client.cancelQueries({ queryKey: OWN_PROFILE_KEY });
    setKey(next);
    try {
      await save.mutateAsync({ ...client.getQueryData<OwnProfile>(OWN_PROFILE_KEY)!.feedSettings, [key]: next });
    } catch (error) {
      setKey(previous);
      if (promptVerify(error)) return;
      toast({ message: saveFailureMessage(error, failureMessage, getLocale()), kind: "error" });
    } finally {
      void client.invalidateQueries({ queryKey: ["community", "profile", username] });
    }
  };

  return { profile, on, busy, toggle };
}
