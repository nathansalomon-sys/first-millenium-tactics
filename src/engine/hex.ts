/**
 * Hex grid math in axial coordinates (q, r).
 *
 * Reference: https://www.redblobgames.com/grids/hexagons/
 *
 * Everything here is pure and orientation-agnostic except the compass names in
 * DIRECTION_NAMES, which assume pointy-top hexes with r growing downward
 * (decided 2026-12-10, see docs/DECISIONS.md).
 */

export interface Hex {
  readonly q: number;
  readonly r: number;
}

/** A hexside direction, 0–5, going clockwise from East on a pointy-top grid. Unit facing is a corner: see facing.ts. */
export type Direction = 0 | 1 | 2 | 3 | 4 | 5;

export const DIRECTIONS: readonly Direction[] = [0, 1, 2, 3, 4, 5];

export const DIRECTION_NAMES = ['E', 'SE', 'SW', 'W', 'NW', 'NE'] as const;

const DIRECTION_VECTORS: readonly Hex[] = [
  { q: 1, r: 0 }, // 0 E
  { q: 0, r: 1 }, // 1 SE
  { q: -1, r: 1 }, // 2 SW
  { q: -1, r: 0 }, // 3 W
  { q: 0, r: -1 }, // 4 NW
  { q: 1, r: -1 }, // 5 NE
];

export function hex(q: number, r: number): Hex {
  return { q, r };
}

export function hexEquals(a: Hex, b: Hex): boolean {
  return a.q === b.q && a.r === b.r;
}

/** Stable string key, for Maps and Sets. */
export function hexKey(h: Hex): string {
  return `${h.q},${h.r}`;
}

export function hexAdd(a: Hex, b: Hex): Hex {
  return { q: a.q + b.q, r: a.r + b.r };
}

export function directionVector(direction: Direction): Hex {
  // The index is always 0–5, so the lookup cannot miss.
  return DIRECTION_VECTORS[direction] as Hex;
}

export function neighbor(h: Hex, direction: Direction): Hex {
  return hexAdd(h, directionVector(direction));
}

export function neighbors(h: Hex): Hex[] {
  return DIRECTIONS.map((d) => neighbor(h, d));
}

/** Number of hex steps between two hexes. */
export function hexDistance(a: Hex, b: Hex): number {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

/** Direction from `from` to an adjacent hex `to`, or null if they are not adjacent. */
export function directionTo(from: Hex, to: Hex): Direction | null {
  for (const d of DIRECTIONS) {
    if (hexEquals(neighbor(from, d), to)) return d;
  }
  return null;
}

/** Rotate a facing by a number of hexsides (positive = clockwise). */
export function rotate(direction: Direction, steps: number): Direction {
  return ((((direction + steps) % 6) + 6) % 6) as Direction;
}

export function opposite(direction: Direction): Direction {
  return rotate(direction, 3);
}

/**
 * Rectangular maps are stored as (col, row) in "odd-r" offset coordinates:
 * odd rows are shoved half a hex to the right. The engine works in axial.
 */
export interface Offset {
  readonly col: number;
  readonly row: number;
}

export function offsetToAxial(o: Offset): Hex {
  return { q: o.col - (o.row - (o.row & 1)) / 2, r: o.row };
}

export function axialToOffset(h: Hex): Offset {
  return { col: h.q + (h.r - (h.r & 1)) / 2, row: h.r };
}

/** Every hex within `radius` steps of `center`, the center included. */
export function hexesInRange(center: Hex, radius: number): Hex[] {
  const result: Hex[] = [];
  for (let dq = -radius; dq <= radius; dq++) {
    const low = Math.max(-radius, -dq - radius);
    const high = Math.min(radius, -dq + radius);
    for (let dr = low; dr <= high; dr++) result.push({ q: center.q + dq, r: center.r + dr });
  }
  return result;
}

/**
 * The hexes a straight line from `a` to `b` passes through, both ends included.
 * Points exactly on a hex edge are nudged the same way every time, so the line
 * is always the same (Red Blob Games' "line drawing"). `side` -1 nudges the
 * other way, giving the line through the hexes on the other side of each edge.
 */
export function hexLine(a: Hex, b: Hex, side: 1 | -1 = 1): Hex[] {
  const n = hexDistance(a, b);
  if (n === 0) return [{ q: a.q, r: a.r }];
  const nudge = 1e-6 * side;
  const result: Hex[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    result.push(hexRound(a.q + nudge + (b.q - a.q) * t, a.r + nudge + (b.r - a.r) * t));
  }
  return result;
}

/** Rounds fractional axial coordinates to the hex that contains them. */
export function hexRound(q: number, r: number): Hex {
  const s = -q - r;
  let rq = Math.round(q);
  let rr = Math.round(r);
  const rs = Math.round(s);
  const dq = Math.abs(rq - q);
  const dr = Math.abs(rr - r);
  const ds = Math.abs(rs - s);
  if (dq > dr && dq > ds) rq = -rr - rs;
  else if (dr > ds) rr = -rq - rs;
  // Normalise -0 to 0 so results compare and print cleanly.
  return { q: rq + 0, r: rr + 0 };
}
