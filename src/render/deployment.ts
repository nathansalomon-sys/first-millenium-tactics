/**
 * The deployment screen's state (issue #8), apart from Phaser so it can be
 * tested. The player taps a unit in the roster, then a hex in their zone to
 * place it; tapping a placed unit selects it to rotate, move or send back.
 * Every change can be undone.
 */
import type { Army } from '../engine/army';
import {
  type Slots,
  autoSlots,
  defaultFacing,
  place,
  placeProblem,
  rotate,
  unplace,
} from '../engine/deploy';
import { type Hex, hexKey } from '../engine/hex';
import type { GameMap, PlayerId } from '../engine/map';
import type { MatchState, Unit } from '../engine/unit';

export interface Deploy {
  readonly player: PlayerId;
  /** The player's army, in the order of their unit ids. */
  readonly army: Army;
  readonly slots: Slots;
  /** The unit being placed or adjusted, by army index. */
  readonly selected: number | null;
  /** Earlier slot layouts, newest last. */
  readonly history: readonly Slots[];
}

/** Starts with every unit in the roster and the first one selected. */
export function newDeploy(player: PlayerId, army: Army): Deploy {
  return {
    player,
    army,
    slots: army.units.map(() => null),
    selected: army.units.length > 0 ? 0 : null,
    history: [],
  };
}

/** The player's army as it stands in the match (unit ids in army order). */
export function armyOf(match: MatchState, player: PlayerId): Army {
  const own = match.units.filter((u) => u.owner === player);
  return {
    units: own.map((u) => ({ type: u.type, size: u.size })),
    general: own[0]?.general ?? null,
  };
}

function withSlots(d: Deploy, slots: Slots, selected: number | null): Deploy {
  if (slots === d.slots) return { ...d, selected };
  return { ...d, slots, selected, history: [...d.history, d.slots] };
}

/** The next unit still in the roster, after `from`, or null when all are placed. */
function nextUnplaced(slots: Slots, from: number): number | null {
  for (let k = 1; k <= slots.length; k++) {
    const i = (from + k) % slots.length;
    if (slots[i] === null) return i;
  }
  return null;
}

/** Taps a roster entry. */
export function pickFromRoster(d: Deploy, index: number): Deploy {
  return { ...d, selected: d.selected === index ? null : index };
}

/**
 * Taps a hex. On one of your placed units: selects it (or deselects it).
 * Elsewhere, with a unit selected: places or moves it there if allowed; after
 * placing from the roster, the next unplaced unit is selected.
 */
export function tapHex(map: GameMap, d: Deploy, hex: Hex): Deploy {
  const here = d.slots.findIndex((p) => p !== null && hexKey(p.position) === hexKey(hex));
  if (here >= 0) return { ...d, selected: d.selected === here ? null : here };
  if (d.selected === null) return d;
  if (placeProblem(map, d.player, d.slots, d.selected, hex) !== null) return d;
  const fromRoster = d.slots[d.selected] === null;
  const slots = place(map, d.player, d.slots, d.selected, hex, defaultFacing(map, d.player));
  return withSlots(d, slots, fromRoster ? nextUnplaced(slots, d.selected) : d.selected);
}

export function rotateSelected(d: Deploy, by: 1 | -1): Deploy {
  if (d.selected === null || d.slots[d.selected] === null) return d;
  return withSlots(d, rotate(d.slots, d.selected, by), d.selected);
}

export function sendToRoster(d: Deploy): Deploy {
  if (d.selected === null || d.slots[d.selected] === null) return d;
  return withSlots(d, unplace(d.slots, d.selected), d.selected);
}

export function autoDeployAll(map: GameMap, d: Deploy): Deploy {
  return withSlots(d, autoSlots(map, d.player, d.army), null);
}

export function undo(d: Deploy): Deploy {
  const previous = d.history[d.history.length - 1];
  if (previous === undefined) return d;
  return { ...d, slots: previous, history: d.history.slice(0, -1), selected: null };
}

/**
 * What the board shows while `d.player` deploys: only their placed units,
 * where they put them. Enemy units are never included.
 */
export function deployView(match: MatchState, d: Deploy): MatchState {
  const own = match.units.filter((u) => u.owner === d.player);
  const units: Unit[] = [];
  own.forEach((u, i) => {
    const p = d.slots[i];
    if (p !== null && p !== undefined) units.push({ ...u, position: p.position, facing: p.facing });
  });
  return { ...match, units };
}

/** Roster entries of the same kind, grouped, in army order. */
export function rosterGroups(
  roster: readonly { readonly index: number; readonly label: string }[],
): { label: string; count: number; first: number; indexes: number[] }[] {
  const groups = new Map<
    string,
    { label: string; count: number; first: number; indexes: number[] }
  >();
  for (const e of roster) {
    const g = groups.get(e.label);
    if (g) {
      g.count++;
      g.indexes.push(e.index);
    } else groups.set(e.label, { label: e.label, count: 1, first: e.index, indexes: [e.index] });
  }
  return [...groups.values()];
}
