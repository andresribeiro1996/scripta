import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { readerCardInputOf } from "@scripta/shared";
import { contentDetail, followFailureMessage, contentKindLabel, contentTarget, type CommunityAuthor } from "@scripta/shared/community";
import { blockUser, followUser, unfollowUser } from "../api/community";
import type { GalleryImage } from "../api/gallery";
import { useAuth } from "../auth/AuthContext";
import { AuthorAvatar } from "../components/CommunityAuthorAvatar";
import { useConfirm } from "../components/ConfirmDialog";
import { EmptyState } from "../components/EmptyState";
import { Page } from "../components/page/Page";
import { BUTTON_PRIMARY, BUTTON_SECONDARY } from "../components/page/buttonClasses";
import { LIST_PANEL, LIST_ROW_LINK, SECTION_HEADING } from "../components/page/surfaceClasses";
import { CommunityIcon } from "../components/NavIcons";
import { MuralCanvas } from "../components/murals/MuralCanvas";
import { OwnShelfView } from "../components/OwnShelfView";
import { ProfileActivity } from "../components/ProfileActivity";
import { ProfileLibraryPanel } from "../components/ProfileLibraryPanel";
import { ProfileCardHero } from "../components/readerCard/ProfileCardHero";
import { ReaderGlyph } from "../components/ReaderGlyph";
import { ReportButton } from "../components/ReportSheet";
import { SupporterChip } from "../components/SupporterChip";
import { SupporterGlyph } from "../components/SupporterGlyph";
import { SkeletonCardGrid } from "../components/Skeleton";
import { SwipeTabs } from "../components/SwipeTabs";
import { invalidateAfterFollow, useCommunityActivity, useCommunityLibrary, useCommunityProfile } from "../hooks/useCommunity";
import { backTo } from "../lib/areas";
import { ensureBookBlockHeights, withoutUnfilledImages, profileOnlyMural, type Mural } from "../lib/murals";
import { useResolvedTheme } from "../lib/theme";
import { buildReconstructedBooks } from "../lib/sharedMural";
import { useLocale, useT } from "../i18n";

export function CommunityProfilePage() {
  const locale = useLocale();
  const t = useT();
  const { username } = useParams<{ username: string }>();
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const viewerTheme = useResolvedTheme();
  const isOwnHandle = Boolean(username) && session?.user.username === username;
  const otherUsername = isOwnHandle ? "" : username ?? "";
  const { view, isLoading, isNotFound, error: loadError, refetch } = useCommunityProfile(otherUsername);
  const activity = useCommunityActivity(otherUsername);
  const library = useCommunityLibrary(otherUsername, Boolean(view));
  const cardInput = useMemo(() => (view && !view.private && view.readerCard ? readerCardInputOf([], [], view.profile.user.username, locale, view.readerCard) : null), [view, locale]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<ProfileTab>("mural");

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: ["community", "profile", username] });
      await invalidateAfterFollow(queryClient);
    } catch (error) {
      setError(followFailureMessage(error, t("library.shelfActionFailed")));
    } finally {
      setBusy(false);
    }
  }

  if (isOwnHandle) {
    return <OwnShelfView username={username ?? ""} />;
  }

  if (!session || isLoading) {
    return (
      <Page title={`@${username ?? ""}`} back={backTo("profile")}>
        <SkeletonCardGrid count={2} label={t("community.loadingProfile")} tileClassName="min-h-[120px]" />
      </Page>
    );
  }

  if (!view && loadError && !isNotFound) {
    return (
      <Page title={`@${username ?? ""}`} back={backTo("profile")}>
        <EmptyState
          title={t("community.profileLoadFailed")}
          action={
            <button onClick={() => void refetch()} className={BUTTON_SECONDARY}>
              {t("library.retry")}
            </button>
          }
        />
      </Page>
    );
  }

  if (isNotFound || !view) {
    return (
      <Page title={`@${username ?? ""}`} back={backTo("profile")}>
        <PrivateProfileState />
      </Page>
    );
  }

  if (view.private) {
    return (
      <Page title={null} back={backTo("profile")}>
        <ProfileHeader
          user={view.profile.user}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <ReportButton targetType="profile" targetKey={view.profile.user.username} />
              <BlockButton username={view.profile.user.username} disabled={busy} onError={setError} />
            </div>
          }
        />
        <div className="mt-8">
          {error && <p className="mb-4 text-sm text-(--color-danger)">{error}</p>}
          <PrivateProfileState />
        </div>
      </Page>
    );
  }

  const muralData = view.mural;
  const books = muralData ? buildReconstructedBooks(muralData.library.books, muralData.library.currentlyReading, muralData.library.highlights) : [];
  const images: GalleryImage[] = muralData
    ? Object.entries(muralData.imageUrls)
        .filter((entry): entry is [string, string] => entry[1] !== null)
        .map(([id, url]) => ({ id, url, filename: "", mimeType: "", width: 0, height: 0, byteSize: 0, createdAt: "" }))
    : [];
  const mural: Mural | null = muralData
    ? {
        id: muralData.mural.id,
        name: muralData.mural.name,
        theme: muralData.mural.theme,
        blocks: withoutUnfilledImages(ensureBookBlockHeights(muralData.mural.blocks)),
        createdAt: "",
        updatedAt: "",
        coverImageUrl: muralData.mural.coverImageUrl ?? undefined,
        shareToken: null,
        shareUrl: null,
        folderId: null
      }
    : null;
  const publishedRows = [
    ...view.published.tierlists.map((item) => ({ kind: contentKindLabel(item, locale), name: item.name, detail: contentDetail(item, locale), target: contentTarget(item) })),
    ...view.published.tournaments.map((item) => ({ kind: contentKindLabel(item, locale), name: item.name, detail: contentDetail(item, locale), target: contentTarget(item) })),
    ...view.published.quizzes.map((item) => ({ kind: contentKindLabel(item, locale), name: item.name, detail: contentDetail(item, locale), target: contentTarget(item) }))
  ];

  const user = view.profile.user;
  const header = (
    <ProfileHeader
      user={user}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <ReportButton targetType="profile" targetKey={user.username} />
          <BlockButton username={user.username} disabled={busy} onError={setError} />
          <FollowControls
            busy={busy}
            following={view.profile.viewerFollows === true}
            onToggle={(next) =>
              run(async () => {
                if (next === "unfollow") await unfollowUser(user.userId);
                else await followUser(user.userId);
              })
            }
          />
        </div>
      }
    />
  );

  return (
    <Page title={null} back={backTo("profile")}>
      {cardInput ? <ProfileCardHero input={cardInput}>{header}</ProfileCardHero> : header}
      <div className="mt-6">
        {error && <p className="mb-4 text-sm text-(--color-danger)">{error}</p>}
        <SwipeTabs tabs={PROFILE_TABS.map((entry) => ({ value: entry.value, label: t(entry.label) }))} value={tab} onChange={setTab} label={t("community.profileSections")}>
          {(panel) => {
            if (panel === "activity") return <ProfileActivity activity={activity} />;
            if (panel === "library") return <ProfileLibraryPanel library={library.library} isLoading={library.isLoading} error={library.error} onRetry={() => void library.refetch()} />;
            return (
              <>
                <div className="mb-8">
                  {mural && mural.blocks.length > 0 && muralData ? (
                    <MuralCanvas
                      mural={mural}
                      editMode={false}
                      books={books}
                      images={images}
                      profile={user}
                      floating
                      shelfThemeOverride={muralData.library.shelfTheme}
                      statsOverride={muralData.library.stats}
                      tierlistData={(tierlistId) => muralData.tierlists[tierlistId]}
                    />
                  ) : (
                    <MuralCanvas mural={profileOnlyMural(viewerTheme)} editMode={false} books={[]} images={[]} profile={user} hideProfileName floating />
                  )}
                </div>
                <h2 className={`${SECTION_HEADING} mb-3`}>{t("community.published")}</h2>
                {publishedRows.length === 0 ? (
                  <EmptyState title={t("community.nothingPublished")} body={t("community.nothingPublishedProfileBody")} />
                ) : (
                  <div className={LIST_PANEL}>
                    {publishedRows.map((row) => (
                      <Link key={`${row.kind}:${row.target}`} to={row.target} className={LIST_ROW_LINK}>
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-semibold text-(--color-accent)">{row.kind}</span>
                          <span className="block truncate font-semibold">{row.name}</span>
                          <span className="block text-sm text-(--color-text-dim)">{row.detail}</span>
                        </span>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-(--color-text-dim)" aria-hidden>
                          <path d="m9 18 6-6-6-6" />
                        </svg>
                      </Link>
                    ))}
                  </div>
                )}
              </>
            );
          }}
        </SwipeTabs>
      </div>
    </Page>
  );
}

