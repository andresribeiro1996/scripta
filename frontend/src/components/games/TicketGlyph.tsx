import type { ReactNode } from "react";
import type { TicketIcon, TicketStatIcon } from "@scripta/shared";
import { ArenaIcon, CommunityIcon } from "../NavIcons";
import { ChevronRightIcon, PencilIcon, PlusIcon } from "../Toolbar";

type GlyphName = TicketIcon | TicketStatIcon | "star";

const PATHS: Record<"tap" | "rank" | "play" | "lock" | "done" | "star" | "book" | "characters" | "question", string[]> = {
  tap: ["M9 11V5.5a1.5 1.5 0 0 1 3 0V11", "M12 10.5a1.5 1.5 0 0 1 3 0V12a1.5 1.5 0 0 1 3 0v3.5a5.5 5.5 0 0 1-5.5 5.5h-1A5.5 5.5 0 0 1 6.5 16l-1.7-3.2a1.4 1.4 0 0 1 2.3-1.5L9 13"],
  rank: ["M5 6h14", "M5 12h10", "M5 18h6"],
  play: ["M8 5.5v13l10-6.5z"],
  lock: ["M6 11h12v9H6z", "M8.5 11V8a3.5 3.5 0 0 1 7 0v3"],
  done: ["M5 12.5l4.5 4.5L19 7.5"],
  star: ["M12 4l2.4 5 5.4.7-4 3.7 1 5.4-4.8-2.7-4.8 2.7 1-5.4-4-3.7 5.4-.7z"],
  book: ["M12 7v12.5", "M12 7c-1.5-1.6-3.6-2.2-8-2.2v12.9c4.4 0 6.5.6 8 2.2", "M12 7c1.5-1.6 3.6-2.2 8-2.2v12.9c-4.4 0-6.5.6-8 2.2"],
  characters: ["M5 5h14v7a7 7 0 0 1-14 0z", "M9 10v.5", "M15 10v.5", "M9.5 14.5c1.5 1.2 3.5 1.2 5 0"],
  question: ["M9.5 9a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1 1-1.1 1.8", "M12 17v.5"]
};

function Hidden({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden="true" className="flex">
      {children}
    </span>
  );
}

export function TicketGlyph({ name, size = 20 }: { name: GlyphName; size?: number }) {
  if (name === "add") return <Hidden><PlusIcon /></Hidden>;
  if (name === "edit") return <Hidden><PencilIcon /></Hidden>;
  if (name === "open") return <Hidden><ChevronRightIcon size={size} /></Hidden>;
  if (name === "champion") return <Hidden><ArenaIcon size={size} /></Hidden>;
  if (name === "people") return <Hidden><CommunityIcon size={size} /></Hidden>;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
