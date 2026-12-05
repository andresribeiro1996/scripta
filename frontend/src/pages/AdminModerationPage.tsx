import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import type { ModerationImage } from "@scripta/shared/moderation";
import { fetchIsAdmin } from "../api/books";
import { dismissModerationReport, fetchModerationReports, removeModerationImages, takeDownModerationReport } from "../api/moderation";
import { EmptyState } from "../components/EmptyState";
import { ModerationReportList, type ModerationActions } from "../components/ModerationReportList";
import { InfoIcon } from "../components/NavIcons";
import { BUTTON_SECONDARY } from "../components/page/buttonClasses";
import { Page } from "../components/page/Page";
import { useToast } from "../components/Toaster";
import { area } from "../lib/areas";
import { NotFoundPage } from "./NotFoundPage";

const QUERY_KEY = ["moderation-reports"];
const NOT_NOTIFIED = "Done — owner not notified (no email on file)";

export function AdminModerationPage() {
  const client = useQueryClient();
  const toast = useToast();
  const [staleUrls, setStaleUrls] = useState<string[]>([]);
  const { data: isAdmin, isPending } = useQuery({ queryKey: ["books-admin"], queryFn: fetchIsAdmin, staleTime: Infinity });
  const reports = useQuery({ queryKey: QUERY_KEY, queryFn: fetchModerationReports, enabled: isAdmin === true });
  if (isPending) return null;
  if (!isAdmin) return <NotFoundPage />;
  const refetch = () => client.invalidateQueries({ queryKey: QUERY_KEY });
  const settle = async (action: () => Promise<void>) => {
    try {
      await action();
    } catch (err) {
      await refetch();
      toast({ message: err instanceof Error ? err.message : "That didn't save.", kind: "error" });
      throw err;
    }
    await refetch();
  };
  const actions: ModerationActions = {
    onDismiss: (id) => settle(async () => void (await dismissModerationReport(id))),
    onTakeDown: (id, reason) =>
      settle(async () => {
        const { ownerNotified } = await takeDownModerationReport(id, reason);
        if (!ownerNotified) toast({ message: NOT_NOTIFIED });
      }),
    onRemoveImages: (id, reason, images: ModerationImage[]) =>
      settle(async () => {
        const result = await removeModerationImages(id, reason, images.map(({ kind, id: imageId }) => ({ kind, id: imageId })));
        if (!result.ownerNotified) toast({ message: NOT_NOTIFIED });
        if (!result.cachePurged) setStaleUrls((current) => [...new Set([...current, ...result.staleUrls])]);
      })
  };
  let body: ReactNode = null;
  if (reports.data?.length === 0) body = <EmptyState icon={InfoIcon} title="No open reports." body="Reports on shared pages and comments show up here." />;
  else if (reports.data) body = <ModerationReportList reports={reports.data} actions={actions} />;
  else if (reports.isError) body = <p role="alert" className="mt-4 text-sm text-(--color-danger)">The reports didn't load.</p>;
  return (
    <Page width="wide" title="Admin" tabs={area("admin").tabs}>
      {staleUrls.length > 0 ? (
        <div role="alert" className="mb-4 rounded-lg border border-(--color-danger) p-4 text-sm">
          <p className="font-semibold text-(--color-danger)">Image deleted, but Cloudflare's cache wasn't purged — purge these URLs by hand</p>
          <ul className="mt-2 space-y-2">
            {staleUrls.map((url) => (
              <li key={url} className="flex items-center gap-2">
                <code className="min-w-0 flex-1 break-all">{url}</code>
                <button type="button" onClick={() => navigator.clipboard.writeText(url).then(() => toast({ message: "Copied" }), () => toast({ message: "Copy failed — select the URL and copy it by hand", kind: "error" }))} className={BUTTON_SECONDARY}>Copy</button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => setStaleUrls([])} className={`${BUTTON_SECONDARY} mt-3`}>Dismiss</button>
        </div>
      ) : null}
      {body}
    </Page>
  );
}
