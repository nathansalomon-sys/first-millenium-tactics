import { describe, expect, it } from 'vitest';
import type { Order } from './orders';
import { validateOrders } from './orders';
import { resolveTurn } from './resolve';
import { EAST, WEST, at, lane, match, unitById } from './testkit';
import { createUnit } from './unit';

const archers = (col: number, facing = EAST) =>
  createUnit('A1', 'A', 'archers', 'medium', at(col, 1), facing);
const target = (col: number, facing = WEST) =>
  createUnit('B1', 'B', 'infantry', 'medium', at(col, 1), facing);
const volley = (hexCol: number, path?: number[]): Order => ({
  kind: 'volley',
  unitId: 'A1',
  target: at(hexCol, 1),
  ...(path ? { path: path.map((c) => at(c, 1)) } : {}),
});
const volleyEvent = (events: readonly { kind: string }[]) =>
  events.find((e) => e.kind === 'volley') as
    { unitId: string; targetId: string | null; amount: number; arc: string | null } | undefined;

describe('volley orders', () => {
  const s = match(lane(), [archers(2), target(8)]);

  it('accepts a target hex 2 to 4 hexes away in line of sight', () => {
    for (const col of [4, 5, 6]) {
      expect(validateOrders(s, 'A', [volley(col)]).valid).toHaveLength(1);
    }
  });

  it('rejects targets too close or too far', () => {
    expect(validateOrders(s, 'A', [volley(3)]).invalid[0]?.reason).toMatch(/range/);
    expect(validateOrders(s, 'A', [volley(7)]).invalid[0]?.reason).toMatch(/range/);
  });

  it('higher ground adds 1 to the range', () => {
    const hill = match(lane('...........', '00100000000'), [archers(2), target(8)]);
    expect(validateOrders(hill, 'A', [volley(7)]).valid).toHaveLength(1);
  });

  it('rejects a target out of sight', () => {
    const wall = match(lane('....^......'), [archers(2), target(8)]);
    expect(validateOrders(wall, 'A', [volley(6)]).invalid[0]?.reason).toMatch(/sight/);
  });

  it('allows moving at most 1 hex first, and measures range from there', () => {
    expect(validateOrders(s, 'A', [volley(7, [2, 3])]).valid).toHaveLength(1);
    expect(validateOrders(s, 'A', [volley(8, [2, 3, 4])]).invalid[0]?.reason).toMatch(/1 hex/);
  });

  it('only archers with ammo left can shoot', () => {
    const inf = createUnit('A1', 'A', 'infantry', 'medium', at(2, 1), EAST);
    expect(validateOrders(match(lane(), [inf]), 'A', [volley(5)]).invalid).toHaveLength(1);
    const empty = { ...archers(2), ammo: 0 };
    expect(validateOrders(match(lane(), [empty]), 'A', [volley(5)]).invalid[0]?.reason).toMatch(
      /ammo/,
    );
  });
});

describe('volley phase (GDD → Resolution phases → 3)', () => {
  it('hits the unit in the target hex: Volley 8 × endurance 1.1 × front 0.6 × cover 0.5 at 2 hexes, ±15%', () => {
    const { state, events } = resolveTurn(match(lane(), [archers(2), target(4)]), [volley(4)], []);
    const v = volleyEvent(events)!;
    expect(v).toMatchObject({ unitId: 'A1', targetId: 'B1', arc: 'front' });
    // B1 is not engaged, so it blocks half (×0.5).
    expect(v.amount / (8 * 1.1 * 0.6 * 0.5)).toBeGreaterThanOrEqual(0.85);
    expect(v.amount / (8 * 1.1 * 0.6 * 0.5)).toBeLessThan(1.15);
    expect(unitById(state, 'A1').ammo).toBe(5);
    // Arrows thin the ranks: half to endurance, all to HP (Nathan, 2026-12-11).
    expect(unitById(state, 'B1').endurance).toBeCloseTo(100 - v.amount * 0.5, 6);
    expect(unitById(state, 'B1').hp).toBeCloseTo(100 - v.amount, 6);
  });

  it('hits whatever enemy is in the hex after movement (decided 2026-12-10)', () => {
    // B1 steps out of the target hex; B2 steps into it on the same tick.
    const b1 = target(5, EAST);
    const b2 = createUnit('B2', 'B', 'infantry', 'medium', at(5, 2), WEST);
    const out: Order = { kind: 'move', unitId: 'B1', path: [at(5, 1), at(6, 1)] };
    const into: Order = { kind: 'move', unitId: 'B2', path: [at(5, 2), at(5, 1)] };
    const swapped = resolveTurn(match(lane(), [archers(2), b1, b2]), [volley(5)], [out, into]);
    expect(volleyEvent(swapped.events)).toMatchObject({ targetId: 'B2' });
  });

  it('hits a friendly unit that ends up in the hex (decided 2026-12-10)', () => {
    const friend = createUnit('A2', 'A', 'infantry', 'medium', at(5, 1), EAST);
    const { events } = resolveTurn(match(lane(), [archers(2), friend]), [volley(5)], []);
    expect(volleyEvent(events)).toMatchObject({ targetId: 'A2' });
  });

  it('misses an empty hex, and the ammo is still spent', () => {
    const out: Order = { kind: 'move', unitId: 'B1', path: [at(5, 1), at(6, 1)] };
    const { state, events } = resolveTurn(
      match(lane(), [archers(2), target(5, EAST)]),
      [volley(5)],
      [out],
    );
    expect(volleyEvent(events)).toMatchObject({ targetId: null, amount: 0 });
    expect(unitById(state, 'A1').ammo).toBe(5);
  });

  it('engaged in melee takes ×1.5; a steady unit not engaged blocks half (×0.5)', () => {
    const free = volleyEvent(
      resolveTurn(match(lane(), [archers(2), target(6)], 9), [volley(6)], []).events,
    )!;
    // A2 below B1, facing it (corner 5 = NE): B1 is engaged, its front still toward the archers.
    const fighter = createUnit('A2', 'A', 'infantry', 'medium', at(6, 2), 5);
    const engaged = volleyEvent(
      resolveTurn(match(lane(), [archers(2), target(6), fighter], 9), [volley(6)], []).events,
    )!;
    expect(engaged.arc).toBe('front');
    expect(engaged.amount / free.amount).toBeCloseTo(1.5 / 0.5, 6);
  });

  it('range falloff and shooting into woods', () => {
    const far = volleyEvent(
      resolveTurn(match(lane(), [archers(2), target(6)], 9), [volley(6)], []).events,
    )!;
    const near = volleyEvent(
      resolveTurn(match(lane(), [archers(2), target(4)], 9), [volley(4)], []).events,
    )!;
    expect(far.amount / near.amount).toBeCloseTo(0.6, 6);
    const woods = volleyEvent(
      resolveTurn(match(lane('....w......'), [archers(2), target(4)], 9), [volley(4)], []).events,
    )!;
    expect(woods.amount / near.amount).toBeCloseTo(0.5, 6);
  });

  it('a volley that can no longer reach after a blocked move is not shot', () => {
    // A friend that stays put blocks the archers' 1-hex step, leaving the target at range 5.
    const friend = createUnit('A2', 'A', 'infantry', 'medium', at(3, 1), EAST);
    const s = match(lane(), [archers(2), friend, target(7)]);
    const { state, events } = resolveTurn(s, [volley(7, [2, 3])], []);
    expect(volleyEvent(events)).toBeUndefined();
    expect(unitById(state, 'A1').ammo).toBe(6);
  });
});
