export type SocialProvider = "x" | "instagram" | "threads" | "tiktok" | "bluesky";

export interface SocialStatus {
  provider: SocialProvider;
  enabled: boolean;
  connected: boolean;
  handle: string | null;
  connectedAt: string | null;
  needsReconnect: boolean;
}

export interface SocialMediaUpload {
  mediaId: string;
  kind: "photo" | "video";
  urls: string[];
}

export interface TikTokCreatorInfo {
  nickname: string;
  avatarUrl: string;
  privacyLevelOptions: string[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxVideoPostDurationSec: number;
}

export interface TikTokPostInput {
  title: string;
  description: string;
  privacyLevel: string;
  allowComments: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  commercial: { on: boolean; yourBrand: boolean; brandedContent: boolean };
}

export interface TikTokPostStatus {
  status: "processing" | "published" | "failed";
  reason?: string;
}
