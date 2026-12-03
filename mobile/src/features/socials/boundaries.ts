export function scaleBoundaries(points: number[], viewHeight: number, imageHeight: number): number[] {
  return points.map((point) => Math.round(point * imageHeight / viewHeight));
}

export function onceAsync<T>(create: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => {
    if (!pending) pending = create().catch((reason) => { pending = null; throw reason; });
    return pending;
  };
}
