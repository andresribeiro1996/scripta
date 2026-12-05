import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { fetchBlockedUsers, unblockUser } from "../../api/community";
import { useT } from "../../i18n";
import { AuthorAvatar } from "../CommunityAuthorAvatar";
import { BUTTON_SECONDARY } from "../page/buttonClasses";
import { SettingGroup, SettingRow } from "../page/Page";
import { LIST_PANEL } from "../page/surfaceClasses";

const BLOCKED_KEY = ["community", "blocks"];

export function BlockedPeopleSection() {
  const t = useT();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const query = useQuery({ queryKey: BLOCKED_KEY, queryFn: fetchBlockedUsers });

  async function unblock(username: string) {
    setPending(username);
    setError(null);
    try {
      await unblockUser(username);
      await Promise.all([queryClient.invalidateQueries({ queryKey: ["community"] }), queryClient.invalidateQueries({ queryKey: ["topShelf"] })]);
    } catch {
      setError(t("settings.unblockFailed"));
    } finally {
      setPending(null);
    }
  }

  const users = query.data ?? [];
  return (
    <SettingGroup title={t("settings.blockedPeople")}>
      {query.isError ? <p role="alert" className="text-sm text-(--color-danger)">{t("settings.blockedPeopleLoadFailed")}</p> : null}
      {query.isSuccess && users.length === 0 ? <p className="text-sm text-(--color-text-dim)">{t("settings.blockedPeopleEmpty")}</p> : null}
      {users.length > 0 ? (
        <div className={LIST_PANEL}>
          {users.map((user) => (
            <SettingRow key={user.username} leading={<AuthorAvatar author={user} size={32} />} label={`@${user.username}`}>
              <button type="button" className={BUTTON_SECONDARY} disabled={pending === user.username} onClick={() => void unblock(user.username)}>
                {t("settings.unblock")}
              </button>
            </SettingRow>
          ))}
        </div>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-sm text-(--color-danger)">{error}</p> : null}
    </SettingGroup>
  );
}
