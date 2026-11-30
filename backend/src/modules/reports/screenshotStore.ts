import { dirname, join } from "node:path";
import { env } from "../../config/env.js";
import { createFsObjectStore, type ObjectStore } from "../../storage/objectStore.js";
import { createR2ObjectStore } from "../../storage/r2ObjectStore.js";

export function createScreenshotStore(): ObjectStore {
  return env.R2_REPORTS_BUCKET
    ? createR2ObjectStore({
        endpoint: env.R2_ENDPOINT,
        accessKeyId: env.R2_ACCESS_KEY_ID,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY,
        bucket: env.R2_REPORTS_BUCKET,
        publicUrl: ""
      })
    : createFsObjectStore(join(dirname(env.REPORTS_DB_PATH), "report-screenshots"), "");
}
