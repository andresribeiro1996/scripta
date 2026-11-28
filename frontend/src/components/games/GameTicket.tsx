import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { spokenTicket, type QuizPreview, type TicketModel, type TicketTone } from "@scripta/shared";
import type { ContentTone, PublishedContent } from "@scripta/shared/community";
import { GameTicketArt } from "./GameTicketArt";
import { TicketGlyph } from "./TicketGlyph";
import { useT } from "../../i18n";

const STATUS_TONES: Record<ContentTone, string> = {
  neutral: "border-(--color-border) bg-(--color-surface) text-(--color-text-dim)",
  accent: "border-(--color-accent) bg-(--color-accent-soft) text-(--color-accent)",
  info: "border-(--color-info) bg-(--color-info-soft) text-(--color-info)",
  success: "border-(--color-success) bg-(--color-success-soft) text-(--color-success)",
  reference: "border-(--color-reference) bg-(--color-reference-soft) text-(--color-reference)"
};

const KINDS = {
  quiz: { prefix: "arena.prefixQuiz", color: "var(--color-reference)", soft: "bg-(--color-reference-soft)", hoverBorder: "hover:border-(--color-reference)" },
  tierlist: { prefix: "arena.prefixTierlist", color: "var(--color-success)", soft: "bg-(--color-success-soft)", hoverBorder: "hover:border-(--color-success)" },
  tournament: { prefix: "arena.prefixTournament", color: "var(--color-accent)", soft: "bg-(--color-accent-soft)", hoverBorder: "hover:border-(--color-accent)" }
} as const;

const STUB_TONES: Record<TicketTone, string> = {
  accent: "bg-(--color-accent-soft) text-(--color-accent)",
  success: "bg-(--color-success-soft) text-(--color-success)",
  reference: "bg-(--color-reference-soft) text-(--color-reference)",
  neutral: "bg-(--color-bg) text-(--color-text)",
  punched: "bg-(--color-bg) text-(--color-text-dim)"
};

export function StatusBadge({ label, tone }: { label: string; tone: ContentTone }) {
  return <span className={`shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-sm font-semibold ${STATUS_TONES[tone]}`}>{label}</span>;
}

export function GameTicket({
  kind,
  name,
  to,
  meta,
  ticket,
  covers,
  ladder,
  preview,
  menu
}: {
  kind: PublishedContent["kind"];
  name: string;
  to: string;
  meta?: ReactNode;
  ticket: TicketModel;
  covers: string[];
  ladder?: string[];
  preview?: QuizPreview;
  menu?: ReactNode;
}) {
  const t = useT();
  const { prefix, color, soft, hoverBorder } = KINDS[kind];
  const { stub } = ticket;
  const progress = stub.progress;
  return (
    <div
      data-stub-tone={stub.tone}
      data-stub-icon={stub.icon}
      className={`relative flex min-w-0 w-full overflow-hidden rounded-xl border border-(--color-border) bg-(--color-surface) ${hoverBorder}`}
    >
      <div className="flex min-w-0 flex-1 gap-3 p-3">
        <div className="relative h-16 w-14 shrink-0">
          <div className={`h-full w-full overflow-hidden rounded-lg border border-(--color-border) ${soft}`}>
            <GameTicketArt kind={kind} covers={covers} ladder={ladder} preview={preview} color={color} />
          </div>
          {ticket.reference && (
            <span
              data-reference-badge
              aria-hidden="true"
              className="absolute -top-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full border border-(--color-border) bg-(--color-surface) text-(--color-reference)"
            >
              <TicketGlyph name="star" size={12} />
            </span>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col justify-between gap-1">
          <div className="flex items-start gap-1">
            <h3 className="line-clamp-2 min-w-0 flex-1 text-base font-semibold">
              <Link to={to} aria-label={`${t(prefix)}${name}, ${spokenTicket(ticket, ticket.stats)}`} className="after:absolute after:inset-0">
                {name}
              </Link>
            </h3>
            {menu && <div className="relative z-10 -mt-3 -mr-3 shrink-0">{menu}</div>}
          </div>
          <div className="flex min-h-6 min-w-0 flex-wrap items-center gap-x-3 text-sm text-(--color-text-dim)">
            {meta}
            {ticket.stats.length > 0 && (
              <div data-stats className="flex items-center gap-3 font-semibold">
                {ticket.stats.map((stat) => (
                  <span key={stat.label} className="flex items-center gap-1">
                    <TicketGlyph name={stat.icon} size={14} />
                    {stat.value}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      <div aria-hidden="true" className="relative w-3 shrink-0">
        <span className="absolute inset-y-0 left-1/2 -translate-x-1/2 border-l-2 border-dashed border-(--color-border)" />
        <span className="absolute -top-1.5 left-0 h-3 w-3 rounded-full bg-(--color-bg)" />
        <span className="absolute -bottom-1.5 left-0 h-3 w-3 rounded-full bg-(--color-bg)" />
      </div>
      <div data-stub aria-hidden="true" className={`flex w-14 shrink-0 flex-col items-center justify-center gap-1 px-1 ${STUB_TONES[stub.tone]}`}>
        {stub.championCover ? (
          <span className="relative block h-11 w-8">
            <img src={stub.championCover} alt="" loading="lazy" className="h-full w-full rounded-[3px] border border-(--color-border) bg-(--color-surface) object-cover" />
            <span className="absolute -right-1.5 -bottom-1 flex h-4 w-4 items-center justify-center rounded-full border border-(--color-success) bg-(--color-success-soft) text-(--color-success)">
              <TicketGlyph name="champion" size={10} />
            </span>
          </span>
        ) : stub.tone === "punched" ? (
          <span className="flex h-8 w-8 items-center justify-center rounded-full border border-dashed border-(--color-text-dim)">
            <TicketGlyph name="done" size={18} />
          </span>
        ) : (
          <TicketGlyph name={stub.icon} size={22} />
        )}
        {progress?.kind === "rounds" && (
          <span className="flex flex-wrap justify-center gap-0.5">
            {Array.from({ length: progress.total }, (_, index) => (
              <span
                key={index}
                data-round-dot
                {...(index < progress.current ? { "data-filled": "" } : {})}
                className={`h-1.5 w-1.5 rounded-full border border-current ${index < progress.current ? "bg-current" : ""}`}
              />
            ))}
          </span>
        )}
        {progress?.kind === "slots" && (
          <span className="block h-1 w-9 overflow-hidden rounded-full bg-(--color-border)">
            <span className="block h-full bg-current" style={{ width: `${Math.min(100, (progress.filled / Math.max(1, progress.total)) * 100)}%` }} />
          </span>
        )}
      </div>
    </div>
  );
}
