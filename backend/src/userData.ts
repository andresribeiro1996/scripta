export interface UserDataOwner {
  erase(userId: string): void | Promise<void>;
  revokePublic?(userId: string): void;
}
