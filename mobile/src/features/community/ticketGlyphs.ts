import type { TicketIcon, TicketProgress, TicketStatIcon, TicketTone } from "@scripta/shared";
import type { IconName, ThemeColors } from "../../ui";

const TICKET_ICONS = {
  tap: "tap",
  rank: "tierlist",
  play: "play",
  open: "chevronRight",
  edit: "edit",
  add: "add",
  lock: "lock",
  done: "confirm",
  champion: "champion",
} as const satisfies Record<TicketIcon, IconName>;

const STAT_ICONS = {
  book: "book",
  characters: "characters",
  people: "community",
  question: "question",
} as const satisfies Record<TicketStatIcon, IconName>;

export function ticketIconName(icon: TicketIcon): IconName {
  return TICKET_ICONS[icon];
}

export function statIconName(icon: TicketStatIcon): IconName {
  return STAT_ICONS[icon];
}

export function stubPalette(tone: TicketTone, colors: ThemeColors): { background: string; foreground: string } {
  switch (tone) {
    case "accent":
      return { background: colors.accentSoft, foreground: colors.accent };
    case "success":
      return { background: colors.successSoft, foreground: colors.success };
    case "reference":
      return { background: colors.referenceSoft, foreground: colors.reference };
    case "neutral":
      return { background: colors.background, foreground: colors.text };
    case "punched":
      return { background: colors.background, foreground: colors.textDim };
  }
}

export function roundDots(progress: Extract<TicketProgress, { kind: "rounds" }>): boolean[] {
  return Array.from({ length: progress.total }, (_, index) => index < progress.current);
}
