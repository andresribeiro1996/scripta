import { supporterGlyphSvg } from "@scripta/shared/supporters";
import { useT } from "../i18n";

export function SupporterGlyph({ size = 16 }: { size?: number }) {
  const t = useT();
  return (
    <span
      role="img"
      aria-label={t("community.supporterLabel")}
      className="inline-flex shrink-0 align-middle"
      dangerouslySetInnerHTML={{ __html: supporterGlyphSvg("var(--color-accent)", size) }}
    />
  );
}
