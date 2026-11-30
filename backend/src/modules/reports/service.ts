import { randomUUID } from "node:crypto";
import type { BugReport, ReportFields } from "@scripta/shared";
import type { ObjectStore } from "../../storage/objectStore.js";
import type { AuthenticatedUser } from "../auth/index.js";
import type { ReportRow, ReportsRepository } from "./domain/ports.js";
import { encodeScreenshot } from "./screenshot.js";

export interface NewReport extends ReportFields {
  screenshot: Buffer | null;
}

export interface ReportsService {
  submit(user: AuthenticatedUser, report: NewReport): Promise<BugReport>;
  list(): BugReport[];
  setDone(id: string, done: boolean): BugReport | null;
  screenshot(id: string): Promise<Buffer | null>;
}

function toReport(row: ReportRow): BugReport {
  const { screenshotKey, ...rest } = row;
  return { ...rest, hasScreenshot: screenshotKey !== null };
}

export function createReportsService(
  repo: ReportsRepository,
  store: ObjectStore,
  now: () => Date,
  log: { error(obj: unknown, msg: string): void }
): ReportsService {
  return {
    async submit(user, report) {
      const { screenshot, ...fields } = report;
      const encoded = screenshot ? await encodeScreenshot(screenshot) : null;
      const id = randomUUID();
      const screenshotKey = encoded ? `reports/${randomUUID()}.webp` : null;
      if (encoded && screenshotKey) await store.put(screenshotKey, encoded, "image/webp");
      const row: ReportRow = {
        ...fields,
        id,
        userId: user.id,
        username: user.username,
        email: user.email,
        screenshotKey,
        createdAt: now().toISOString(),
        doneAt: null
      };
      try {
        repo.insert(row);
      } catch (error) {
        if (screenshotKey) {
          try {
            await store.delete(screenshotKey);
          } catch (cleanupError) {
            log.error({ err: cleanupError, key: screenshotKey }, "failed to remove the screenshot of a report that was not saved");
          }
        }
        throw error;
      }
      return toReport(row);
    },

    list() {
      return repo.list().map(toReport);
    },

    setDone(id, done) {
      const row = repo.setDone(id, done ? now().toISOString() : null);
      return row ? toReport(row) : null;
    },

    async screenshot(id) {
      const key = repo.find(id)?.screenshotKey;
      return key ? store.get(key) : null;
    }
  };
}

export async function eraseUserReports(repo: ReportsRepository, store: ObjectStore, userId: string): Promise<void> {
  for (const key of repo.screenshotKeysFor(userId)) await store.delete(key);
  repo.deleteForUser(userId);
}
