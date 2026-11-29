import { useQuery } from "@tanstack/react-query";
import { fetchSupporterStatus, SUPPORTER_STATUS_KEY } from "../../api/supporters";
import { SupporterGlyph } from "../SupporterGlyph";
import { useFeedSettingToggle } from "./useFeedSettingToggle";
import { PANEL_HEADING } from "../page/surfaceClasses";
import { ToggleSwitch } from "../ToggleSwitch";
import { useT } from "../../i18n";

export function SupporterMarkSetting({ username }: { username: string }) {
  const t = useT();
  const { data: status } = useQuery({ queryKey: SUPPORTER_STATUS_KEY, queryFn: fetchSupporterStatus });
  const { profile, on, busy, toggle } = useFeedSettingToggle("supporterMark", username, t("supporters.markSaveFailed"));
  if (!status?.supporterUntil) return null;

  return (
    <section>
      <div className="flex items-center justify-between gap-3">
        <h3 className={`${PANEL_HEADING} flex items-center gap-1.5`}>
          <SupporterGlyph />
          {t("supporters.showMark")}
        </h3>
        <ToggleSwitch checked={on} disabled={!profile || busy} label={t("supporters.showMark")} onChange={(next) => void toggle(next)} />
      </div>
      {profile && !profile.published ? <p className="mt-1 text-xs text-(--color-text-dim)">{t("supporters.markAfterPublish")}</p> : null}
    </section>
  );
}
