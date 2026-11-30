import { useMemo } from "react";
import { ownGlyphPreview, readerIdentity, type Group } from "@scripta/shared";
import { ReaderGlyph } from "../ReaderGlyph";
import { PANEL_HEADING } from "../page/surfaceClasses";
import { ToggleSwitch } from "../ToggleSwitch";
import { useLocale, useT } from "../../i18n";
import { useFeedSettingToggle } from "./useFeedSettingToggle";

export function ReaderGlyphSetting({ username, books, groups }: { username: string; books: Array<Record<string, unknown>>; groups: Group[] }) {
  const locale = useLocale();
  const t = useT();
  const { profile, on, busy, toggle } = useFeedSettingToggle("readerGlyph", username, t("readerCard.glyphSaveFailed"));
  const preview = useMemo(() => ownGlyphPreview(readerIdentity(books, groups, locale), locale), [books, groups, locale]);

  return (
    <section>
      <div className="flex items-center justify-between gap-3">
        <h3 className={PANEL_HEADING}>{t("readerCard.showGlyph")}</h3>
        <ToggleSwitch checked={on} disabled={!profile || busy} label={t("readerCard.showGlyph")} onChange={(next) => void toggle(next)} />
      </div>
      <p className="mt-2 flex items-center gap-1.5 text-sm text-(--color-text-dim)">
        <span aria-hidden="true"><ReaderGlyph identity={preview.glyph ?? undefined} /></span>
        {preview.line}
      </p>
      {profile && !profile.published ? <p className="mt-1 text-xs text-(--color-text-dim)">{t("readerCard.glyphAfterPublish")}</p> : null}
    </section>
  );
}
