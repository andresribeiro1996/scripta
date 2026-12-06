export function isSameUsername(owner: string | null | undefined, viewer: string | null | undefined): boolean {
  return Boolean(owner) && owner === viewer;
}
