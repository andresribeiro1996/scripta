import type { TikTokPostStatus } from "./types.js";

export const TIKTOK_POLL_MS = 5000;
export const TIKTOK_MAX_POLLS = 24;

export type TikTokPostOutcome = { status: "published" | "failed" | "slow"; reason: string | null };

function isClientError(failure: unknown): failure is Error & { status: number } {
  return failure instanceof Error && "status" in failure && typeof failure.status === "number" && failure.status >= 400 && failure.status < 500;
}

export function watchTikTokPost(
  fetchStatus: () => Promise<TikTokPostStatus>,
  onOutcome: (outcome: TikTokPostOutcome) => void
): () => void {
  let done = false;
  let polls = 0;
  const finish = (outcome: TikTokPostOutcome | null) => {
    if (done) return;
    done = true;
    clearInterval(timer);
    if (outcome) onOutcome(outcome);
  };
  const timer = setInterval(() => {
    polls += 1;
    if (polls > TIKTOK_MAX_POLLS) return finish({ status: "slow", reason: null });
    fetchStatus().then(
      (status) => {
        if (done || status.status === "processing") return;
        finish({ status: status.status, reason: status.reason ?? null });
      },
      (failure) => {
        if (done) return;
        finish(isClientError(failure) ? { status: "failed", reason: failure.message } : { status: "slow", reason: null });
      }
    );
  }, TIKTOK_POLL_MS);
  return () => finish(null);
}
