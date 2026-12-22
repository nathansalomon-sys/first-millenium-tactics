/**
 * The prep screen's state (issue #7), kept apart from Phaser so it can be
 * tested: pick a map, then each player in turn builds an army and picks a
 * general, with a hand-over in between so Red never sees Blue's choices.
 */
import { type GeneralId, type UnitSize, type UnitType, generalBuffs, rules, units } from '../data';
import { type Army, armyCost, defaultArmy, validateArmy } from '../engine/army';
import type { GameMap, PlayerId } from '../engine/map';

export type PrepStep =
  | { readonly kind: 'map' }
  | { readonly kind: 'build'; readonly player: PlayerId }
  | { readonly kind: 'handover'; readonly to: PlayerId }
  | { readonly kind: 'done' };

export interface Prep {
  readonly step: PrepStep;
  readonly map: GameMap | null;
  /** Confirmed armies. Only the builder's own draft is ever shown. */
  readonly armies: Partial<Record<PlayerId, Army>>;
  /** The army being built now. */
  readonly draft: Army;
  /** The roster entry being edited, or null when the pickers set up a new unit. */
  readonly selected: number | null;
  readonly pickType: UnitType;
  readonly pickSize: UnitSize;
  /**
   * Against the AI (issue #51): the side it plays and the general it brings.
   * It takes the map's default army, so only the person builds one.
   */
  readonly ai: { readonly player: PlayerId; readonly general: GeneralId } | null;
}

const EMPTY: Army = { units: [], general: null };

/** What the unit picker starts on: the first entry of the example default army. */
const FIRST_PICK = rules.army.exampleDefaultArmy[0] as { type: UnitType; size: UnitSize };

export function newPrep(ai: Prep['ai'] = null): Prep {
  return {
    ai,
    step: { kind: 'map' },
    map: null,
    armies: {},
    draft: EMPTY,
    selected: null,
    pickType: FIRST_PICK.type,
    pickSize: FIRST_PICK.size,
  };
}

export function chooseMap(prep: Prep, map: GameMap): Prep {
  if (prep.step.kind !== 'map') return prep;
  return { ...prep, map, step: { kind: 'build', player: 'A' }, draft: EMPTY };
}

/** Replaces the draft with the map's default army (the general stays as picked). */
export function useDefaultArmy(prep: Prep): Prep {
  if (prep.step.kind !== 'build' || prep.map === null) return prep;
  const { units } = defaultArmy(prep.map, prep.step.player);
  return { ...prep, draft: { ...prep.draft, units }, selected: null };
}

/** Sets the type picker; on a selected roster entry, changes that unit's type. */
export function pickType(prep: Prep, type: UnitType): Prep {
  return editSelected({ ...prep, pickType: type });
}

/** Sets the size picker; on a selected roster entry, changes that unit's size. */
export function pickSize(prep: Prep, size: UnitSize): Prep {
  return editSelected({ ...prep, pickSize: size });
}

function editSelected(prep: Prep): Prep {
  if (prep.selected === null) return prep;
  const units = prep.draft.units.map((u, i) =>
    i === prep.selected ? { type: prep.pickType, size: prep.pickSize } : u,
  );
  return { ...prep, draft: { ...prep.draft, units } };
}

/** True while another unit fits under the unit cap. */
export function canAdd(prep: Prep): boolean {
  return prep.draft.units.length < rules.army.maxUnits;
}

/** Adds a unit with the picked type and size. */
export function addUnit(prep: Prep): Prep {
  if (prep.step.kind !== 'build' || !canAdd(prep)) return prep;
  const units = [...prep.draft.units, { type: prep.pickType, size: prep.pickSize }];
  return { ...prep, draft: { ...prep.draft, units }, selected: null };
}

/** Taps a roster entry: selects it for editing, or deselects it if already selected. */
export function selectUnit(prep: Prep, index: number): Prep {
  if (prep.selected === index) return { ...prep, selected: null };
  const unit = prep.draft.units[index];
  if (unit === undefined) return prep;
  return { ...prep, selected: index, pickType: unit.type, pickSize: unit.size };
}

export function removeSelected(prep: Prep): Prep {
  if (prep.selected === null) return prep;
  const units = prep.draft.units.filter((_, i) => i !== prep.selected);
  return { ...prep, draft: { ...prep.draft, units }, selected: null };
}

export function pickGeneral(prep: Prep, general: GeneralId): Prep {
  return { ...prep, draft: { ...prep.draft, general } };
}

/** Points left to spend. Negative when over budget. */
export function pointsLeft(prep: Prep): number {
  return (prep.map?.budget ?? 0) - armyCost(prep.draft);
}

/** Why Confirm is disabled, in plain words; empty when the army is ready. */
export function confirmProblems(prep: Prep): string[] {
  return prep.map === null ? ['Pick a map'] : validateArmy(prep.draft, prep.map);
}

/** Confirms the draft: Blue hands over to Red; Red's confirm ends the prep. */
export function confirmArmy(prep: Prep): Prep {
  if (prep.step.kind !== 'build' || confirmProblems(prep).length > 0) return prep;
  const player = prep.step.player;
  let armies: Prep['armies'] = { ...prep.armies, [player]: prep.draft };
  let step: PrepStep = player === 'A' ? { kind: 'handover', to: 'B' } : { kind: 'done' };
  if (prep.ai !== null && prep.map !== null) {
    // The AI brings the map's default army and its general; nothing to hand over.
    const aiArmy = { units: defaultArmy(prep.map, prep.ai.player).units, general: prep.ai.general };
    armies = { ...armies, [prep.ai.player]: aiArmy };
    step = { kind: 'done' };
  }
  return {
    ...prep,
    armies,
    step,
    draft: EMPTY,
    selected: null,
    pickType: FIRST_PICK.type,
    pickSize: FIRST_PICK.size,
  };
}

export function handOverDone(prep: Prep): Prep {
  if (prep.step.kind !== 'handover') return prep;
  return { ...prep, step: { kind: 'build', player: prep.step.to } };
}

const TYPE_NAMES: Record<UnitType, string> = {
  infantry: units.infantry.name,
  archers: units.archers.name,
  cavalry: units.cavalry.name,
};

/** A general's buffs in a short line, written from the data, e.g. "Shock +15% · cavalry start at 120 endurance". */
export function generalSummary(id: GeneralId): string {
  const b = generalBuffs(id);
  const parts: string[] = [];
  if (b.shockMultiplier !== 1) parts.push(`Shock +${Math.round((b.shockMultiplier - 1) * 100)}%`);
  for (const [type, value] of Object.entries(b.startingEndurance))
    parts.push(`${TYPE_NAMES[type as UnitType].toLowerCase()} start at ${value} endurance`);
  for (const [type, value] of Object.entries(b.frontDamageReduction))
    parts.push(
      `${TYPE_NAMES[type as UnitType].toLowerCase()} front cover ${Math.round(value * 100)}%`,
    );
  if (b.enduranceRegenBonus > 0) parts.push(`rest +${b.enduranceRegenBonus} endurance`);
  if (b.volleyRangeBonus > 0) parts.push(`archers +${b.volleyRangeBonus} range`);
  if (b.volleyAmmoBonus > 0) parts.push(`+${b.volleyAmmoBonus} ammo`);
  const text = parts.join(' · ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
