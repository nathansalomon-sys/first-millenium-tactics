/**
 * What a tap does while a player plans their orders. Pure functions over a
 * small planning state, so the tap rules can be unit-tested without Phaser.
 * Every legality question goes to the engine (movementRange, checkMove,
 * orderProblem); nothing here re-implements a game rule.
 *
 * Tapping one of your units selects it and opens its order menu
 * (`availableActions`). Picking an action puts the board in that mode, and the
 * next tap on a highlighted hex gives the order:
 * - Move: tap a reachable hex; the unit moves there along the engine's path;
 * - Face: tap any hex; the unit will end the turn facing toward it;
 * - Attack: tap an adjacent enemy in the unit's front arc to fight it;
 * - Pursue: tap a routing enemy to chase it after it flees (Nathan, 2026-12-11);
 * - Shoot (archers): tap a hex they can shoot, from where a 1-hex move ends;
 * - Disengage (engaged units): tap a hex to back away into;
 * - Hold: stay put this turn (no menu mode; it applies at once).
 * After an order the menu comes back, so a Move can be followed by a Face.
 * A tap that fits no mode goes back to the menu, or selects what was tapped.
 */
import { rules, units } from '../data';
import { type Facing, arcOf, turnSteps } from '../engine/facing';
import { type Hex, hexDistance, hexEquals, hexKey, hexesInRange } from '../engine/hex';
import { isOnMap } from '../engine/map';
import type { PlayerId } from '../engine/map';
import { type Order, type PursueOrder, orderProblem } from '../engine/orders';
import { routPhase } from '../engine/rout';
import {
  type Reach,
  checkMove,
  enemiesAround,
  disengageHexes,
  isEngaged,
  movementRange,
  pursuitPath,
} from '../engine/range';
import { volleyProblem, volleyRange } from '../engine/sight';
import { type MatchState, type Unit, unitAt } from '../engine/unit';

export type Action = 'move' | 'face' | 'attack' | 'pursue' | 'shoot' | 'disengage' | 'hold';

export const ACTION_LABELS: Record<Action, string> = {
  move: 'Move',
  face: 'Face',
  attack: 'Attack',
  pursue: 'Pursue',
  shoot: 'Shoot',
  disengage: 'Disengage',
  hold: 'Hold',
};

export interface Plan {
  readonly player: PlayerId;
  /** At most one order per unit id. */
  readonly orders: Readonly<Record<string, Order>>;
  readonly selected: string | null;
  readonly confirmed: boolean;
  /** The action picked from the selected unit's menu, waiting for a tap; null shows the menu. */
  readonly mode: Mode | null;
}

/** An action that waits for a tap on the board. */
export type Mode = Exclude<Action, 'hold'>;

export function newPlan(player: PlayerId): Plan {
  return { player, orders: {}, selected: null, confirmed: false, mode: null };
}

export function selectedUnit(state: MatchState, plan: Plan): Unit | null {
  return state.units.find((u) => u.id === plan.selected) ?? null;
}

/** The selected unit, if it is one of the planning player's steady units and orders are open. */
function ownSelected(state: MatchState, plan: Plan): Unit | null {
  const unit = selectedUnit(state, plan);
  if (unit === null || unit.owner !== plan.player || unit.status !== 'steady') return null;
  return plan.confirmed ? null : unit;
}

/** The actions on the selected unit's menu, in menu order; empty when no menu shows. */
export function availableActions(state: MatchState, plan: Plan): Action[] {
  const unit = ownSelected(state, plan);
  if (unit === null) return [];
  const actions: Action[] = [];
  if (movementRange(state, unit).size > 0) actions.push('move');
  if (faceableFrom(plan, unit) !== null) actions.push('face');
  if (attackTargets(state, unit).length > 0) actions.push('attack');
  if (pursueTargets(state, unit).length > 0) actions.push('pursue');
  if (canShoot(state, plan, unit)) actions.push('shoot');
  if (disengageHexes(state, unit).length > 0) actions.push('disengage');
  actions.push('hold');
  return actions;
}

