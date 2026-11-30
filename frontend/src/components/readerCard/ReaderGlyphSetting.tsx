import { useVerifyEmailPrompt } from "../../auth/VerifyEmailDialog";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ownGlyphPreview, readerIdentity, saveFailureMessage, type Group } from "@scripta/shared";
import { DEFAULT_FEED_SETTINGS, type OwnProfile } from "@scripta/shared/community";
import { fetchOwnProfile, updateFeedSettings } from "../../api/community";
import { ReaderGlyph } from "../ReaderGlyph";
import { useToast } from "../Toaster";
import { PANEL_HEADING } from "../page/surfaceClasses";
import { ToggleSwitch } from "../ToggleSwitch";
import { getLocale, useLocale, useT } from "../../i18n";

const OWN_PROFILE_KEY = ["community", "own-profile"] as const;

export function ReaderGlyphSetting({ username, books, groups }: { username: string; books: Array<Record<string, unknown>>; groups: Group[] }) {
  const locale = useLocale();
  const t = useT();
  const promptVerify = useVerifyEmailPrompt();
  const client = useQueryClient();
  const toast = useToast();
  const { data: profile } = useQuery({ queryKey: OWN_PROFILE_KEY, queryFn: fetchOwnProfile });
  const [busy, setBusy] = useState(false);
  const preview = useMemo(() => ownGlyphPreview(readerIdentity(books, groups, locale), locale), [books, groups, locale]);
  const settings = profile?.feedSettings ?? DEFAULT_FEED_SETTINGS;

  const toggle = async (readerGlyph: boolean) => {
    if (!profile) return;
    setBusy(true);
    client.setQueryData<OwnProfile>(OWN_PROFILE_KEY, { ...profile, feedSettings: { ...settings, readerGlyph } });
    try {
      await updateFeedSettings({ ...settings, readerGlyph });
      void client.invalidateQueries({ queryKey: ["community", "profile", username] });
    } catch (error) {
      client.setQueryData<OwnProfile>(OWN_PROFILE_KEY, profile);
      if (promptVerify(error)) return;
      toast({ message: saveFailureMessage(error, t("readerCard.glyphSaveFailed"), getLocale()), kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <div className="flex items-center justify-between gap-3">
        <h3 className={PANEL_HEADING}>{t("readerCard.showGlyph")}</h3>
        <ToggleSwitch checked={settings.readerGlyph ?? false} disabled={!profile || busy} label={t("readerCard.showGlyph")} onChange={(next) => void toggle(next)} />
      </div>
      <p className="mt-2 flex items-center gap-1.5 text-sm text-(--color-text-dim)">
        <span aria-hidden="true"><ReaderGlyph identity={preview.glyph ?? undefined} /></span>
        {preview.line}
      </p>
      {profile && !profile.published ? <p className="mt-1 text-xs text-(--color-text-dim)">{t("readerCard.glyphAfterPublish")}</p> : null}
    </section>
  );
}
