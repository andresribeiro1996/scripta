// /dashboard/arena/quiz/new — two-step create: pick a source and its
// books, then set length and question types. Quotes are pasted later in
// the editor; the pool ships with famous first lines already attached.

import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { QUIZ_POOL, QUIZ_QUESTION_TYPES, bookKey, booksInGroup, eligibleTypes, workIdOf, type QuizBookInput, type QuizDataInput, booksByWork } from "@scripta/shared";
import { Page } from "../components/page/Page";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, FIELD_CLASS } from "../components/page/buttonClasses";
import { backTo } from "../lib/areas";
import { QUIZ_TYPE_LABEL_KEYS } from "../lib/quizTypeLabels";
import { useT } from "../i18n";
import { createQuizApi } from "../api/quizzes";
import { resolveCover } from "../api/covers";
import { normalizeImageId, normalizeIsbn } from "../lib/covers";
import { useLibrary } from "../hooks/useLibrary";
import { useWorkBooks } from "../hooks/useWorkBooks";
import { CHECKBOX_CLASS, RADIO_CLASS } from "../components/Toolbar";
import { useWorkCharacters } from "../hooks/useWorkCharacters";

function toQuizBook(book: Record<string, unknown>, resolvedCover: string | null | undefined): QuizBookInput {
  return {
    workId: workIdOf(book),
    title: String(book.Title ?? "Untitled"),
    author: String(book.Attribution ?? ""),
    // _coverUrl only exists for manually-set covers; automatically
    // resolved ones come from the backend cover cache, fetched per book
    // below so availability (and the type checkboxes) is honest.
    coverUrl: typeof book._coverUrl === "string" && book._coverUrl ? book._coverUrl : resolvedCover ?? null,
    quote: null,
    blurb: null
  };
}

const BOOK_COUNT = 4;

