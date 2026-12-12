/**
 * Turn resolution (GDD → Turn structure → Resolution phases).
 *
 * `resolveTurn(state, ordersA, ordersB)` returns a new state and the ordered
 * list of what happened, without modifying its input. Phases: rout movement
 * (src/engine/rout.ts), movement, volleys (src/engine/volley.ts), shock
 * (src/engine/shock.ts), melee (src/engine/melee.ts), then morale & status
 * (src/engine/morale.ts). Visibility arrives with fog of war.
 *
 * Movement runs in ticks of 1 MP. Each tick, every moving unit pays 1 MP
 * toward its next step and enters that hex on the tick its full cost (terrain
 * plus turning) has been paid. Rules decided 2026-12-10:
 * - a unit may enter a hex another unit leaves in the same tick, but two
 *   units trying to swap hexes both stop;
 * - when several units want the same hex in the same tick, initiative decides:
 *   higher endurance, then fewer HP, then a seeded roll; losers stop where they are;
 * - a unit that cannot enter its next hex stops for the rest of the turn;
 * - when two enemies become adjacent, both stop; each counts as charging if it
 *   had already moved its charge distance.
 */
import { rules, units as unitData } from '../data';
import type { Facing } from './facing';
import { type Hex, hexKey, neighbors } from './hex';
import type { PlayerId } from './map';
import { type Order, ordersForTurn } from './orders';
import { type MoveStep, checkMove, pursuitPath } from './range';
import { type RngState, nextFloat } from './rng';
import { type MeleeEvent, meleePhase } from './melee';
import { type StatusEvent, moralePhase } from './morale';
import { type RoutEvent, routPhase } from './rout';
import { updateMemory, viewFor } from './vision';
import { type ShockEvent, shockPhase } from './shock';
import { type VolleyEvent, volleyPhase } from './volley';
import { type MatchState, type Unit, isOnBoard } from './unit';

export type TurnEvent =
  | {
      readonly kind: 'moved';
      readonly tick: number;
      readonly unitId: string;
      readonly from: Hex;
      readonly to: Hex;
      readonly facing: Facing;
    }
  | {
      readonly kind: 'blocked';
      readonly tick: number;
      readonly unitId: string;
      readonly at: Hex;
      readonly wanted: Hex;
      readonly reason: 'contested' | 'occupied' | 'swap';
    }
  | {
      readonly kind: 'contact';
      readonly tick: number;
      readonly unitId: string;
      readonly enemyIds: readonly string[];
      /** True if the unit had moved its charge distance before contact (GDD → Shock). */
      readonly charged: boolean;
    }
  | { readonly kind: 'turned'; readonly unitId: string; readonly facing: Facing }
  | {
      /** The unit stepped away from the enemy and lost endurance (GDD → Disengage). */
      readonly kind: 'disengaged';
      readonly unitId: string;
      readonly enduranceChange: number;
    }
  | VolleyEvent
  | ShockEvent
  | MeleeEvent
  | StatusEvent
  | RoutEvent;

export interface TurnResult {
  readonly state: MatchState;
  readonly events: readonly TurnEvent[];
}

interface Mover {
  id: string;
  owner: PlayerId;
  steps: readonly MoveStep[];
  next: number;
  paid: number;
  moved: number;
  stopped: boolean;
  finalFacing: Facing | null;
  /** Disengaging: never counts as a charge, and costs endurance if the step succeeds. */
  disengaging: boolean;
}

export function resolveTurn(
  state: MatchState,
  ordersA: readonly Order[],
  ordersB: readonly Order[],
): TurnResult {
  // With fog on, each player's orders are checked against what that player can
  // see, so a path that runs into a hidden enemy is legal and simply stops there.
  const views = { A: viewFor(state, 'A'), B: viewFor(state, 'B') };
  const orders = [...ordersForTurn(views.A, 'A', ordersA), ...ordersForTurn(views.B, 'B', ordersB)];
  const fled = routPhase(state);
  const moved = movementPhase(fled.state, orders, (player) => views[player]);
  const shot = volleyPhase(moved.state, orders);
  const shocked = shockPhase(shot.state, moved.events, orders);
  const fought = meleePhase(shocked.state, orders, [...fled.events, ...shocked.events]);
  const combat = [...shot.events, ...shocked.events, ...fought.events];
  const settled = moralePhase(fought.state, [...fled.events, ...combat]);
  const seen = updateMemory(settled.state);
  return {
    state: { ...seen, turn: state.turn + 1 },
    events: [...fled.events, ...moved.events, ...combat, ...settled.events],
  };
}

