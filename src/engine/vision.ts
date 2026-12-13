/**
 * Fog of war (GDD → Fog of war & visibility).
 *
 * A player sees an enemy when at least one of their units on the board has it
 * within vision range and line of sight:
 * - vision range: from the unit type (infantry 4, archers 5, cavalry 6), +2
 *   when the viewer stands higher than the hex it looks at (read the same way
 *   as the archers' higher-ground range bonus);
 * - line of sight: the same rule as volleys (src/engine/sight.ts);
 * - a unit inside woods is seen only from an adjacent hex.
 *
 * Fog can be switched off for testing (Nathan, 2026-12-10): with
 * `state.fog` false or missing, every unit is visible.
 *
 * Last-known markers: at the end of each turn (phase 7) each player's memory
 * of enemies is updated. A visible enemy is recorded where it stands; an enemy
 * out of sight keeps its last record, which the board draws as a ghost. A
 * ghost is dropped once its hex is in sight again and the enemy is not there,
 * or once that enemy has been destroyed or has fled.
 */
import { rules, sizes, terrain, units } from '../data';
import type { Facing } from './facing';
import { type Hex, hexDistance, hexKey, hexesInRange } from './hex';
import { type GameMap, type PlayerId, PLAYERS, allHexes, cellAt, isOnMap } from './map';
import { lineOfSight } from './sight';
import { type MatchState, type Unit, isOnBoard } from './unit';

/** What a player remembers of an enemy they saw. */
export interface Sighting {
  readonly unitId: string;
  readonly type: Unit['type'];
  readonly size: Unit['size'];
  readonly position: Hex;
  readonly facing: Facing;
  readonly routing: boolean;
  /** The turn at the end of which it was last seen (0: at the start of the match). */
  readonly turn: number;
}

export type Memory = Readonly<Record<PlayerId, readonly Sighting[]>>;

export function fogOn(state: MatchState): boolean {
  return state.fog === true;
}

/** How far `viewer`, standing at `from`, can see toward `to`. */
export function visionRange(map: GameMap, viewer: Unit, from: Hex, to: Hex): number {
  const high = (cellAt(map, from)?.elevation ?? 0) > (cellAt(map, to)?.elevation ?? 0);
  return units[viewer.type].vision + (high ? rules.elevation.visionBonusFromHigherGround : 0);
}

/** True if `viewer` can see hex `to` from where it stands. */
export function canSee(map: GameMap, viewer: Unit, to: Hex): boolean {
  const from = viewer.position;
  const d = hexDistance(from, to);
  if (d === 0) return true;
  if (d > visionRange(map, viewer, from, to)) return false;
  const cell = cellAt(map, to);
  if (cell === null) return false;
  if (
    terrain[cell.terrain as keyof typeof terrain].blocksLineOfSight === 'beyondFirstWoodsHex' &&
    d > 1
  )
    return false; // inside woods: seen only from next door
  return lineOfSight(map, from, to);
}

/** Every hex a player's units can see, by hex key. All hexes with fog off. */
export function visibleHexes(state: MatchState, player: PlayerId): Set<string> {
  const seen = new Set<string>();
  const viewers = state.units.filter((u) => u.owner === player && isOnBoard(u));
  const maxVision =
    Math.max(...Object.values(units).map((t) => t.vision)) +
    rules.elevation.visionBonusFromHigherGround;
  for (const v of viewers) {
    for (const h of hexesInRange(v.position, maxVision)) {
      if (!isOnMap(state.map, h)) continue;
      const key = hexKey(h);
      if (!seen.has(key) && (!fogOn(state) || canSee(state.map, v, h))) seen.add(key);
    }
  }
  if (!fogOn(state)) for (const h of allHexes(state.map)) seen.add(hexKey(h));
  return seen;
}

/** True if `player` can see `unit` (always true for their own units, or with fog off). */
export function isVisibleTo(state: MatchState, player: PlayerId, unit: Unit): boolean {
  if (unit.owner === player || !fogOn(state)) return true;
  return state.units.some(
    (v) => v.owner === player && isOnBoard(v) && canSee(state.map, v, unit.position),
  );
}

/**
 * The match as `player` knows it: enemies they cannot see are left out, and
 * the ones they can see carry only what the GDD lets them know (type, size,
 * facing, routing and an endurance band). Their HP shows as full, their
 * endurance as a stand-in value inside its band, and their ammo, rally count
 * and last order are blanked. Orders are planned and checked against this
 * view, so a hidden enemy never shows through the move range.
 */
export function viewFor(state: MatchState, player: PlayerId): MatchState {
  if (!fogOn(state)) return state;
  return {
    ...state,
    units: state.units
      .filter((u) => !isOnBoard(u) || isVisibleTo(state, player, u))
      .map((u) => (u.owner === player || !isOnBoard(u) ? u : masked(u))),
  };
}

/** An enemy as seen through fog of war: only the GDD's visible facts are true. */
function masked(enemy: Unit): Unit {
  const { freshAbove, shakenBelow } = rules.visibility.enduranceBands;
  const band = enduranceBand(enemy.endurance);
  const endurance =
    band === 'Fresh'
      ? units[enemy.type].endurance
      : band === 'Worn'
        ? (freshAbove + shakenBelow) / 2
        : shakenBelow / 2;
  return {
    ...enemy,
    hp: sizes[enemy.size].hp,
    endurance,
    ammo: 0,
    quietTurns: 0,
    lowHpRoutUsed: false,
    lastOrder: null,
    general: null,
  };
}

/** Phase 7: update both players' memory of enemies after the turn. */
export function updateMemory(state: MatchState): MatchState {
  const previous = state.lastSeen ?? { A: [], B: [] };
  const lastSeen = {} as Record<PlayerId, readonly Sighting[]>;
  for (const player of PLAYERS) {
    const seen = visibleHexes(state, player);
    const records = new Map(previous[player].map((s) => [s.unitId, s]));
    for (const enemy of state.units) {
      if (enemy.owner === player) continue;
      if (!isOnBoard(enemy)) {
        records.delete(enemy.id);
      } else if (isVisibleTo(state, player, enemy)) {
        records.set(enemy.id, {
          unitId: enemy.id,
          type: enemy.type,
          size: enemy.size,
          position: enemy.position,
          facing: enemy.facing,
          routing: enemy.status === 'routing',
          turn: state.turn,
        });
      } else {
        const old = records.get(enemy.id);
        // The ghost's hex is in sight and the enemy is not there: forget it.
        if (old !== undefined && seen.has(hexKey(old.position))) records.delete(enemy.id);
      }
    }
    lastSeen[player] = [...records.values()].sort((a, b) => (a.unitId < b.unitId ? -1 : 1));
  }
  return { ...state, lastSeen };
}

/** Ghost markers for `player`: remembered enemies they cannot see now. */
export function ghosts(state: MatchState, player: PlayerId): Sighting[] {
  if (!fogOn(state)) return [];
  const byId = new Map(state.units.map((u) => [u.id, u]));
  return (state.lastSeen?.[player] ?? []).filter((s) => {
    const u = byId.get(s.unitId);
    return u === undefined || !isVisibleTo(state, player, u);
  });
}

/** Endurance band shown for an enemy (GDD: Fresh above 66, Worn 33–66, Shaken below 33). */
export function enduranceBand(endurance: number): 'Fresh' | 'Worn' | 'Shaken' {
  const { freshAbove, shakenBelow } = rules.visibility.enduranceBands;
  return endurance > freshAbove ? 'Fresh' : endurance < shakenBelow ? 'Shaken' : 'Worn';
}
