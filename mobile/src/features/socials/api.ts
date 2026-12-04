import { MOBILE_SOCIALS_REDIRECT, createSocialsApi, type SocialProvider } from "@scripta/shared";
import * as WebBrowser from "expo-web-browser";
import { request } from "../../core/api";
import { API_URL } from "../../core/config";

export type { SocialProvider, SocialStatus, SocialMediaUpload, TikTokCreatorInfo, TikTokPostInput, TikTokPostStatus } from "@scripta/shared";

const socials = createSocialsApi(request);

export const { fetchSocials, connectBluesky, disconnectSocial, postToSocial, confirmSocial, uploadSocialMedia, postToInstagram, fetchTikTokCreatorInfo, postToTikTok, fetchTikTokPostStatus } = socials;

export async function startSocialConnect(provider: Exclude<SocialProvider, "bluesky">): Promise<void> {
  const linkId = await socials.createLinkSession(provider, MOBILE_SOCIALS_REDIRECT);
  const result = await WebBrowser.openAuthSessionAsync(`${API_URL}/socials/${provider}/connect?linkId=${encodeURIComponent(linkId)}`, MOBILE_SOCIALS_REDIRECT);
  if (result.type !== "success") return;
  const params = new URL(result.url).searchParams;
  if (params.get("social_status") === "error") throw new Error(params.get("social_message") ?? "");
  const pendingId = params.get("social_pending");
  if (pendingId) await socials.confirmSocial(provider, pendingId);
}
