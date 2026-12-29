// How an arrow is drawn through the points the layout gives it (ux-layout.ts).

export type Box = { x: number; y: number; w: number; h: number };
export type Point = [number, number];

/**
 * A path through these points with rounded corners, and where its label goes: `at` when the layout placed it, else the
 * middle of segment `seg` when given, else the middle of its longest level stretch.
 */
export function cornered(points: Point[], r = 18, seg?: number, at?: Point): [string, number, number] {
  let d = `M ${points[0]![0]} ${points[0]![1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i - 1]!;
    const [x, y] = points[i]!;
    const [nx, ny] = points[i + 1]!;
    const a = Math.min(r, Math.hypot(x - px, y - py) / 2);
    const b = Math.min(r, Math.hypot(nx - x, ny - y) / 2);
    // Which way each run goes; a difference under a pixel is the same line, not a turn.
    const dir = (v: number) => (Math.abs(v) < 1 ? 0 : Math.sign(v));
    const ux = dir(x - px), uy = dir(y - py), vx = dir(nx - x), vy = dir(ny - y);
    d += ` L ${x - ux * a} ${y - uy * a} Q ${x} ${y} ${x + vx * b} ${y + vy * b}`;
  }
  const last = points[points.length - 1]!;
  d += ` L ${last[0]} ${last[1]}`;
  if (at) return [d, at[0], at[1]];
  const [p, q] = seg !== undefined ? [points[seg], points[seg + 1]] : [];
  if (p && q) return [d, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  let best: [number, number, number] = [0, points[0]![0], points[0]![1]];
  for (let i = 1; i < points.length; i++) {
    const [px, py] = points[i - 1]!;
    const [x, y] = points[i]!;
    if (py === y && Math.abs(x - px) > best[0]) best = [Math.abs(x - px), (px + x) / 2, y];
  }
  return [d, best[1], best[2]];
}