/** Movement (GDD → Resolution phases → 2): returns the state after everyone has moved. */
function movementPhase(
  state: MatchState,
  orders: readonly Order[],
  /** The state each player planned against (before rout movement, through their fog). */
  planned: (player: PlayerId) => MatchState = () => state,
): TurnResult {
  const events: TurnEvent[] = [];
  let rng = state.rng;

  // Working copy of positions and facings, by unit id.
  const pos = new Map<string, Hex>(state.units.map((u) => [u.id, u.position]));
  const facing = new Map<string, Facing>(state.units.map((u) => [u.id, u.facing]));
  const byId = new Map(state.units.map((u) => [u.id, u]));
  const occupant = (h: Hex): string | undefined => {
    const key = hexKey(h);
    for (const [id, p] of pos) if (hexKey(p) === key && isOnBoard(byId.get(id)!)) return id;
    return undefined;
  };

  const movers: Mover[] = [];
  for (const order of orders) {
    if (order.kind === 'disengage') {
      const unit = byId.get(order.unitId)!;
      // One step, paid on the first tick whatever the terrain, keeping its facing.
      movers.push({
        id: unit.id,
        owner: unit.owner,
        steps: [{ hex: order.to, cost: 1, facing: unit.facing }],
        next: 0,
        paid: 0,
        moved: 0,
        stopped: false,
        finalFacing: null,
        disengaging: true,
      });
      continue;
    }
    if (order.kind === 'pursue') {
      // Pursue resolves against where the target fled to; a target that is no
      // longer routing (it left the map) means the unit holds.
      const unit = byId.get(order.unitId)!;
      const target = byId.get(order.target);
      if (target === undefined || target.status !== 'routing') continue;
      const path = pursuitPath(state, unit, target);
      if (path === null) continue;
      const check = checkMove(state, unit, path);
      if (!check.ok) continue;
      movers.push({
        id: unit.id,
        owner: unit.owner,
        steps: check.steps,
        next: 0,
        paid: 0,
        moved: 0,
        stopped: false,
        finalFacing: null,
        disengaging: false,
      });
      continue;
    }
    // Moves, and the optional 1-hex step before a volley.
    if (order.kind === 'hold' || order.path === undefined || order.path.length < 2) continue;
    const unit = byId.get(order.unitId)!;
    const facingOrder = order.kind === 'move' ? order.facing : undefined;
    const check = checkMove(planned(unit.owner), unit, order.path, facingOrder);
    if (!check.ok) continue; // ordersForTurn already dropped illegal orders.
    movers.push({
      id: unit.id,
      owner: unit.owner,
      steps: check.steps,
      next: 0,
      paid: 0,
      moved: 0,
      stopped: false,
      finalFacing: facingOrder ?? null,
      disengaging: false,
    });
  }
  movers.sort((a, b) => compareIds(a.id, b.id));

  for (let tick = 1; movers.some((m) => active(m)); tick++) {
    // 1. Who completes paying for their next step this tick.
    const wanting: Mover[] = [];
    for (const m of movers) {
      if (!active(m)) continue;
      m.paid += 1;
      if (m.paid >= m.steps[m.next]!.cost) wanting.push(m);
    }
    if (wanting.length === 0) continue;
    const target = (m: Mover): Hex => m.steps[m.next]!.hex;
    const ok = new Set(wanting.map((m) => m.id));
    const block = (m: Mover, reason: 'contested' | 'occupied' | 'swap'): void => {
      ok.delete(m.id);
      m.stopped = true;
      events.push({
        kind: 'blocked',
        tick,
        unitId: m.id,
        at: pos.get(m.id)!,
        wanted: target(m),
        reason,
      });
    };

    // 2. Swaps: two units each heading into the other's hex both stop.
    for (const a of wanting) {
      for (const b of wanting) {
        if (compareIds(a.id, b.id) >= 0) continue;
        if (sameHex(target(a), pos.get(b.id)!) && sameHex(target(b), pos.get(a.id)!)) {
          block(a, 'swap');
          block(b, 'swap');
        }
      }
    }

    // 3. Contested hexes: initiative picks one winner per hex.
    const byTarget = new Map<string, Mover[]>();
    for (const m of wanting) {
      if (!ok.has(m.id)) continue;
      const key = hexKey(target(m));
      byTarget.set(key, [...(byTarget.get(key) ?? []), m]);
    }
    for (const key of [...byTarget.keys()].sort()) {
      const contenders = byTarget.get(key)!;
      if (contenders.length < 2) continue;
      const ranked = rankByInitiative(contenders, byId, rng);
      rng = ranked.rng;
      for (const loser of ranked.order.slice(1)) block(loser, 'contested');
    }

    // 4. Occupied hexes: a move succeeds only if its hex is empty or its
    //    occupant leaves this tick. Repeat until nothing changes.
    for (let changed = true; changed;) {
      changed = false;
      for (const m of wanting) {
        if (!ok.has(m.id)) continue;
        const there = occupant(target(m));
        if (there !== undefined && !ok.has(there)) {
          block(m, 'occupied');
          changed = true;
        }
      }
    }

    // 5. Apply the successful steps together.
    const steppers = wanting.filter((m) => ok.has(m.id));
    for (const m of steppers) {
      const step = m.steps[m.next]!;
      events.push({
        kind: 'moved',
        tick,
        unitId: m.id,
        from: pos.get(m.id)!,
        to: step.hex,
        facing: step.facing,
      });
      pos.set(m.id, step.hex);
      facing.set(m.id, step.facing);
      m.next += 1;
      m.paid = 0;
      m.moved += 1;
    }

    // 6. Contact: enemies that are now adjacent, where at least one just moved, both stop.
    const touched = new Map<string, Set<string>>();
    for (const m of steppers) {
      for (const n of neighbors(pos.get(m.id)!)) {
        const other = occupant(n);
        if (other === undefined || byId.get(other)!.owner === m.owner) continue;
        addPair(touched, m.id, other);
        addPair(touched, other, m.id);
      }
    }
    for (const id of [...touched.keys()].sort(compareIds)) {
      const m = movers.find((x) => x.id === id);
      if (m !== undefined) m.stopped = true;
      const unit = byId.get(id)!;
      const charge = unitData[unit.type].chargeMinHexes;
      events.push({
        kind: 'contact',
        tick,
        unitId: id,
        enemyIds: [...touched.get(id)!].sort(compareIds),
        charged: m !== undefined && !m.disengaging && charge !== null && m.moved >= charge,
      });
    }
  }

  // Final turns: a unit that finished its whole path takes its ordered facing.
  for (const m of movers) {
    if (m.next === m.steps.length && m.finalFacing !== null && m.finalFacing !== facing.get(m.id)) {
      facing.set(m.id, m.finalFacing);
      events.push({ kind: 'turned', unitId: m.id, facing: m.finalFacing });
    }
  }
  // Hold orders: rotate in place.
  for (const order of orders) {
    if (
      order.kind === 'hold' &&
      order.facing !== undefined &&
      order.facing !== facing.get(order.unitId)
    ) {
      facing.set(order.unitId, order.facing);
      events.push({ kind: 'turned', unitId: order.unitId, facing: order.facing });
    }
  }

  // Disengaging costs endurance, once the step has been taken.
  const enduranceLoss = new Map<string, number>();
  for (const m of movers) {
    if (!m.disengaging || m.moved === 0) continue;
    const unit = byId.get(m.id)!;
    const change =
      clampEndurance(unit.endurance + rules.endurance.events.disengaging) - unit.endurance;
    enduranceLoss.set(m.id, change);
    events.push({ kind: 'disengaged', unitId: m.id, enduranceChange: change });
  }

  const given = new Map(orders.map((o) => [o.unitId, o]));
  const next: MatchState = {
    ...state,
    units: state.units.map((u) => ({
      ...u,
      position: pos.get(u.id)!,
      facing: facing.get(u.id)!,
      endurance: u.endurance + (enduranceLoss.get(u.id) ?? 0),
      lastOrder: given.get(u.id) ?? u.lastOrder,
    })),
    rng,
  };
  return { state: next, events };
}

