import { useMemo } from "react";
import { Link } from "react-router-dom";
import { suggestionCardInput, suggestionReason, type SuggestedReader } from "@scripta/shared/community";
import { sharedT } from "@scripta/shared/i18n";
import { AuthorAvatar } from "./CommunityAuthorAvatar";
import { ReaderGlyph } from "./ReaderGlyph";
import { SupporterGlyph } from "./SupporterGlyph";
import { ReaderCardImage } from "./readerCard/ReaderCardImage";
import { BUTTON_SECONDARY } from "./page/buttonClasses";
import { PANEL } from "./page/surfaceClasses";
import { useLocale, useT } from "../i18n";

export function SuggestionCard({ person, busy, onToggleFollow }: { person: SuggestedReader; busy: boolean; onToggleFollow: () => void }) {
  const locale = useLocale();
  const t = useT();
  const { username } = person.user;
  const input = useMemo(() => suggestionCardInput(person, locale), [person, locale]);
  const covers = person.sharedBooks.slice(0, 3);
  const label = person.viewerFollows ? t("book.following") : t("book.follow");
  return (
    <div className={`${PANEL} flex flex-col overflow-hidden`}>
      <Link
        to={`/community/u/${username}`}
        tabIndex={-1}
        aria-hidden="true"
        className="flex h-39 items-end justify-center gap-4 border-b-[3px] border-(--color-border) bg-(--color-surface-hover) px-3"
      >
        {input ? <ReaderCardImage input={input} className="w-22 shrink-0 [&_svg]:rounded-[3px]" /> : null}
        {covers.length > 0 ? (
          <span className="flex items-end">
            {covers.map((book, index) => {
              const className = `h-18 w-12 shrink-0 rounded-[3px] ring-2 ring-(--color-surface) ${index > 0 ? "-ml-3" : ""}`;
              return book.coverUrl ? (
                <img key={`${index}:${book.coverUrl}`} data-shelf-cover src={book.coverUrl} alt="" loading="lazy" className={`${className} object-cover`} />
              ) : (
                <span key={`${index}:${book.coverUrl}`} data-shelf-cover className={`${className} bg-(--color-border)`} />
              );
            })}
          </span>
        ) : (
          <span className="self-center text-xs italic text-(--color-text-dim)">{sharedT(locale)("shared.helpers.noBooksInCommon")}</span>
        )}
      </Link>
      <div className="flex items-center gap-3 p-3">
        <Link to={`/community/u/${username}`} className="flex min-h-11 min-w-0 flex-1 items-center gap-2">
          <AuthorAvatar author={person.user} size={40} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1 font-bold">
              <span className="truncate">{username}</span>
              <ReaderGlyph identity={person.user.readerGlyph} />
              {person.user.supporter ? <SupporterGlyph /> : null}
            </span>
            <span className="block truncate text-xs text-(--color-text-dim)">{suggestionReason(person, locale)}</span>
          </span>
        </Link>
        {person.private ? null : (
          <button
            type="button"
            aria-label={t("community.followPerson", { label, username })}
            onClick={onToggleFollow}
            disabled={busy}
            className={`${BUTTON_SECONDARY} shrink-0`}
          >
            {busy ? "…" : label}
          </button>
        )}
      </div>
    </div>
  );
}
