// /shared/murals/:token — the page a link recipient actually lands on
// (see App.tsx: OUTSIDE every RequireAuth/RequireUsername wrapper, no
// session involved at all). Fetches the mural owner's public, redacted
// snapshot (api/sharedMurals.ts, GET /murals/shared/:token) and renders it
// through the SAME MuralCanvas/BlockRenderer the authenticated editor uses
// (components/murals/MuralCanvas.tsx) with editMode={false} — a live view
// of whatever the owner's mural currently holds, not a static snapshot (no
// caching either side: the backend route sends Cache-Control: no-store,
// and this page's own useQuery just refetches on remount/reload).
//
// The one real trick here: MuralCanvas and lib/murals.ts's pure resolvers
// (resolveShelfBooks/resolveQuote/etc.) only know how to read PRIVATE-shaped
// book objects (Title/Attribution/ISBN/ImageId/_coverUrl/ReadStatus/
// highlights — see lib/merge.ts's bookKey()), because that's the only shape
// the authenticated editor ever hands them. The public API instead returns
// already-redacted PublicBookData (title/author/isbn/imageId/coverUrl/
// readStatus — backend/src/modules/library/publicResolver.ts). lib/
// sharedMural.ts's toPrivateBook reconstructs the private shape from those
// exact fields so every existing resolver keeps working completely
// unchanged — get this field mapping wrong and a block would silently fail
// to resolve its book instead of throwing, so it's worth getting exactly
// right.
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { fetchSharedMural } from "../api/sharedMurals";
import { useAuth } from "../auth/AuthContext";
import type { GalleryImage } from "../api/gallery";
import { Page } from "../components/page/Page";
import { ReportButton } from "../components/ReportSheet";
import { MuralCanvas } from "../components/murals/MuralCanvas";
import { FullscreenIcon, toolbarIconClass } from "../components/Toolbar";
import { useMuralFullscreen } from "../hooks/useMuralFullscreen";
import { ensureBookBlockHeights, withoutUnfilledImages, muralThemeId, type Mural } from "../lib/murals";
import { buildReconstructedBooks } from "../lib/sharedMural";
import { muralThemeStyle, useAppScheme } from "../lib/theme";
import { useT } from "../i18n";

function InfoScreen({ message }: { message: string }) {
  const t = useT();
  return (
    <Page title={t("murals.sharedTitle")}>
      <p className="text-sm text-(--color-text-dim)">{message}</p>
    </Page>
  );
}

export function SharedMuralPage() {
  const { token } = useParams<{ token: string }>();
  const t = useT();
  const { session } = useAuth();
  const scheme = useAppScheme();
  const { ref: fullscreenRef, fullscreen, enterFullscreen, exitFullscreen } = useMuralFullscreen();

  const { data, isLoading, isError } = useQuery({
    queryKey: ["sharedMural", token],
    queryFn: () => fetchSharedMural(token!),
    enabled: Boolean(token),
    // A 404 (unshared/never-shared token) is expected steady-state here,
    // not a transient failure worth retrying — retrying would just delay
    // the "no longer active" message for no benefit.
    retry: false
  });

  const books = useMemo(() => (data ? buildReconstructedBooks(data.books, data.currentlyReading, data.highlights) : []), [data]);

  const images = useMemo<GalleryImage[]>(() => {
    if (!data) return [];
    return Object.entries(data.imageUrls)
      .filter((entry): entry is [string, string] => entry[1] !== null)
      .map(([id, url]) => ({ id, url, filename: "", mimeType: "", width: 0, height: 0, byteSize: 0, createdAt: "" }));
  }, [data]);

  if (!token || isError) {
    return <InfoScreen message={t("murals.sharedInvalid")} />;
  }
  if (isLoading || !data) {
    return <InfoScreen message={t("library.loadingEllipsis")} />;
  }

  // A minimal, view-only stand-in for the private Mural shape MuralCanvas
  // expects — every field it doesn't itself read (createdAt/updatedAt/
  // shareToken/shareUrl) is filled with an inert placeholder; MuralCanvas
  // only ever reads `mural.blocks` off this object.
  const mural: Mural = {
    id: data.mural.id,
    name: data.mural.name,
    theme: muralThemeId(data.mural.theme),
    blocks: withoutUnfilledImages(ensureBookBlockHeights(data.mural.blocks)),
    createdAt: "",
    updatedAt: "",
    coverImageUrl: data.mural.coverImageUrl ?? undefined,
    shareToken: null,
    shareUrl: null,
    folderId: null
  };

  return (
    <Page
      title={mural.name}
      subtitle={data.profile ? t("murals.sharedBy", { username: data.profile.username }) : undefined}
      actions={
        <>
          {data.profile && data.profile.username === session?.user.username ? null : <ReportButton targetType="mural" targetKey={token} />}
          {mural.blocks.length > 0 && (
            <button onClick={() => void enterFullscreen()} aria-label={t("murals.viewFullscreen")} title={t("murals.viewFullscreen")} className={toolbarIconClass()}>
              <FullscreenIcon />
            </button>
          )}
        </>
      }
    >
      {mural.blocks.length === 0 ? (
        <p className="text-sm text-(--color-text-dim)">{t("murals.sharedEmpty")}</p>
      ) : (
        <div
          ref={fullscreenRef}
          style={fullscreen ? muralThemeStyle(mural.theme, scheme) : undefined}
          className={fullscreen ? "fixed inset-0 z-50 overflow-y-auto [--app-top:0px] bg-(--color-bg) px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]" : "mx-auto max-w-6xl"}
        >
          {fullscreen && (
            <div className="sticky top-(--app-top) z-40 -mx-4 -mt-4 mb-3 flex items-center justify-between bg-(--color-bg)/95 px-4 py-3 backdrop-blur">
              <p className="truncate font-semibold">{mural.name}</p>
              <button onClick={() => void exitFullscreen()} aria-label={t("murals.exitFullscreen")} className={toolbarIconClass()}>
                <FullscreenIcon exit />
              </button>
            </div>
          )}
          <MuralCanvas
            mural={mural}
            editMode={false}
            books={books}
            images={images}
            profile={data.profile}
            shelfThemeOverride={data.shelfTheme}
            statsOverride={data.stats}
            tierlistData={(tierlistId) => data.tierlists[tierlistId]}
          />
        </div>
      )}
    </Page>
  );
}
