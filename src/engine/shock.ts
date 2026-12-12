/**
 * Shock phase (GDD → Resolution phases → 4; Combat model → Shock).
 *
 * A unit that moved its charge distance before making contact this turn (1 hex
 * for infantry, 2 for cavalry: `chargeMinHexes`) deals one-time shock damage to
 * the enemy it charged. All shock is computed from the state after movement
 * and applied together, so two units charging each other both strike.
 *
 * When a charge makes contact with several enemies at once, it strikes the one
 * with the lowest endurance; a seeded roll breaks ties (working assumption,
 * waiting on Nathan's melee-target answer).
 */
import type { Arc } from '../data';
import { applyDamage, shockDamage } from './damage';
import { type RngState, nextFloat } from './rng';
import type { TurnEvent, TurnResult } from './resolve';
import type { Order } from './orders';
import type { MatchState, Unit } from './unit';

export interface ShockEvent {
  readonly kind: 'shock';
  readonly unitId: string;
  readonly targetId: string;
  readonly arc: Arc;
  /** Shock damage dealt (shock has no random spread). */
  readonly amount: number;
}

export function shockPhase(
  state: MatchState,
  movement: readonly TurnEvent[],
  orders: readonly Order[] = [],
): TurnResult {
  const byId = new Map(state.units.map((u) => [u.id, u]));
  let rng = state.rng;
  const events: ShockEvent[] = [];
  const pursued = new Map<string, string>();
  for (const o of orders) if (o.kind === 'pursue') pursued.set(o.unitId, o.target);

  const charges = movement
    .filter((e) => e.kind === 'contact' && e.charged)
    .sort((a, b) => compareIds(a.unitId, b.unitId));
  for (const contact of charges) {
    if (contact.kind !== 'contact') continue;
    const attacker = byId.get(contact.unitId)!;
    const enemies = contact.enemyIds.map((id) => byId.get(id)!).filter(isOnBoard);
    // A pursuer charges the enemy it chased (Pursue order, Nathan 2026-12-11).
    const chased = enemies.find((e) => e.id === pursued.get(attacker.id));
    const pick = chased !== undefined ? { unit: chased, rng } : weakest(enemies, rng);
    rng = pick.rng;
    if (pick.unit === null) continue;
    const { amount, arc } = shockDamage(state.map, attacker, pick.unit);
    if (amount <= 0) continue;
    events.push({ kind: 'shock', unitId: attacker.id, targetId: pick.unit.id, arc, amount });
  }

  // Apply together.
  const units = state.units.map((u) =>
    events
      .filter((e) => e.targetId === u.id)
      .reduce((acc, e) => applyDamage(acc, 'shock', e.amount, e.arc ?? undefined), u),
  );
  return { state: { ...state, units, rng }, events };
}

/**
 * The enemy with the lowest endurance; ties go to a seeded roll. A roll is
 * drawn only when there is a tie, so ordinary charges don't use up the seed.
 */
export function weakest(
  units: readonly Unit[],
  rng: RngState,
): { unit: Unit | null; rng: RngState } {
  if (units.length === 0) return { unit: null, rng };
  const low = Math.min(...units.map((u) => u.endurance));
  const tied = units.filter((u) => u.endurance === low).sort((a, b) => compareIds(a.id, b.id));
  if (tied.length === 1) return { unit: tied[0]!, rng };
  const roll = nextFloat(rng);
  return { unit: tied[Math.floor(roll.value * tied.length)]!, rng: roll.rng };
}

function isOnBoard(u: Unit): boolean {
  return u.status === 'steady' || u.status === 'routing';
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
