export function scaleBoundaries(points: number[], viewHeight: number, imageHeight: number): number[] {
  return points.map((point) => Math.round(point * imageHeight / viewHeight));
}
