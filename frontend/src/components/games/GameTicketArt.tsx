import type { QuizPreview } from "@scripta/shared";
import type { PublishedContent } from "@scripta/shared/community";
import { LibraryIcon, QuoteIcon } from "../NavIcons";

type Kind = PublishedContent["kind"];

export function GameTicketArt({ kind, covers, ladder, preview, color }: { kind: Kind; covers: string[]; ladder?: string[]; preview?: QuizPreview; color: string }) {
  if (kind === "quiz") {
    return (
      <div aria-hidden="true" className="flex h-full w-full items-center justify-center" style={{ color }}>
        {preview?.type === "cover_title" ? (
          <div className="relative h-13 w-9 -rotate-6 overflow-hidden rounded-sm bg-(--color-border)">
            <img src={preview.prompt} alt="" loading="lazy" className="h-full w-full object-cover" style={{ filter: "blur(6px)" }} />
            <span className="absolute inset-0 flex items-center justify-center text-2xl leading-none font-bold text-(--color-text)">?</span>
          </div>
        ) : preview ? (
          preview.type === "title_cover" ? <LibraryIcon size={28} /> : <QuoteIcon size={28} />
        ) : (
          <span className="text-2xl leading-7 font-bold">?</span>
        )}
      </div>
    );
  }
  if (kind === "tournament") {
    return (
      <div aria-hidden="true" className="relative h-full w-full">
        <span className="absolute top-3 left-1"><Cover src={covers[0] ?? null} rotate={-6} /></span>
        <span className="absolute top-3 right-1"><Cover src={covers[1] ?? null} rotate={6} /></span>
      </div>
    );
  }
  return (
    <div aria-hidden="true" className="flex h-full w-full flex-col items-center justify-center gap-[3px]">
      {(ladder?.length ? ladder : [color, color, color]).slice(0, 5).map((tier, index) => (
        <span key={index} className="h-[5px] rounded-sm" style={{ backgroundColor: tier, width: 44 - index * 5 }} />
      ))}
    </div>
  );
}

function Cover({ src, rotate }: { src: string | null; rotate: number }) {
  return (
    <span className="block h-[42px] w-7 overflow-hidden rounded-[3px] border border-(--color-border) bg-(--color-surface)" style={{ transform: `rotate(${rotate}deg)` }}>
      {src ? <img src={src} alt="" loading="lazy" className="h-full w-full object-cover" /> : null}
    </span>
  );
}
