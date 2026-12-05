import type { GalleryImage } from "../../../api/gallery";
import { computeStat, libraryBreakdown } from "../../../lib/muralStats";
import { genreLabel } from "@scripta/shared";
import { calculateShelfTheme, statMetricLabels, type MuralBlock, type ReaderProfile, type ShelfTheme, type StatMetric } from "../../../lib/murals";
import { BlockEyebrow, EmptyBlockState } from "./BookBlocks";
import { useLocale, useT } from "../../../i18n";

/** A heading and/or freeform note — connective tissue between the other
 *  blocks ("2026 was a big reading year because..."). Either field can be
 *  empty; both empty is just an unconfigured block.
 *
 *  Both heading and body have no explicit color, so both inherit the
 *  block's (possibly customized) `textColor` — this block IS the user's
 *  own words, unlike a caption/label elsewhere, so there's no "keep it
 *  muted regardless" reason to override it here. Sizes are `em` (see
 *  BookBlocks.tsx's MiniBookTile comment for why). */
export function TextBlockView({ block, editing = false }: { block: Extract<MuralBlock, { type: "text" }>; editing?: boolean }) {
  const t = useT();
  if (!block.heading && !block.body) {
    return editing ? <EmptyBlockState message={t("muralEditor.addHeadingOrText")} /> : null;
  }
  return (
    <div className="flex h-full flex-col gap-1.5 overflow-y-auto block-p-3.5">
      {block.heading && <h3 className="text-[1.3em] font-bold">{block.heading}</h3>}
      {block.body && <p className="text-[1em] whitespace-pre-wrap">{block.body}</p>}
    </div>
  );
}

