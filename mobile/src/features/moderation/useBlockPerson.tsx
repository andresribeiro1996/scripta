import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../core/apiClient";
import { ConfirmDialog } from "../../ui";
import { useT } from "../../i18n";
import { blockUser } from "../community/api";
import { NEW_GAMES_QUERY_KEY } from "../home/HomeNewGames";

export function useBlockPerson() {
  const t = useT();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<{ username: string; onBlocked?: () => void } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);

  async function block() {
    if (running.current || !pending) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      try {
        await blockUser(pending.username);
      } catch (failure) {
        setError(failure instanceof ApiError ? failure.message : t("community.blockFailed"));
        return;
      }
      setPending(null);
      pending.onBlocked?.();
      await Promise.all([queryClient.invalidateQueries({ queryKey: ["community"] }), queryClient.invalidateQueries({ queryKey: ["topShelf"] }), queryClient.invalidateQueries({ queryKey: NEW_GAMES_QUERY_KEY })]);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const dialog = (
    <ConfirmDialog
      visible={pending !== null}
      title={t("community.blockTitle", { username: pending?.username ?? "" })}
      body={t("community.blockBody")}
      confirmLabel={t("community.block")}
      destructive
      loading={busy}
      error={error ?? undefined}
      onConfirm={() => void block()}
      onCancel={() => { if (!running.current) { setPending(null); setError(null); } }}
    />
  );

  return { ask: (username: string, onBlocked?: () => void) => { setError(null); setPending({ username, onBlocked }); }, busy, dialog };
}
