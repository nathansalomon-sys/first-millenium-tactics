import { describe, expect, it } from 'vitest';
import { hexKey } from './hex';
import { orderProblem } from './orders';
import { disengageHexes, movementRange } from './range';
import { resolveTurn } from './resolve';
import { EAST, WEST, at, lane, match, moveAlong, unitById } from './testkit';
import { createUnit } from './unit';

// A1 and B1 face each other in the middle of the lane, so both are engaged.
const a1 = () => createUnit('A1', 'A', 'infantry', 'medium', at(4, 1), EAST);
const b1 = () => createUnit('B1', 'B', 'infantry', 'medium', at(5, 1), WEST);
const fighting = (row1 = '...........') => match(lane(row1), [a1(), b1()]);

describe('engagement limits (GDD → Engagement)', () => {
  it('an engaged unit cannot move; it can only turn in place or disengage', () => {
    const s = fighting();
    expect(orderProblem(s, 'A', moveAlong(a1(), 3))).toMatch(/turn in place or disengage/);
    expect(movementRange(s, unitById(s, 'A1')).size).toBe(0);
  });

  it('disengage hexes are the neighbors that no enemy stands next to', () => {
    const s = fighting();
    const keys = disengageHexes(s, unitById(s, 'A1')).map(hexKey).sort();
    expect(keys).toEqual([at(3, 1), at(4, 0), at(4, 2)].map(hexKey).sort());
  });
});

describe('Disengage order (GDD → Disengage)', () => {
  it('only an engaged unit can disengage', () => {
    const free = createUnit('A1', 'A', 'infantry', 'medium', at(2, 1), EAST);
    const s = match(lane(), [free, b1()]);
    expect(orderProblem(s, 'A', { kind: 'disengage', unitId: 'A1', to: at(1, 1) })).toMatch(
      /Only an engaged unit/,
    );
  });

  it('cannot step into a hex that is still next to an enemy, or more than 1 hex', () => {
    const s = fighting();
    expect(orderProblem(s, 'A', { kind: 'disengage', unitId: 'A1', to: at(5, 0) })).toMatch(
      /next to an enemy/,
    );
    expect(orderProblem(s, 'A', { kind: 'disengage', unitId: 'A1', to: at(2, 1) })).toMatch(
      /neighboring hex/,
    );
  });

  it('steps away, keeps facing the enemy, loses 10 endurance, and fights no melee', () => {
    const { state, events } = resolveTurn(
      fighting(),
      [{ kind: 'disengage', unitId: 'A1', to: at(3, 1) }],
      [],
    );
    const a = unitById(state, 'A1');
    expect(a.position).toEqual(at(3, 1));
    expect(a.facing).toBe(EAST);
    // 100 − 10 for disengaging, then +5 rest: it is no longer engaged.
    expect(a.endurance).toBe(100 - 10 + 5);
    expect(events).toContainEqual({ kind: 'disengaged', unitId: 'A1', enduranceChange: -10 });
    expect(events.some((e) => e.kind === 'melee')).toBe(false);
    expect(events.some((e) => e.kind === 'contact')).toBe(false);
  });

  it('may back into woods even though woods cost more than its 1 MP', () => {
    const s = fighting('...w.......');
    expect(orderProblem(s, 'A', { kind: 'disengage', unitId: 'A1', to: at(3, 1) })).toBeNull();
    const { state } = resolveTurn(s, [{ kind: 'disengage', unitId: 'A1', to: at(3, 1) }], []);
    expect(unitById(state, 'A1').position).toEqual(at(3, 1));
  });

  it('blocked by a friend who stays put: no step, no endurance lost for it, and the fight goes on', () => {
    const friend = createUnit('A2', 'A', 'infantry', 'medium', at(3, 1), EAST);
    const s = match(lane(), [a1(), b1(), friend]);
    const { state, events } = resolveTurn(
      s,
      [{ kind: 'disengage', unitId: 'A1', to: at(3, 1) }],
      [],
    );
    expect(unitById(state, 'A1').position).toEqual(at(4, 1));
    expect(events.some((e) => e.kind === 'disengaged')).toBe(false);
    expect(events.some((e) => e.kind === 'blocked' && e.unitId === 'A1')).toBe(true);
    expect(events.some((e) => e.kind === 'melee' && e.unitId === 'A1')).toBe(true);
  });

  it('endurance never drops below 0, and a unit worn out by disengaging routs', () => {
    const shaky = { ...a1(), endurance: 4 };
    const { state } = resolveTurn(
      match(lane(), [shaky, b1()]),
      [{ kind: 'disengage', unitId: 'A1', to: at(3, 1) }],
      [],
    );
    expect(unitById(state, 'A1')).toMatchObject({ endurance: 0, status: 'routing' });
  });
});
