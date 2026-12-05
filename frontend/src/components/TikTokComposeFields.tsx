import { canPostToTikTok, TIKTOK_DESCRIPTION_MAX, TIKTOK_PHOTO_TITLE_MAX } from "@scripta/shared";
import { useEffect, useState } from "react";
import { ApiError, fetchTikTokPostStatus, postToTikTok, type TikTokCreatorInfo } from "../api/socials";
import { useT } from "../i18n";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, FIELD_CLASS } from "./page/buttonClasses";
import { ToggleSwitch } from "./ToggleSwitch";

const POLL_MS = 5000;
const MAX_POLLS = 24;
const PRIVACY_KEYS = {
  PUBLIC_TO_EVERYONE: "community.tiktokPrivacyPUBLIC_TO_EVERYONE",
  MUTUAL_FOLLOW_FRIENDS: "community.tiktokPrivacyMUTUAL_FOLLOW_FRIENDS",
  FOLLOWER_OF_CREATOR: "community.tiktokPrivacyFOLLOWER_OF_CREATOR",
  SELF_ONLY: "community.tiktokPrivacySELF_ONLY"
} as const;

type Outcome = "processing" | "published" | "failed" | "slow";

function Choice({
  type,
  label,
  checked,
  disabled,
  name,
  onChange
}: {
  type: "radio" | "checkbox";
  label: string;
  checked: boolean;
  disabled?: boolean;
  name?: string;
  onChange: () => void;
}) {
  return (
    <label className={`flex min-h-11 items-center gap-3 text-sm ${disabled ? "opacity-50" : ""}`}>
      <input type={type} name={name} checked={checked} disabled={disabled} onChange={onChange} className="h-4 w-4 accent-(--color-accent)" />
      {label}
    </label>
  );
}

