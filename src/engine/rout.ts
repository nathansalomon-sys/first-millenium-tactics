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
 * A router may run through a friend's hex (Nathan, 2026-12-11: "Yes, and
 * disorder them") if it can step out again into a free hex the same turn; it
 * never ends there. It takes a free hex when one is as close to home. Each
 * friend it passes through loses 10 endurance in the status phase.
 *
 * Routing units move one at a time in unit-id order, so the result never
 * depends on the order units are listed in. With fog of war on, a router
 * steers away only from the enemies its own side can see (GDD: "the nearest
 * visible enemy").
 */
import { rules } from '../data';
import { facingAfterStep } from './facing';
import { type Hex, axialToOffset, directionTo, hexDistance, hexKey, neighbors } from './hex';
import { type GameMap, type PlayerId, allHexes, deploymentZone, isPassable } from './map';
import { stepCost } from './movement';
import { adjacentEnemies } from './range';
import { isVisibleTo } from './vision';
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
  | { readonly kind: 'cornered'; readonly unitId: string }
  /** The router ran through a friend's hex, which disorders the friend (Nathan, 2026-12-11). */
  | { readonly kind: 'passed-through'; readonly unitId: string; readonly friendId: string };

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
      // Inside a friend's hex it must step out into a free hex.
      const inFriend = units.some(
        (u) => u.id !== id && isOnBoard(u) && hexKey(u.position) === hexKey(unit.position),
      );
      const next = bestStep(now, unit, home, here, mp, steps === 0, !inFriend);
      if (next === null) break;
      const friend = unitAt(now, next.hex);
      if (friend !== undefined)
        events.push({ kind: 'passed-through', unitId: id, friendId: friend.id });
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

/**
 * The step a routing unit takes next, or null if it has none it can afford.
 * The first step of the turn is always affordable (Nathan, 2026-12-11). With
 * `throughFriends`, a friend's hex counts if the unit can step out of it into
 * a free hex with the MP left; a free hex wins when it is as close to home.
 */
function bestStep(
  state: MatchState,
  unit: Unit,
  home: Map<string, number>,
  here: number,
  mp: number,
  first: boolean,
  throughFriends: boolean,
): { hex: Hex; cost: number } | null {
  const enemies = state.units.filter(
    (u) => u.owner !== unit.owner && isOnBoard(u) && isVisibleTo(state, unit.owner, u),
  );
  const nearestEnemy = (h: Hex): number =>
    Math.min(Infinity, ...enemies.map((e) => hexDistance(h, e.position)));
  let best: { hex: Hex; cost: number; away: number; through: boolean } | null = null;
  for (const h of neighbors(unit.position)) {
    const cost = stepCost(state.map, unit.position, h, unit.type);
    if (cost === null || (!first && cost > mp)) continue;
    const homeLeft = home.get(hexKey(h)) ?? Infinity;
    if (homeLeft >= here) continue;
    if (adjacentEnemies(state, unit, h).length > 0) continue;
    const occupant = unitAt(state, h);
    if (occupant !== undefined && occupant.id !== unit.id) {
      if (!throughFriends || occupant.owner !== unit.owner) continue;
      // It must be able to step out again, into a free hex, this turn.
      const left = Math.max(0, mp - cost);
      const inside = { ...unit, position: h };
      if (bestStep(state, inside, home, homeLeft, left, false, false) === null) continue;
    }
    const through = occupant !== undefined && occupant.id !== unit.id;
    const away = nearestEnemy(h);
    // Nearer home first, then a free hex over a friend's, then farther from the
    // enemy; neighbors() order breaks ties.
    const bestLeft = best === null ? Infinity : home.get(hexKey(best.hex))!;
    if (
      best === null ||
      homeLeft < bestLeft ||
      (homeLeft === bestLeft && best.through && !through) ||
      (homeLeft === bestLeft && best.through === through && away > best.away)
    )
      best = { hex: h, cost, away, through };
  }
  return best === null ? null : { hex: best.hex, cost: best.cost };
}
