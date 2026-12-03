import { randomUUID } from "node:crypto";

export type SocialMedia = { kind: "photo"; urls: string[] } | { kind: "video"; url: string };

export type MediaSessions = ReturnType<typeof createMediaSessions>;

const TTL_MS = 60 * 60 * 1000;

export function createMediaSessions(now: () => number = Date.now) {
  const sessions = new Map<string, { userId: string; media: SocialMedia; expiresAt: number }>();
  return {
    put(userId: string, media: SocialMedia): string {
      for (const [id, session] of sessions) if (session.expiresAt <= now()) sessions.delete(id);
      const mediaId = randomUUID();
      sessions.set(mediaId, { userId, media, expiresAt: now() + TTL_MS });
      return mediaId;
    },
    get(userId: string, mediaId: string): SocialMedia | null {
      const session = sessions.get(mediaId);
      if (!session || session.userId !== userId || session.expiresAt <= now()) return null;
      return session.media;
    },
    remove(mediaId: string): void {
      sessions.delete(mediaId);
    }
  };
}
