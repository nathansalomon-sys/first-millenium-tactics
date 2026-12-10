/**
 * Volley phase (GDD → Resolution phases → 3; Combat model → Volleys).
 *
 * All archers fire at once, after movement. Each volley order is checked
 * again from where the archers actually ended up: if the target hex is now
 * out of range or sight (say a blocked step left it too far), the volley is
 * not shot and keeps its ammo. Otherwise it costs 1 ammo and hits whatever
 * unit is in the target hex when it lands (decided 2026-12-10), or misses an
 * empty hex. Friendly units in the hex are hit too (decided 2026-12-10;
 * `rules.volley.hitsFriendlyUnits`). A unit engaged in melee takes ×1.5
 * volley damage, since it can't watch for arrows (decided 2026-12-10).
 *
 * All volleys are computed from the state after movement and applied
 * together. Spread rolls are drawn in shooter-id order.
 */
import { type Arc, rules } from '../data';
import { applyDamage, rollSpread, volleyDamage } from './damage';
import type { Hex } from './hex';
import type { Order, VolleyOrder } from './orders';
import type { TurnResult } from './resolve';
import { isEngaged } from './range';
import { volleyProblem } from './sight';
import { type MatchState, unitAt } from './unit';

export interface VolleyEvent {
  readonly kind: 'volley';
  readonly unitId: string;
  readonly target: Hex;
  /** The unit hit, or null for a miss. */
  readonly targetId: string | null;
  readonly arc: Arc | null;
  /** Damage dealt, after the random spread; 0 for a miss. */
  readonly amount: number;
}

export function volleyPhase(state: MatchState, orders: readonly Order[]): TurnResult {
  let rng = state.rng;
  const events: VolleyEvent[] = [];
  const volleys = orders
    .filter((o): o is VolleyOrder => o.kind === 'volley')
    .sort((a, b) => (a.unitId < b.unitId ? -1 : a.unitId > b.unitId ? 1 : 0));

  for (const order of volleys) {
    const shooter = state.units.find((u) => u.id === order.unitId);
    if (shooter === undefined || shooter.status !== 'steady') continue;
    if (shooter.ammo < rules.volley.ammoPerVolley) continue;
    if (volleyProblem(state, shooter, shooter.position, order.target) !== null) continue;
    const there = unitAt(state, order.target);
    const hit =
      there !== undefined && (rules.volley.hitsFriendlyUnits || there.owner !== shooter.owner)
        ? there
        : undefined;
    if (hit === undefined) {
      events.push({
        kind: 'volley',
        unitId: shooter.id,
        target: order.target,
        targetId: null,
        arc: null,
        amount: 0,
      });
      continue;
    }
    const { amount, arc } = volleyDamage(state.map, shooter, hit, isEngaged(state, hit));
    const spread = rollSpread(rng);
    rng = spread.rng;
    events.push({
      kind: 'volley',
      unitId: shooter.id,
      target: order.target,
      targetId: hit.id,
      arc,
      amount: amount * spread.value,
    });
  }

  const units = state.units.map((u) => {
    let next = u;
    if (events.some((e) => e.unitId === u.id)) {
      next = { ...next, ammo: next.ammo - rules.volley.ammoPerVolley };
    }
    for (const e of events) if (e.targetId === u.id) next = applyDamage(next, 'volley', e.amount);
    return next;
  });
  return { state: { ...state, units, rng }, events };
}
