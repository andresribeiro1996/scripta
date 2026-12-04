import { useEffect, useRef, useState } from "react";
import { captionWithLink } from "@scripta/shared";
import { useQuery } from "@tanstack/react-query";
import { ApiError, fetchTikTokCreatorInfo, postToInstagram, postToSocial, uploadSocialMedia, type SocialMediaUpload, type SocialProvider } from "../api/socials";
import { useSocials } from "../hooks/useSocials";
import { useConfirm } from "./ConfirmDialog";
import { SocialIcon } from "./icons/SocialIcons";
import { BUTTON_DANGER_OUTLINE, BUTTON_PRIMARY, BUTTON_SECONDARY, FIELD_CLASS } from "./page/buttonClasses";
import { ShareLinkRow } from "./ShareLinkRow";
import { Sheet } from "./Sheet";
import { TikTokComposeFields } from "./TikTokComposeFields";
import { useVerifyEmailPrompt } from "../auth/VerifyEmailDialog";
import { getLocale, useT } from "../i18n";

type Platform = Extract<SocialProvider, "x" | "threads" | "instagram" | "tiktok">;

const INSTAGRAM_CAPTION_MAX = 2200;

const PLATFORM_LABELS: Record<Platform, string> = {
  x: "X",
  threads: "Threads",
  instagram: "Instagram",
  tiktok: "TikTok"
};

/** The one dialog every "Share" entry point in the app opens — a mural
 *  card's OptionsMenu, MuralEditorPage's header, and LibraryPage's
 *  page-level Share button (see each page's own wiring). Deliberately
 *  generic over WHAT is being shared (a `title` string plus a share-
 *  token/url pair and a pair of async share/unshare callbacks) rather than
 *  taking a whole mural or library object — same "what am I sharing" split
 *  CoverPickerModal.tsx already draws for covers, since a mural and a
 *  library document share nothing in common except this exact
 *  shareToken/shareUrl shape (lib/murals.ts's Mural, api/library.ts's
 *  LibraryDocument).
 *
 *  Built on Sheet.
 *
 *  Local state carries the shared/not-shared view instead of waiting for
 *  the parent's own re-render — onShare/onUnshare already hand back
 *  everything needed to flip the view immediately, and the parent's own
 *  cache update (useMurals()/useLibrary()) will keep the prop in sync for
 *  any later remount anyway. */
