import { describe, expect, it } from 'vitest';
import { moralePhase } from './morale';
import { resolveTurn, type TurnEvent } from './resolve';
import { EAST, WEST, at, lane, match, unitById } from './testkit';
import { type Unit, createUnit } from './unit';

const inf = (id: string, col: number, row = 1, facing = EAST): Unit =>
  createUnit(id, id[0] as 'A' | 'B', 'infantry', 'medium', at(col, row), facing);
const melee = (unitId: string, targetId: string, arc: 'front' | 'flank' | 'rear'): TurnEvent => ({
  kind: 'melee',
  unitId,
  targetId,
  arc,
  amount: 1,
});
const moraleOf = (units: Unit[], events: TurnEvent[] = []) => {
  const r = moralePhase(match(lane(), units), events);
  return { state: r.state, events: r.events, get: (id: string) => unitById(r.state, id) };
};

describe('routs and losses (GDD → Rout)', () => {
  it('a unit routs when its endurance reaches 0', () => {
    const r = moraleOf([{ ...inf('A1', 2), endurance: 0 }]);
    expect(r.get('A1').status).toBe('routing');
    expect(r.events).toContainEqual({ kind: 'routed', unitId: 'A1', cause: 'endurance' });
  });

  it('a unit routs when its HP drops below 20% of its starting HP', () => {
    expect(moraleOf([{ ...inf('A1', 2), hp: 20 }]).get('A1').status).toBe('steady');
    const r = moraleOf([{ ...inf('A1', 2), hp: 19.9 }]);
    expect(r.get('A1').status).toBe('routing');
    expect(r.events).toContainEqual({ kind: 'routed', unitId: 'A1', cause: 'hp' });
    // A Small unit starts at 60 HP, so it routs below 12.
    const small = createUnit('A2', 'A', 'infantry', 'small', at(2, 1), EAST);
    expect(moraleOf([{ ...small, hp: 12.5 }]).get('A2').status).toBe('steady');
    expect(moraleOf([{ ...small, hp: 11.5 }]).get('A2').status).toBe('routing');
  });

  it('the low-HP trigger fires only the first time a unit drops below 20%', () => {
    const first = moraleOf([{ ...inf('A1', 2), hp: 15 }]);
    expect(first.get('A1')).toMatchObject({ status: 'routing', lowHpRoutUsed: true });
    // Already used: a steady unit at 15 HP fights on.
    const later = moraleOf([{ ...inf('A1', 2), hp: 15, lowHpRoutUsed: true }]);
    expect(later.get('A1').status).toBe('steady');
  });

  it('a unit rallied under 20% HP stays steady (recovery play)', () => {
    let s = moraleOf([{ ...inf('A1', 2), hp: 15 }]).state;
    s = moralePhase(s, []).state;
    s = moralePhase(s, []).state; // second quiet turn: rallies
    expect(unitById(s, 'A1').status).toBe('steady');
    s = moralePhase(s, []).state;
    expect(unitById(s, 'A1').status).toBe('steady');
  });

  it('a unit at 0 HP is destroyed and leaves the board', () => {
    const r = moraleOf([{ ...inf('A1', 2), hp: 0, status: 'routing' }]);
    expect(r.get('A1').status).toBe('destroyed');
    expect(r.events).toContainEqual({ kind: 'destroyed', unitId: 'A1' });
  });

  it('a unit broken in melee routs at the end of that turn', () => {
    const a = { ...inf('A1', 4), endurance: 1 };
    const b = inf('B1', 5, 1, WEST);
    const { state, events } = resolveTurn(match(lane(), [a, b]), [], []);
    expect(unitById(state, 'A1').status).toBe('routing');
    expect(events.findIndex((e) => e.kind === 'routed')).toBeGreaterThan(
      events.findIndex((e) => e.kind === 'melee'),
    );
  });
});

describe('morale events (GDD → Morale events)', () => {
  it('a rout costs friends within 2 hexes 10 morale and gives adjacent enemies 10', () => {
    const r = moraleOf([
      { ...inf('A1', 4), endurance: 0 },
      inf('A2', 6, 1), // 2 hexes away
      inf('A3', 7, 1), // 3 hexes away
      inf('B1', 5, 0, WEST), // adjacent enemy
      inf('B2', 1, 1, EAST), // enemy 3 hexes away
    ]);
    expect(r.get('A2').morale).toBe(60);
    expect(r.get('A3').morale).toBe(70);
    expect(r.get('B1').morale).toBe(80);
    expect(r.get('B2').morale).toBe(70);
  });

  it('a loss costs friends within 3 hexes 10 morale', () => {
    const r = moraleOf([
      { ...inf('A1', 2), hp: 0 },
      inf('A2', 5, 1), // 3 hexes away
      inf('A3', 6, 1), // 4 hexes away
    ]);
    expect(r.get('A2').morale).toBe(60);
    expect(r.get('A3').morale).toBe(70);
  });

  it('flank hits cost 5 and rear hits 10, per attacking unit, volleys included', () => {
    const units = [inf('A1', 4), inf('B1', 5), inf('B2', 3), inf('B3', 6)];
    expect(moraleOf(units, [melee('B1', 'A1', 'flank')]).get('A1').morale).toBe(65);
    expect(moraleOf(units, [melee('B1', 'A1', 'rear')]).get('A1').morale).toBe(60);
    const volley: TurnEvent = {
      kind: 'volley',
      unitId: 'B3',
      target: at(4, 1),
      targetId: 'A1',
      arc: 'rear',
      amount: 1,
    };
    expect(
      moraleOf(units, [melee('B1', 'A1', 'flank'), melee('B2', 'A1', 'flank'), volley]).get('A1')
        .morale,
    ).toBe(70 - 5 - 5 - 10);
  });

  it("a friendly volley that lands in a friend's flank or rear costs no morale (only enemies count)", () => {
    const volley: TurnEvent = {
      kind: 'volley',
      unitId: 'A2',
      target: at(4, 1),
      targetId: 'A1',
      arc: 'rear',
      amount: 1,
    };
    expect(moraleOf([inf('A1', 4), inf('A2', 1), inf('B1', 5)], [volley]).get('A1').morale).toBe(
      70,
    );
  });

  it('one attacker hitting twice in a turn (shock, then melee) counts once, at its worst arc', () => {
    const shock: TurnEvent = {
      kind: 'shock',
      unitId: 'B1',
      targetId: 'A1',
      arc: 'rear',
      amount: 1,
    };
    const r = moraleOf([inf('A1', 4), inf('B1', 5)], [shock, melee('B1', 'A1', 'flank')]);
    expect(r.get('A1').morale).toBe(60);
  });

  it('front hits and misses cost nothing; morale stays between 0 and 100', () => {
    expect(
      moraleOf([inf('A1', 4), inf('B1', 5)], [melee('B1', 'A1', 'front')]).get('A1').morale,
    ).toBe(70);
    const low = { ...inf('A1', 4), morale: 3 };
    expect(moraleOf([low, inf('B1', 5)], [melee('B1', 'A1', 'rear')]).get('A1').morale).toBe(0);
    const high = { ...inf('B1', 5, 0, WEST), morale: 95 };
    expect(moraleOf([{ ...inf('A1', 4), endurance: 0 }, high]).get('B1').morale).toBe(100);
  });
});

