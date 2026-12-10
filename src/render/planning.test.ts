import { describe, expect, it } from 'vitest';
import type { Facing } from '../engine/facing';
import { type Hex, offsetToAxial } from '../engine/hex';
import { type MapFile, loadMap } from '../engine/map';
import { type MatchState, createUnit } from '../engine/unit';
import { clearOrder, confirm, newPlan, plannedFacing, selectedRange, tap } from './planning';

const at = (col: number, row: number): Hex => offsetToAxial({ col, row });
const N: Facing = 4;
const S: Facing = 1;

const map = loadMap({
  id: 'plan',
  name: 'Plan',
  width: 5,
  height: 7,
  budget: 1000,
  terrain: Array(7).fill('.....'),
  elevation: Array(7).fill('00000'),
  zones: ['BBBBB', '.....', '.....', '.....', '.....', '.....', 'AAAAA'],
  defaultArmy: {
    A: [{ type: 'infantry', size: 'medium', col: 0, row: 6, facing: N }],
    B: [{ type: 'infantry', size: 'medium', col: 0, row: 0, facing: S }],
  },
} satisfies MapFile);

const a1 = createUnit('A1', 'A', 'infantry', 'medium', at(2, 6), N);
const b1 = createUnit('B1', 'B', 'infantry', 'medium', at(2, 0), S);
const state: MatchState = { map, units: [a1, b1], turn: 1, rng: 1 };

describe('planning taps', () => {
  it('tapping your unit selects it and shows its range', () => {
    const plan = tap(state, newPlan('A'), a1.position);
    expect(plan.selected).toBe('A1');
    expect(selectedRange(state, plan).size).toBeGreaterThan(0);
  });

  it('an enemy unit can be inspected but shows no range', () => {
    const plan = tap(state, newPlan('A'), b1.position);
    expect(plan.selected).toBe('B1');
    expect(selectedRange(state, plan).size).toBe(0);
  });

  it('tapping a reachable hex sets a Move along the engine path', () => {
    let plan = tap(state, newPlan('A'), a1.position);
    plan = tap(state, plan, at(2, 4));
    const order = plan.orders.A1;
    expect(order?.kind).toBe('move');
    expect(order?.kind === 'move' && order.path[order.path.length - 1]).toEqual(at(2, 4));
  });

  it('tapping the same destination again cycles the final facing', () => {
    let plan = tap(state, newPlan('A'), a1.position);
    plan = tap(state, plan, at(2, 4));
    expect(plannedFacing(state, plan, a1)).toBe(N);
    plan = tap(state, plan, at(2, 4));
    expect(plannedFacing(state, plan, a1)).toBe(5);
  });

  it('tapping the selected unit rotates it in place, and a full turn clears the order', () => {
    let plan = tap(state, newPlan('A'), a1.position);
    plan = tap(state, plan, a1.position);
    expect(plan.orders.A1).toEqual({ kind: 'hold', unitId: 'A1', facing: 5 });
    for (let i = 0; i < 5; i++) plan = tap(state, plan, a1.position);
    expect(plan.orders.A1).toBeUndefined();
  });

  it('tapping an unreachable empty hex deselects without changing orders', () => {
    let plan = tap(state, newPlan('A'), a1.position);
    plan = tap(state, plan, at(2, 4));
    plan = tap(state, plan, at(0, 0));
    expect(plan.selected).toBeNull();
    expect(plan.orders.A1?.kind).toBe('move');
  });

  it('orders can be cleared, and confirming locks them in', () => {
    let plan = tap(state, newPlan('A'), a1.position);
    plan = tap(state, plan, at(2, 4));
    expect(clearOrder(plan, 'A1').orders.A1).toBeUndefined();
    plan = confirm(plan);
    const after = tap(state, tap(state, plan, a1.position), at(2, 3));
    expect(after.orders).toEqual(plan.orders);
    expect(selectedRange(state, after).size).toBe(0);
  });
});
