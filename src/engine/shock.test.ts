import { describe, expect, it } from 'vitest';
import { resolveTurn } from './resolve';
import { EAST, WEST, at, lane, match, moveAlong, unitById } from './testkit';
import { createUnit } from './unit';

describe('shock phase (GDD → Combat model → Shock)', () => {
  it('cavalry charging 4 hexes into an infantry rear deals full shock', () => {
    // Infantry B1 at col 6 faces east (away); cavalry comes from the west.
    const cav = createUnit('A1', 'A', 'cavalry', 'medium', at(1, 1), EAST);
    const inf = createUnit('B1', 'B', 'infantry', 'medium', at(6, 1), EAST);
    const { state, events } = resolveTurn(match(lane(), [cav, inf]), [moveAlong(cav, 5)], []);
    const shock = events.find((e) => e.kind === 'shock');
    // Shock 30 × Medium 1.0 × cavalry rear 2.5 = 75.
    expect(shock).toMatchObject({ unitId: 'A1', targetId: 'B1', arc: 'rear' });
    expect(shock?.kind === 'shock' && shock.amount).toBeCloseTo(75, 6);
    // Shock lands before melee: endurance 100 − 75, and a rear charge sends half to HP
    // (100 − 37.5), then the melee hit.
    const melee = events.find((e) => e.kind === 'melee' && e.unitId === 'A1');
    const hit = melee?.kind === 'melee' ? melee.amount : 0;
    expect(unitById(state, 'B1').endurance).toBeCloseTo(Math.max(0, 25 - hit), 6);
    expect(unitById(state, 'B1').hp).toBeCloseTo(100 - 75 * 0.5 - hit * 0.1, 6);
  });

  it('cavalry that moved only 1 hex before contact does not charge', () => {
    const cav = createUnit('A1', 'A', 'cavalry', 'medium', at(4, 1), EAST);
    const inf = createUnit('B1', 'B', 'infantry', 'medium', at(6, 1), EAST);
    const { events } = resolveTurn(match(lane(), [cav, inf]), [moveAlong(cav, 5)], []);
    expect(events.some((e) => e.kind === 'shock')).toBe(false);
  });

  it('two infantry charging head-on both deal shock, computed before either is applied', () => {
    const a = createUnit('A1', 'A', 'infantry', 'medium', at(3, 1), EAST);
    const b = createUnit('B1', 'B', 'infantry', 'medium', at(6, 1), WEST);
    const { state, events } = resolveTurn(
      match(lane(), [a, b]),
      [moveAlong(a, 4)],
      [moveAlong(b, 5)],
    );
    const shocks = events.filter((e) => e.kind === 'shock');
    expect(shocks.map((e) => e.kind === 'shock' && e.unitId)).toEqual(['A1', 'B1']);
    // Shock 12 × front 1.0 × (1 − 0.30) = 8.4 each way, then each side's melee hit.
    for (const [id, by] of [
      ['A1', 'B1'],
      ['B1', 'A1'],
    ] as const) {
      expect(shocks.find((e) => e.kind === 'shock' && e.unitId === by)).toMatchObject({
        amount: expect.closeTo(8.4, 6),
      });
      const melee = events.find((e) => e.kind === 'melee' && e.unitId === by);
      const hit = melee?.kind === 'melee' ? melee.amount : 0;
      expect(unitById(state, id).endurance).toBeCloseTo(91.6 - hit, 6);
    }
  });

  it('a unit that stood still and was reached deals no shock', () => {
    const a = createUnit('A1', 'A', 'infantry', 'medium', at(3, 1), EAST);
    const b = createUnit('B1', 'B', 'infantry', 'medium', at(6, 1), WEST);
    const { events } = resolveTurn(match(lane(), [a, b]), [moveAlong(a, 5)], []);
    expect(
      events.filter((e) => e.kind === 'shock').map((e) => e.kind === 'shock' && e.unitId),
    ).toEqual(['A1']);
  });

  it('cavalry charging into woods takes the ×0.5 penalty', () => {
    const cav = createUnit('A1', 'A', 'cavalry', 'medium', at(1, 1), EAST);
    const inf = createUnit('B1', 'B', 'infantry', 'medium', at(6, 1), EAST);
    const { events } = resolveTurn(match(lane('......w....'), [cav, inf]), [moveAlong(cav, 5)], []);
    const shock = events.find((e) => e.kind === 'shock');
    expect(shock?.kind === 'shock' && shock.amount).toBeCloseTo(75 * 0.5, 6);
  });

  it('a charge that meets two enemies at once strikes the one with lower endurance', () => {
    const cav = createUnit('A1', 'A', 'cavalry', 'medium', at(1, 1), EAST);
    const fresh = createUnit('B1', 'B', 'infantry', 'medium', at(6, 1), EAST);
    const worn = { ...createUnit('B2', 'B', 'infantry', 'medium', at(6, 0), EAST), endurance: 40 };
    const { events } = resolveTurn(match(lane(), [cav, fresh, worn]), [moveAlong(cav, 5)], []);
    expect(events.find((e) => e.kind === 'contact' && e.unitId === 'A1')).toMatchObject({
      enemyIds: ['B1', 'B2'],
    });
    expect(events.find((e) => e.kind === 'shock')).toMatchObject({ targetId: 'B2' });
  });

  it('shock is part of the same deterministic turn', () => {
    const cav = createUnit('A1', 'A', 'cavalry', 'medium', at(1, 1), EAST);
    const inf = createUnit('B1', 'B', 'infantry', 'medium', at(6, 1), EAST);
    const s = match(lane(), [cav, inf]);
    expect(resolveTurn(s, [moveAlong(cav, 5)], [])).toEqual(
      resolveTurn(s, [moveAlong(cav, 5)], []),
    );
  });
});
