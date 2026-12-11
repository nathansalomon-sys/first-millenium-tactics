/**
 * Morale & status (GDD → Resolution phases → 6; Morale, engagement, rout &
 * rally). Runs after melee, in this order:
 *
 * 1. Routs and losses. A steady unit routs when its endurance reaches 0 or its
 *    HP drops below 20% of its starting HP; the HP trigger fires only the
 *    first time (Nathan, 2026-12-11), so a rallied unit can fight on. Any unit
 *    at 0 HP is destroyed.
 * 2. Morale events, from the morale events table. Then panic (decided
 *    2026-12-11): a steady unit whose morale is now below 20 routs too, and
 *    its rout applies the usual rout morale events at once. Those can push
 *    more units under 20, but they panic only at the next turn's check, so
 *    panic spreads turn by turn. Each enemy unit that hit a
 *    unit's flank or rear this turn counts on its own, volleys included; one
 *    attacker that hits twice (shock, then melee) counts once, at its worst
 *    arc (decided 2026-12-10).
 * 3. Rally. A unit that was already routing and has now gone 2 turns in a row
 *    without being attacked or shot rallies at endurance 30 and morale 40.
 * 4. Endurance regen. A steady unit that was neither engaged nor shot this
 *    turn gains 5 endurance, unless its morale is below 25.
 *
 * Every change is computed from the state after melee and applied together.
 */
import { rules, sizes } from '../data';
import type { Arc } from '../data';
import { hexDistance } from './hex';
import { isEngaged } from './range';
import type { TurnEvent, TurnResult } from './resolve';
import { type MatchState, type Unit, isOnBoard } from './unit';

export type MoraleCause =
  | 'attackedInFlank'
  | 'attackedInRear'
  | 'friendlyRoutsWithin2'
  | 'friendlyDestroyedWithin3'
  | 'adjacentEnemyRouts';

export type StatusEvent =
  | {
      readonly kind: 'routed';
      readonly unitId: string;
      readonly cause: 'endurance' | 'hp' | 'panic';
    }
  | { readonly kind: 'destroyed'; readonly unitId: string }
  | {
      readonly kind: 'morale';
      readonly unitId: string;
      readonly change: number;
      readonly cause: MoraleCause;
      /** The unit whose attack, rout or loss caused it. */
      readonly sourceId: string;
    }
  | { readonly kind: 'rallied'; readonly unitId: string }
  | { readonly kind: 'recovered'; readonly unitId: string; readonly amount: number };

const ARC_RANK: Record<Arc, number> = { front: 0, flank: 1, rear: 2 };

