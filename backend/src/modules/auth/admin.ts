import { env } from "../../config/env.js";

export function isAdminUser(userId: string): boolean {
  return Boolean(env.ADMIN_USER_ID) && userId === env.ADMIN_USER_ID;
}
