import { Link } from "react-router-dom";
import { useT } from "../i18n";

const CHIP = "inline-flex items-center rounded-full bg-(--color-accent-soft) px-2.5 text-xs font-semibold text-(--color-accent)";

export function SupporterChip({ to }: { to?: string }) {
  const t = useT();
  const label = t("community.supporterChip");
  return to ? <Link to={to} className={CHIP}>{label}</Link> : <span className={CHIP}>{label}</span>;
}
