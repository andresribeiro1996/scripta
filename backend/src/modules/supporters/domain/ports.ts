export type GiftSource = "stripe" | "play";

export interface Gift {
  id: string;
  userId: string;
  source: GiftSource;
  externalId: string;
  amountCents: number;
  currency: string;
  createdAt: string;
}

export interface SupportersRepository {
  insertGift(gift: Gift): boolean;
  revoke(source: GiftSource, externalId: string, at: string): void;
  latestLiveGiftAt(userId: string): string | null;
  latestGiftAtPerUser(since: string): Array<{ userId: string; at: string }>;
  deleteUserData(userId: string): void;
}