export function ShareModal({
  title,
  shareToken,
  shareUrl,
  defaultCaption,
  socialImageUrl,
  onShare,
  onUnshare,
  onClose
}: {
  title: string;
  shareToken: string | null;
  shareUrl: string | null;
  defaultCaption: string;
  socialImageUrl?: string | null;
  onShare: () => Promise<{ shareToken: string; shareUrl: string }>;
  onUnshare: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useT();
  const promptVerify = useVerifyEmailPrompt();
  const { data: socials } = useSocials();
  const confirm = useConfirm();

  const [current, setCurrent] = useState<{
    shareToken: string;
    shareUrl: string;
  } | null>(shareToken && shareUrl ? { shareToken, shareUrl } : null);
  const [sharing, setSharing] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [unsharing, setUnsharing] = useState(false);
  const [unshareError, setUnshareError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const copiedTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [composing, setComposing] = useState<Platform | null>(null);
  const [composeText, setComposeText] = useState("");
  const [posting, setPosting] = useState(false);
  const [postError, setPostError] = useState<string | null>(null);
  const [postSuccess, setPostSuccess] = useState<{ postUrl?: string } | null>(null);

  const [snapshot, setSnapshot] = useState<{ title: string; url: string } | null>(null);
  const [upload, setUpload] = useState<SocialMediaUpload | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [tiktokBusy, setTiktokBusy] = useState(false);
  const prepareToken = useRef(0);
  const creatorInfo = useQuery({
    queryKey: ["tiktok-creator-info"],
    queryFn: fetchTikTokCreatorInfo,
    enabled: composing === "tiktok",
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  });

  useEffect(() => {
    return () => {
      if (copiedTimeoutRef.current) clearTimeout(copiedTimeoutRef.current);
    };
  }, []);

  async function handleShare() {
    setShareError(null);
    setSharing(true);
    try {
      const result = await onShare();
      setCurrent(result);
    } catch (err) {
      if (promptVerify(err)) return;
      setShareError(err instanceof Error ? err.message : t("addBook.shareCreateFailed"));
    } finally {
      setSharing(false);
    }
  }

  async function handleCopy() {
    if (!current) return;
    setCopyError(null);
    try {
      await navigator.clipboard.writeText(current.shareUrl);
      setCopied(true);
      if (copiedTimeoutRef.current) clearTimeout(copiedTimeoutRef.current);
      copiedTimeoutRef.current = setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      setCopyError(err instanceof Error ? err.message : t("addBook.shareCopyFailed"));
    }
  }

  function handleNativeShare() {
    if (!current) return;
    void navigator.share({ title, url: current.shareUrl });
  }

  function openCompose(platform: Platform) {
    if (!current) return;
    setComposing(platform);
    setComposeText(
      platform === "instagram"
        ? captionWithLink(defaultCaption, current.shareUrl, INSTAGRAM_CAPTION_MAX)
        : platform === "tiktok"
          ? ""
          : `${defaultCaption}\n\n${current.shareUrl}`
    );
    setPostError(null);
    setPostSuccess(null);
    setSnapshot({ title: defaultCaption, url: current.shareUrl });
    setUpload(null);
    prepareToken.current += 1;
    if ((platform === "instagram" || platform === "tiktok") && socialImageUrl) {
      void prepareImage(socialImageUrl, prepareToken.current);
    }
  }

  async function prepareImage(imageUrl: string, token: number) {
    setPreparing(true);
    try {
      let response: Response;
      try {
        response = await fetch(imageUrl, { cache: "no-store", headers: { "Accept-Language": getLocale() } });
      } catch (failure) {
        if (failure instanceof TypeError) throw new Error(t("community.shareImageFailed"), { cause: failure });
        throw failure;
      }
      if (!response.ok) throw new Error(t("community.shareImageFailed"));
      const form = new FormData();
      form.append("file", await response.blob(), "card.jpg");
      const uploaded = await uploadSocialMedia(form);
      if (token === prepareToken.current) setUpload(uploaded);
    } catch (err) {
      if (token === prepareToken.current) setPostError(err instanceof Error ? err.message : t("addBook.sharePostFailed"));
    } finally {
      if (token === prepareToken.current) setPreparing(false);
    }
  }

  function closeCompose() {
    prepareToken.current += 1;
    setPreparing(false);
    setComposing(null);
    setTiktokBusy(false);
    setPostError(null);
    setPostSuccess(null);
  }

  async function handlePost() {
    if (!composing) return;
    setPosting(true);
    setPostError(null);
    setPostSuccess(null);
    try {
      const result =
        composing === "instagram"
          ? await postToInstagram(upload!.mediaId, composeText)
          : await postToSocial(composing as "x" | "threads", composeText);
      setPostSuccess(result);
    } catch (err) {
      setPostError(err instanceof ApiError ? err.message : t("addBook.sharePostFailed"));
    } finally {
      setPosting(false);
    }
  }

  async function handleStopSharing() {
    if (
      !(await confirm({
        title: t("addBook.shareStopTitle"),
        body: t("addBook.shareStopBody"),
        confirmLabel: t("addBook.shareStop")
      }))
    ) {
      return;
    }
    setUnshareError(null);
    setUnsharing(true);
    try {
      await onUnshare();
      setCurrent(null);
      closeCompose();
      setUpload(null);
      setSnapshot(null);
      setComposeText("");
    } catch (err) {
      setUnshareError(err instanceof ApiError ? err.message : t("addBook.shareStopFailed"));
    } finally {
      setUnsharing(false);
    }
  }

  const canNativeShare = typeof navigator.share === "function";

  return (
    <Sheet
      title={t("addBook.shareTitle", { title })}
      onClose={() => {
        if (!posting && !tiktokBusy) onClose();
      }}
      footer={
        !current ? (
          <>
            <button onClick={onClose} className={BUTTON_SECONDARY}>
              {t("shell.cancel")}
            </button>
            <button onClick={() => void handleShare()} disabled={sharing} className={BUTTON_PRIMARY}>
              {sharing ? t("addBook.shareCreating") : t("addBook.shareCreate")}
            </button>
          </>
        ) : composing === "tiktok" ? (
          upload && creatorInfo.data && !creatorInfo.isFetching ? undefined : (
            <button onClick={closeCompose} className={BUTTON_SECONDARY}>
              {t("shell.cancel")}
            </button>
          )
        ) : composing === "instagram" && postSuccess ? (
          <button onClick={onClose} className={BUTTON_PRIMARY}>
            {t("community.shareDone")}
          </button>
        ) : composing ? (
          <>
            <button onClick={closeCompose} disabled={posting} className={BUTTON_SECONDARY}>
              {t("shell.cancel")}
            </button>
            <button onClick={() => void handlePost()} disabled={posting || preparing || composeText.trim().length === 0 || (composing === "instagram" && !upload)} className={BUTTON_PRIMARY}>
              {posting ? t("addBook.sharePosting") : t("addBook.sharePostTo", { platform: PLATFORM_LABELS[composing] })}
            </button>
          </>
        ) : undefined
      }
    >
      <div className="px-2 pb-2">
        {!current && (
          <div>
            <p className="mb-4 text-sm text-(--color-text-dim)">{t("addBook.shareIntro")}</p>
            {shareError && <p className="mt-2 text-xs text-(--color-danger)">{shareError}</p>}
          </div>
        )}

        {current && (
          <div>
            <ShareLinkRow url={current.shareUrl} copied={copied} onCopy={() => void handleCopy()} />
            {copyError && <p className="mt-1.5 text-xs text-(--color-danger)">{copyError}</p>}

            {canNativeShare && (
              <button onClick={handleNativeShare} className={`${BUTTON_SECONDARY} mt-3 w-full`}>
                {t("addBook.shareNative")}
              </button>
            )}

            {!composing && (
              <div className="mt-3 flex flex-wrap gap-2">
                {(socialImageUrl ? (["x", "threads", "instagram", "tiktok"] as const) : (["x", "threads"] as const)).map((platform) => {
                  const status = socials?.find((s) => s.provider === platform);
                  const connected = (status?.connected ?? false) && !status?.needsReconnect;
                  return (
                    <button
                      key={platform}
                      onClick={() => openCompose(platform)}
                      disabled={!connected}
                      title={connected ? undefined : status?.needsReconnect ? t("community.reconnectToPost") : t("addBook.shareConnect", { platform: PLATFORM_LABELS[platform] })}
                      className={`${BUTTON_SECONDARY} flex-1 gap-2 disabled:cursor-not-allowed`}
                    >
                      <SocialIcon provider={platform} className="h-4 w-4" />
                      {PLATFORM_LABELS[platform]}
                    </button>
                  );
                })}
              </div>
            )}

            {composing && preparing && <p className="mt-3 text-xs text-(--color-text-dim)">{t("community.sharePreparing")}</p>}

            {composing === "tiktok" && snapshot && (
              <>
                {postError && <p className="mt-2 text-xs text-(--color-danger)">{postError}</p>}
                {upload && creatorInfo.isPending && <p className="mt-3 text-xs text-(--color-text-dim)">{t("community.sharePreparing")}</p>}
                {upload && creatorInfo.isError && <p className="mt-2 text-xs text-(--color-danger)">{creatorInfo.error.message}</p>}
                {upload && creatorInfo.data && !creatorInfo.isFetching && (
                  <TikTokComposeFields
                    info={creatorInfo.data}
                    mediaId={upload.mediaId}
                    previewUrls={upload.urls}
                    title={snapshot.title}
                    link={snapshot.url}
                    onCancel={closeCompose}
                    onBusyChange={setTiktokBusy}
                  />
                )}
              </>
            )}

            {composing && composing !== "tiktok" && (
              <div className="mt-3">
                {composing === "instagram" && upload && (
                  <div className="mb-3 flex gap-2 overflow-x-auto">
                    {upload.urls.map((url) => (
                      <img key={url} src={url} alt={t("community.tiktokPhotoPreview")} className="h-44 w-28 shrink-0 rounded-lg bg-(--color-bg) object-contain" />
                    ))}
                  </div>
                )}
                <textarea
                  autoFocus
                  aria-label={t(composing === "instagram" ? "community.shareCaption" : "addBook.sharePostText")}
                  maxLength={composing === "instagram" ? INSTAGRAM_CAPTION_MAX : undefined}
                  value={composeText}
                  onChange={(e) => setComposeText(e.target.value)}
                  rows={5}
                  readOnly={composing === "instagram" && !!postSuccess}
                  className={`${FIELD_CLASS} w-full resize-none`}
                />
                {postError && <p className="mt-2 text-xs text-(--color-danger)">{postError}</p>}
                {postSuccess && (
                  <p className="mt-2 text-xs text-(--color-accent)">
                    {t("addBook.sharePosted", { platform: PLATFORM_LABELS[composing] })}{" "}
                    {postSuccess.postUrl && (
                      <a href={postSuccess.postUrl} target="_blank" rel="noreferrer" className="underline hover:opacity-80">
                        {t("addBook.shareViewPost")}
                      </a>
                    )}
                  </p>
                )}
              </div>
            )}

            <div className="mt-4 border-t border-(--color-border) pt-3">
              <button
                onClick={() => void handleStopSharing()}
                disabled={unsharing || posting || tiktokBusy}
                className={BUTTON_DANGER_OUTLINE}
              >
                {unsharing ? t("addBook.shareStopping") : t("addBook.shareStop")}
              </button>
              {unshareError && <p className="mt-1.5 text-xs text-(--color-danger)">{unshareError}</p>}
            </div>
          </div>
        )}
      </div>
    </Sheet>
  );
}
