export const QUIZ_QUESTION_TYPES = ["cover_title", "quote_title", "blurb_title", "characters_title"] as const;
export const QUIZ_STORED_QUESTION_TYPES = [...QUIZ_QUESTION_TYPES, "title_cover"] as const;

export const QUIZ_MIN_CHARACTERS = 3;
export const QUIZ_PROMPT_CHARACTERS = 3;

export type QuizQuestionType = (typeof QUIZ_STORED_QUESTION_TYPES)[number];

export interface QuizPreview {
  type: QuizQuestionType;
  prompt: string;
}

/** Publish-time snapshot of one book — same philosophy as tournament
 *  slots: editing the library later never mutates a live quiz. */
export interface QuizBookContent {
  title: string;
  author: string;
  coverUrl: string | null;
  quote: string | null;
  blurb: string | null;
  characters?: string[] | null;
}

export interface QuizBook extends QuizBookContent {
  workId: string;
}

export interface QuizBookInput extends QuizBookContent {
  workId?: string;
}

export interface QuizQuestion {
  /** Stable within one quiz ("q0", "q1", …) — quiz_play_answers keys on
   *  it, and the seeded set is written once at publish and never redrawn. */
  id: string;
  type: QuizQuestionType;
  workId: string | null;
  /** Titles for cover/quote/blurb questions; cover URLs for title_cover. */
  options: string[];
  answerIndex: number;
}

/** The strip of QuizQuestion the public play payload sends — no answer key. */
export interface PublicQuizQuestion {
  id: string;
  type: QuizQuestionType;
  /** What the player sees: cover URL (cover_title), title (title_cover),
   *  quote, or blurb. */
  prompt: string;
  options: string[];
}

/** The quiz document stored as the quiz row's opaque `data` JSON. */
export interface QuizData {
  sourceLabel: string;
  questionCount: number;
  allowedTypes: QuizQuestionType[];
  books: QuizBook[];
  /** null until publish generates the seeded set. */
  questions: QuizQuestion[] | null;
}

export type QuizDataInput = Omit<QuizData, "books"> & { books: QuizBookInput[] };

export interface QuizConfig {
  questionCount: number;
  allowedTypes: QuizQuestionType[];
}

export interface SubmittedAnswer {
  questionId: string;
  choiceIndex: number;
}

/** Per-question aggregate for the owner's results view. */
export interface QuestionStat {
  questionId: string;
  answerCount: number;
  correctCount: number;
  picks: Array<{ choiceIndex: number; count: number }>;
}

/** One leaderboard row — shared shape for owner and public results. */
export interface ResultPlay {
  playId: string;
  playerName: string | null;
  anonymous: boolean;
  avatarUrl: string | null;
  score: number;
  durationMs: number;
  createdAt: string;
  isYou?: boolean;
  supporter?: true;
}

export interface Quiz {
  id: string;
  name: string;
  data: QuizData;
  voteCode: string | null;
  playOpen: boolean;
  createdAt: string;
  updatedAt: string;
  playCount?: number;
}

export interface PlayBoard {
  name: string;
  sourceLabel: string;
  questionCount: number;
  playOpen: boolean;
  playCount: number;
  questions: PublicQuizQuestion[];
  viewerIsOwner: boolean;
}

export interface PlayResponse {
  playId: string;
  score: number;
  correct: Record<string, boolean>;
  answers?: Record<string, { choiceIndex: number; answerIndex: number; workId: string | null }>;
}

export type PublicResultPlay = Omit<ResultPlay, "playId"> & { isYou: boolean };

export interface PlaySubmission {
  answers: Array<{ questionId: string; choiceIndex: number }>;
  durationMs: number;
  playerName?: string;
  startId?: string;
}