/** Pick an action from the menu. Hold applies at once; the others wait for a tap. */
export function chooseAction(state: MatchState, plan: Plan, action: Action): Plan {
  const unit = ownSelected(state, plan);
  if (unit === null || !availableActions(state, plan).includes(action)) return plan;
  if (action === 'hold')
    return { ...setOrder(plan, { kind: 'hold', unitId: unit.id }), mode: null };
  return { ...plan, mode: action };
}

/** Leave the current mode and show the menu again. */
export function backToMenu(plan: Plan): Plan {
  return { ...plan, mode: null };
}

export function tap(state: MatchState, plan: Plan, h: Hex | null): Plan {
  if (h === null) return { ...plan, selected: null, mode: null };
  const tapped = unitAt(state, h);
  if (plan.confirmed) return { ...plan, selected: tapped?.id ?? null, mode: null };

  const unit = ownSelected(state, plan);
  if (unit !== null && plan.mode !== null) {
    const ordered = applyMode(state, plan, unit, plan.mode, h);
    if (ordered !== null) return { ...ordered, mode: null };
    // Not a hex for this mode: back to the menu, or select what was tapped.
    if (tapped === undefined || tapped.id === unit.id) return { ...plan, mode: null };
  }
  return { ...plan, selected: tapped?.id ?? null, mode: null };
}

function applyMode(state: MatchState, plan: Plan, unit: Unit, mode: Mode, h: Hex): Plan | null {
  switch (mode) {
    case 'move': {
      const reach = movementRange(state, unit).get(hexKey(h));
      return reach === undefined ? null : moveTo(plan, unit, reach);
    }
    case 'face':
      return faceToward(state, plan, unit, h);
    case 'attack': {
      const enemy = attackTargets(state, unit).find((e) => hexEquals(e.position, h));
      return enemy === undefined ? null : setOrder(plan, holdWithTarget(plan, unit, enemy));
    }
    case 'shoot': {
      const volley = volleyAt(state, plan, unit, h);
      return volley === null ? null : setOrder(plan, volley);
    }
    case 'pursue': {
      const enemy = pursueTargets(state, unit).find((e) => hexEquals(e.position, h));
      return enemy === undefined
        ? null
        : setOrder(plan, { kind: 'pursue', unitId: unit.id, target: enemy.id });
    }
    case 'disengage':
      return disengageHexes(state, unit).some((d) => hexEquals(d, h))
        ? setOrder(plan, { kind: 'disengage', unitId: unit.id, to: h })
        : null;
  }
}

// ---------------------------------------------------------------------------
// What the board highlights in each mode
// ---------------------------------------------------------------------------

/** Where the selected unit can go, in Move mode. */
export function selectedRange(state: MatchState, plan: Plan): Map<string, Reach> {
  const unit = ownSelected(state, plan);
  if (unit === null || plan.mode !== 'move') return new Map();
  return movementRange(state, unit);
}

/** The hexes the selected archers could shoot this turn, by hex key, in Shoot mode. */
export function selectedTargets(state: MatchState, plan: Plan): Map<string, Hex> {
  const unit = ownSelected(state, plan);
  const result = new Map<string, Hex>();
  if (plan.mode !== 'shoot' || unit === null) return result;
  return shootable(state, plan, unit);
}

/** Hexes the selected unit could disengage into, by hex key, in Disengage mode. */
export function selectedDisengage(state: MatchState, plan: Plan): Map<string, Hex> {
  const unit = ownSelected(state, plan);
  const result = new Map<string, Hex>();
  if (unit === null || plan.mode !== 'disengage') return result;
  for (const h of disengageHexes(state, unit)) result.set(hexKey(h), h);
  return result;
}

/** Enemies the selected unit could pick to fight, in Attack mode. */
export function selectedAttackTargets(state: MatchState, plan: Plan): Unit[] {
  const unit = ownSelected(state, plan);
  if (unit === null || plan.mode !== 'attack') return [];
  return attackTargets(state, unit);
}

/** In Face mode: the hex the unit will face from (where its order ends). */
export function selectedFaceFrom(state: MatchState, plan: Plan): Hex | null {
  const unit = ownSelected(state, plan);
  if (unit === null || plan.mode !== 'face') return null;
  return faceableFrom(plan, unit);
}

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

