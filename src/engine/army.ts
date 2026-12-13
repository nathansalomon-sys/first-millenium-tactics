/**
 * Army building (GDD → Army building & generals; issue #7): each player spends
 * the map's budget on up to 10 units, priced as type base cost × size
 * multiplier, and picks one general.
 */
import {
  type GeneralId,
  type UnitSize,
  type UnitType,
  generalBuffs,
  rules,
  sizes,
  unitCost,
  unitMp,
  units,
} from '../data';
import type { GameMap, PlayerId } from './map';

export interface ArmyUnit {
  readonly type: UnitType;
  readonly size: UnitSize;
}

export interface Army {
  readonly units: readonly ArmyUnit[];
  readonly general: GeneralId | null;
}

/** A unit's stats as the army builder shows them, with its general's buffs. */
export interface DerivedStats {
  readonly cost: number;
  readonly hp: number;
  readonly endurance: number;
  readonly mp: number;
  readonly melee: number;
  readonly shock: number;
  /** Longest volley range on level ground; 0 for units that cannot shoot. */
  readonly range: number;
  readonly ammo: number;
}

export function derivedStats(
  type: UnitType,
  size: UnitSize,
  general: GeneralId | null = null,
): DerivedStats {
  const t = units[type];
  const buffs = generalBuffs(general);
  return {
    cost: unitCost(type, size),
    hp: sizes[size].hp,
    endurance: buffs.startingEndurance[type] ?? t.endurance,
    mp: unitMp(type, size),
    melee: t.melee,
    shock: t.shock * sizes[size].shockMultiplier * buffs.shockMultiplier,
    range: t.volley === null ? 0 : t.volley.rangeMax + buffs.volleyRangeBonus,
    ammo: t.volley === null ? 0 : t.volley.ammo + buffs.volleyAmmoBonus,
  };
}

/** Points the army costs. */
export function armyCost(army: Army): number {
  return army.units.reduce((sum, u) => sum + unitCost(u.type, u.size), 0);
}

/** Every reason the army can't be confirmed on `map`, in plain words; empty if it can. */
export function validateArmy(army: Army, map: GameMap): string[] {
  const errors: string[] = [];
  const cost = armyCost(army);
  if (army.units.length === 0) errors.push('Add at least one unit');
  if (army.units.length > rules.army.maxUnits)
    errors.push(`At most ${rules.army.maxUnits} units (you have ${army.units.length})`);
  if (cost > map.budget) errors.push(`Over budget by ${cost - map.budget} points`);
  if (army.general === null) errors.push('Pick a general');
  return errors;
}

/** The map's default army for `player`, as a starting point for the builder. */
export function defaultArmy(map: GameMap, player: PlayerId): Army {
  return {
    units: map.defaultArmy[player].map((u) => ({ type: u.type, size: u.size })),
    general: null,
  };
}
