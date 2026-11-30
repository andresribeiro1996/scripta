import * as Crypto from "expo-crypto";
import * as WebBrowser from "expo-web-browser";
import { API_URL } from "../../core/config";
import { authorizationCodeFromGoogleRedirect } from "./googleSignInResult";
import { deriveCodeChallenge, generateCodeVerifier } from "./pkce";

const GOOGLE_REDIRECT_URI = "https://atmyshelf.com/oauth-redirect";

export class GoogleSignInCancelledError extends Error {}

export interface GoogleAuthorizationCode {
  code: string;
  codeVerifier: string;
}

export async function startGoogleSignIn(): Promise<GoogleAuthorizationCode> {
  const codeVerifier = generateCodeVerifier();
  const codeChallenge = await deriveCodeChallenge(codeVerifier);
  const clientState = Crypto.randomUUID();

  const authUrl = new URL(`${API_URL}/auth/google`);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("redirect_target", GOOGLE_REDIRECT_URI);
  authUrl.searchParams.set("client_state", clientState);

  const result = await WebBrowser.openAuthSessionAsync(authUrl.toString(), GOOGLE_REDIRECT_URI);

  if (result.type !== "success") {
    throw new GoogleSignInCancelledError("Google sign-in was cancelled.");
  }

  const code = authorizationCodeFromGoogleRedirect(result.url, clientState);

  return { code, codeVerifier };
}
