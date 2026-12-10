/**
 * What a tap does while a player plans their orders. Pure functions over a
 * small planning state, so the tap rules can be unit-tested without Phaser.
 * Every legality question goes to the engine (movementRange, checkMove,
 * orderProblem); nothing here re-implements a game rule.
 *
 * Taps:
 * - your unit: select it and show where it can go;
 * - a reachable hex while your unit is selected: Move there along the
 *   engine's path; tap the same hex again to cycle the final facing;
 * - the selected unit again: rotate it in place (Hold), cycling facings;
 * - an enemy next to your selected unit and in its front arc: make it the
 *   unit's melee target (tap again to clear);
 * - while your selected unit is engaged: a hex it can disengage into sets a
 *   Disengage order (tap it again to clear);
 * - while aiming selected archers (the Shoot button): a hex they can shoot
 *   sets a Volley, keeping a 1-hex move already planned as its step;
 * - anything else: deselect.
 */
import { rules, units } from '../data';
import { FACINGS, type Facing, arcOf, rotateFacing } from '../engine/facing';
import { type Hex, hexDistance, hexEquals, hexKey, hexesInRange } from '../engine/hex';
import { isOnMap } from '../engine/map';
import type { PlayerId } from '../engine/map';
import { type Order, orderProblem } from '../engine/orders';
import { type Reach, checkMove, disengageHexes, movementRange } from '../engine/range';
import { volleyProblem, volleyRange } from '../engine/sight';
import { type MatchState, type Unit, unitAt } from '../engine/unit';

export interface Plan {
  readonly player: PlayerId;
  /** At most one order per unit id. */
  readonly orders: Readonly<Record<string, Order>>;
  readonly selected: string | null;
  readonly confirmed: boolean;
  /** Selected archers are choosing a hex to shoot. */
  readonly aiming: boolean;
}

export function newPlan(player: PlayerId): Plan {
  return { player, orders: {}, selected: null, confirmed: false, aiming: false };
}

export function selectedUnit(state: MatchState, plan: Plan): Unit | null {
  return state.units.find((u) => u.id === plan.selected) ?? null;
}

/** Where the selected unit can go, if it is one of the planning player's units. */
export function selectedRange(state: MatchState, plan: Plan): Map<string, Reach> {
  const unit = selectedUnit(state, plan);
  if (unit === null || unit.owner !== plan.player || plan.confirmed) return new Map();
  return movementRange(state, unit);
}

/** Hexes the selected unit could disengage into, by hex key (empty unless it is yours and engaged). */
export function selectedDisengage(state: MatchState, plan: Plan): Map<string, Hex> {
  const unit = selectedUnit(state, plan);
  const result = new Map<string, Hex>();
  if (unit === null || unit.owner !== plan.player || plan.confirmed) return result;
  for (const h of disengageHexes(state, unit)) result.set(hexKey(h), h);
  return result;
}

/** The hexes an order walks through, from the unit's hex; undefined for orders that stay put. */
export function orderPath(state: MatchState, order: Order): readonly Hex[] | undefined {
  switch (order.kind) {
    case 'hold':
      return undefined;
    case 'disengage': {
      const unit = state.units.find((u) => u.id === order.unitId);
      return unit === undefined ? undefined : [unit.position, order.to];
    }
    default:
      return order.path;
  }
}

export function tap(state: MatchState, plan: Plan, h: Hex | null): Plan {
  if (h === null) return { ...plan, selected: null, aiming: false };
  const tapped = unitAt(state, h);
  const selected = selectedUnit(state, plan);

  if (plan.confirmed) return { ...plan, selected: tapped?.id ?? null, aiming: false };

  if (plan.aiming && selected !== null) {
    const volley = volleyAt(state, plan, selected, h);
    if (volley !== null) return { ...setOrder(plan, volley), aiming: false };
    plan = { ...plan, aiming: false };
  }

  if (selected !== null && selected.owner === plan.player) {
    if (tapped !== undefined && tapped.owner !== selected.owner) {
      const meleeTarget = toggleMeleeTarget(plan, selected, tapped);
      if (meleeTarget !== null) return meleeTarget;
    }
    if (tapped !== undefined && tapped.id === selected.id)
      return rotateInPlace(state, plan, selected);
    const reach = movementRange(state, selected).get(hexKey(h));
    if (reach !== undefined) return moveTo(state, plan, selected, reach);
    if (selectedDisengage(state, plan).has(hexKey(h))) {
      const current = plan.orders[selected.id];
      if (current?.kind === 'disengage' && hexEquals(current.to, h))
        return clearOrder(plan, selected.id);
      return setOrder(plan, { kind: 'disengage', unitId: selected.id, to: h });
    }
  }
  return { ...plan, selected: tapped?.id ?? null };
}

/** Where the selected unit will stand when it shoots: after a planned 1-hex move, or where it is. */
function shootingPath(state: MatchState, plan: Plan, unit: Unit): readonly Hex[] | null {
  const order = plan.orders[unit.id];
  if (order?.kind === 'disengage') return null;
  const path = order === undefined ? undefined : orderPath(state, order);
  if (path === undefined || path.length < 2) return [unit.position];
  return path.length - 1 <= rules.volley.maxHexesMovedBeforeVolley ? path : null;
}

/** Shoot mode on or off. Only your archers with ammo, after at most a 1-hex move. */
export function toggleAim(state: MatchState, plan: Plan): Plan {
  const unit = selectedUnit(state, plan);
  const can =
    unit !== null &&
    unit.owner === plan.player &&
    !plan.confirmed &&
    units[unit.type].volley !== null &&
    unit.ammo >= rules.volley.ammoPerVolley &&
    shootingPath(state, plan, unit) !== null;
  return { ...plan, aiming: can && !plan.aiming };
}

