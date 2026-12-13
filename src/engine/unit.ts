/**
 * Units and the match state (GDD → Units; docs/ARCHITECTURE.md → Suggested data model).
 * Everything here is plain data, so a match can be saved as JSON and replayed.
 */
import {
  type GeneralId,
  type UnitSize,
  type UnitType,
  generalBuffs,
  sizes,
  unitMp,
  units,
} from '../data';
import type { Facing } from './facing';
import { type Hex, hexKey } from './hex';
import { type GameMap, PLAYERS, type PlayerId, isPassable } from './map';
import type { Army } from './army';
import { autoDeploy } from './deploy';
import type { Order } from './orders';
import { type Memory, updateMemory } from './vision';
import { type RngState, createRng } from './rng';

export type UnitStatus = 'steady' | 'routing' | 'destroyed' | 'fled';

export interface Unit {
  readonly id: string;
  readonly owner: PlayerId;
  readonly type: UnitType;
  readonly size: UnitSize;
  readonly position: Hex;
  readonly facing: Facing;
  readonly hp: number;
  readonly endurance: number;
  /** Volleys left; 0 for units that cannot shoot. */
  readonly ammo: number;
  readonly status: UnitStatus;
  /** While routing: turns in a row it has not been attacked or shot (GDD → Rally). */
  readonly quietTurns: number;
  /**
   * True once the unit has dropped below 20% HP: the low-HP rout trigger fires
   * only that first time, so a rallied unit can fight on (Nathan, 2026-12-11).
   */
  readonly lowHpRoutUsed: boolean;
  /** Repeated when the player gives this unit no new order. */
  readonly lastOrder: Order | null;
  /** The army's general, whose passive buffs this unit gets; null for none. */
  readonly general: GeneralId | null;
}

export interface MatchState {
  readonly map: GameMap;
  readonly units: readonly Unit[];
  readonly turn: number;
  readonly rng: RngState;
  /** Fog of war on (GDD default). Off or missing: every unit is visible (for testing). */
  readonly fog?: boolean;
  /** Each player's memory of enemies, for last-known markers (src/engine/vision.ts). */
  readonly lastSeen?: Memory;
}

/** A fresh unit with its starting stats from the data files. */
export function createUnit(
  id: string,
  owner: PlayerId,
  type: UnitType,
  size: UnitSize,
  position: Hex,
  facing: Facing,
  general: GeneralId | null = null,
): Unit {
  const t = units[type];
  const buffs = generalBuffs(general);
  const ammo = t.volley === null ? 0 : t.volley.ammo + buffs.volleyAmmoBonus;
  return {
    id,
    owner,
    type,
    size,
    position,
    facing,
    hp: sizes[size].hp,
    endurance: buffs.startingEndurance[type] ?? t.endurance,
    ammo,
    status: 'steady',
    quietTurns: 0,
    lowHpRoutUsed: false,
    lastOrder: null,
    general,
  };
}

/** Movement points the unit has each turn (type MP plus size modifier). */
export function mpOf(unit: Pick<Unit, 'type' | 'size'>): number {
  return unitMp(unit.type, unit.size);
}

/**
 * Starting state of a match on `map`. Each player brings their army (the map's
 * default army if none is given), auto-deployed in their zone.
 */
export function createMatch(
  map: GameMap,
  seed: number,
  options: {
    readonly fog?: boolean;
    /** Each player's general; a player left out has none. Ignored for a player given an army. */
    readonly generals?: Partial<Record<PlayerId, GeneralId>>;
    /** Each player's army from the prep screen; a player left out gets the map's default army. */
    readonly armies?: Partial<Record<PlayerId, Army>>;
  } = {},
): MatchState {
  const created: Unit[] = [];
  for (const player of PLAYERS) {
    const army = options.armies?.[player];
    const general = army?.general ?? options.generals?.[player] ?? null;
    const layout = army === undefined ? map.defaultArmy[player] : autoDeploy(map, player, army);
    layout.forEach((u, i) => {
      created.push(
        createUnit(`${player}${i + 1}`, player, u.type, u.size, u.position, u.facing, general),
      );
    });
  }
  const fog = options.fog ?? true;
  const state = checkUnits({ map, units: created, turn: 0, rng: createRng(seed), fog });
  return { ...updateMemory(state), turn: 1 };
}

/** Throws if two units share a hex or a unit stands off the map or on impassable ground. */
export function checkUnits(state: MatchState): MatchState {
  const occupied = new Set<string>();
  for (const unit of state.units) {
    const key = hexKey(unit.position);
    if (occupied.has(key)) throw new Error(`Two units on hex ${key}`);
    if (!isPassable(state.map, unit.position))
      throw new Error(`Unit ${unit.id} is not on a passable hex`);
    occupied.add(key);
  }
  return state;
}

export function unitAt(state: MatchState, h: Hex): Unit | undefined {
  const key = hexKey(h);
  return state.units.find((u) => isOnBoard(u) && hexKey(u.position) === key);
}

/** Steady and routing units stand on the board; destroyed and fled ones are gone. */
export function isOnBoard(u: Pick<Unit, 'status'>): boolean {
  return u.status === 'steady' || u.status === 'routing';
}
