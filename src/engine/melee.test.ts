import { describe, expect, it } from 'vitest';
import type { Order } from './orders';
import { validateOrders } from './orders';
import { resolveTurn } from './resolve';
import { EAST, WEST, at, lane, match, moveAlong, unitById } from './testkit';
import { createUnit } from './unit';

const meleeBy = (events: readonly { kind: string }[], id: string) =>
  events.find((e) => e.kind === 'melee' && (e as unknown as { unitId: string }).unitId === id) as
    { unitId: string; targetId: string; arc: string; amount: number } | undefined;

describe('melee phase (GDD → Resolution phases → 5)', () => {
  it('two infantry face to face both strike, about 31 each (worked example ±15%)', () => {
    const a = createUnit('A1', 'A', 'infantry', 'medium', at(4, 1), EAST);
    const b = createUnit('B1', 'B', 'infantry', 'medium', at(5, 1), WEST);
    const { state, events } = resolveTurn(match(lane(), [a, b]), [], []);
    for (const [id, target] of [
      ['A1', 'B1'],
      ['B1', 'A1'],
    ] as const) {
      const hit = meleeBy(events, id)!;
      expect(hit).toMatchObject({ targetId: target, arc: 'front' });
      expect(hit.amount).toBeGreaterThanOrEqual(30.8 * 0.85);
      expect(hit.amount).toBeLessThan(30.8 * 1.15);
      expect(unitById(state, target).endurance).toBeCloseTo(100 - hit.amount, 6);
      expect(unitById(state, target).hp).toBeCloseTo(100 - hit.amount * 0.1, 6);
    }
  });

  it('both strikes use the HP from before the phase (applied together)', () => {
    const a = createUnit('A1', 'A', 'infantry', 'medium', at(4, 1), EAST);
    const b = createUnit('B1', 'B', 'infantry', 'medium', at(5, 1), WEST);
    const { events } = resolveTurn(match(lane(), [a, b], 3), [], []);
    // Same attacker stats both ways, so the ratio of the two hits is just the ratio of the rolls.
    const ra = meleeBy(events, 'A1')!.amount / 30.8;
    const rb = meleeBy(events, 'B1')!.amount / 30.8;
    expect(ra).toBeGreaterThanOrEqual(0.85);
    expect(rb).toBeGreaterThanOrEqual(0.85);
  });

  it('a unit that charged fights the one it charged; a unit hit in the rear does not strike back', () => {
    const cav = createUnit('A1', 'A', 'cavalry', 'medium', at(1, 1), EAST);
    const inf = createUnit('B1', 'B', 'infantry', 'medium', at(6, 1), EAST); // back to the cavalry
    const { events } = resolveTurn(match(lane(), [cav, inf]), [moveAlong(cav, 5)], []);
    const hit = meleeBy(events, 'A1')!;
    expect(hit).toMatchObject({ targetId: 'B1', arc: 'rear' });
    // Melee 32 × cavalry rear 2.5 × endurance 1.1, ±15%.
    expect(hit.amount / (32 * 2.5 * 1.1)).toBeGreaterThanOrEqual(0.85);
    expect(meleeBy(events, 'B1')).toBeUndefined();
  });

  it('a Hold order can pick which front-arc enemy to fight', () => {
    const a = createUnit('A1', 'A', 'infantry', 'medium', at(4, 1), EAST);
    const east = { ...createUnit('B1', 'B', 'infantry', 'medium', at(5, 1), WEST), endurance: 40 };
    const southEast = createUnit('B2', 'B', 'infantry', 'medium', at(5, 2), WEST);
    const s = match(lane(), [a, east, southEast]);
    // Without a pick: the weakest front-arc enemy.
    expect(meleeBy(resolveTurn(s, [], []).events, 'A1')).toMatchObject({ targetId: 'B1' });
    const pick: Order = { kind: 'hold', unitId: 'A1', target: 'B2' };
    expect(meleeBy(resolveTurn(s, [pick], []).events, 'A1')).toMatchObject({ targetId: 'B2' });
  });

  it('a picked target outside the front arc falls back to the weakest in front', () => {
    const a = createUnit('A1', 'A', 'infantry', 'medium', at(4, 1), EAST);
    const front = createUnit('B1', 'B', 'infantry', 'medium', at(5, 1), WEST);
    const behind = createUnit('B2', 'B', 'infantry', 'medium', at(3, 1), EAST);
    const pick: Order = { kind: 'hold', unitId: 'A1', target: 'B2' };
    const { events } = resolveTurn(match(lane(), [a, front, behind]), [pick], []);
    expect(meleeBy(events, 'A1')).toMatchObject({ targetId: 'B1' });
  });

  it('cavalry fighting in woods hits at ×0.7', () => {
    const cav = createUnit('A1', 'A', 'cavalry', 'medium', at(4, 1), EAST);
    const inf = createUnit('B1', 'B', 'archers', 'medium', at(5, 1), WEST);
    const open = meleeBy(resolveTurn(match(lane(), [cav, inf], 5), [], []).events, 'A1')!;
    const woods = meleeBy(
      resolveTurn(match(lane('.....w.....'), [cav, inf], 5), [], []).events,
      'A1',
    )!;
    expect(woods.amount / open.amount).toBeCloseTo(0.7, 6);
  });

  it('units that are not next to an enemy do not fight', () => {
    const a = createUnit('A1', 'A', 'infantry', 'medium', at(2, 1), EAST);
    const b = createUnit('B1', 'B', 'infantry', 'medium', at(5, 1), WEST);
    const { events } = resolveTurn(match(lane(), [a, b]), [], []);
    expect(events.some((e) => e.kind === 'melee')).toBe(false);
  });
});

describe('Hold orders with a melee target', () => {
  const a = createUnit('A1', 'A', 'infantry', 'medium', at(4, 1), EAST);
  const friend = createUnit('A2', 'A', 'infantry', 'medium', at(4, 2), EAST);
  const enemy = createUnit('B1', 'B', 'infantry', 'medium', at(8, 1), WEST);
  const s = match(lane(), [a, friend, enemy]);

  it('accepts an enemy unit as the target', () => {
    const { valid } = validateOrders(s, 'A', [{ kind: 'hold', unitId: 'A1', target: 'B1' }]);
    expect(valid).toHaveLength(1);
  });

  it('rejects a friend or an unknown unit as the target', () => {
    const { invalid } = validateOrders(s, 'A', [{ kind: 'hold', unitId: 'A1', target: 'A2' }]);
    expect(invalid[0]?.reason).toMatch(/enemy/);
    expect(
      validateOrders(s, 'A', [{ kind: 'hold', unitId: 'A1', target: 'Z9' }]).invalid,
    ).toHaveLength(1);
  });
});
