import { dirname, join } from "node:path";
import { env } from "../../config/env.js";
import { objectStoreFor } from "../../storage/createObjectStore.js";
import type { ObjectStore } from "../../storage/objectStore.js";

export function createScreenshotStore(): ObjectStore {
  return objectStoreFor(env.R2_REPORTS_BUCKET, "", join(dirname(env.REPORTS_DB_PATH), "report-screenshots"), "");
}
