/**
 * Line of sight (GDD → Fog of war & visibility; exact rule decided 2026-12-10).
 * Used by volleys now and by fog of war later.
 *
 * The sight line runs from hex center to hex center. A hex in between blocks
 * it if it is:
 * - a mountain;
 * - higher than both ends;
 * - woods, unless the viewer stands higher than the woods hex.
 * The target hex itself never blocks, so archers can shoot into the first
 * woods hex. Where the line runs exactly along a hex edge, it is clear if
 * either side is clear.
 */
import { generalBuffs, rules, terrain, units } from '../data';
import { type Hex, hexDistance, hexLine } from './hex';
import { type GameMap, cellAt } from './map';
import type { MatchState, Unit } from './unit';

export function lineOfSight(map: GameMap, from: Hex, to: Hex): boolean {
  return clearAlong(map, hexLine(from, to, 1)) || clearAlong(map, hexLine(from, to, -1));
}

function clearAlong(map: GameMap, line: readonly Hex[]): boolean {
  const from = cellAt(map, line[0]!);
  const to = cellAt(map, line[line.length - 1]!);
  if (from === null || to === null) return false;
  const top = Math.max(from.elevation, to.elevation);
  for (const h of line.slice(1, -1)) {
    const cell = cellAt(map, h);
    if (cell === null) return false;
    const t = terrain[cell.terrain as keyof typeof terrain];
    if (t.blocksLineOfSight === true) return false;
    if (cell.elevation > top) return false;
    if (t.blocksLineOfSight === 'beyondFirstWoodsHex' && from.elevation <= cell.elevation)
      return false;
  }
  return true;
}

/** Longest volley range from `from` at `to`: +1 when shooting from higher ground. */
export function volleyRange(map: GameMap, shooter: Unit, from: Hex, to: Hex): [number, number] {
  const volley = units[shooter.type].volley;
  if (volley === null) return [0, -1];
  const high = (cellAt(map, from)?.elevation ?? 0) > (cellAt(map, to)?.elevation ?? 0);
  const bonus = high ? rules.elevation.archerRangeBonusFromHigherGround : 0;
  return [
    volley.rangeMin,
    volley.rangeMax + bonus + generalBuffs(shooter.general).volleyRangeBonus,
  ];
}

/** Why `shooter`, standing at `from`, cannot volley at `to`, or null if it can. */
export function volleyProblem(state: MatchState, shooter: Unit, from: Hex, to: Hex): string | null {
  if (cellAt(state.map, to) === null) return 'The target hex is off the map';
  const [min, max] = volleyRange(state.map, shooter, from, to);
  const d = hexDistance(from, to);
  if (d < min || d > max) return `Target is ${d} hexes away; volley range is ${min}–${max}`;
  if (!lineOfSight(state.map, from, to)) return 'The target hex is out of sight';
  return null;
}
