/**
 * Balance data. Every number from docs/GDD.md lives in these JSON files, not in
 * code, so tuning after a playtest is a data change. src/data/data.test.ts pins
 * the values the GDD states explicitly.
 */
import ai from './ai.json';
import generals from './generals.json';
import rules from './rules.json';
import sizes from './sizes.json';
import terrain from './terrain.json';
import units from './units.json';

export type UnitType = keyof typeof units;
export type UnitSize = keyof typeof sizes;
export type TerrainType = keyof typeof terrain;
export type GeneralId = keyof typeof generals;

export const UNIT_TYPES = Object.keys(units) as UnitType[];
export const UNIT_SIZES = Object.keys(sizes) as UnitSize[];

/** Weights of the scoring AI (docs/AI.md): how the AI plays, not game rules. */
export { ai, generals, rules, sizes, terrain, units };

/** A general's passive buffs, with every buff it lacks set to "no effect". */
export interface GeneralBuffs {
  /** Multiplies the shock of every unit in the army. */
  readonly shockMultiplier: number;
  /** Starting endurance by unit type, where it differs from the type's own. */
  readonly startingEndurance: Partial<Record<UnitType, number>>;
  /** Front damage reduction by unit type, replacing the type's own. */
  readonly frontDamageReduction: Partial<Record<UnitType, number>>;
  /** Added to the endurance a resting unit regains each turn. */
  readonly enduranceRegenBonus: number;
  /** Added to archers' longest volley range. */
  readonly volleyRangeBonus: number;
  /** Added to archers' starting ammo. */
  readonly volleyAmmoBonus: number;
}

const NO_BUFFS: GeneralBuffs = {
  shockMultiplier: 1,
  startingEndurance: {},
  frontDamageReduction: {},
  enduranceRegenBonus: 0,
  volleyRangeBonus: 0,
  volleyAmmoBonus: 0,
};

export const GENERAL_IDS = Object.keys(generals) as GeneralId[];

/** The buffs of `general` (GDD → Army building & generals); none for no general. */
export function generalBuffs(general: GeneralId | null): GeneralBuffs {
  return general === null ? NO_BUFFS : { ...NO_BUFFS, ...generals[general].buffs };
}

/** Points cost of one unit: the type's base cost x the size's cost multiplier. */
export function unitCost(type: UnitType, size: UnitSize): number {
  return Math.round(units[type].baseCost * sizes[size].costMultiplier);
}

/**
 * Damage multiplier from the attacker's endurance (its fighting spirit; morale
 * and endurance are one stat, Nathan 2026-12-11): x0.75 at 0, x1.1 when fresh at 100.
 */
export function enduranceMultiplier(endurance: number): number {
  const { base, perEndurancePoint } = rules.damage.enduranceMultiplier;
  // Endurance above 100 (Vanguard cavalry start at 120) is a cushion, not extra punch.
  return base + Math.min(endurance, rules.endurance.max) * perEndurancePoint;
}

export type Arc = 'front' | 'flank' | 'rear';

/**
 * Damage multiplier for an attack landing in `arc`. A unit type with its own
 * `arcMultiplier` table uses it (cavalry: a bigger flank and rear bonus); the
 * rest use the shared table in rules.json.
 */
export function arcMultiplier(attacker: UnitType, arc: Arc): number {
  const own: Record<Arc, number> | null = units[attacker].arcMultiplier;
  return (own ?? rules.damage.arcMultiplier)[arc];
}

/** Movement points per turn: the type's MP plus the size modifier. */
export function unitMp(type: UnitType, size: UnitSize): number {
  return units[type].mp + sizes[size].mpModifier;
}
