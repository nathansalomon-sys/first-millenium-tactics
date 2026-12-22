/**
 * Placing an army in its deployment zone (GDD → Match flow, 3). Until players
 * place units by hand (issue #8), every army is auto-deployed here.
 *
 * The map's default army keeps the map's own starting layout. Any other army
 * fills the zone deterministically (issue #8 proposal), type by type in each
 * type's `deploy.order` (units.json): a `front` type takes the front-most, most
 * central free hexes, a `behind` type the most central hexes behind the front
 * rank. Today that is infantry in the front rank from the centre out, cavalry
 * next to them on the wings, archers in the rank behind. "Central" is measured
 * across the line between the two zones, so zones on any pair of opposite
 * edges work. Every unit faces the way the map's default army faces, which
 * points at the enemy's edge.
 */
import { UNIT_TYPES, units } from '../data';
import type { Army } from './army';
import { type MatchState, checkUnits } from './unit';
import { updateMemory } from './vision';
import { type Facing, arcOf } from './facing';
import { type Hex, axialToOffset, hexDistance, hexKey } from './hex';
import {
  type GameMap,
  type PlayerId,
  type StartingUnit,
  cellAt,
  deploymentZone,
  isPassable,
  opponent,
} from './map';

/** Where each unit of `army` starts, in the army's order. Throws if the zone is too small. */
export function autoDeploy(map: GameMap, player: PlayerId, army: Army): StartingUnit[] {
  const preset = map.defaultArmy[player];
  if (sameUnits(army, preset)) return [...preset];

  const zone = deploymentZone(map, player).filter((h) => isPassable(map, h));
  if (army.units.length > zone.length)
    throw new Error(`${army.units.length} units do not fit in a zone of ${zone.length} hexes`);
  const enemy = deploymentZone(map, opponent(player));
  const front = (h: Hex) => Math.min(...enemy.map((e) => hexDistance(h, e)));
  const across = acrossAxis(map, zone, enemy);
  const fromCentre = (h: Hex) => Math.abs(across(h) - across.centre);
  const slots = [...zone].sort(
    (a, b) => front(a) - front(b) || fromCentre(a) - fromCentre(b) || across(a) - across(b),
  );
  const facing = defaultFacing(map, player);

  const placed: (StartingUnit | null)[] = army.units.map(() => null);
  const free = [...slots];
  const frontRank = front(slots[0]!);
  // Type by type in deploy order: a front type takes the front-most, most
  // central free hex; a behind type the most central free hex behind the front rank.
  const order = [...UNIT_TYPES].sort((a, b) => units[a].deploy.order - units[b].deploy.order);
  for (const type of order) {
    army.units.forEach((u, i) => {
      if (u.type !== type) return;
      const behind =
        units[type].deploy.rank === 'behind' ? free.findIndex((h) => front(h) > frontRank) : -1;
      const [position] = free.splice(Math.max(0, behind), 1);
      placed[i] = { type: u.type, size: u.size, position: position!, facing };
    });
  }
  return placed as StartingUnit[];
}

/**
 * The offset coordinate that runs along the front line: the column when the two
 * zones face each other across rows (top and bottom edges), the row when they
 * face each other across columns (left and right edges). `centre` is the
 * middle of the map on that axis.
 */
function acrossAxis(
  map: GameMap,
  zone: readonly Hex[],
  enemy: readonly Hex[],
): ((h: Hex) => number) & { centre: number } {
  const mean = (hexes: readonly Hex[], f: (o: { col: number; row: number }) => number) =>
    hexes.reduce((s, h) => s + f(axialToOffset(h)), 0) / hexes.length;
  const dRow = Math.abs(mean(zone, (o) => o.row) - mean(enemy, (o) => o.row));
  const dCol = Math.abs(mean(zone, (o) => o.col) - mean(enemy, (o) => o.col));
  const byCol = dRow >= dCol;
  const f = (h: Hex) => (byCol ? axialToOffset(h).col : axialToOffset(h).row);
  return Object.assign(f, { centre: ((byCol ? map.width : map.height) - 1) / 2 });
}

function sameUnits(army: Army, preset: readonly StartingUnit[]): boolean {
  return (
    preset.length > 0 &&
    army.units.length === preset.length &&
    army.units.every((u, i) => u.type === preset[i]!.type && u.size === preset[i]!.size)
  );
}