export function QuizCreatePage() {
  const t = useT();
  const navigate = useNavigate();
  const { data: library, isLoading, isError, refetch } = useLibrary();
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [source, setSource] = useState<"shelf" | "collection" | "pool">("shelf");
  const [collectionId, setCollectionId] = useState("");
  const [poolIds, setPoolIds] = useState<string[]>([]);
  const [questionCount, setQuestionCount] = useState(10);
  const [allowedTypes, setAllowedTypes] = useState<Array<(typeof QUIZ_QUESTION_TYPES)[number]>>([...QUIZ_QUESTION_TYPES]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Derived from the cached document, not from `library` itself: the `?? []`
  // fallback would otherwise be a fresh array each render and churn the
  // memo below (and through it, the cover-resolution effect).
  const libraryData = library?.data;
  const workBooks = useWorkBooks(library);
  const libraryBooks = useMemo(() => workBooks.filter((book) => workIdOf(book)), [workBooks]);
  const collections = useMemo(
    () => (libraryData?.groups ?? []).filter((group) => group.type === "collection"),
    [libraryData]
  );
  const collection = collections.find((group) => group.id === collectionId);

  const shelfRawBooks = useMemo(
    () => [...booksByWork(source === "collection" ? (collection ? booksInGroup(collection, libraryBooks) : []) : source === "shelf" ? libraryBooks : []).values()],
    [source, collection, libraryBooks]
  );

  // Resolve covers the same way CoverImage does (backend cache-aware
  // lookup) for every shelf/collection book without a manual cover, so
  // cover-based question types are offered on ordinary libraries and the
  // snapshot ships real URLs. Sequential and progressive: each result
  // lands in state as it arrives.
  const resolvedRef = useRef<Record<string, string | null>>({});
  const [resolvedCovers, setResolvedCovers] = useState<Record<string, string | null>>({});
  useEffect(() => {
    if (source === "pool") return;
    let cancelled = false;
    void (async () => {
      for (const raw of shelfRawBooks) {
        const key = bookKey(raw);
        if (resolvedRef.current[key] !== undefined) continue;
        if (typeof raw._coverUrl === "string" && raw._coverUrl) {
          resolvedRef.current[key] = raw._coverUrl;
          continue;
        }
        const url = await resolveCover({
          isbn: normalizeIsbn(raw.ISBN) || undefined,
          imageId: normalizeImageId(raw.ImageId) || undefined,
          title: String(raw.Title ?? "").trim() || undefined,
          author: raw.Attribution ? String(raw.Attribution) : undefined
        }, { poll: false });
        if (cancelled) return;
        resolvedRef.current[key] = url ?? null;
        setResolvedCovers({ ...resolvedRef.current });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [shelfRawBooks, source]);

  const books: QuizBookInput[] =
    source === "pool"
      ? QUIZ_POOL.filter((book) => poolIds.includes(book.id)).map(({ id: _id, ...book }) => book)
      : shelfRawBooks.map((raw) => toQuizBook(raw, resolvedCovers[bookKey(raw)]));

  const { characters, failed: charactersFailed } = useWorkCharacters(books.flatMap((book) => (book.workId ? [book.workId] : [])));
  const offeredBooks = books.map((book) => {
    const found = book.workId ? characters[book.workId] : undefined;
    return found ? { ...book, characters: found } : book;
  });

  // A type is offerable only if at least one chosen book has the data it
  // needs — same eligibility rule the backend's publish enforces.
  const availableTypes = QUIZ_QUESTION_TYPES.filter((type) => offeredBooks.some((book) => eligibleTypes(book).includes(type)));
  const effectiveTypes = allowedTypes.filter((type) => availableTypes.includes(type));

  // Question count can never exceed the pool the draw picks from.
  const lengthOptions = [4, 5, 10, 15, 20].filter((count) => count <= books.length);
  const effectiveQuestionCount = lengthOptions.includes(questionCount) ? questionCount : (lengthOptions[lengthOptions.length - 1] ?? 0);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const data: QuizDataInput = {
        sourceLabel: source === "pool" ? t("quizzes.sourceLabelPool") : source === "collection" ? collection?.name ?? t("quizzes.collection") : t("quizzes.sourceLabelShelf"),
        questionCount: effectiveQuestionCount,
        allowedTypes: effectiveTypes.length > 0 ? effectiveTypes : availableTypes,
        books,
        questions: null
      };
      const created = await createQuizApi(name.trim() || t("quizzes.untitledQuiz"), data);
      navigate(`/dashboard/arena/quiz/${created.id}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("quizzes.createFailed"));
      setBusy(false);
    }
  }

  return (
    <Page width="narrow" title={[t("quizzes.createStepChoose"), t("quizzes.createStepSetUp")][step]} subtitle={t("quizzes.createStepOf", { step: step + 1 })} back={backTo("quiz")}>
      <div className="flex flex-col gap-5 pb-10">
        {error && <p role="alert" className="text-sm text-(--color-danger)">{error}</p>}
        {step === 0 && (
          <>
            <label className="flex flex-col gap-1 text-sm font-semibold">{t("quizzes.quizName")}
              <input value={name} onChange={(event) => setName(event.target.value)} maxLength={200} placeholder={t("quizzes.untitledQuiz")} className={FIELD_CLASS} />
            </label>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-semibold">{t("quizzes.questionSource")}</legend>
              {([
                ["shelf", t("quizzes.sourceShelf")],
                ["collection", t("quizzes.sourceCollection")],
                ["pool", t("quizzes.sourcePool")]
              ] as const).map(([value, label]) => (
                <label key={value} className="flex items-center gap-1 rounded-lg border border-(--color-border) pr-3">
                  <input type="radio" className={RADIO_CLASS} checked={source === value} onChange={() => setSource(value)} />
                  {label}
                </label>
              ))}
            </fieldset>
            {source === "collection" && (
              <label className="flex flex-col gap-1 text-sm font-semibold">{t("quizzes.collection")}
                <select value={collectionId} onChange={(event) => setCollectionId(event.target.value)} className={FIELD_CLASS}>
                  <option value="">{t("quizzes.chooseCollection")}</option>
                  {collections.map((group) => (
                    <option key={group.id} value={group.id}>{group.name}</option>
                  ))}
                </select>
              </label>
            )}
            {source === "pool" && (
              <div className="max-h-[50vh] space-y-2 overflow-y-auto">
                {QUIZ_POOL.map((book) => {
                  const checked = poolIds.includes(book.id);
                  return (
                    <button
                      key={book.id}
                      type="button"
                      aria-pressed={checked}
                      onClick={() => setPoolIds((value) => (checked ? value.filter((entry) => entry !== book.id) : [...value, book.id]))}
                      className={`flex min-h-12 w-full items-center justify-between rounded-lg border px-3 py-2 text-left ${checked ? "border-(--color-accent) bg-(--color-accent-soft)" : "border-(--color-border) bg-(--color-surface)"}`}
                    >
                      <span className="truncate">{book.title} <span className="text-(--color-text-dim)">· {book.author}</span></span>
                      <span aria-hidden="true">{checked ? "✓" : "+"}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {source === "shelf" && (
              <p className="text-sm text-(--color-text-dim)">
                {isLoading ? t("quizzes.loadingBooks") : isError ? <button onClick={() => void refetch()} className="min-h-11 text-left text-(--color-accent)">{t("quizzes.loadLibraryFailed")}</button> : t("quizzes.booksOnShelf", { count: shelfRawBooks.length })}
              </p>
            )}
            <p className="text-sm text-(--color-text-dim)">{t("quizzes.booksSelected", { count: books.length })}</p>
          </>
        )}
        {step === 1 && (
          <>
            <label className="flex flex-col gap-1 text-sm font-semibold">{t("quizzes.questions")}
              {/* Only lengths the selected pool can actually fill — with 4–9
                  books the old fixed 5/10/15/20 list left nothing selectable. */}
              <select value={effectiveQuestionCount} onChange={(event) => setQuestionCount(Number(event.target.value))} className={FIELD_CLASS}>
                {lengthOptions.map((count) => (
                  <option key={count} value={count}>{t("quizzes.questionCount", { count })}</option>
                ))}
              </select>
            </label>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-semibold">{t("quizzes.questionTypes")}</legend>
              {QUIZ_QUESTION_TYPES.map((type) => {
                const offered = availableTypes.includes(type);
                const checked = offered && effectiveTypes.includes(type);
                return (
                  <label key={type} className={`flex items-center gap-1 rounded-lg border pr-3 ${offered ? "border-(--color-border)" : "border-(--color-border) opacity-50"}`}>
                    <input
                      type="checkbox"
                      className={CHECKBOX_CLASS}
                      disabled={!offered}
                      checked={checked}
                      onChange={() => setAllowedTypes((value) => (value.includes(type) ? value.filter((entry) => entry !== type) : [...value, type]))}
                    />
                    {t(QUIZ_TYPE_LABEL_KEYS[type])}
                    {!offered && <span className="ml-auto text-xs text-(--color-text-dim)">{t("quizzes.noBookHasData")}</span>}
                  </label>
                );
              })}
            </fieldset>
            {charactersFailed && <p className="text-sm text-(--color-text-dim)">{t("quizzes.charactersUnchecked")}</p>}
          </>
        )}
        <div className="flex justify-end gap-3 pt-2">
          {step > 0 && <button type="button" onClick={() => setStep((value) => value - 1)} className={BUTTON_SECONDARY}>{t("tierlists.back")}</button>}
          {step < 1 ? (
            <button
              type="button"
              disabled={books.length < BOOK_COUNT || (source === "collection" && !collection)}
              onClick={() => setStep(1)}
              className={BUTTON_PRIMARY}
            >
              {t("tierlists.next")}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy || effectiveTypes.length === 0 || questionCount > books.length}
              onClick={() => void submit()}
              className={BUTTON_PRIMARY}
            >
              {busy ? t("quizzes.creating") : t("quizzes.createQuiz")}
            </button>
          )}
        </div>
      </div>
    </Page>
  );
}
