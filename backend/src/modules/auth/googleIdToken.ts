import { gaxios, type TokenPayload } from "google-auth-library";

export class GoogleIdTokenInvalidError extends Error {}

export class GoogleNoEmailError extends Error {}

export async function googleProfileFromIdToken(
  idToken: string,
  verify: (idToken: string) => Promise<TokenPayload | undefined>,
  consumeNonce: (nonce: string) => boolean
): Promise<{ googleId: string; email: string }> {
  let payload: TokenPayload | undefined;
  try {
    payload = await verify(idToken);
  } catch (error) {
    if (error instanceof gaxios.GaxiosError) throw error;
    throw new GoogleIdTokenInvalidError("Google ID token failed verification.", { cause: error });
  }
  if (!payload) throw new GoogleIdTokenInvalidError("Google ID token has no payload.");
  if (!payload.nonce || !consumeNonce(payload.nonce)) throw new GoogleIdTokenInvalidError("Google ID token nonce is missing, expired or already used.");
  if (!payload.email || payload.email_verified !== true) throw new GoogleNoEmailError("Google account has no verified email.");
  return { googleId: payload.sub, email: payload.email };
}
