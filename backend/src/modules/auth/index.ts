// Public interface of the auth module. Everything else in modules/auth/
// — domain/ (ports, types, errors), adapters/sqlite/ (the concrete
// storage), service.ts, tokens.ts, routes.ts, guard.ts, plugin.ts — is
// this module's private implementation. No other module should import
// from those directly. Import only from here:
//
//   import { registerAuthModule, authGuard } from "../../modules/auth/index.js";
//
// This file, plus Fastify's plugin encapsulation (see plugin.ts) and the
// hexagonal split within the module (domain/ knows nothing about
// adapters/sqlite/, only plugin.ts wires them together), is what keeps
// auth an isolated module rather than just a folder-naming convention:
// code outside modules/auth/ has no path to its database connection, its
// JWT secret, or its route internals — only to the two things exported
// below.

export { authPlugin as registerAuthModule, adminRemoveAvatar } from "./plugin.js";
export { isAdminUser } from "./admin.js";
export { authGuard, getOptionalAuthenticatedUser, rateLimitKey } from "./guard.js";
export { emailEnabled, sendAccountEmail } from "./email.js";
export { renderEmail } from "./emailLayout.js";
export type { AuthenticatedUser } from "./domain/types.js";
export { EmailUnverifiedError } from "../../emailUnverified.js";
export { EmailInUseError, InvalidCredentialsError } from "./domain/errors.js";
export {
  resolvePublicReaderProfile,
  resolvePublicReaderProfiles,
  findAvatarId,
  findSavedLocale,
  userHasUsername,
  isEmailVerified,
  userExists,
  findUserIdByUsername,
  usernameTaken,
  searchUsernameOwners,
  getDashboardSeenAt,
  setDashboardSeenAt,
  getUserTheme,
  readerNumberOf,
  getUserContact
} from "./publicProfile.js";
