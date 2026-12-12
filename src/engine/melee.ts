/**
 * Melee phase (GDD → Resolution phases → 5).
 *
 * Every steady unit next to an enemy attacks one enemy:
 * 1. the one it charged this turn, if that enemy is still next to it;
 * 2. otherwise the routing enemy it pursued, if it caught it, in any arc
 *    (Pursue order, Nathan 2026-12-11);
 * 3. otherwise the target picked in its Hold order, if that enemy is next to
 *    it and in its front arc (decided 2026-12-10);
 * 4. otherwise the enemy in its front arc with the lowest endurance, a seeded
 *    roll breaking ties.
 * A unit with no enemy in its front arc (and no charge) strikes no one, so a
 * unit hit from several sides strikes back at only one, and one attacked
 * only from the flank or rear doesn't strike back at all. Routing enemies can
 * be struck like any other.
 *
 * Routing units do not attack, unless cornered (they could not flee this
 * turn): then they strike the weakest adjacent enemy in any arc at ×0.25
 * (decided 2026-12-10).
 *
 * All strikes are computed from the state after shock and applied together.
 * Spread rolls are drawn in attacker-id order.
 */
import type { Arc } from '../data';
import { applyDamage, meleeDamage, rollSpread } from './damage';
import { arcOf } from './facing';
import { hexDistance } from './hex';
import type { Order } from './orders';
import { rules } from '../data';
import { enemiesAround } from './range';
import type { TurnEvent, TurnResult } from './resolve';
import { weakest } from './shock';
import type { MatchState, Unit } from './unit';

export interface MeleeEvent {
  readonly kind: 'melee';
  readonly unitId: string;
  readonly targetId: string;
  readonly arc: Arc;
  /** Damage dealt, after the random spread. */
  readonly amount: number;
}

export function meleePhase(
  state: MatchState,
  orders: readonly Order[],
  earlier: readonly TurnEvent[],
): TurnResult {
  let rng = state.rng;
  const events: MeleeEvent[] = [];
  const charged = new Map<string, string>();
  for (const e of earlier) if (e.kind === 'shock') charged.set(e.unitId, e.targetId);
  const picked = new Map<string, string>();
  const pursued = new Map<string, string>();
  for (const o of orders) {
    if (o.kind === 'hold' && o.target !== undefined) picked.set(o.unitId, o.target);
    if (o.kind === 'pursue') pursued.set(o.unitId, o.target);
  }

  const cornered = new Set<string>();
  for (const e of earlier) if (e.kind === 'cornered') cornered.add(e.unitId);

  const fighters = state.units
    .filter((u) => u.status === 'steady' || (u.status === 'routing' && cornered.has(u.id)))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const unit of fighters) {
    const enemies = enemiesAround(state, unit, unit.position);
    if (enemies.length === 0) continue;
    const trapped = unit.status === 'routing';
    const inFront = trapped
      ? enemies
      : enemies.filter((e) => arcOf(unit.position, unit.facing, e.position) === 'front');
    let target: Unit | null =
      enemies.find((e) => e.id === charged.get(unit.id)) ??
      enemies.find((e) => e.id === pursued.get(unit.id)) ??
      inFront.find((e) => e.id === picked.get(unit.id)) ??
      null;
    if (target === null) {
      const pick = weakest(inFront, rng);
      rng = pick.rng;
      target = pick.unit;
    }
    if (target === null || hexDistance(unit.position, target.position) !== 1) continue;
    const hit = meleeDamage(state.map, unit, target);
    const { arc } = hit;
    const amount = trapped ? hit.amount * rules.rout.corneredDamageMultiplier : hit.amount;
    const spread = rollSpread(rng);
    rng = spread.rng;
    events.push({
      kind: 'melee',
      unitId: unit.id,
      targetId: target.id,
      arc,
      amount: amount * spread.value,
    });
  }

  const units = state.units.map((u) =>
    events
      .filter((e) => e.targetId === u.id)
      .reduce((acc, e) => applyDamage(acc, 'melee', e.amount), u),
  );
  return { state: { ...state, units, rng }, events };
}
