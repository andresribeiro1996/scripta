import { useRef, useState } from "react";
import { Alert } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "../../ui";
import { useT } from "../../i18n";
import { blockUser } from "../community/api";

export function useBlockPerson() {
  const t = useT();
  const queryClient = useQueryClient();
  const { show } = useToast();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  async function block(username: string, onBlocked?: () => void) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await blockUser(username);
    } catch {
      show(t("community.blockFailed"), "error");
      running.current = false;
      setBusy(false);
      return;
    }
    onBlocked?.();
    await Promise.all([queryClient.invalidateQueries({ queryKey: ["community"] }), queryClient.invalidateQueries({ queryKey: ["topShelf"] })]);
    running.current = false;
    setBusy(false);
  }

  function ask(username: string, onBlocked?: () => void) {
    if (running.current) return;
    Alert.alert(t("community.blockTitle", { username }), t("community.blockBody"), [
      { text: t("shell.cancel"), style: "cancel" },
      { text: t("community.block"), style: "destructive", onPress: () => void block(username, onBlocked) },
    ]);
  }

  return { ask, busy };
}