describe('panic (decided 2026-12-11)', () => {
  it('a steady unit whose morale ends the turn below 20 routs', () => {
    const r = moraleOf(
      [{ ...inf('A1', 2), morale: 25 }, inf('B1', 3)],
      [melee('B1', 'A1', 'rear')],
    );
    expect(r.get('A1').morale).toBe(15);
    expect(r.get('A1').status).toBe('routing');
    expect(r.events).toContainEqual({ kind: 'routed', unitId: 'A1', cause: 'panic' });
    const holds = moraleOf(
      [{ ...inf('A1', 2), morale: 30 }, inf('B1', 3)],
      [melee('B1', 'A1', 'rear')],
    );
    expect(holds.get('A1')).toMatchObject({ morale: 20, status: 'steady' });
  });

  it('a panic rout shakes nearby friends, who panic at the next check, not the same turn', () => {
    const first = moraleOf([
      { ...inf('A1', 2), morale: 15 },
      { ...inf('A2', 3), morale: 25 },
    ]);
    expect(first.get('A1').status).toBe('routing');
    expect(first.get('A2')).toMatchObject({ morale: 15, status: 'steady' });
    const next = moralePhase(first.state, []);
    expect(unitById(next.state, 'A2').status).toBe('routing');
  });
});

describe('rally (GDD → Rally)', () => {
  const routing = (): Unit => ({ ...inf('A1', 2), status: 'routing', endurance: 0, morale: 10 });

  it('rallies after 2 turns in a row without being attacked, at endurance 30 and morale 40', () => {
    const once = moraleOf([routing()]);
    expect(once.get('A1')).toMatchObject({ status: 'routing', quietTurns: 1 });
    const twice = moralePhase(once.state, []);
    expect(unitById(twice.state, 'A1')).toMatchObject({
      status: 'steady',
      endurance: 30,
      morale: 40,
      quietTurns: 0,
    });
    expect(twice.events).toContainEqual({ kind: 'rallied', unitId: 'A1' });
  });

  it('being attacked or shot starts the count again', () => {
    const r = moraleOf(
      [{ ...routing(), quietTurns: 1 }, inf('B1', 3)],
      [melee('B1', 'A1', 'rear')],
    );
    expect(r.get('A1')).toMatchObject({ status: 'routing', quietTurns: 0 });
  });

  it('the turn a unit routs does not count as quiet', () => {
    const r = moraleOf([{ ...inf('A1', 2), endurance: 0 }]);
    expect(r.get('A1').quietTurns).toBe(0);
  });
});

describe('endurance regen (GDD → Endurance regen)', () => {
  it('+5 a turn when neither engaged nor shot, up to 100', () => {
    const r = moraleOf([
      { ...inf('A1', 2), endurance: 50 },
      { ...inf('A2', 6), endurance: 98 },
    ]);
    expect(r.get('A1').endurance).toBe(55);
    expect(r.get('A2').endurance).toBe(100);
    expect(r.events).toContainEqual({ kind: 'recovered', unitId: 'A1', amount: 5 });
  });

  it('none while engaged, after being shot, or with morale below 25', () => {
    const tired = { ...inf('A1', 4), endurance: 50 };
    expect(moraleOf([tired, inf('B1', 5, 1, WEST)]).get('A1').endurance).toBe(50);
    const shot: TurnEvent = {
      kind: 'volley',
      unitId: 'B1',
      target: at(4, 1),
      targetId: 'A1',
      arc: 'front',
      amount: 0,
    };
    expect(moraleOf([tired, inf('B1', 8, 1, WEST)], [shot]).get('A1').endurance).toBe(50);
    expect(moraleOf([{ ...tired, morale: 24 }]).get('A1').endurance).toBe(50);
    expect(moraleOf([{ ...tired, morale: 25 }]).get('A1').endurance).toBe(55);
  });
});
