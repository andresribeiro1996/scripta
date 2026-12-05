// "Add a book" — search Open Library by ISBN / title / author (or scan
// the ISBN barcode off the back cover with the camera), pick a result to
// autofill the form, adjust anything by hand, save. The modal only builds
// the book record (lib/bookSearch.ts's buildManualBook); LibraryPage's
// mergeAndSave runs it through the exact same merge/order/save pipeline
// as a file import, so adding a book you already have updates it instead
// of duplicating it, and the cover resolves on render through the normal
// /covers/resolve chain (ISBN first, then title+author) with no extra
// work here.
//
// The barcode scanner (@zxing/browser) is dynamically imported inside
// the scan effect so its ~300KB stays out of the main bundle for the
// 99% of sessions that never open a camera.

import { useEffect, useMemo, useRef, useState } from "react";
import type { IScannerControls } from "@zxing/browser";
import { seriesLabel, statusLabel } from "@scripta/shared";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, FIELD_CLASS } from "./page/buttonClasses";
import { CoverImage } from "./BookCard";
import { Sheet } from "./Sheet";
import { SearchField } from "./Toolbar";
import { normalizeIsbn } from "../lib/covers";
import { bookSearchApi, buildManualBook, searchInsideOutside, searchResultByline, type BookSearchResult } from "../lib/bookSearch";
import { useLocale, useT } from "../i18n";

const STATUS_VALUES = [2, 1, 0];

function ResultSummary({ result }: { result: BookSearchResult }) {
  const locale = useLocale();
  const authorLine = result.authors.join(", ");
  const book = useMemo(() => ({ Title: result.title, Attribution: authorLine, ISBN: result.isbn }), [result.title, authorLine, result.isbn]);
  return (
    <>
      {result.coverUrl ? (
        <img src={result.coverUrl} alt="" loading="lazy" className="h-16 w-11 shrink-0 rounded object-cover" />
      ) : result.isbn ? (
        <div className="relative h-16 w-11 shrink-0 overflow-hidden rounded border border-(--color-border)">
          <CoverImage book={book} />
        </div>
      ) : (
        <div className="h-16 w-11 shrink-0 rounded border border-(--color-border)" />
      )}
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold">{result.title}</span>
        {result.series && <span className="block truncate text-xs text-(--color-text-dim)">{seriesLabel(result.series, locale)}</span>}
        <span className="block truncate text-xs text-(--color-text-dim)">{searchResultByline(result)}</span>
      </span>
    </>
  );
}

