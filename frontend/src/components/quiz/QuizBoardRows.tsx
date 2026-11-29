import { playDurationLabel, playerLabel, type ResultPlay } from "@scripta/shared";
import { AuthorAvatar } from "../CommunityAuthorAvatar";
import { SupporterGlyph } from "../SupporterGlyph";
import { useLocale, useT } from "../../i18n";

export function QuizBoardRows({ plays, questionCount }: { plays: ReadonlyArray<Omit<ResultPlay, "playId">>; questionCount: number }) {
  const t = useT();
  const locale = useLocale();
  return (
    <ol className="divide-y divide-(--color-border) border-y border-(--color-border)">
      {plays.map((play, index) => {
        const label = playerLabel(play, locale);
        const avatar = <AuthorAvatar author={{ username: label.name, avatarUrl: play.avatarUrl }} size={28} />;
        return (
          <li key={index} className={`flex items-center gap-3 py-4 text-sm ${play.isYou ? "-mx-3 rounded-lg bg-(--color-accent-soft) px-3" : ""}`}>
            <span className={`w-5 shrink-0 tabular-nums ${index === 0 ? "font-semibold text-(--color-accent)" : "text-(--color-text-dim)"}`}>{index + 1}</span>
            {play.isYou ? <span className="shrink-0 rounded-full ring-1 ring-(--color-accent)">{avatar}</span> : avatar}
            <div className="min-w-0 flex-1">
              <p className="break-words font-medium">{label.name}{play.supporter ? <>{" "}<SupporterGlyph size={14} /></> : null}{play.isYou && <>{" "}<span className="sr-only">{t("quizzes.you")}</span></>}</p>
              {label.guest && <p className="text-xs text-(--color-text-dim)">{t("quizzes.guest")}</p>}
            </div>
            <div className="shrink-0 text-right tabular-nums">
              <p className="font-semibold"><span className="sr-only">{t("quizzes.scoreLabel")}</span>{play.score}/{questionCount}</p>
              <p className="mt-0.5 text-xs text-(--color-text-dim)"><span className="sr-only">{t("quizzes.timeLabel")}</span>{playDurationLabel(play.durationMs, locale)}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