/** The hexes an order walks through, from the unit's hex; undefined for orders that stay put. */
export function orderPath(state: MatchState, order: Order): readonly Hex[] | undefined {
  switch (order.kind) {
    case 'hold':
      return undefined;
    case 'disengage': {
      const unit = state.units.find((u) => u.id === order.unitId);
      return unit === undefined ? undefined : [unit.position, order.to];
    }
    case 'pursue':
      return predictedPursuit(state, order) ?? undefined;
    default:
      return order.path;
  }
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

/** The planning player's steady units that have no order yet. */
export function unorderedUnits(state: MatchState, plan: Plan): Unit[] {
  return state.units.filter(
    (u) => u.owner === plan.player && u.status === 'steady' && plan.orders[u.id] === undefined,
  );
}

export function clearOrder(plan: Plan, unitId: string): Plan {
  const orders = { ...plan.orders };
  delete orders[unitId];
  return { ...plan, orders };
}

export function confirm(plan: Plan): Plan {
  return { ...plan, confirmed: true, selected: null, mode: null };
}

/** The facing a unit will end the turn with under its planned order. */
export function plannedFacing(state: MatchState, plan: Plan, unit: Unit): Facing {
  const order = plan.orders[unit.id];
  if (order === undefined) return unit.facing;
  if (order.kind === 'hold') return order.facing ?? unit.facing;
  if (order.kind === 'disengage') return unit.facing; // It backs away, keeping its facing.
  if (order.kind === 'pursue') {
    const path = predictedPursuit(state, order);
    if (path === null) return unit.facing;
    const check = checkMove(state, unit, path);
    return check.ok ? check.facing : unit.facing;
  }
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

function setOrder(plan: Plan, order: Order): Plan {
  return { ...plan, orders: { ...plan.orders, [order.unitId]: order } };
}

function moveTo(plan: Plan, unit: Unit, reach: Reach): Plan {
  return setOrder(plan, { kind: 'move', unitId: unit.id, path: reach.path });
}

/** Adjacent enemies in the unit's front arc: the ones it can be told to fight. */
function attackTargets(state: MatchState, unit: Unit): Unit[] {
  return enemiesAround(state, unit, unit.position).filter(
    (e) =>
      hexDistance(unit.position, e.position) === 1 &&
      arcOf(unit.position, unit.facing, e.position) === 'front',
  );
}

/** A Hold that fights `enemy`, keeping any rotation already ordered. */
function holdWithTarget(plan: Plan, unit: Unit, enemy: Unit): Order {
  const current = plan.orders[unit.id];
  const facing = current?.kind === 'hold' ? current.facing : undefined;
  return {
    kind: 'hold',
    unitId: unit.id,
    ...(facing !== undefined ? { facing } : {}),
    target: enemy.id,
  };
}

/** Where the unit's facing can be set from: where its order ends. Null for volleys and disengages. */
function faceableFrom(plan: Plan, unit: Unit): Hex | null {
  const order = plan.orders[unit.id];
  if (order === undefined || order.kind === 'hold') return unit.position;
  if (order.kind === 'move') return order.path[order.path.length - 1]!;
  return null;
}

/**
 * The facing corner pointing most nearly from `from` toward `to` (pointy-top
 * hexes). Toward a hexside, exactly between two corners, it picks the one
 * nearer `prefer`.
 */
export function facingToward(from: Hex, to: Hex, prefer: Facing): Facing | null {
  if (hexEquals(from, to)) return null;
  const dq = to.q - from.q;
  const dr = to.r - from.r;
  const x = Math.sqrt(3) * (dq + dr / 2);
  const y = 1.5 * dr;
  const degrees = (Math.atan2(y, x) * 180) / Math.PI;
  // Corner c points at 60c + 30 degrees (y grows downward).
  const exact = (degrees - 30) / 60;
  const wrap = (c: number): Facing => (((c % 6) + 6) % 6) as Facing;
  const low = wrap(Math.floor(exact));
  const high = wrap(Math.floor(exact) + 1);
  const frac = exact - Math.floor(exact);
  if (Math.abs(frac - 0.5) < 1e-9)
    return turnSteps(prefer, low) <= turnSteps(prefer, high) ? low : high;
  return frac < 0.5 ? low : high;
}

function faceToward(state: MatchState, plan: Plan, unit: Unit, h: Hex): Plan | null {
  const from = faceableFrom(plan, unit);
  if (from === null) return null;
  const facing = facingToward(from, h, plannedFacing(state, plan, unit));
  if (facing === null) return null;
  const current = plan.orders[unit.id];
  if (current?.kind === 'move') {
    const order: Order = { kind: 'move', unitId: unit.id, path: current.path, facing };
    return checkMove(state, unit, current.path, facing).ok ? setOrder(plan, order) : null;
  }
  const target = current?.kind === 'hold' ? current.target : undefined;
  const order: Order = {
    kind: 'hold',
    unitId: unit.id,
    ...(facing !== unit.facing ? { facing } : {}),
    ...(target !== undefined ? { target } : {}),
  };
  return orderProblem(state, plan.player, order) === null ? setOrder(plan, order) : null;
}

/** Where the unit will stand when it shoots: after a planned 1-hex move, or where it is. */
function shootingPath(state: MatchState, plan: Plan, unit: Unit): readonly Hex[] | null {
  const order = plan.orders[unit.id];
  if (order?.kind === 'disengage') return null;
  const path = order === undefined ? undefined : orderPath(state, order);
  if (path === undefined || path.length < 2) return [unit.position];
  return path.length - 1 <= rules.volley.maxHexesMovedBeforeVolley ? path : null;
}

function canShoot(state: MatchState, plan: Plan, unit: Unit): boolean {
  return (
    units[unit.type].volley !== null &&
    unit.ammo >= rules.volley.ammoPerVolley &&
    shootingPath(state, plan, unit) !== null &&
    shootable(state, plan, unit).size > 0
  );
}

function shootable(state: MatchState, plan: Plan, unit: Unit): Map<string, Hex> {
  const result = new Map<string, Hex>();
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
  if (!shootable(state, plan, unit).has(hexKey(h))) return null;
  const path = shootingPath(state, plan, unit)!;
  return {
    kind: 'volley',
    unitId: unit.id,
    target: h,
    ...(path.length > 1 ? { path } : {}),
  };
}

// ---------------------------------------------------------------------------
// Pursuit (Nathan, 2026-12-11)
// ---------------------------------------------------------------------------

/**
 * Where each routing unit the player can see is predicted to run this turn,
 * from the same rout rules, against where everyone stands now. Other units'
 * moves can still change it.
 */
export function predictedFlights(state: MatchState): Map<string, Hex[]> {
  const result = new Map<string, Hex[]>();
  for (const e of routPhase(state).events) {
    if (e.kind !== 'fled') continue;
    const path = result.get(e.unitId) ?? [e.from];
    path.push(e.to);
    result.set(e.unitId, path);
  }
  return result;
}

/** The path a Pursue order is predicted to take, after the target's predicted flight. */
export function predictedPursuit(state: MatchState, order: PursueOrder): Hex[] | null {
  const after = routPhase(state).state;
  const unit = after.units.find((u) => u.id === order.unitId);
  const target = after.units.find((u) => u.id === order.target);
  if (unit === undefined || target === undefined || target.status !== 'routing') return null;
  return pursuitPath(after, unit, target);
}

/** Routing enemies the selected unit could chase. */
function pursueTargets(state: MatchState, unit: Unit): Unit[] {
  if (isEngaged(state, unit)) return [];
  return state.units.filter((u) => u.owner !== unit.owner && u.status === 'routing');
}

/** Routing enemies the selected unit could pick, in Pursue mode. */
export function selectedPursueTargets(state: MatchState, plan: Plan): Unit[] {
  const unit = ownSelected(state, plan);
  if (unit === null || plan.mode !== 'pursue') return [];
  return pursueTargets(state, unit);
}
