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
 * - anything else: deselect.
 */
import { FACINGS, type Facing, rotateFacing } from '../engine/facing';
import { type Hex, hexEquals, hexKey } from '../engine/hex';
import type { PlayerId } from '../engine/map';
import { type Order, orderProblem } from '../engine/orders';
import { type Reach, checkMove, movementRange } from '../engine/range';
import { type MatchState, type Unit, unitAt } from '../engine/unit';

export interface Plan {
  readonly player: PlayerId;
  /** At most one order per unit id. */
  readonly orders: Readonly<Record<string, Order>>;
  readonly selected: string | null;
  readonly confirmed: boolean;
}

export function newPlan(player: PlayerId): Plan {
  return { player, orders: {}, selected: null, confirmed: false };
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

export function tap(state: MatchState, plan: Plan, h: Hex | null): Plan {
  if (h === null) return { ...plan, selected: null };
  const tapped = unitAt(state, h);
  const selected = selectedUnit(state, plan);

  if (plan.confirmed) return { ...plan, selected: tapped?.id ?? null };

  if (selected !== null && selected.owner === plan.player) {
    if (tapped !== undefined && tapped.id === selected.id)
      return rotateInPlace(state, plan, selected);
    const reach = movementRange(state, selected).get(hexKey(h));
    if (reach !== undefined) return moveTo(state, plan, selected, reach);
  }
  return { ...plan, selected: tapped?.id ?? null };
}

export function clearOrder(plan: Plan, unitId: string): Plan {
  const orders = { ...plan.orders };
  delete orders[unitId];
  return { ...plan, orders };
}

export function confirm(plan: Plan): Plan {
  return { ...plan, confirmed: true, selected: null };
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
