import { signIn } from "../../../modules/google-credential";
import { apiClient } from "../../core/api";
import { GoogleSignInCancelledError, toGoogleSignInError } from "./googleSignInError";

export { GoogleSignInCancelledError };

export async function startGoogleSignIn(): Promise<string> {
  const { nonce, clientId } = await apiClient.request<{ nonce: string; clientId: string }>(
    "/auth/google/native/nonce",
    { method: "POST" },
  );
  try {
    return await signIn(clientId, nonce);
  } catch (error) {
    throw toGoogleSignInError(error);
  }
}