/** The hexes the selected archers could shoot this turn, by hex key, while aiming. */
export function selectedTargets(state: MatchState, plan: Plan): Map<string, Hex> {
  const unit = selectedUnit(state, plan);
  const result = new Map<string, Hex>();
  if (!plan.aiming || unit === null) return result;
  const path = shootingPath(state, plan, unit);
  if (path === null) return result;
  const from = path[path.length - 1]!;
  const [, max] = volleyRange(state.map, unit, from, from);
  for (const h of hexesInRange(from, max + rules.elevation.archerRangeBonusFromHigherGround)) {
    if (isOnMap(state.map, h) && volleyProblem(state, unit, from, h) === null)
      result.set(hexKey(h), h);
  }
  return result;
}

function volleyAt(state: MatchState, plan: Plan, unit: Unit, h: Hex): Order | null {
  if (!selectedTargets(state, plan).has(hexKey(h))) return null;
  const path = shootingPath(state, plan, unit)!;
  return {
    kind: 'volley',
    unitId: unit.id,
    target: h,
    ...(path.length > 1 ? { path } : {}),
  };
}

/** Set or clear an adjacent front-arc enemy as the unit's melee target, or null if it isn't one. */
function toggleMeleeTarget(plan: Plan, unit: Unit, enemy: Unit): Plan | null {
  if (hexDistance(unit.position, enemy.position) !== 1) return null;
  if (arcOf(unit.position, unit.facing, enemy.position) !== 'front') return null;
  const current = plan.orders[unit.id];
  const facing = current?.kind === 'hold' ? current.facing : undefined;
  if (current?.kind === 'hold' && current.target === enemy.id) {
    if (facing === undefined) return clearOrder(plan, unit.id);
    return setOrder(plan, { kind: 'hold', unitId: unit.id, facing });
  }
  return setOrder(plan, {
    kind: 'hold',
    unitId: unit.id,
    ...(facing !== undefined ? { facing } : {}),
    target: enemy.id,
  });
}

/** True if one of the shooter's own units will be standing in its volley's target hex. */
export function friendlyFireRisk(state: MatchState, plan: Plan, shooterId: string): boolean {
  const order = plan.orders[shooterId];
  if (order?.kind !== 'volley') return false;
  return state.units.some((u) => {
    if (u.id === shooterId || u.owner !== plan.player || u.status !== 'steady') return false;
    const own = plan.orders[u.id];
    const path = own === undefined ? undefined : orderPath(state, own);
    const end = path !== undefined && path.length > 1 ? path[path.length - 1]! : u.position;
    return hexEquals(end, order.target);
  });
}

export function clearOrder(plan: Plan, unitId: string): Plan {
  const orders = { ...plan.orders };
  delete orders[unitId];
  return { ...plan, orders };
}

export function confirm(plan: Plan): Plan {
  return { ...plan, confirmed: true, selected: null, aiming: false };
}

function setOrder(plan: Plan, order: Order): Plan {
  return { ...plan, orders: { ...plan.orders, [order.unitId]: order } };
}

/** Move along the engine's path; tapping the same destination again cycles the final facing. */
function moveTo(state: MatchState, plan: Plan, unit: Unit, reach: Reach): Plan {
  const current = plan.orders[unit.id];
  const sameDestination =
    current?.kind === 'move' && hexEquals(current.path[current.path.length - 1]!, reach.hex);
  if (!sameDestination) return setOrder(plan, { kind: 'move', unitId: unit.id, path: reach.path });

  // Cycle clockwise from the current final facing through the affordable ones.
  const from = current.facing ?? reach.facing;
  for (let i = 1; i <= FACINGS.length; i++) {
    const facing = rotateFacing(from, i);
    if (checkMove(state, unit, current.path, facing).ok) {
      return setOrder(plan, {
        kind: 'move',
        unitId: unit.id,
        path: current.path,
        ...(facing === reach.facing ? {} : { facing }),
      });
    }
  }
  return plan;
}

/** Hold and rotate clockwise to the next affordable facing; back to the start clears the order. */
function rotateInPlace(state: MatchState, plan: Plan, unit: Unit): Plan {
  const current = plan.orders[unit.id];
  const from: Facing =
    current?.kind === 'hold' && current.facing !== undefined ? current.facing : unit.facing;
  for (let i = 1; i <= FACINGS.length; i++) {
    const facing = rotateFacing(from, i);
    if (facing === unit.facing) return clearOrder(plan, unit.id);
    const order: Order = { kind: 'hold', unitId: unit.id, facing };
    if (orderProblem(state, plan.player, order) === null) return setOrder(plan, order);
  }
  return clearOrder(plan, unit.id);
}

/** The facing a unit will end the turn with under its planned order. */
export function plannedFacing(state: MatchState, plan: Plan, unit: Unit): Facing {
  const order = plan.orders[unit.id];
  if (order === undefined) return unit.facing;
  if (order.kind === 'hold') return order.facing ?? unit.facing;
  if (order.kind === 'disengage') return unit.facing; // It backs away, keeping its facing.
  if (order.kind === 'volley' && (order.path === undefined || order.path.length < 2))
    return unit.facing;
  const check = checkMove(
    state,
    unit,
    order.path ?? [],
    order.kind === 'move' ? order.facing : undefined,
  );
  return check.ok ? check.facing : unit.facing;
}
