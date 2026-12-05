import { env } from "../config/env.js";
import { createFsObjectStore, type ObjectStore } from "./objectStore.js";
import { createR2ObjectStore } from "./r2ObjectStore.js";

let shared: ObjectStore | undefined;

export function objectStoreFor(bucket: string, publicUrl: string, fsDir: string, fsPublicUrl: string): ObjectStore {
  return bucket
    ? createR2ObjectStore({
        endpoint: env.R2_ENDPOINT,
        accessKeyId: env.R2_ACCESS_KEY_ID,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY,
        bucket,
        publicUrl
      })
    : createFsObjectStore(fsDir, fsPublicUrl);
}

export function createObjectStore(): ObjectStore {
  shared ??= objectStoreFor(env.R2_IMAGES_BUCKET, env.R2_IMAGES_PUBLIC_URL, env.FILES_STORAGE_PATH, env.PUBLIC_API_URL);
  return shared;
}
