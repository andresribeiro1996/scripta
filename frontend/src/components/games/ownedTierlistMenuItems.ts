import type { OptionsMenuItem } from "../OptionsMenu";
import type { useT } from "../../i18n";

export function ownedTierlistMenuItems(
  tl: { voteCode: string | null },
  t: ReturnType<typeof useT>,
  actions: { rename: () => void; preview: () => void; remove: () => void }
): OptionsMenuItem[] {
  return [
    tl.voteCode === null ? { label: t("library.groupRename"), onClick: actions.rename } : { label: t("arena.preview"), onClick: actions.preview },
    { label: t("shell.delete"), onClick: actions.remove, danger: true }
  ];
}
