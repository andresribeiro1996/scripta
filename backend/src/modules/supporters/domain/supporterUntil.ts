export function supporterUntil(latest: string | null, now: Date): string | null {
  if (!latest) return null;
  const until = new Date(latest);
  until.setUTCFullYear(until.getUTCFullYear() + 1);
  return until.getTime() > now.getTime() ? until.toISOString() : null;
}

export function liveSince(now: Date): string {
  const since = new Date(now);
  since.setUTCFullYear(since.getUTCFullYear() - 1);
  since.setUTCDate(since.getUTCDate() - 1);
  return since.toISOString();
}
