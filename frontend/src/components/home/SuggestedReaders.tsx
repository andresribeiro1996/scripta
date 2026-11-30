import { useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { followFailureMessage } from "@scripta/shared/community";
import { followUser } from "../../api/community";
import { invalidateAfterFollow, useSuggestedPeople } from "../../hooks/useCommunity";
import { SuggestionCard } from "../SuggestionCard";
import { BUTTON_SECONDARY } from "../page/buttonClasses";
import { PANEL, PANEL_HEADER, PANEL_HEADING } from "../page/surfaceClasses";
import { useT } from "../../i18n";

export function SuggestedReaders() {
  const t = useT();
  const { people, error: loadError, refetch } = useSuggestedPeople(true);
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const readers = people.slice(0, 2);
  if (readers.length === 0 && !loadError) return null;

  async function follow(userId: string) {
    setBusyId(userId);
    setError(null);
    try {
      await followUser(userId);
      await invalidateAfterFollow(queryClient);
    } catch (failure) {
      setError(followFailureMessage(failure, t("book.followFailed")));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section aria-labelledby="home-suggested" className={`${PANEL} overflow-hidden`}>
      <div className={PANEL_HEADER}>
        <h2 id="home-suggested" className={PANEL_HEADING}>{t("book.readersYouMightLike")}</h2>
        <Link to="/community/people" className="inline-flex min-h-11 shrink-0 items-center font-semibold text-(--color-accent)">{t("book.seeAll")}</Link>
      </div>
      {readers.length === 0 ? (
        <div role="alert" className="space-y-3 px-4.5 py-3">
          <p>{t("book.suggestionsLoadFailed")}</p>
          <button type="button" className={BUTTON_SECONDARY} onClick={() => void refetch()}>{t("library.retry")}</button>
        </div>
      ) : null}
      <ul className="space-y-3 p-3">
        {readers.map((reader) => (
          <li key={reader.user.userId}>
            <SuggestionCard person={reader} busy={busyId === reader.user.userId} onToggleFollow={() => void follow(reader.user.userId)} />
          </li>
        ))}
      </ul>
      {error ? <p role="alert" className="px-4.5 py-3 text-sm text-(--color-danger)">{error}</p> : null}
    </section>
  );
}
