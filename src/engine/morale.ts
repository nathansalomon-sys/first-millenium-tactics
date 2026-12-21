/**
 * Morale & status (GDD → Resolution phases → 6; Morale, engagement, rout &
 * rally). Morale and endurance are one stat, endurance (Nathan, 2026-12-11).
 * Runs after melee, in this order:
 *
 * 1. Routs and losses. A steady unit routs when its endurance reaches 0 or its
 *    HP drops below 20% of its starting HP. The HP trigger fires only the
 *    first time a unit drops below 20%, and is used up if that happens while
 *    it is already routing (Nathan, 2026-12-11). Any unit at 0 HP is destroyed.
 * 2. Morale events, from the morale events table, all taken off (or added to)
 *    the endurance of steady units, including the disorder of a router running
 *    through a friend's hex. Each enemy unit that hit a unit's flank or rear this turn
 *    counts on its own, volleys included; one attacker that hits twice (shock,
 *    then melee) counts once, at its worst arc (decided 2026-12-10). A steady
 *    unit that these events bring to 0 endurance routs now, and its rout
 *    applies the usual rout events at once; units those push to 0 rout at the
 *    next turn's check, so a collapse spreads turn by turn.
 * 3. Rally. A unit that was already routing and has now gone 2 turns in a row
 *    without being attacked or shot (friendly fire included) rallies and
 *    regains 30 endurance.
 * 4. Endurance regen. A steady unit that was neither engaged nor shot this
 *    turn gains 5 endurance, unless its endurance is below 25.
 *
 * Every change is computed from the state after melee and applied together.
 */
import { generalBuffs, rules, sizes } from '../data';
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
  | 'adjacentEnemyRouts'
  | 'routerPassesThrough';

export type StatusEvent =
  | {
      readonly kind: 'routed';
      readonly unitId: string;
      readonly cause: 'endurance' | 'hp';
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
    // Only enemy attackers shake a unit's flank or rear (GDD → Morale events); a
    // friendly volley landing in its own side's hex still hurts, but costs nothing extra.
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
  // Morale events only reach units still in the fight: a routing unit is
  // already broken, and its endurance comes back when it rallies.
  const steady = (id: string): boolean => status.get(id) === 'steady';

  // 2. Morale events, taken off endurance.
  const eventChange = new Map<string, number>();
  const add = (unitId: string, cause: MoraleCause, sourceId: string): void => {
    const change: number = rules.endurance.events[cause];
    if (change === 0) return; // a flank hit costs nothing extra (Nathan, 2026-12-11)
    eventChange.set(unitId, (eventChange.get(unitId) ?? 0) + change);
    events.push({ kind: 'morale', unitId, change, cause, sourceId });
  };
  for (const id of ids) {
    if (!steady(id)) continue;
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
      if (id === source.id || !steady(id)) return false;
      const u = byId.get(id)!;
      return (
        (u.owner === source.owner) === sameSide &&
        hexDistance(u.position, source.position) <= within
      );
    });
  // How far each event spreads, in hexes (rules.json → endurance.eventRadius).
  const radius = rules.endurance.eventRadius;
  const routEvents = (id: string): void => {
    const source = byId.get(id)!;
    for (const friend of nearby(source, radius.friendlyRoutsWithin2, true))
      add(friend, 'friendlyRoutsWithin2', id);
    for (const enemy of nearby(source, radius.adjacentEnemyRouts, false))
      add(enemy, 'adjacentEnemyRouts', id);
  };
  for (const id of routedNow) routEvents(id);
  for (const id of destroyedNow) {
    for (const friend of nearby(byId.get(id)!, radius.friendlyDestroyedWithin3, true))
      add(friend, 'friendlyDestroyedWithin3', id);
  }
  // A router that ran through a friend's hex disorders it (Nathan, 2026-12-11).
  // It is not an attack, so it doesn't touch a rally count.
  for (const e of earlier) {
    if (e.kind === 'passed-through' && steady(e.friendId))
      add(e.friendId, 'routerPassesThrough', e.unitId);
  }

  // Steady units these events have worn down to 0 endurance rout as well.
  const enduranceAfter = (u: Unit): number =>
    clamp(u.endurance + (eventChange.get(u.id) ?? 0), ceiling(u));
  const broken = ids.filter((id) => {
    const u = byId.get(id)!;
    if (u.status !== 'steady' || status.get(id) !== 'steady') return false;
    return enduranceAfter(u) <= rules.rout.atEndurance;
  });
  for (const id of broken) {
    status.set(id, 'routing');
    events.push({ kind: 'routed', unitId: id, cause: 'endurance' });
  }
  for (const id of broken) routEvents(id);

  // 3 and 4: rally, then endurance regen.
  const units = state.units.map((unit): Unit => {
    const u = lowHp(unit) && !unit.lowHpRoutUsed ? { ...unit, lowHpRoutUsed: true } : unit;
    const now = status.get(u.id)!;
    if (now === 'destroyed') return { ...u, status: now };
    const afterEvents = enduranceAfter(u);
    if (now === 'routing') {
      if (u.status !== 'routing')
        return { ...u, status: now, endurance: afterEvents, quietTurns: 0 };
      const quietTurns = attacked.has(u.id) ? 0 : u.quietTurns + 1;
      if (quietTurns < rules.rally.turnsWithoutBeingAttacked)
        return { ...u, endurance: afterEvents, quietTurns };
      events.push({ kind: 'rallied', unitId: u.id });
      return {
        ...u,
        status: 'steady',
        endurance: clamp(afterEvents + rules.rally.regainsEndurance, ceiling(u)),
        quietTurns: 0,
        lastOrder: null,
      };
    }
    if (now !== 'steady') return u;
    const engaged = fought.has(u.id) || isEngaged(state, u);
    const canRegen = !engaged && !shot.has(u.id) && afterEvents >= rules.endurance.noRegenBelow;
    const regen = rules.endurance.regenPerTurn + generalBuffs(u.general).enduranceRegenBonus;
    const endurance = canRegen
      ? Math.max(afterEvents, Math.min(rules.endurance.max, afterEvents + regen))
      : afterEvents;
    if (endurance > afterEvents)
      events.push({ kind: 'recovered', unitId: u.id, amount: endurance - afterEvents });
    return { ...u, endurance };
  });

  return { state: { ...state, units }, events };
}

function lowHp(u: Unit): boolean {
  return u.hp < sizes[u.size].hp * rules.rout.belowHpFraction;
}

/**
 * Endurance never rises above 100 (rules.endurance.max), but a unit that
 * started higher (Vanguard cavalry at 120) keeps what it has left: gains stop
 * at 100 or at its current endurance, whichever is higher.
 */
function ceiling(u: Unit): { min: number; max: number } {
  return { min: rules.endurance.min, max: Math.max(rules.endurance.max, u.endurance) };
}

function clamp(value: number, range: { min: number; max: number }): number {
  return Math.min(range.max, Math.max(range.min, value));
}
