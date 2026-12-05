import { t } from "../../i18n";

export class GoogleSignInCancelledError extends Error {}

export function toGoogleSignInError(error: unknown): Error {
  if (typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ERR_CANCELLED") {
    return new GoogleSignInCancelledError("Google sign-in was cancelled.");
  }
  return new Error(t("shell.googleSignInFailed"), { cause: error });
}
