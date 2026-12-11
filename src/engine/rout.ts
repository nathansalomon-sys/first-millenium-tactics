/**
 * Rout movement (GDD → Resolution phases → 1; Rout). Routing units flee
 * before anyone else moves, with their MP −1 (minimum 1).
 *
 * Direction (decided 2026-12-10, "home edge first"): a routing unit takes the
 * shortest way to its own map edge, the edge nearest its deployment zone.
 * Each step must bring it closer to that edge and must not end next to a
 * steady enemy; among such steps it prefers the one farthest from the nearest
 * enemy. Its first step each turn is always allowed, whatever the hex costs,
 * as with disengaging (Nathan, 2026-12-11), so a slow unit is never stuck in
 * front of woods. A unit on its edge with MP left runs off the map and is gone, its
 * remaining HP lost. A routing unit that cannot take even its first step is
 * cornered: it stays put, and in melee it strikes the weakest adjacent enemy
 * in any arc at ×0.25 (decided 2026-12-10, see src/engine/melee.ts).
 *
 * Routing units move one at a time in unit-id order, so the result never
 * depends on the order units are listed in. Fog of war is not built yet, so
 * every enemy counts as visible.
 */
import { rules } from '../data';
import { facingAfterStep } from './facing';
import { type Hex, axialToOffset, directionTo, hexDistance, hexKey, neighbors } from './hex';
import { type GameMap, type PlayerId, allHexes, deploymentZone, isPassable } from './map';
import { stepCost } from './movement';
import { adjacentEnemies } from './range';
import type { TurnResult } from './resolve';
import { type MatchState, type Unit, isOnBoard, mpOf, unitAt } from './unit';

export type RoutEvent =
  | {
      readonly kind: 'fled';
      readonly unitId: string;
      readonly from: Hex;
      readonly to: Hex;
      readonly facing: Unit['facing'];
    }
  | { readonly kind: 'left-map'; readonly unitId: string; readonly from: Hex }
  | { readonly kind: 'cornered'; readonly unitId: string };

/** MP a routing unit has to flee with. */
export function routMp(unit: Unit): number {
  return Math.max(rules.rout.minMp, mpOf(unit) + rules.rout.mpModifier);
}

/** The map edge nearest a player's deployment zone: the hexes along it. */
export function homeEdge(map: GameMap, player: PlayerId): Hex[] {
  const zone = deploymentZone(map, player).map(axialToOffset);
  const avg = (f: (o: { col: number; row: number }) => number): number =>
    zone.reduce((sum, o) => sum + f(o), 0) / zone.length;
  const col = avg((o) => o.col);
  const row = avg((o) => o.row);
  const edges = [
    { gap: row, onEdge: (o: { row: number }) => o.row === 0 },
    { gap: map.height - 1 - row, onEdge: (o: { row: number }) => o.row === map.height - 1 },
    { gap: col, onEdge: (o: { col: number }) => o.col === 0 },
    { gap: map.width - 1 - col, onEdge: (o: { col: number }) => o.col === map.width - 1 },
  ];
  const nearest = edges.reduce((best, e) => (e.gap < best.gap ? e : best));
  return allHexes(map).filter((h) => {
    const o = axialToOffset(h);
    return nearest.onEdge(o) && isPassable(map, h);
  });
}

/**
 * MP from every hex to a player's home edge (0 on the edge itself), for a
 * unit type, ignoring other units. Unreachable hexes are left out.
 */
export function distanceHome(
  map: GameMap,
  player: PlayerId,
  type: Unit['type'],
): Map<string, number> {
  const dist = new Map<string, number>();
  const open: { hex: Hex; cost: number }[] = [];
  for (const h of homeEdge(map, player)) {
    dist.set(hexKey(h), 0);
    open.push({ hex: h, cost: 0 });
  }
  while (open.length > 0) {
    open.sort((a, b) => a.cost - b.cost);
    const { hex, cost } = open.shift()!;
    if (cost > (dist.get(hexKey(hex)) ?? Infinity)) continue;
    for (const from of neighbors(hex)) {
      const step = stepCost(map, from, hex, type);
      if (step === null) continue;
      const total = cost + step;
      if (total < (dist.get(hexKey(from)) ?? Infinity)) {
        dist.set(hexKey(from), total);
        open.push({ hex: from, cost: total });
      }
    }
  }
  return dist;
}

export function routPhase(state: MatchState): TurnResult {
  const events: RoutEvent[] = [];
  let units = state.units;
  const routers = state.units
    .filter((u) => u.status === 'routing')
    .map((u) => u.id)
    .sort();

  for (const id of routers) {
    let unit = units.find((u) => u.id === id)!;
    const home = distanceHome(state.map, unit.owner, unit.type);
    let mp = routMp(unit);
    let steps = 0;
    for (;;) {
      const now = { ...state, units };
      const here = home.get(hexKey(unit.position)) ?? Infinity;
      if (here === 0) {
        if (mp >= 1) {
          events.push({ kind: 'left-map', unitId: id, from: unit.position });
          unit = { ...unit, status: 'fled' };
        }
        break;
      }
      // The first step is always affordable; it then uses up the turn's MP.
      const next = bestStep(now, unit, home, here, steps === 0 ? Infinity : mp);
      if (next === null) break;
      const side = directionTo(unit.position, next.hex)!;
      const facing = facingAfterStep(unit.facing, side);
      events.push({ kind: 'fled', unitId: id, from: unit.position, to: next.hex, facing });
      unit = { ...unit, position: next.hex, facing };
      mp = steps === 0 ? Math.max(0, mp - next.cost) : mp - next.cost;
      steps++;
      units = units.map((u) => (u.id === id ? unit : u));
    }
    if (steps === 0 && unit.status === 'routing') events.push({ kind: 'cornered', unitId: id });
    units = units.map((u) => (u.id === id ? unit : u));
  }
  return { state: { ...state, units }, events };
}

/** The step a routing unit takes next, or null if it has none it can afford. */
function bestStep(
  state: MatchState,
  unit: Unit,
  home: Map<string, number>,
  here: number,
  mp: number,
): { hex: Hex; cost: number } | null {
  const enemies = state.units.filter((u) => u.owner !== unit.owner && isOnBoard(u));
  const nearestEnemy = (h: Hex): number =>
    Math.min(Infinity, ...enemies.map((e) => hexDistance(h, e.position)));
  let best: { hex: Hex; cost: number; away: number } | null = null;
  for (const h of neighbors(unit.position)) {
    const cost = stepCost(state.map, unit.position, h, unit.type);
    if (cost === null || cost > mp) continue;
    if ((home.get(hexKey(h)) ?? Infinity) >= here) continue;
    if (unitAt(state, h) !== undefined) continue;
    if (adjacentEnemies(state, unit, h).length > 0) continue;
    const away = nearestEnemy(h);
    // Nearer home first, then farther from the enemy; neighbors() order breaks ties.
    const homeLeft = home.get(hexKey(h))!;
    const bestLeft = best === null ? Infinity : home.get(hexKey(best.hex))!;
    if (best === null || homeLeft < bestLeft || (homeLeft === bestLeft && away > best.away))
      best = { hex: h, cost, away };
  }
  return best === null ? null : { hex: best.hex, cost: best.cost };
}