const PROFILE_TABS = [
  { value: "mural", label: "library.shelfTabMural" },
  { value: "activity", label: "library.shelfTabActivity" },
  { value: "library", label: "library.shelfTabLibrary" }
] as const;

type ProfileTab = (typeof PROFILE_TABS)[number]["value"];

function ProfileHeader({ user, action }: { user: CommunityAuthor; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-5">
      <AuthorAvatar author={user} size={72} />
      <div className="min-w-0 flex-1 basis-48">
        <h1 className="font-display break-words text-3xl font-bold lg:text-[2.5rem] lg:leading-[3rem]">
          <span className="flex items-center gap-1.5">
            <span className="min-w-0 break-words">@{user.username}</span>
            <ReaderGlyph identity={user.readerGlyph} />
            {user.supporter ? <SupporterGlyph size={20} /> : null}
          </span>
        </h1>
        {user.supporter ? <div className="mt-2"><SupporterChip to="/dashboard/support" /></div> : null}
      </div>
      {action}
    </div>
  );
}

function PrivateProfileState() {
  const t = useT();
  return <EmptyState icon={CommunityIcon} title={t("community.profilePrivate")} body={t("community.profilePrivateBody")} />;
}

function BlockButton({ username, disabled, onError }: { username: string; disabled: boolean; onError: (message: string) => void }) {
  const t = useT();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const [pending, setPending] = useState(false);

  async function ask() {
    if (!(await confirm({ title: t("community.blockTitle", { username }), body: t("community.blockBody"), confirmLabel: t("community.block") }))) return;
    setPending(true);
    try {
      await blockUser(username);
    } catch {
      onError(t("community.blockFailed"));
      setPending(false);
      return;
    }
    navigate("/community/people", { replace: true });
    await Promise.all([queryClient.invalidateQueries({ queryKey: ["community"] }), queryClient.invalidateQueries({ queryKey: ["topShelf"] })]);
  }

  return (
    <button type="button" disabled={disabled || pending} onClick={() => void ask()} className={BUTTON_SECONDARY}>
      {t("community.block")}
    </button>
  );
}

function FollowControls({
  busy,
  following,
  onToggle
}: {
  busy: boolean;
  following: boolean;
  onToggle: (next: "follow" | "unfollow") => void;
}) {
  const t = useT();
  return (
    <button
      onClick={() => onToggle(following ? "unfollow" : "follow")}
      disabled={busy}
      className={following ? BUTTON_SECONDARY : BUTTON_PRIMARY}
    >
      {busy ? "…" : following ? t("book.following") : t("book.follow")}
    </button>
  );
}
