import { describe, expect, it } from 'vitest';
import type { Facing } from '../engine/facing';
import { type Hex, hexKey, offsetToAxial } from '../engine/hex';
import { type MapFile, cellAt, loadMap } from '../engine/map';
import { type MatchState, createUnit } from '../engine/unit';
import {
  availableActions,
  chooseAction,
  clearOrder,
  confirm,
  facingToward,
  newPlan,
  plannedFacing,
  selectedRange,
  tap,
  unorderedUnits,
} from './planning';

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

describe('planning taps and the order menu', () => {
  it('tapping your unit selects it and opens its menu', () => {
    const plan = tap(state, newPlan('A'), a1.position);
    expect(plan.selected).toBe('A1');
    expect(plan.mode).toBeNull();
    expect(availableActions(state, plan)).toEqual(['move', 'face', 'hold']);
    // The range shows only once Move is picked.
    expect(selectedRange(state, plan).size).toBe(0);
    expect(selectedRange(state, chooseAction(state, plan, 'move')).size).toBeGreaterThan(0);
  });

  it('an enemy unit can be inspected but has no menu', () => {
    const plan = tap(state, newPlan('A'), b1.position);
    expect(plan.selected).toBe('B1');
    expect(availableActions(state, plan)).toEqual([]);
    expect(chooseAction(state, plan, 'move').mode).toBeNull();
  });

  it('Move, then a reachable hex, sets a Move along the engine path and reopens the menu', () => {
    let plan = chooseAction(state, tap(state, newPlan('A'), a1.position), 'move');
    plan = tap(state, plan, at(2, 4));
    const order = plan.orders.A1;
    expect(order?.kind).toBe('move');
    expect(order?.kind === 'move' && order.path[order.path.length - 1]).toEqual(at(2, 4));
    expect(plan).toMatchObject({ selected: 'A1', mode: null });
  });

  it('Face after a Move turns the unit toward the tapped hex at the end of its path', () => {
    let plan = chooseAction(state, tap(state, newPlan('A'), a1.position), 'move');
    plan = tap(state, plan, at(2, 4));
    expect(plannedFacing(state, plan, a1)).toBe(N);
    plan = chooseAction(state, plan, 'face');
    plan = tap(state, plan, at(4, 3)); // to the north-east of (2, 4)
    expect(plannedFacing(state, plan, a1)).toBe(5);
    expect(plan.orders.A1?.kind).toBe('move');
  });

  it('Face without a move rotates in place (Hold)', () => {
    let plan = chooseAction(state, tap(state, newPlan('A'), a1.position), 'face');
    plan = tap(state, plan, at(3, 5)); // north-east
    expect(plan.orders.A1).toEqual({ kind: 'hold', unitId: 'A1', facing: 5 });
  });

  it('facing toward a hexside picks the corner nearer the current facing', () => {
    // Due east of a unit facing north-east (5): corners 5 and 0 tie; 5 is nearer.
    expect(facingToward(at(2, 4), at(3, 4), 5)).toBe(5);
    expect(facingToward(at(2, 4), at(3, 4), 1)).toBe(0);
    expect(facingToward(at(2, 4), at(2, 4), 1)).toBeNull();
  });

  it('Hold applies at once: the unit stays put this turn', () => {
    let plan = chooseAction(state, tap(state, newPlan('A'), a1.position), 'move');
    plan = tap(state, plan, at(2, 4));
    plan = chooseAction(state, plan, 'hold');
    expect(plan.orders.A1).toEqual({ kind: 'hold', unitId: 'A1' });
    expect(plan.mode).toBeNull();
  });

  it('a tap that fits no mode goes back to the menu; tapping empty ground with the menu open deselects', () => {
    let plan = chooseAction(state, tap(state, newPlan('A'), a1.position), 'move');
    plan = tap(state, plan, at(0, 0)); // out of range
    expect(plan).toMatchObject({ selected: 'A1', mode: null });
    plan = tap(state, plan, at(0, 0));
    expect(plan.selected).toBeNull();
  });

  it('counts the units still without an order', () => {
    let plan = newPlan('A');
    expect(unorderedUnits(state, plan).map((u) => u.id)).toEqual(['A1']);
    plan = chooseAction(state, tap(state, plan, a1.position), 'hold');
    expect(unorderedUnits(state, plan)).toEqual([]);
  });

  it('orders can be cleared, and confirming locks them in', () => {
    let plan = chooseAction(state, tap(state, newPlan('A'), a1.position), 'move');
    plan = tap(state, plan, at(2, 4));
    expect(clearOrder(plan, 'A1').orders.A1).toBeUndefined();
    plan = confirm(plan);
    const after = tap(state, tap(state, plan, a1.position), at(2, 3));
    expect(after.orders).toEqual(plan.orders);
    expect(availableActions(state, after)).toEqual([]);
  });
});

describe('Move order on hills: one elevation level per step (issue #58)', () => {
  // (2,5) is at level 2, right in front of the unit at level 0. The only way up
  // is through (1,5) at level 1; (3,5) and the rest of row 5 stay at level 0.
  const hills = loadMap({
    id: 'hills',
    name: 'Hills',
    width: 5,
    height: 7,
    budget: 1000,
    terrain: Array(7).fill('.....'),
    elevation: ['00000', '00000', '00000', '00000', '00000', '01200', '00000'],
    zones: ['BBBBB', '.....', '.....', '.....', '.....', '.....', 'AAAAA'],
    defaultArmy: {
      A: [{ type: 'infantry', size: 'medium', col: 0, row: 6, facing: N }],
      B: [{ type: 'infantry', size: 'medium', col: 0, row: 0, facing: S }],
    },
  } satisfies MapFile);
  const cav = createUnit('A1', 'A', 'cavalry', 'medium', at(2, 6), N);
  const enemy = createUnit('B1', 'B', 'infantry', 'medium', at(4, 0), S);
  const hillState: MatchState = { map: hills, units: [cav, enemy], turn: 1, rng: 1 };
  const moving = chooseAction(hillState, tap(hillState, newPlan('A'), cav.position), 'move');

  it('the highlighted range reaches the level-2 hex only by a path through level 1', () => {
    const reach = selectedRange(hillState, moving).get(hexKey(at(2, 5)))!;
    expect(reach.path).toEqual([at(2, 6), at(1, 5), at(2, 5)]);
  });

  it('no path in the range ever changes more than one level in a step', () => {
    for (const reach of selectedRange(hillState, moving).values()) {
      for (let i = 1; i < reach.path.length; i++) {
        const from = cellAt(hills, reach.path[i - 1]!)!.elevation;
        const to = cellAt(hills, reach.path[i]!)!.elevation;
        expect(Math.abs(to - from)).toBeLessThanOrEqual(1);
      }
    }
  });

  it('tapping the level-2 hex orders the move along the level-1 route', () => {
    const plan = tap(hillState, moving, at(2, 5));
    const order = plan.orders.A1;
    expect(order?.kind === 'move' && order.path).toEqual([at(2, 6), at(1, 5), at(2, 5)]);
  });
});