/** For a map with no default army: the facing whose front arc covers the enemy zone's middle. */
function facingToward(zone: readonly Hex[], enemy: readonly Hex[]): Facing {
  const mid = (hexes: readonly Hex[]) => hexes[Math.floor(hexes.length / 2)]!;
  for (const f of [0, 1, 2, 3, 4, 5] as const) {
    if (arcOf(mid(zone), f, mid(enemy)) === 'front') return f;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Placing units by hand (issue #8)
// ---------------------------------------------------------------------------

/** Where one unit stands and which way it faces. */
export interface Placement {
  readonly position: Hex;
  readonly facing: Facing;
}

/** One entry per unit of the player's army, in army order; null while still in the roster. */
export type Slots = readonly (Placement | null)[];

/** Why the unit in slot `index` can't be placed on `hex`, or null if it can. */
export function placeProblem(
  map: GameMap,
  player: PlayerId,
  slots: Slots,
  index: number,
  hex: Hex,
): string | null {
  if (index < 0 || index >= slots.length) return 'No such unit';
  const cell = cellAt(map, hex);
  if (cell === undefined || cell === null) return 'Off the map';
  if (cell.zone !== player) return 'Outside your deployment zone';
  if (!isPassable(map, hex)) return 'Impassable ground';
  const taken = slots.some(
    (p, i) => i !== index && p !== null && hexKey(p.position) === hexKey(hex),
  );
  if (taken) return 'Another unit is already there';
  return null;
}

/** Places (or moves) slot `index` on `hex`; unchanged if that is not allowed. */
export function place(
  map: GameMap,
  player: PlayerId,
  slots: Slots,
  index: number,
  hex: Hex,
  facing: Facing,
): Slots {
  if (placeProblem(map, player, slots, index, hex) !== null) return slots;
  return slots.map((p, i) => (i === index ? { position: hex, facing: p?.facing ?? facing } : p));
}

/** Turns a placed unit one hex corner clockwise (+1) or anticlockwise (−1). */
export function rotate(slots: Slots, index: number, by: 1 | -1): Slots {
  return slots.map((p, i) =>
    i === index && p !== null ? { ...p, facing: ((((p.facing + by) % 6) + 6) % 6) as Facing } : p,
  );
}

/** Sends a placed unit back to the roster. */
export function unplace(slots: Slots, index: number): Slots {
  return slots.map((p, i) => (i === index ? null : p));
}

/** Every unit placed by auto-deploy. */
export function autoSlots(map: GameMap, player: PlayerId, army: Army): Slots {
  return autoDeploy(map, player, army).map((u) => ({ position: u.position, facing: u.facing }));
}

/** True once every unit is on the board. */
export function allPlaced(slots: Slots): boolean {
  return slots.every((p) => p !== null);
}

/** The facing a newly placed unit starts with: toward the enemy's edge. */
export function defaultFacing(map: GameMap, player: PlayerId): Facing {
  const preset = map.defaultArmy[player][0]?.facing;
  if (preset !== undefined) return preset;
  const zone = deploymentZone(map, player);
  return facingToward(zone, deploymentZone(map, opponent(player)));
}

/**
 * The match with `player`'s units where they were placed. Units are matched to
 * slots by army order (unit ids `A1`, `A2`, …). What each side remembers seeing
 * is recomputed, so nothing seen at the auto-deployed spots lingers.
 */
export function applyDeployment(state: MatchState, player: PlayerId, slots: Slots): MatchState {
  if (!allPlaced(slots)) throw new Error(`${player} has units left to place`);
  const own = state.units.filter((u) => u.owner === player);
  if (own.length !== slots.length)
    throw new Error(`${player} has ${own.length} units, ${slots.length} slots`);
  const placed = new Map(own.map((u, i) => [u.id, slots[i]!]));
  const units = state.units.map((u) => {
    const p = placed.get(u.id);
    return p === undefined ? u : { ...u, position: p.position, facing: p.facing };
  });
  const turn = state.turn;
  const fresh = checkUnits({ ...state, units, lastSeen: undefined, turn: turn - 1 });
  return { ...updateMemory(fresh), turn };
}