export function ProfileBlockView({ block, books, profile, shelfThemeOverride, hideName }: { block: Extract<MuralBlock, { type: "profile" }>; books: Array<Record<string, unknown>>; profile?: ReaderProfile; shelfThemeOverride?: ShelfTheme; hideName?: boolean }) {
  const locale = useLocale();
  const t = useT();
  const theme = shelfThemeOverride ?? calculateShelfTheme(books);
  const initial = (profile?.username || t("muralEditor.fallbackReader"))[0]?.toUpperCase();
  return <div className="flex h-full flex-col gap-3 overflow-y-auto block-p-3.5">
    <div className="flex items-center gap-3">
      {profile?.avatarUrl ? <img src={profile.avatarUrl} alt="" className="h-14 w-14 shrink-0 rounded-full object-cover" /> : <div aria-hidden="true" className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-(--color-accent-soft) text-xl font-bold text-(--color-accent)">{initial}</div>}
      <div className="min-w-0">{!hideName && <h3 className="truncate text-[1.25em] font-bold">@{profile?.username || t("muralEditor.fallbackReader")}</h3>}{block.bio && <p className="line-clamp-3 text-[0.9em] text-(--color-text-dim)">{block.bio}</p>}</div>
    </div>
    {block.favoriteGenres.length > 0 && <section><p className="mb-1 text-[0.7em] font-bold text-(--color-text-dim)">{t("muralEditor.whatILike")}</p><div className="flex flex-wrap gap-1.5">{block.favoriteGenres.map((genre) => <span key={genre} className="rounded-full bg-(--color-accent-soft) px-2.5 py-1 text-[0.8em] text-(--color-accent)">{genreLabel(genre, locale)}</span>)}</div></section>}
    {theme.genres.length > 0 && <section><p className="mb-1 text-[0.7em] font-bold text-(--color-text-dim)">{t("muralEditor.myShelfTheme")}</p><p>{theme.genres.map((genre) => genreLabel(genre, locale)).join(" · ")}</p><p className="text-[0.75em] text-(--color-text-dim)">{t("muralEditor.basedOn", { matched: theme.matchedBooks, count: theme.totalBooks })}</p></section>}
  </div>;
}

/** A plain image from the gallery pool — decorative, or a photo, breaking
 *  up the wall visually. `images` is the caller's already-fetched gallery
 *  list (MuralEditorPage.tsx, via useGalleryImages()) — looked up by id
 *  rather than re-fetching per block. */
export function ImageBlockView({ block, images }: { block: Extract<MuralBlock, { type: "image" }>; images: GalleryImage[] }) {
  const t = useT();
  const image = images.find((img) => img.id === block.imageId);
  if (!image) {
    return <EmptyBlockState message={t(block.imageId ? "murals.imageUnavailable" : "muralEditor.pickGalleryImage")} />;
  }
  return (
    <div className="relative h-full w-full overflow-hidden bg-(--color-border)">
      <img src={image.url} alt="" className="h-full w-full object-cover" />
      {block.caption && (
        // Deliberately always white, not `textColor` — this sits on top
        // of a photo, not the block's own background, so it needs to
        // stay legible regardless of what the block's text color is set
        // to.
        <div className="absolute right-0 bottom-0 left-0 bg-[rgba(10,8,6,0.6)] px-2.5 py-1.5 text-[0.85em] text-white">{block.caption}</div>
      )}
    </div>
  );
}

/** Small auto-computed numbers, laid out as a strip — see
 *  lib/muralStats.ts for what each metric actually counts. No picker: the
 *  only configurable thing is WHICH metrics show (StatsBlockEditor.tsx),
 *  never their values.
 *
 *  `statsOverride` — when present (pages/SharedMuralPage.tsx only, via
 *  MuralCanvas.tsx/BlockRenderer.tsx) — is preferred over live-computing
 *  each metric from `books`: the public share page only ever gets a
 *  deliberately incomplete `books` list (just what the mural's OTHER
 *  blocks reference, see api/sharedMurals.ts), so computeStat(metric,
 *  books) there would silently produce wrong numbers for e.g. totalBooks.
 *  The backend's public GET /murals/shared/:token response precomputes
 *  every requested metric against the owner's FULL private library
 *  instead (backend/src/modules/library/publicResolver.ts) and hands
 *  back just the numbers. A metric absent from the override (the
 *  backend's own copy of computeStat not recognizing it — see that
 *  file's own comment) falls back to the live computation same as the
 *  authenticated editor, which never passes this prop at all. */
export function StatsBlockView({
  block,
  books,
  statsOverride
}: {
  block: Extract<MuralBlock, { type: "stats" }>;
  books: Array<Record<string, unknown>>;
  statsOverride?: Record<string, number>;
}) {
  const locale = useLocale();
  const t = useT();
  if (block.metrics.length === 0) {
    return <EmptyBlockState message={t("muralEditor.pickNumbers")} />;
  }
  const value = (metric: StatMetric) => (statsOverride && metric in statsOverride ? statsOverride[metric] : computeStat(metric, books));
  const breakdown = libraryBreakdown(block.metrics, value);
  if (!breakdown) {
    return (
      <div className="flex h-full items-center justify-around gap-2 overflow-x-auto block-p-2.5">
        {block.metrics.map((metric) => (
          <div key={metric} className="shrink-0 text-center">
            {/* Deliberately accent-colored, not `textColor` — same
                "this is a badge, not body content" reasoning as
                BookCard.tsx's highlight-count badge. The block wrapper
                sets --block-accent to the text colour when the accent
                can't be read on the block's own background. */}
            <div className="text-[1.6em] font-bold text-[var(--block-accent,var(--color-accent))]">{value(metric)}</div>
            <div className="text-[0.75em] text-(--color-text-dim)">{statMetricLabels(locale)[metric]}</div>
          </div>
        ))}
      </div>
    );
  }
  const segments = [
    { count: breakdown.finished, color: "bg-[var(--block-accent,var(--color-accent))]", key: "finished", label: t("muralEditor.segmentFinished", { count: breakdown.finished }) },
    { count: breakdown.reading, color: "bg-(--color-accent-fill)", key: "reading", label: t("muralEditor.segmentReading", { count: breakdown.reading }) },
    { count: breakdown.toRead, color: "bg-(--color-border)", key: "toRead", label: t("muralEditor.segmentToRead", { count: breakdown.toRead }) }
  ];
  return (
    <div className="h-full overflow-y-auto block-p-2.5">
      <BlockEyebrow>{t("muralEditor.yourLibrary")}</BlockEyebrow>
      <p>
        <span className="text-[2.8em] leading-none font-bold text-[var(--block-accent,var(--color-accent))]">{breakdown.finished}</span>{" "}
        <span className="text-[0.85em] text-(--color-text-dim)">{t("muralEditor.ofTotalFinished", { count: breakdown.total })}</span>
      </p>
      <div className={`mt-2 flex h-2.5 gap-0.5 overflow-hidden rounded-full ${breakdown.total === 0 ? "bg-(--color-border)" : ""}`}>
        {segments.filter((segment) => segment.count > 0).map((segment) => (
          <div key={segment.key} className={segment.color} style={{ flexGrow: segment.count }} />
        ))}
      </div>
      <div className="mt-2 flex flex-col gap-1 text-[0.85em] text-(--color-text-dim)">
        {segments.map((segment) => (
          <div key={segment.key} className="flex items-center gap-1.5">
            <span className={`h-2 w-2 shrink-0 rounded-full ${segment.color}`} />
            {segment.label}
          </div>
        ))}
      </div>
      {breakdown.others.length > 0 && (
        <div className="mt-2 flex flex-col gap-0.5">
          {breakdown.others.map((metric) => (
            <div key={metric} className="flex items-baseline gap-1.5">
              <span className="font-bold text-[var(--block-accent,var(--color-accent))]">{value(metric)}</span>
              <span className="text-[0.85em] text-(--color-text-dim)">{statMetricLabels(locale)[metric]}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