export function AddBookModal({
  onAdd,
  onClose
}: {
  /** Persists the built record; rejects on failure so the modal can show
   *  it and stay open. */
  onAdd: (book: Record<string, unknown>) => Promise<void>;
  onClose: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<BookSearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [outsidePending, setOutsidePending] = useState(false);
  const [outsideFailed, setOutsideFailed] = useState(false);
  const searchRunRef = useRef(0);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const detectedRef = useRef(false);

  const [picked, setPicked] = useState<BookSearchResult | null>(null);
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [isbn, setIsbn] = useState("");
  const [publisher, setPublisher] = useState("");
  const [genres, setGenres] = useState<BookSearchResult["genres"]>([]);
  const [readStatus, setReadStatus] = useState(1);
  const [rating, setRating] = useState<number | null>(null);
  const [dateRead, setDateRead] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  function selectResult(result: BookSearchResult) {
    setTitle(result.title);
    setAuthor(result.authors.join(", "));
    setIsbn(result.isbn ?? "");
    setPublisher(result.publisher ?? "");
    setGenres(result.genres);
    setPicked(result);
    searchRunRef.current++;
    setSearching(false);
    setOutsidePending(false);
    setOutsideFailed(false);
  }

  async function runSearch(raw: string) {
    const q = raw.trim();
    if (!q) return;
    const run = ++searchRunRef.current;
    setSearching(true);
    setSearchError(null);
    setPicked(null);
    setResults(null);
    setOutsidePending(false);
    setOutsideFailed(false);
    try {
      await searchInsideOutside(q, bookSearchApi, (state) => {
        if (run !== searchRunRef.current) return;
        setSearching(false);
        setResults(state.results);
        setOutsidePending(state.outsidePending);
        setOutsideFailed(state.outsideFailed);
        // The common case for an ISBN lookup (typed or scanned): exactly
        // one edition — skip the tap and go straight to the filled form.
        if (!state.outsidePending && !state.outsideFailed && state.results.length === 1) selectResult(state.results[0]);
      });
    } catch (err) {
      if (run !== searchRunRef.current) return;
      setSearching(false);
      setSearchError(err instanceof Error ? err.message : t("addBook.searchFailed"));
    }
  }

  // Live camera decode while `scanning` is on. ZXing's continuous
  // callback fires many times a second (including with "no code found"
  // errors, which are routine and ignored); the first plausible ISBN
  // digits win, everything after is a no-op via detectedRef. Cleanup
  // stops the stream even mid-startup (cancelled) so closing the modal
  // can never leave a camera light on.
  useEffect(() => {
    if (!scanning) return;
    detectedRef.current = false;
    let controls: IScannerControls | null = null;
    let cancelled = false;
    void (async () => {
      const { BrowserMultiFormatReader } = await import("@zxing/browser");
      const reader = new BrowserMultiFormatReader();
      try {
        controls = await reader.decodeFromVideoDevice(undefined, videoRef.current ?? undefined, (result, err, ctl) => {
          if (result) {
            const text = result.getText().trim();
            // EAN-13 book barcodes are 978/979-prefixed; also accept bare
            // 10-digit scans from older/odd editions. Anything else
            // (product codes etc.) is ignored and scanning continues.
            if (!detectedRef.current && /^(?:\d{10}|\d{13})$/.test(text)) {
              detectedRef.current = true;
              ctl.stop();
              setScanning(false);
              setQuery(text);
              void runSearch(text);
            }
          } else if (err && err.name !== "NotFoundException" && !detectedRef.current) {
            setScanError(err.message || t("addBook.cameraStreamFailed"));
          }
        });
        if (cancelled) controls.stop();
      } catch (err) {
        if (!cancelled) {
          // Almost always a denied permission or no camera on this
          // device — typing the ISBN by hand is right there.
          setScanError(
            err instanceof Error && /permission|notallowed|notfound/i.test(err.name + err.message)
              ? t("addBook.cameraNoAccess")
              : t("addBook.cameraNoStart")
          );
          setScanning(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      controls?.stop();
    };
    // runSearch only touches setters; it's stable enough for this effect
    // (re-running it would just restart the camera).
    // oxlint-disable-next-line exhaustive-deps
  }, [scanning]);

  async function handleSave() {
    if (!title.trim() || !author.trim()) return;
    setSaving(true);
    setSaveError(null);
    try {
      await onAdd(
        buildManualBook(
          {
            title: title.trim(),
            author: author.trim(),
            isbn: normalizeIsbn(isbn),
            publisher: publisher.trim() || null,
            readStatus,
            rating,
            dateRead: dateRead || null,
            genres
          },
          crypto.randomUUID()
        )
      );
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : t("addBook.addFailed"));
      setSaving(false);
    }
  }

  const missingTitle = title.trim() === "";
  const missingAuthor = author.trim() === "";
  const missing =
    missingTitle && missingAuthor
      ? t("addBook.missingTitleAndAuthor")
      : missingTitle
        ? t("addBook.missingTitle")
        : missingAuthor
          ? t("addBook.missingAuthor")
          : null;

  return (
    <Sheet
      title={t("addBook.title")}
      onClose={onClose}
      footer={
        <>
          {saveError ? (
            <p role="alert" className="mr-auto min-w-0 self-center text-xs text-(--color-danger)">
              {saveError}
            </p>
          ) : (
            missing && (
              <p id="add-book-missing" className="mr-auto min-w-0 self-center text-xs text-(--color-text-dim)">
                {missing}
              </p>
            )
          )}
          <button onClick={onClose} className={BUTTON_SECONDARY}>
            {t("shell.cancel")}
          </button>
          <button
            onClick={() => void handleSave()}
            disabled={saving || missing !== null}
            aria-describedby={missing ? "add-book-missing" : undefined}
            className={BUTTON_PRIMARY}
          >
            {saving ? t("addBook.adding") : t("addBook.addBook")}
          </button>
        </>
      }
    >
      <div className="px-2 pb-2">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(query);
          }}
          className="flex gap-2"
        >
          <SearchField fill className="flex-1" value={query} onChange={setQuery} placeholder={t("addBook.searchPlaceholder")} label={t("addBook.searchLabel")} />
          <button type="submit" disabled={searching || query.trim() === ""} className={`${BUTTON_SECONDARY} shrink-0`}>
            {searching ? t("addBook.searching") : t("library.search")}
          </button>
        </form>
        <button
          onClick={() => {
            // getUserMedia simply doesn't exist outside a secure context
            // (plain http:// over the LAN, e.g. dev:mobile without the
            // cert — see scripts/test-on-phone.mjs --https). Catching it
            // here, before the black video box ever mounts, with the
            // actual reason beats zxing's opaque TypeError and the
            // generic "couldn't start" guess below.
            if (!navigator.mediaDevices?.getUserMedia) {
              setScanError(t("addBook.cameraNeedsHttps"));
              return;
            }
            setScanError(null);
            setScanning((prev) => !prev);
          }}
          className="mt-1 inline-flex min-h-11 items-center text-xs text-(--color-text-dim) underline transition-colors hover:text-(--color-text)"
        >
          {scanning ? t("addBook.stopScanning") : t("addBook.scanBarcode")}
        </button>
        {searchError && <p className="mt-2 text-xs text-(--color-danger)">{searchError}</p>}
        {scanError && <p className="mt-2 text-xs text-(--color-danger)">{scanError}</p>}

        {scanning && (
          <div className="mt-3">
            <video ref={videoRef} className="aspect-video w-full rounded-lg bg-black" playsInline muted />
            <p className="mt-1.5 text-xs text-(--color-text-dim)">{t("addBook.pointAtBarcode")}</p>
          </div>
        )}

        {picked && (
          <div className="mt-3 flex items-center gap-3 rounded-lg border border-(--color-border) p-2.5">
            <ResultSummary result={picked} />
            <button type="button" onClick={() => setPicked(null)} className={`${BUTTON_SECONDARY} ml-auto shrink-0`}>
              {t("addBook.change")}
            </button>
          </div>
        )}

        {results !== null && !scanning && !picked && (
          <div className="mt-3 max-h-64 overflow-y-auto overscroll-contain rounded-lg border border-(--color-border)">
            {results.length === 0 && !outsidePending && (
              <p className="p-3 text-xs text-(--color-text-dim)">{t("addBook.noMatches")}</p>
            )}
            {results.map((r, i) => (
              <button
                key={i}
                onClick={() => selectResult(r)}
                className="flex w-full items-center gap-3 border-b border-(--color-border) p-2.5 text-left last:border-b-0 hover:bg-(--color-surface-hover)"
              >
                <ResultSummary result={r} />
              </button>
            ))}
            {outsidePending && <p className="p-3 text-xs text-(--color-text-dim)">{t("addBook.searchingOpenLibrary")}</p>}
            {outsideFailed && <p className="p-3 text-xs text-(--color-text-dim)">{t("addBook.openLibraryUnreachable")}</p>}
          </div>
        )}

        <div className="mt-4 space-y-3 border-t border-(--color-border) pt-4">
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">{t("addBook.fieldTitle")}</span>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className={`${FIELD_CLASS} w-full`}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">{t("addBook.fieldAuthor")}</span>
            <input
              required
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              className={`${FIELD_CLASS} w-full`}
            />
          </label>
          <div className="flex gap-3">
            <label className="min-w-0 flex-1">
              <span className="mb-1 block text-sm font-semibold">{t("addBook.fieldIsbn")}</span>
              <input
                value={isbn}
                onChange={(e) => setIsbn(e.target.value)}
                inputMode="numeric"
                className={`${FIELD_CLASS} w-full`}
              />
            </label>
            <label className="w-32">
              <span className="mb-1 block text-sm font-semibold">{t("addBook.fieldRating")}</span>
              <select
                value={rating ?? ""}
                onChange={(e) => setRating(e.target.value === "" ? null : Number(e.target.value))}
                className={`${FIELD_CLASS} w-full`}
              >
                <option value="">—</option>
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex gap-3">
            <label className="w-32">
              <span className="mb-1 block text-sm font-semibold">{t("library.status")}</span>
              <select
                value={readStatus}
                onChange={(e) => setReadStatus(Number(e.target.value))}
                className={`${FIELD_CLASS} w-full`}
              >
                {STATUS_VALUES.map((value) => (
                  <option key={value} value={value}>
                    {statusLabel(value, locale)}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0 flex-1">
              <span className="mb-1 block text-sm font-semibold">{t("addBook.fieldDateRead")}</span>
              <input
                type="date"
                value={dateRead}
                onChange={(e) => setDateRead(e.target.value)}
                disabled={readStatus !== 2}
                className={`${FIELD_CLASS} w-full`}
              />
            </label>
          </div>
        </div>
      </div>
    </Sheet>
  );
}
