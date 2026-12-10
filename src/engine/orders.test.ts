import { describe, expect, it } from 'vitest';
import type { Facing } from './facing';
import { type Hex, hexKey, offsetToAxial } from './hex';
import { type MapFile, loadMap } from './map';
import { type Order, orderProblem, ordersForTurn, validateOrders } from './orders';
import { movementRange } from './range';
import { type MatchState, type Unit, createUnit } from './unit';

const at = (col: number, row: number): Hex => offsetToAxial({ col, row });
const N: Facing = 4;
const S: Facing = 1;

const map = loadMap({
  id: 'orders',
  name: 'Orders',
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
const a2 = createUnit('A2', 'A', 'archers', 'medium', at(0, 6), N);
const b1 = createUnit('B1', 'B', 'infantry', 'medium', at(2, 0), S);
const state: MatchState = { map, units: [a1, a2, b1], turn: 1, rng: 1 };

const pathTo = (u: Unit, h: Hex): readonly Hex[] => movementRange(state, u).get(hexKey(h))!.path;

describe('validateOrders (backlog B-11)', () => {
  it('accepts a legal Move and a Hold with a rotation', () => {
    const orders: Order[] = [
      { kind: 'move', unitId: 'A1', path: pathTo(a1, at(2, 4)) },
      { kind: 'hold', unitId: 'A2', facing: 5 },
    ];
    const check = validateOrders(state, 'A', orders);
    expect(check.invalid).toEqual([]);
    expect(check.valid).toHaveLength(2);
  });

  it('allows at most one order per unit', () => {
    const check = validateOrders(state, 'A', [
      { kind: 'hold', unitId: 'A1' },
      { kind: 'hold', unitId: 'A1', facing: 5 },
    ]);
    expect(check.invalid[0]?.reason).toMatch(/already has an order/);
  });

  it("rejects orders for the other player's units and for unknown units", () => {
    expect(orderProblem(state, 'A', { kind: 'hold', unitId: 'B1' })).toMatch(/other player/);
    expect(orderProblem(state, 'A', { kind: 'hold', unitId: 'Z9' })).toMatch(/No unit/);
  });

  it('rejects orders for units that are not steady', () => {
    const routing = { ...state, units: [{ ...a1, status: 'routing' as const }, a2, b1] };
    expect(orderProblem(routing, 'A', { kind: 'hold', unitId: 'A1' })).toMatch(/routing/);
  });

  it('rejects an illegal Move with the movement reason', () => {
    expect(
      orderProblem(state, 'A', { kind: 'move', unitId: 'A1', path: [a1.position, at(2, 2)] }),
    ).toMatch(/neighboring/);
    expect(orderProblem(state, 'A', { kind: 'move', unitId: 'A1', path: [a1.position] })).toMatch(
      /use Hold/,
    );
  });

  it('rejects a Hold rotation the unit cannot pay for', () => {
    // Free units: a 3-step turn costs 2 MP (first step free), inside 3 MP.
    expect(orderProblem(state, 'A', { kind: 'hold', unitId: 'A1', facing: S })).toBeNull();
    // Engaged units have 1 MP and no free step: 2 steps cost 2 MP.
    const enemy = createUnit('B2', 'B', 'infantry', 'medium', at(2, 5), S);
    const engaged = { ...state, units: [a1, a2, b1, enemy] };
    expect(orderProblem(engaged, 'A', { kind: 'hold', unitId: 'A1', facing: 0 })).toMatch(
      /costs 2 MP; the unit has 1/,
    );
  });
});

describe('ordersForTurn: units without a new order', () => {
  it('repeat their last order if it is still legal', () => {
    const rotated: Order = { kind: 'hold', unitId: 'A2', facing: 5 };
    const s = { ...state, units: [a1, { ...a2, lastOrder: rotated }, b1] };
    const orders = ordersForTurn(s, 'A', [{ kind: 'hold', unitId: 'A1' }]);
    expect(orders).toEqual([{ kind: 'hold', unitId: 'A1' }, rotated]);
  });

  it('hold if their last order is no longer legal', () => {
    // A move whose path starts where the unit no longer stands.
    const stale: Order = { kind: 'move', unitId: 'A2', path: [at(0, 5), at(0, 4)] };
    const s = { ...state, units: [a1, { ...a2, lastOrder: stale }, b1] };
    expect(ordersForTurn(s, 'A', [])).toEqual([
      { kind: 'hold', unitId: 'A1' },
      { kind: 'hold', unitId: 'A2' },
    ]);
  });

  it("drop invalid orders and fill in only that player's units", () => {
    const orders = ordersForTurn(state, 'A', [{ kind: 'hold', unitId: 'B1' }]);
    expect(orders.map((o) => o.unitId)).toEqual(['A1', 'A2']);
  });
});
