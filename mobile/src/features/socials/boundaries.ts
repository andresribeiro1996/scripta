const MAX_BOUNDARIES = 200;

export function scaleBoundaries(points: number[], viewHeight: number, imageHeight: number): number[] {
  const scaled = points.map((point) => Math.round(point * imageHeight / viewHeight));
  if (scaled.length <= MAX_BOUNDARIES) return scaled;
  return Array.from({ length: MAX_BOUNDARIES }, (_, index) => scaled[Math.ceil((index + 1) * scaled.length / MAX_BOUNDARIES) - 1]);
}

export function onceAsync<T>(create: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => {
    if (!pending) pending = create().catch((reason) => { pending = null; throw reason; });
    return pending;
  };
}
