/**
 * Damage numbers (GDD → Combat model). Pure functions: they say how much an
 * attack would deal and where it lands, and leave it to the resolution phases
 * to decide who attacks whom.
 *
 *   melee / volley:  D = Atk × (HP / 100) × M_arc × M_terrain × M_endurance × M_general × (1 − R_front) × U(0.85, 1.15)
 *   shock:           S = Shock × M_size × M_arc × M_general × (1 − R_front)
 *
 * The functions here return D and S *before* the random spread, so tests can
 * check the formula exactly; `rollSpread` draws the ±15% from the match seed.
 *
 * M_general: the Vanguard's shock ×1.15 and the Bulwark's infantry front cover
 * (GDD → Army building & generals); the other buffs live where they apply.
 */
import {
  type Arc,
  arcMultiplier,
  enduranceMultiplier,
  generalBuffs,
  rules,
  sizes,
  terrain,
  type TerrainType,
  type UnitType,
  units,
} from '../data';
import { arcOf } from './facing';
import { type Hex, hexDistance } from './hex';
import { type GameMap, cellAt } from './map';
import { type Roll, type RngState, nextInRange } from './rng';
import type { Unit } from './unit';

export type AttackKind = 'melee' | 'volley' | 'shock';

export interface Damage {
  /** Damage before the random spread. */
  readonly amount: number;
  /** The arc the attack lands in, as the defender sees it. */
  readonly arc: Arc;
}

/** The arc an attack lands in. Routing units are always hit as if from the rear (GDD). */
export function attackArc(attacker: Unit, defender: Unit): Arc {
  if (defender.status === 'routing') return rules.rout.damageAlwaysResolvedAs as Arc;
  return arcOf(defender.position, defender.facing, attacker.position);
}

/** Attacking downhill ×1.2, uphill ×0.8, level ×1 (GDD → Board & terrain). */
export function elevationMultiplier(map: GameMap, from: Hex, to: Hex): number {
  const a = cellAt(map, from)?.elevation ?? 0;
  const b = cellAt(map, to)?.elevation ?? 0;
  if (a > b) return rules.elevation.attackDownhillMultiplier;
  if (a < b) return rules.elevation.attackUphillMultiplier;
  return 1;
}

/** The defender's front damage reduction, which applies only to front-arc hits. */
function frontReduction(defender: Unit, arc: Arc): number {
  if (arc !== 'front') return 0;
  const general = generalBuffs(defender.general).frontDamageReduction[defender.type];
  return general ?? units[defender.type].frontDamageReduction;
}

/**
 * Everything in the melee/volley formula except Atk and the spread:
 * (HP / 100) × M_arc × M_terrain (elevation) × M_endurance × (1 − R_front).
 */
export function attackMultiplier(
  map: GameMap,
  attacker: Unit,
  defender: Unit,
): { readonly multiplier: number; readonly arc: Arc } {
  const arc = attackArc(attacker, defender);
  const multiplier =
    (attacker.hp / 100) *
    arcMultiplier(attacker.type, arc) *
    elevationMultiplier(map, attacker.position, defender.position) *
    enduranceMultiplier(attacker.endurance) *
    (1 - frontReduction(defender, arc));
  return { multiplier, arc };
}

/**
 * The melee multiplier from the ground the fight is on: each terrain with a
 * `meleeMultiplier` for the attacker's type applies once if either hex, the
 * attacker's or its target's, is that terrain (woods: cavalry ×0.7, decided
 * 2026-12-10).
 */
function meleeTerrainMultiplier(map: GameMap, attacker: Unit, defender: Unit): number {
  const ground = new Set(
    [attacker.position, defender.position].map((h) => cellAt(map, h)?.terrain ?? 'open'),
  );
  let m = 1;
  for (const t of ground) {
    const table: Partial<Record<UnitType, number>> | undefined = terrainOf(t).meleeMultiplier;
    m *= table?.[attacker.type] ?? 1;
  }
  return m;
}

/** The data for a terrain id. */
function terrainOf(id: string): TerrainData {
  return terrain[id as TerrainType] as TerrainData;
}

/** The terrain fields the damage rules read; each is optional per terrain. */
interface TerrainData {
  readonly volleyIntoMultiplier: number;
  readonly meleeMultiplier?: Partial<Record<UnitType, number>>;
}

/**
 * Melee damage, before the spread. Archers take extra melee damage (GDD →
 * Units), and some ground hinders some attackers (terrain.json →
 * meleeMultiplier).
 */
