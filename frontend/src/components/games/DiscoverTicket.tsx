import { Link } from "react-router-dom";
import type { DiscoverItem } from "@scripta/shared/community";
import { TIER_LADDER, contentTarget } from "@scripta/shared/community";
import { contentTicket } from "@scripta/shared";
import { AuthorAvatar } from "../CommunityAuthorAvatar";
import { ReaderGlyph } from "../ReaderGlyph";
import { SupporterGlyph } from "../SupporterGlyph";
import { GameTicket } from "./GameTicket";
import { useLocale } from "../../i18n";

export function DiscoverTicket({ item }: { item: DiscoverItem }) {
  const locale = useLocale();
  const { content, author } = item;
  return (
    <li className="flex">
      <GameTicket
        kind={content.kind}
        name={content.name}
        to={contentTarget(content)}
        ticket={contentTicket(content, locale)}
        covers={content.covers}
        ladder={content.kind === "tierlist" ? TIER_LADDER : undefined}
        preview={content.kind === "quiz" ? content.preview : undefined}
        meta={
          <span className="flex min-w-0 items-center gap-2">
            <AuthorAvatar author={author} size={24} />
            {author.unavailable ? (
              <span className="min-w-0 truncate font-semibold">{author.username}</span>
            ) : (
              <Link to={`/community/u/${author.username}`} className="relative z-10 -my-3 block min-w-0 truncate leading-11 font-semibold hover:text-(--color-accent)">
                {author.username}
              </Link>
            )}
            <ReaderGlyph identity={author.readerGlyph} />
            {author.supporter ? <SupporterGlyph /> : null}
          </span>
        }
      />
    </li>
  );
}