export function TikTokComposeFields({
  info,
  mediaId,
  previewUrls,
  title,
  link,
  onCancel,
  onBusyChange
}: {
  info: TikTokCreatorInfo;
  mediaId: string;
  previewUrls: string[];
  title: string;
  link: string;
  onCancel: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const t = useT();
  const [postTitle, setPostTitle] = useState(title.slice(0, TIKTOK_PHOTO_TITLE_MAX));
  const [description, setDescription] = useState(link.slice(0, TIKTOK_DESCRIPTION_MAX));
  const [privacyLevel, setPrivacyLevel] = useState<string | undefined>();
  const [allowComments, setAllowComments] = useState(false);
  const [commercial, setCommercial] = useState({ on: false, yourBrand: false, brandedContent: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [publishId, setPublishId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [reason, setReason] = useState<string | null>(null);

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy]);

  useEffect(() => {
    if (!publishId) return;
    let cancelled = false;
    let polls = 0;
    const timer = setInterval(() => {
      polls += 1;
      if (polls > MAX_POLLS) {
        cancelled = true;
        clearInterval(timer);
        setOutcome("slow");
        return;
      }
      fetchTikTokPostStatus(publishId).then(
        (status) => {
          if (cancelled || status.status === "processing") return;
          cancelled = true;
          clearInterval(timer);
          setOutcome(status.status);
          setReason(status.reason ?? null);
        },
        (failure) => {
          if (cancelled) return;
          cancelled = true;
          clearInterval(timer);
          if (failure instanceof ApiError && failure.status >= 400 && failure.status < 500) {
            setOutcome("failed");
            setReason(failure.message);
          } else setOutcome("slow");
        }
      );
    }, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [publishId]);

  const input = { title: postTitle, description, privacyLevel, allowComments, allowDuet: false, allowStitch: false, commercial };
  const canPost = canPostToTikTok(input, info) && postTitle.trim().length > 0 && !busy;

  async function post() {
    if (!privacyLevel) return;
    setBusy(true);
    setError(null);
    try {
      const result = await postToTikTok(mediaId, { ...input, privacyLevel });
      setOutcome("processing");
      setPublishId(result.publishId);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("addBook.sharePostFailed"));
    } finally {
      setBusy(false);
    }
  }

  if (outcome) {
    const message =
      outcome === "published"
        ? t("community.tiktokPublished")
        : outcome === "failed"
          ? (reason ?? t("community.tiktokFailed"))
          : outcome === "slow"
            ? t("community.tiktokStillProcessing")
            : t("community.tiktokProcessing");
    return (
      <div className="mt-3">
        <p role="status" className={`text-sm ${outcome === "failed" ? "text-(--color-danger)" : outcome === "published" ? "text-(--color-accent)" : ""}`}>
          {message}
        </p>
        {outcome !== "processing" && (
          <button onClick={onCancel} className={`${BUTTON_PRIMARY} mt-3`}>
            {t("community.shareDone")}
          </button>
        )}
      </div>
    );
  }

  const labeled = commercial.on && (commercial.yourBrand || commercial.brandedContent);

  return (
    <div className="mt-3 flex flex-col gap-3">
      <div className="flex items-center gap-3">
        {info.avatarUrl && <img src={info.avatarUrl} alt="" className="h-10 w-10 rounded-full" />}
        <p className="text-sm font-semibold">{t("community.tiktokPostingAs", { nickname: info.nickname })}</p>
      </div>
      <div className="flex gap-2 overflow-x-auto">
        {previewUrls.map((url) => (
          <img key={url} src={url} alt={t("community.tiktokPhotoPreview")} className="h-44 w-28 shrink-0 rounded-lg bg-(--color-bg) object-contain" />
        ))}
      </div>
      <label className="text-xs text-(--color-text-dim)">
        {t("community.tiktokTitle")}
        <input value={postTitle} maxLength={TIKTOK_PHOTO_TITLE_MAX} onChange={(e) => setPostTitle(e.target.value)} disabled={busy} className={`${FIELD_CLASS} mt-1 w-full`} />
      </label>
      <label className="text-xs text-(--color-text-dim)">
        {t("community.tiktokDescription")}
        <textarea
          value={description}
          maxLength={TIKTOK_DESCRIPTION_MAX}
          rows={3}
          onChange={(e) => setDescription(e.target.value)}
          disabled={busy}
          className={`${FIELD_CLASS} mt-1 w-full resize-none`}
        />
      </label>
      <fieldset>
        <legend className="text-xs text-(--color-text-dim)">{t("community.tiktokWho")}</legend>
        {info.privacyLevelOptions.map((option) => (
          <Choice
            key={option}
            type="radio"
            name="tiktok-privacy"
            label={option in PRIVACY_KEYS ? t(PRIVACY_KEYS[option as keyof typeof PRIVACY_KEYS]) : option}
            checked={privacyLevel === option}
            disabled={busy || (option === "SELF_ONLY" && commercial.brandedContent)}
            onChange={() => setPrivacyLevel(option)}
          />
        ))}
        {commercial.brandedContent && <p className="text-xs text-(--color-text-dim)">{t("community.tiktokBrandedNotPrivate")}</p>}
      </fieldset>
      <div className="flex items-center justify-between text-sm">
        {t("community.tiktokAllowComments")}
        <ToggleSwitch
          label={t("community.tiktokAllowComments")}
          checked={allowComments && !info.commentDisabled}
          disabled={busy || info.commentDisabled}
          onChange={setAllowComments}
        />
      </div>
      <div className="flex items-center justify-between text-sm">
        {t("community.tiktokDiscloseCommercial")}
        <ToggleSwitch
          label={t("community.tiktokDiscloseCommercial")}
          checked={commercial.on}
          disabled={busy}
          onChange={(on) => setCommercial({ on, yourBrand: false, brandedContent: false })}
        />
      </div>
      {commercial.on && (
        <div>
          <Choice
            type="checkbox"
            label={t("community.tiktokYourBrand")}
            checked={commercial.yourBrand}
            disabled={busy}
            onChange={() => setCommercial({ ...commercial, yourBrand: !commercial.yourBrand })}
          />
          <Choice
            type="checkbox"
            label={t("community.tiktokBrandedContent")}
            checked={commercial.brandedContent}
            disabled={busy}
            onChange={() => {
              if (!commercial.brandedContent && privacyLevel === "SELF_ONLY") setPrivacyLevel(undefined);
              setCommercial({ ...commercial, brandedContent: !commercial.brandedContent });
            }}
          />
          {labeled ? (
            <p className="text-xs text-(--color-text-dim)">
              {t(commercial.brandedContent ? "community.tiktokPaidPartnershipPhoto" : "community.tiktokPromotionalPhoto")}
            </p>
          ) : (
            <p className="text-xs text-(--color-danger)">{t("community.tiktokDisclosureIncomplete")}</p>
          )}
        </div>
      )}
      <p className="text-xs text-(--color-text-dim)">
        {t(commercial.on && commercial.brandedContent ? "community.tiktokBrandedConsent" : "community.tiktokMusicConsent")}
      </p>
      {error && (
        <p role="alert" className="text-xs text-(--color-danger)">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button onClick={onCancel} disabled={busy} className={BUTTON_SECONDARY}>
          {t("shell.cancel")}
        </button>
        <button onClick={() => void post()} disabled={!canPost} className={BUTTON_PRIMARY}>
          {t("community.shareMediaPost")}
        </button>
      </div>
    </div>
  );
}