export function moralePhase(state: MatchState, earlier: readonly TurnEvent[]): TurnResult {
  const events: StatusEvent[] = [];
  const ids = state.units.map((u) => u.id).sort();
  const byId = new Map(state.units.map((u) => [u.id, u]));

  // What happened to whom this turn.
  const worstArc = new Map<string, Map<string, Arc>>(); // target -> attacker -> worst arc
  const attacked = new Set<string>();
  const shot = new Set<string>();
  const fought = new Set<string>();
  for (const e of earlier) {
    if (e.kind !== 'melee' && e.kind !== 'shock' && e.kind !== 'volley') continue;
    if (e.targetId === null || e.arc === null) continue;
    attacked.add(e.targetId);
    if (e.kind === 'volley') shot.add(e.targetId);
    if (e.kind === 'melee') {
      fought.add(e.unitId);
      fought.add(e.targetId);
    }
    // Only enemy attackers shake a unit's flank or rear (GDD → Morale); a friendly
    // volley landing in its own side's hex still hurts, but costs no morale.
    if (byId.get(e.unitId)?.owner === byId.get(e.targetId)?.owner) continue;
    const arcs = worstArc.get(e.targetId) ?? new Map<string, Arc>();
    const before = arcs.get(e.unitId);
    if (before === undefined || ARC_RANK[e.arc] > ARC_RANK[before]) arcs.set(e.unitId, e.arc);
    worstArc.set(e.targetId, arcs);
  }

  // 1. Routs and losses.
  const status = new Map(state.units.map((u) => [u.id, u.status]));
  const routedNow: string[] = [];
  const destroyedNow: string[] = [];
  for (const id of ids) {
    const u = byId.get(id)!;
    if (!isOnBoard(u)) continue;
    if (u.hp <= 0) {
      status.set(id, 'destroyed');
      destroyedNow.push(id);
      events.push({ kind: 'destroyed', unitId: id });
    } else if (u.status === 'steady') {
      const cause =
        u.endurance <= rules.rout.atEndurance
          ? 'endurance'
          : !u.lowHpRoutUsed && lowHp(u)
            ? 'hp'
            : null;
      if (cause !== null) {
        status.set(id, 'routing');
        routedNow.push(id);
        events.push({ kind: 'routed', unitId: id, cause });
      }
    }
  }
  const standing = (id: string): boolean => {
    const s = status.get(id);
    return s === 'steady' || s === 'routing';
  };

  // 2. Morale events.
  const moraleChange = new Map<string, number>();
  const add = (unitId: string, cause: MoraleCause, sourceId: string): void => {
    const change = rules.morale.events[cause];
    moraleChange.set(unitId, (moraleChange.get(unitId) ?? 0) + change);
    events.push({ kind: 'morale', unitId, change, cause, sourceId });
  };
  for (const id of ids) {
    if (!standing(id)) continue;
    const arcs = worstArc.get(id);
    if (arcs === undefined) continue;
    for (const attacker of [...arcs.keys()].sort()) {
      const arc = arcs.get(attacker)!;
      if (arc === 'flank') add(id, 'attackedInFlank', attacker);
      if (arc === 'rear') add(id, 'attackedInRear', attacker);
    }
  }
  const nearby = (source: Unit, within: number, sameSide: boolean): string[] =>
    ids.filter((id) => {
      if (id === source.id || !standing(id)) return false;
      const u = byId.get(id)!;
      return (
        (u.owner === source.owner) === sameSide &&
        hexDistance(u.position, source.position) <= within
      );
    });
  const routEvents = (id: string): void => {
    const source = byId.get(id)!;
    for (const friend of nearby(source, 2, true)) add(friend, 'friendlyRoutsWithin2', id);
    for (const enemy of nearby(source, 1, false)) add(enemy, 'adjacentEnemyRouts', id);
  };
  for (const id of routedNow) routEvents(id);
  for (const id of destroyedNow) {
    for (const friend of nearby(byId.get(id)!, 3, true))
      add(friend, 'friendlyDestroyedWithin3', id);
  }

  // Panic: steady units now below the morale threshold rout as well.
  const panicked = ids.filter((id) => {
    const u = byId.get(id)!;
    if (u.status !== 'steady' || status.get(id) !== 'steady') return false;
    return (
      clamp(u.morale + (moraleChange.get(id) ?? 0), rules.morale) < rules.rout.panicBelowMorale
    );
  });
  for (const id of panicked) {
    status.set(id, 'routing');
    events.push({ kind: 'routed', unitId: id, cause: 'panic' });
  }
  for (const id of panicked) routEvents(id);

  // 3 and 4: rally, then endurance regen.
  const units = state.units.map((unit): Unit => {
    const u = lowHp(unit) && !unit.lowHpRoutUsed ? { ...unit, lowHpRoutUsed: true } : unit;
    const now = status.get(u.id)!;
    if (now === 'destroyed') return { ...u, status: now };
    const morale = clamp(u.morale + (moraleChange.get(u.id) ?? 0), rules.morale);
    if (now === 'routing') {
      if (u.status !== 'routing') return { ...u, status: now, morale, quietTurns: 0 };
      const quietTurns = attacked.has(u.id) ? 0 : u.quietTurns + 1;
      if (quietTurns < rules.rally.turnsWithoutBeingAttacked) return { ...u, morale, quietTurns };
      events.push({ kind: 'rallied', unitId: u.id });
      return {
        ...u,
        status: 'steady',
        endurance: rules.rally.returnsAtEndurance,
        morale: rules.rally.returnsAtMorale,
        quietTurns: 0,
        lastOrder: null,
      };
    }
    if (now !== 'steady') return u;
    const engaged = fought.has(u.id) || isEngaged(state, u);
    const canRegen = !engaged && !shot.has(u.id) && morale >= rules.endurance.noRegenBelowMorale;
    const endurance = canRegen
      ? Math.min(rules.endurance.max, u.endurance + rules.endurance.regenPerTurn)
      : u.endurance;
    if (endurance > u.endurance)
      events.push({ kind: 'recovered', unitId: u.id, amount: endurance - u.endurance });
    return { ...u, morale, endurance };
  });

  return { state: { ...state, units }, events };
}

function lowHp(u: Unit): boolean {
  return u.hp < sizes[u.size].hp * rules.rout.belowHpFraction;
}

function clamp(value: number, range: { min: number; max: number }): number {
  return Math.min(range.max, Math.max(range.min, value));
}
