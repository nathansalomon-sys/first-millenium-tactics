/**
 * Orders: what a player tells each unit to do this turn, as plain data the
 * engine checks (GDD → Turn structure → Orders). The client, the AI and later
 * the server all give orders this way.
 *
 * This covers Move and Hold (with an optional melee target). Volley arrives
 * with volleys, Disengage with morale and engagement.
 */
import type { Facing } from './facing';
import { turnCost, turnSteps } from './facing';
import type { Hex } from './hex';
import type { PlayerId } from './map';
import { checkMove, isEngaged, mpThisTurn } from './range';
import type { MatchState, Unit } from './unit';

export interface MoveOrder {
  readonly kind: 'move';
  readonly unitId: string;
  /** Hexes from the unit's position to its destination, both included. */
  readonly path: readonly Hex[];
  /** Optional turn at the end; without it the unit faces its last step. */
  readonly facing?: Facing;
}

export interface HoldOrder {
  readonly kind: 'hold';
  readonly unitId: string;
  /** Optional rotation in place. */
  readonly facing?: Facing;
  /**
   * Optional melee target: the id of the enemy to fight if it is next to the
   * unit and in its front arc when melee comes (decided 2026-12-10). Otherwise
   * the unit fights the weakest enemy in its front arc.
   */
  readonly target?: string;
}

export type Order = MoveOrder | HoldOrder;

export interface InvalidOrder {
  readonly order: Order;
  readonly reason: string;
}

export interface OrderCheck {
  readonly valid: readonly Order[];
  readonly invalid: readonly InvalidOrder[];
}

/** Why a single order is not legal, or null if it is. */
export function orderProblem(state: MatchState, player: PlayerId, order: Order): string | null {
  const unit = state.units.find((u) => u.id === order.unitId);
  if (unit === undefined) return `No unit "${order.unitId}"`;
  if (unit.owner !== player) return `Unit ${unit.id} belongs to the other player`;
  if (unit.status !== 'steady') return `Unit ${unit.id} is ${unit.status} and cannot take orders`;

  switch (order.kind) {
    case 'move': {
      if (order.path.length < 2) return 'A move needs at least one step; use Hold to stay in place';
      const check = checkMove(state, unit, order.path, order.facing);
      return check.ok ? null : check.reason;
    }
    case 'hold': {
      if (order.target !== undefined) {
        const target = state.units.find((u) => u.id === order.target);
        if (target === undefined) return `No unit "${order.target}" to target`;
        if (target.owner === unit.owner) return 'The melee target must be an enemy unit';
      }
      if (order.facing === undefined || order.facing === unit.facing) return null;
      const cost = turnCost(turnSteps(unit.facing, order.facing), isEngaged(state, unit));
      const mp = mpThisTurn(state, unit);
      return cost > mp ? `Turning there costs ${cost} MP; the unit has ${mp}` : null;
    }
  }
}

/**
 * Checks a player's orders for the turn: at most one per unit, only that
 * player's own steady units, and each order legal. Every invalid order comes
 * back with a reason.
 */
export function validateOrders(
  state: MatchState,
  player: PlayerId,
  orders: readonly Order[],
): OrderCheck {
  const valid: Order[] = [];
  const invalid: InvalidOrder[] = [];
  const seen = new Set<string>();
  for (const order of orders) {
    if (seen.has(order.unitId)) {
      invalid.push({ order, reason: `Unit ${order.unitId} already has an order this turn` });
      continue;
    }
    seen.add(order.unitId);
    const problem = orderProblem(state, player, order);
    if (problem === null) valid.push(order);
    else invalid.push({ order, reason: problem });
  }
  return { valid, invalid };
}

/**
 * The orders that will actually run for a player: their valid orders, plus,
 * for every other steady unit of theirs, its last order if still legal, and
 * otherwise Hold.
 */
export function ordersForTurn(
  state: MatchState,
  player: PlayerId,
  orders: readonly Order[],
): Order[] {
  const { valid } = validateOrders(state, player, orders);
  const byUnit = new Map(valid.map((o) => [o.unitId, o]));
  const result: Order[] = [];
  const own = state.units
    .filter((u) => u.owner === player && u.status === 'steady')
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const unit of own) {
    result.push(byUnit.get(unit.id) ?? repeatOrHold(state, player, unit));
  }
  return result;
}

function repeatOrHold(state: MatchState, player: PlayerId, unit: Unit): Order {
  const last = unit.lastOrder;
  if (last !== null && orderProblem(state, player, last) === null) return last;
  return { kind: 'hold', unitId: unit.id };
}
