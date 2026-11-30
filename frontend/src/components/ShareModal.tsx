import { useEffect, useRef, useState } from "react";
import { ApiError, postToSocial, type SocialProvider } from "../api/socials";
import { useSocials } from "../hooks/useSocials";
import { useConfirm } from "./ConfirmDialog";
import { SocialIcon } from "./icons/SocialIcons";
import { BUTTON_DANGER_OUTLINE, BUTTON_PRIMARY, BUTTON_SECONDARY, FIELD_CLASS } from "./page/buttonClasses";
import { ShareLinkRow } from "./ShareLinkRow";
import { Sheet } from "./Sheet";
import { useVerifyEmailPrompt } from "../auth/VerifyEmailDialog";
import { useT } from "../i18n";

type Platform = Extract<SocialProvider, "x" | "threads">;

const PLATFORM_LABELS: Record<Platform, string> = {
  x: "X",
  threads: "Threads"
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
  onShare,
  onUnshare,
  onClose
}: {
  title: string;
  shareToken: string | null;
  shareUrl: string | null;
  defaultCaption: string;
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
    setComposeText(`${defaultCaption}\n\n${current.shareUrl}`);
    setPostError(null);
    setPostSuccess(null);
  }

  function closeCompose() {
    setComposing(null);
    setPostError(null);
    setPostSuccess(null);
  }

  async function handlePost() {
    if (!composing) return;
    setPosting(true);
    setPostError(null);
    setPostSuccess(null);
    try {
      const result = await postToSocial(composing, composeText);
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
      onClose={onClose}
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
        ) : composing ? (
          <>
            <button onClick={closeCompose} disabled={posting} className={BUTTON_SECONDARY}>
              {t("shell.cancel")}
            </button>
            <button onClick={() => void handlePost()} disabled={posting || composeText.trim().length === 0} className={BUTTON_PRIMARY}>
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
              <div className="mt-3 flex gap-2">
                {(["x", "threads"] as const).map((platform) => {
                  const status = socials?.find((s) => s.provider === platform);
                  const connected = status?.connected ?? false;
                  return (
                    <button
                      key={platform}
                      onClick={() => openCompose(platform)}
                      disabled={!connected}
                      title={connected ? undefined : t("addBook.shareConnect", { platform: PLATFORM_LABELS[platform] })}
                      className={`${BUTTON_SECONDARY} flex-1 gap-2 disabled:cursor-not-allowed`}
                    >
                      <SocialIcon provider={platform} className="h-4 w-4" />
                      {PLATFORM_LABELS[platform]}
                    </button>
                  );
                })}
              </div>
            )}

            {composing && (
              <div className="mt-3">
                <textarea
                  autoFocus
                  aria-label={t("addBook.sharePostText")}
                  value={composeText}
                  onChange={(e) => setComposeText(e.target.value)}
                  rows={5}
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
                disabled={unsharing}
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
