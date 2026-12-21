/**
 * Movement costs over terrain and elevation, and cheapest paths between hexes.
 *
 * GDD → Board & terrain: open 1, woods 2 (cavalry 3), +1 when moving uphill,
 * normal downhill, river and mountain impassable. All numbers come from
 * src/data/terrain.json and rules.json → elevation.
 *
 * Units blocking hexes, turning costs and "stop next to an enemy" belong to the
 * movement-range ticket and are not handled here.
 */
import { rules, terrain, type UnitType } from '../data';
import { type Hex, hexDistance, hexEquals, hexKey, neighbors } from './hex';
import { cellAt } from './map';
import type { GameMap } from './map';

/**
 * MP a unit of `unitType` pays to step from `from` into the adjacent hex `to`,
 * or null if it cannot enter `to` (off the map, impassable, or too steep).
 *
 * A unit changes at most `rules.elevation.maxLevelChangePerStep` levels in one
 * step, up or down (Nathan, issue #58): to go between level 0 and level 2 it
 * must cross a level-1 hex. Moving uphill adds
 * `rules.elevation.uphillMoveCost` per step (the GDD's "+1 when moving uphill").
 */
export function stepCost(map: GameMap, from: Hex, to: Hex, unitType: UnitType): number | null {
  const source = cellAt(map, from);
  const target = cellAt(map, to);
  if (source === null || target === null) return null;
  const t = terrain[target.terrain];
  if (!t.passable || !('moveCost' in t)) return null;
  const costs: { default: number } & Partial<Record<UnitType, number>> = t.moveCost;
  const base = costs[unitType] ?? costs.default;
  const climb = target.elevation - source.elevation;
  if (Math.abs(climb) > rules.elevation.maxLevelChangePerStep) return null;
  const uphill = climb > 0 ? rules.elevation.uphillMoveCost : 0;
  return base + uphill;
}

export interface Path {
  /** Hexes from start to goal, both included. */
  readonly hexes: readonly Hex[];
  /** Total MP to walk it. */
  readonly cost: number;
}

/**
 * Cheapest path for a unit of `unitType` from `start` to `goal` (A* search),
 * or null if the goal cannot be reached. Ties are broken the same way every
 * run, so the same inputs always give the same path.
 */
export function findPath(map: GameMap, start: Hex, goal: Hex, unitType: UnitType): Path | null {
  if (cellAt(map, start) === null || cellAt(map, goal) === null) return null;
  if (hexEquals(start, goal)) return { hexes: [start], cost: 0 };

  interface Node {
    hex: Hex;
    g: number;
    f: number;
    order: number;
  }
  const best = new Map<string, number>([[hexKey(start), 0]]);
  const cameFrom = new Map<string, Hex>();
  let order = 0;
  const open: Node[] = [{ hex: start, g: 0, f: hexDistance(start, goal), order: order++ }];

  while (open.length > 0) {
    // Lowest estimated total first; on a tie, the node found earliest.
    open.sort((a, b) => a.f - b.f || a.order - b.order);
    const current = open.shift()!;
    if (current.g > (best.get(hexKey(current.hex)) ?? Infinity)) continue;
    if (hexEquals(current.hex, goal)) {
      return { hexes: rebuild(cameFrom, goal), cost: current.g };
    }
    for (const next of neighbors(current.hex)) {
      const step = stepCost(map, current.hex, next, unitType);
      if (step === null) continue;
      const g = current.g + step;
      const key = hexKey(next);
      if (g < (best.get(key) ?? Infinity)) {
        best.set(key, g);
        cameFrom.set(key, current.hex);
        // Every step costs at least 1 MP, so hex distance never overestimates.
        open.push({ hex: next, g, f: g + hexDistance(next, goal), order: order++ });
      }
    }
  }
  return null;
}

function rebuild(cameFrom: Map<string, Hex>, goal: Hex): Hex[] {
  const hexes = [goal];
  let previous = cameFrom.get(hexKey(goal));
  while (previous !== undefined) {
    hexes.unshift(previous);
    previous = cameFrom.get(hexKey(previous));
  }
  return hexes;
}
