import type { Locale } from "../i18n/locale.js";
import { decimalText } from "../i18n/numbers.js";
import { sharedT } from "../i18n/sharedT.js";
import { quizQuestionPrompt } from "./draw.js";
import { quizOptionLabel, quotedPrompt } from "./labels.js";
import type { QuestionStat, QuizData, QuizQuestionType } from "./types.js";

export type OwnerResultsPrompt = { kind: "cover"; url: string } | { kind: "text"; text: string; quoted: boolean };

export interface OwnerResultsChoice {
  label: string;
  count: number;
  share: number;
  correct: boolean;
}

export interface OwnerResultsCard {
  questionId: string;
  number: number;
  numberLabel: string;
  type: QuizQuestionType;
  prompt: OwnerResultsPrompt | null;
  correctCount: number;
  answerCount: number;
  low: boolean;
  choices: OwnerResultsChoice[];
}

export interface OwnerResultsModel {
  players: number;
  average: string;
  hardest: { number: number; label: string } | null;
  cards: OwnerResultsCard[];
}

const share = (card: OwnerResultsCard): number => card.correctCount / card.answerCount;

export function ownerResultsModel(
  data: Pick<QuizData, "books" | "questions">,
  results: { plays: ReadonlyArray<{ score: number }>; stats: QuestionStat[] },
  locale: Locale
): OwnerResultsModel {
  const t = sharedT(locale);
  const statById = new Map(results.stats.map((stat) => [stat.questionId, stat]));
  const cards = (data.questions ?? []).map((question, index): OwnerResultsCard => {
    const stat = statById.get(question.id);
    const answerCount = stat?.answerCount ?? 0;
    const correctCount = stat?.correctCount ?? 0;
    const counts = new Map(stat?.picks.map((pick) => [pick.choiceIndex, pick.count]));
    const raw = quizQuestionPrompt(question.type, data.books.find((book) => book.workId === question.workId));
    const prompt: OwnerResultsPrompt | null = !raw
      ? null
      : question.type === "cover_title"
        ? { kind: "cover", url: raw }
        : { kind: "text", text: quotedPrompt(question.type, raw), quoted: question.type === "quote_title" || question.type === "blurb_title" };
    const choices = question.options
      .map((option, choiceIndex) => {
        const count = counts.get(choiceIndex) ?? 0;
        return { label: quizOptionLabel(question.type, option, data.books, locale), count, share: answerCount === 0 ? 0 : count / answerCount, correct: choiceIndex === question.answerIndex };
      })
      .sort((a, b) => Number(b.correct) - Number(a.correct) || b.count - a.count);
    return {
      questionId: question.id,
      number: index + 1,
      numberLabel: t("shared.labels.questionNumber", { number: index + 1 }),
      type: question.type,
      prompt,
      correctCount,
      answerCount,
      low: correctCount * 2 < answerCount,
      choices
    };
  });
  const answered = cards.filter((card) => card.answerCount > 0).sort((a, b) => share(a) - share(b) || a.number - b.number);
  const unanswered = cards.filter((card) => card.answerCount === 0);
  const hardest = answered[0];
  const total = results.plays.reduce((sum, play) => sum + play.score, 0);
  return {
    players: results.plays.length,
    average: decimalText(results.plays.length === 0 ? 0 : total / results.plays.length, locale, 1),
    hardest: hardest ? { number: hardest.number, label: hardest.numberLabel } : null,
    cards: [...answered, ...unanswered]
  };
}