export function meleeDamage(map: GameMap, attacker: Unit, defender: Unit): Damage {
  const { multiplier, arc } = attackMultiplier(map, attacker, defender);
  const taken = units[defender.type].meleeDamageTaken;
  const ground = meleeTerrainMultiplier(map, attacker, defender);
  return { amount: units[attacker.type].melee * multiplier * taken * ground, arc };
}

/**
 * Volley damage, before the spread: range falloff and shooting into woods on
 * top. A target that is engaged in melee can't watch for arrows and takes
 * ×1.5 (decided 2026-12-10); a steady unit that is not engaged raises its
 * shields or takes cover and blocks half (Nathan, 2026-12-11). A routing unit
 * gets no cover.
 */
export function volleyDamage(
  map: GameMap,
  attacker: Unit,
  defender: Unit,
  defenderEngaged = false,
): Damage {
  const volley = units[attacker.type].volley;
  const arc = attackArc(attacker, defender);
  if (volley === null) return { amount: 0, arc };
  const { multiplier } = attackMultiplier(map, attacker, defender);
  const range = hexDistance(attacker.position, defender.position);
  const falloff: Record<string, number> = rules.volley.rangeFalloff;
  const into = cellAt(map, defender.position)?.terrain ?? 'open';
  const cover = terrainOf(into).volleyIntoMultiplier;
  const engaged = defenderEngaged
    ? rules.volley.engagedTargetMultiplier
    : defender.status === 'steady'
      ? rules.volley.notEngagedTargetMultiplier
      : 1;
  return {
    amount: volley.attack * multiplier * (falloff[String(range)] ?? 0) * cover * engaged,
    arc,
  };
}

/**
 * Shock damage from a charge. It does not depend on HP or endurance. A type
 * listed in rules.json → shock.penalties has its shock cut when it charges
 * into the front of a listed type, into listed terrain, or uphill (cavalry:
 * halved for an infantry front, woods, uphill), and these penalties stack.
 */
export function shockDamage(map: GameMap, attacker: Unit, defender: Unit): Damage {
  const arc = attackArc(attacker, defender);
  let amount =
    units[attacker.type].shock *
    sizes[attacker.size].shockMultiplier *
    arcMultiplier(attacker.type, arc) *
    generalBuffs(attacker.general).shockMultiplier *
    (1 - frontReduction(defender, arc));
  const penalties: Partial<Record<UnitType, ShockPenalties>> = rules.shock.penalties;
  const p = penalties[attacker.type];
  if (p !== undefined) {
    const penalty = rules.shock.penaltyMultiplier;
    const into = cellAt(map, defender.position)?.terrain ?? 'open';
    if (arc === 'front' && (p.intoFrontOf ?? []).includes(defender.type)) amount *= penalty;
    if ((p.intoTerrain ?? []).includes(into)) amount *= penalty;
    if (p.uphill === true && elevationMultiplier(map, attacker.position, defender.position) < 1)
      amount *= penalty;
  }
  return { amount, arc };
}

/** When a unit type's charge is weakened (rules.json → shock.penalties). */
interface ShockPenalties {
  readonly intoFrontOf?: readonly string[];
  readonly intoTerrain?: readonly string[];
  readonly uphill?: boolean;
}

/** The seeded ±15% spread, U(0.85, 1.15). */
export function rollSpread(rng: RngState): Roll<number> {
  const { min, max } = rules.damage.randomSpread;
  return nextInRange(rng, min, max);
}

/**
 * Where damage lands (GDD → Combat model). A steady unit splits it between
 * endurance and HP by attack kind: melee and shock mostly wear endurance down,
 * while arrows thin the ranks, so volleys are the only attack that takes more
 * HP than endurance (Nathan, 2026-12-11). A charge into the rear sends half
 * its shock to HP. A routing unit takes it all on HP.
 * Neither goes below 0.
 */
export function applyDamage(unit: Unit, kind: AttackKind, amount: number, arc?: Arc): Unit {
  if (unit.status === 'routing') {
    return { ...unit, hp: Math.max(0, unit.hp - amount) };
  }
  // A charge into the rear spells doom: half of it reaches HP (Nathan, 2026-12-11).
  const split =
    kind === 'shock' && arc === 'rear'
      ? rules.damage.steadyDamageSplit.shockRear
      : rules.damage.steadyDamageSplit[kind];
  return {
    ...unit,
    endurance: Math.max(0, unit.endurance - amount * split.endurance),
    hp: Math.max(0, unit.hp - amount * split.hp),
  };
}
