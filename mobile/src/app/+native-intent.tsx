import { redirectNativeIntent } from "../features/auth/nativeIntent";

export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  return redirectNativeIntent(path, initial);
}
