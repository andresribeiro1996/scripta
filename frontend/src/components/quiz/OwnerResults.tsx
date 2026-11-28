import { ownerResultsModel, type QuestionStat, type QuizData, type ResultPlay } from "@scripta/shared";
import { QUIZ_TYPE_LABEL_KEYS } from "../../lib/quizTypeLabels";
import { useLocale, useT } from "../../i18n";
import { QuizBoardRows } from "./QuizBoardRows";

type Results = { plays: ResultPlay[]; stats: QuestionStat[]; questionCount: number };

export function OwnerResults({ data, results }: { data: QuizData; results: Results }) {
  const t = useT();
  const locale = useLocale();
  const model = ownerResultsModel(data, results, locale);
  const tiles = [
    { key: "players", value: String(model.players), caption: t("quizzes.ownerPlayers", { count: model.players }), spoken: t("quizzes.ownerPlayersSpoken", { count: model.players }) },
    { key: "average", value: model.average, caption: t("quizzes.ownerAverage", { total: results.questionCount }), spoken: t("quizzes.ownerAverageSpoken", { average: model.average, total: results.questionCount }) },
    ...(model.hardest ? [{ key: "hardest", value: model.hardest.label, caption: t("quizzes.ownerHardest"), spoken: t("quizzes.ownerHardestSpoken", { number: model.hardest.number }) }] : []),
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-2">
        {tiles.map((tile) => (
          <div key={tile.key} role="group" aria-label={tile.spoken} className="min-w-0 flex-1 rounded-xl border border-(--color-border) bg-(--color-surface) p-3">
            <p aria-hidden="true" className="truncate text-2xl font-bold text-(--color-accent) tabular-nums lining-nums">{tile.value}</p>
            <p aria-hidden="true" className="mt-1 text-xs text-(--color-text-dim)">{tile.caption}</p>
          </div>
        ))}
      </div>
      <h2 className="text-lg font-bold">{t("quizzes.ownerPlayersHeading")}</h2>
      <QuizBoardRows plays={results.plays} questionCount={results.questionCount} />
      <h2 className="text-lg font-bold">{t("quizzes.ownerHardestFirst")}</h2>
      {model.cards.map((card) => {
        const type = t(QUIZ_TYPE_LABEL_KEYS[card.type]);
        const spoken = card.answerCount === 0
          ? t("quizzes.ownerCardUnansweredSpoken", { number: card.number, type })
          : t("quizzes.ownerCardSpoken", { number: card.number, type, correct: card.correctCount, answered: card.answerCount });
        return (
          <section key={card.questionId} role="group" aria-label={spoken} className="flex flex-col gap-2 rounded-xl border border-(--color-border) bg-(--color-surface) p-3">
            <div className="flex items-start gap-2">
              {card.prompt?.kind === "cover" && <img src={card.prompt.url} alt="" className="h-11 w-[30px] shrink-0 rounded object-contain" />}
              <div className="min-w-0 flex-1">
                <p aria-hidden="true" className="text-xs text-(--color-text-dim)">{t("quizzes.ownerQuestionCaption", { number: card.numberLabel, type })}</p>
                {card.prompt?.kind === "text" && <p className={`mt-1 line-clamp-2 text-sm ${card.prompt.quoted ? "italic" : ""}`}>{card.prompt.text}</p>}
              </div>
              {card.answerCount > 0 && (
                <span aria-hidden="true" className={`shrink-0 rounded-full px-2 py-1 text-xs font-bold tabular-nums ${card.low ? "bg-(--color-danger-soft) text-(--color-danger)" : "bg-(--color-accent-soft) text-(--color-accent)"}`}>
                  {t("quizzes.ownerRight", { correct: card.correctCount, answered: card.answerCount })}
                </span>
              )}
            </div>
            {card.choices.map((choice, index) => (
              <div key={index} role="group" aria-label={t(choice.correct ? "quizzes.ownerChoiceRightSpoken" : "quizzes.ownerChoiceSpoken", { label: choice.label, count: choice.count })} className={`grid grid-cols-[1fr_6rem_auto] items-center gap-2 text-xs ${choice.correct ? "font-bold text-(--color-success)" : "text-(--color-text-dim)"}`}>
                <span aria-hidden="true" className="line-clamp-2 min-w-0 break-words">{choice.correct ? "✓ " : ""}{choice.label}</span>
                <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-(--color-border)">
                  <span className={`block h-1.5 rounded-full ${choice.correct ? "bg-(--color-success)" : "bg-(--color-text-dim) opacity-55"}`} style={{ width: `${choice.share * 100}%` }} />
                </span>
                <span aria-hidden="true" className="min-w-6 text-right tabular-nums">{choice.count}</span>
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
