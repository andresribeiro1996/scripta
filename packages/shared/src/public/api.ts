import { apiPath } from "../api/path.js";
import type { ApiRequest } from "../api/port.js";
import type { SharedLibraryPayload, SharedMuralPayload, SharedReaderCardPayload } from "./types.js";

export function createPublicApi(request: ApiRequest) {
  return {
    fetchSharedMural(token: string): Promise<SharedMuralPayload> {
      return request<SharedMuralPayload>(apiPath`/murals/shared/${token}`, { auth: "optional" });
    },
    fetchSharedCard(token: string): Promise<SharedReaderCardPayload> {
      return request<SharedReaderCardPayload>(apiPath`/community/cards/shared/${token}`, { auth: "none" });
    },
    fetchSharedLibrary(token: string): Promise<SharedLibraryPayload> {
      return request<SharedLibraryPayload>(apiPath`/library/shared/${token}`, { auth: "optional" });
    },
  };
}
