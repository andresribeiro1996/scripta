import { requireOptionalNativeModule } from "expo-modules-core";

type GoogleCredentialModule = {
  signIn(serverClientId: string, nonce: string): Promise<string>;
};

const nativeModule =
  requireOptionalNativeModule<GoogleCredentialModule>("GoogleCredential");

export function signIn(serverClientId: string, nonce: string): Promise<string> {
  if (!nativeModule) {
    return Promise.reject(new Error("GoogleCredential native module is unavailable"));
  }
  return nativeModule.signIn(serverClientId, nonce);
}