function clampEndurance(e: number): number {
  return Math.min(rules.endurance.max, Math.max(rules.endurance.min, e));
}

function active(m: Mover): boolean {
  return !m.stopped && m.next < m.steps.length;
}

function sameHex(a: Hex, b: Hex): boolean {
  return a.q === b.q && a.r === b.r;
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function addPair(map: Map<string, Set<string>>, a: string, b: string): void {
  if (!map.has(a)) map.set(a, new Set());
  map.get(a)!.add(b);
}

/**
 * Orders contenders for one hex: higher endurance first, then fewer HP, then a
 * seeded roll. Rolls are drawn in unit-id order so the result never depends
 * on the order units are listed in.
 */
function rankByInitiative(
  contenders: readonly Mover[],
  byId: Map<string, Unit>,
  rng: RngState,
): { order: Mover[]; rng: RngState } {
  const rolls = new Map<string, number>();
  let r = rng;
  for (const m of [...contenders].sort((a, b) => compareIds(a.id, b.id))) {
    const roll = nextFloat(r);
    rolls.set(m.id, roll.value);
    r = roll.rng;
  }
  const order = [...contenders].sort((a, b) => {
    const ua = byId.get(a.id)!;
    const ub = byId.get(b.id)!;
    return ub.endurance - ua.endurance || ua.hp - ub.hp || rolls.get(b.id)! - rolls.get(a.id)!;
  });
  return { order, rng: r };
}
