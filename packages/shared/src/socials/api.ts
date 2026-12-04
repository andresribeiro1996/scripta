import { apiPath } from "../api/path.js";
import type { ApiRequest } from "../api/port.js";
import type { SocialMediaUpload, SocialProvider, SocialStatus, TikTokCreatorInfo, TikTokPostInput, TikTokPostStatus } from "./types.js";

export function createSocialsApi(request: ApiRequest) {
  return {
    async fetchSocials(): Promise<SocialStatus[]> {
      return (await request<{ socials: SocialStatus[] }>("/socials", { auth: "required" })).socials;
    },
    async createLinkSession(provider: Exclude<SocialProvider, "bluesky">, redirectTarget?: string): Promise<string> {
      return (await request<{ linkId: string }>(apiPath`/socials/${provider}/link-session`, { method: "POST", auth: "required", ...(redirectTarget ? { body: { redirectTarget } } : {}) })).linkId;
    },
    async confirmSocial(provider: Exclude<SocialProvider, "bluesky">, pendingId: string): Promise<void> {
      await request<{ connected: true }>(apiPath`/socials/${provider}/confirm`, { method: "POST", body: { pendingId }, auth: "required" });
    },
    async connectBluesky(handle: string, appPassword: string): Promise<SocialStatus[]> {
      return (await request<{ socials: SocialStatus[] }>("/socials/bluesky/connect", { method: "POST", body: { handle, appPassword }, auth: "required" })).socials;
    },
    async disconnectSocial(provider: SocialProvider): Promise<SocialStatus[]> {
      return (await request<{ socials: SocialStatus[] }>(apiPath`/socials/${provider}`, { method: "DELETE", auth: "required" })).socials;
    },
    postToSocial(provider: "x" | "threads", text: string): Promise<{ postUrl?: string }> {
      return request(apiPath`/socials/${provider}/post`, { method: "POST", body: { text }, auth: "required" });
    },
    uploadSocialMedia(form: FormData): Promise<SocialMediaUpload> {
      return request("/socials/media", { method: "POST", body: form, auth: "required" });
    },
    postToInstagram(mediaId: string, caption: string): Promise<{ postUrl?: string }> {
      return request("/socials/instagram/post-media", { method: "POST", body: { mediaId, caption }, auth: "required" });
    },
    fetchTikTokCreatorInfo(): Promise<TikTokCreatorInfo> {
      return request("/socials/tiktok/creator-info", { auth: "required" });
    },
    postToTikTok(mediaId: string, input: TikTokPostInput): Promise<{ publishId: string }> {
      return request("/socials/tiktok/post-media", { method: "POST", body: { mediaId, ...input }, auth: "required" });
    },
    fetchTikTokPostStatus(publishId: string): Promise<TikTokPostStatus> {
      return request(apiPath`/socials/tiktok/status/${publishId}`, { auth: "required" });
    },
  };
}

export type SocialsApi = ReturnType<typeof createSocialsApi>;
