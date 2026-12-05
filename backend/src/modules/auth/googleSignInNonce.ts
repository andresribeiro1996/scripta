import { randomBytes } from "node:crypto";

const NONCE_TTL_MS = 10 * 60 * 1000;

const nonces = new Map<string, number>();

function sweepExpired(): void {
  const now = Date.now();
  for (const [nonce, expiresAt] of nonces) {
    if (expiresAt <= now) nonces.delete(nonce);
  }
}

export function createGoogleSignInNonce(): string {
  sweepExpired();
  const nonce = randomBytes(32).toString("base64url");
  nonces.set(nonce, Date.now() + NONCE_TTL_MS);
  return nonce;
}

export function consumeGoogleSignInNonce(nonce: string): boolean {
  const expiresAt = nonces.get(nonce);
  if (expiresAt === undefined) return false;
  nonces.delete(nonce);
  return expiresAt > Date.now();
}
