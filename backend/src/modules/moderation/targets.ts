import type { ReportTargetType } from "@scripta/shared/moderation";
import { env } from "../../config/env.js";
import { findTournament, adminDeleteTournament } from "../arena/index.js";
import { adminRemoveAvatar, findAvatarId, findUserIdByUsername, getUserContact, resolvePublicReaderProfile } from "../auth/index.js";
import { adminDeleteComment, adminUnpublishProfile, adminUnshareCard, cardShared, findCardShareOwner, findComment, profileMuralId } from "../community/index.js";
import { adminDeleteGalleryImage, existingGalleryImageIds, galleryImageUrl } from "../gallery/index.js";
import { findLibraryShareOwner, libraryShared, revokeLibraryShares } from "../library/index.js";
import { adminUnshareMural, clearMuralCoverImage, findMural, findMuralByShareToken, muralGalleryImageIds } from "../murals/index.js";
import { adminDeleteQuiz, findQuiz, findQuizByCode } from "../quizzes/index.js";
import { adminDeleteTierlist, findTierlist, findTierlistByVoteCode } from "../tierlists/index.js";
import type { ModerationTargets } from "./domain/ports.js";

interface Found {
  id: string;
  ownerId: string;
  title: string;
}

interface Kind {
  path: string | null;
  find(key: string): Found | undefined;
  exists(id: string): boolean;
  takeDown(id: string): void;
}

const game = (target: { id: string; ownerId: string; name: string } | undefined): Found | undefined => target && { id: target.id, ownerId: target.ownerId, title: target.name };
const handle = (ownerId: string) => {
  const username = resolvePublicReaderProfile(ownerId)?.username;
  return username ? `@${username}` : ownerId;
};
const owned = (ownerId: string | undefined): Found | undefined => (ownerId === undefined ? undefined : { id: ownerId, ownerId, title: handle(ownerId) });

const kinds: Record<ReportTargetType, Kind> = {
  mural: { path: "/shared/murals", find: (key) => game(findMuralByShareToken(key)), exists: (id) => findMural(id) !== undefined, takeDown: adminUnshareMural },
  profile: { path: "/community/u", find: (key) => owned(findUserIdByUsername(key)), exists: (id) => getUserContact(id) !== undefined, takeDown: adminUnpublishProfile },
  tierlist: { path: "/vote", find: (key) => game(findTierlistByVoteCode(key)), exists: (id) => findTierlist(id) !== undefined, takeDown: (id) => void adminDeleteTierlist(id) },
  quiz: { path: "/play", find: (key) => game(findQuizByCode(key)), exists: (id) => findQuiz(id) !== undefined, takeDown: (id) => void adminDeleteQuiz(id) },
  tournament: { path: "/arena", find: (key) => game(findTournament(key)), exists: (id) => findTournament(id) !== undefined, takeDown: (id) => void adminDeleteTournament(id) },
  card: { path: "/shared/cards", find: (key) => owned(findCardShareOwner(key)), exists: cardShared, takeDown: adminUnshareCard },
  library: { path: "/shared/library", find: (key) => owned(findLibraryShareOwner(key)), exists: libraryShared, takeDown: revokeLibraryShares },
  comment: {
    path: null,
    find: (key) => {
      const comment = findComment(key);
      return comment && { id: comment.id, ownerId: comment.authorId, title: comment.text };
    },
    exists: (id) => findComment(id) !== undefined,
    takeDown: (id) => void adminDeleteComment(id)
  }
};

export function createModerationTargets(): ModerationTargets {
  const galleryImages = (ownerId: string, muralId: string) => {
    const ids = muralGalleryImageIds(muralId);
    const live = existingGalleryImageIds(ids);
    return ids.flatMap((id) => {
      const url = live.has(id) ? galleryImageUrl(ownerId, id) : null;
      return url === null ? [] : [{ kind: "gallery" as const, id, url }];
    });
  };

  return {
    resolve(type, key) {
      const found = kinds[type].find(key);
      return found && { type, id: found.id, ownerId: found.ownerId, ownerUsername: resolvePublicReaderProfile(found.ownerId)?.username ?? null, title: found.title };
    },
    exists: (type, id) => kinds[type].exists(id),
    url(type, key) {
      const { path } = kinds[type];
      return path === null ? null : `${env.FRONTEND_URL}${path}/${encodeURIComponent(key)}`;
    },
    takeDownPage(target) {
      kinds[target.type].takeDown(target.id);
      if (target.type === "mural" && profileMuralId(target.ownerId) === target.id) adminUnpublishProfile(target.ownerId);
    },
    images(target) {
      if (target.type === "mural") return galleryImages(target.ownerId, target.id);
      if (target.type !== "profile") return [];
      const avatarUrl = resolvePublicReaderProfile(target.id)?.avatarUrl;
      const avatarId = findAvatarId(target.id);
      const muralId = profileMuralId(target.id);
      return [...(avatarUrl && avatarId ? [{ kind: "avatar" as const, id: avatarId, url: avatarUrl }] : []), ...(muralId ? galleryImages(target.ownerId, muralId) : [])];
    },
    async removeImage(target, image) {
      if (image.kind === "avatar") return (await adminRemoveAvatar(target.ownerId, image.id)) ?? [];
      const stale = await adminDeleteGalleryImage(image.id);
      clearMuralCoverImage(image.id);
      return stale ?? [];
    }
  };
}
