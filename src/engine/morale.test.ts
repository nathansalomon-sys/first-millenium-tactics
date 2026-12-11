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

describe('morale events hit endurance (GDD → Morale events; Nathan 2026-12-11)', () => {
  /** Total endurance change a unit got from morale events this phase. */
  const hit = (r: ReturnType<typeof moraleOf>, id: string): number =>
    r.events
      .filter((e) => e.kind === 'morale' && e.unitId === id)
      .reduce((sum, e) => sum + (e.kind === 'morale' ? e.change : 0), 0);

  it('a rout costs friends within 2 hexes 20 endurance and gives adjacent enemies 10', () => {
    const r = moraleOf([
      { ...inf('A1', 4), endurance: 0 },
      { ...inf('A2', 6, 1), endurance: 50 }, // 2 hexes away
      inf('A3', 7, 1), // 3 hexes away
      { ...inf('B1', 5, 0, WEST), endurance: 50 }, // adjacent enemy
      inf('B2', 1, 1, EAST), // enemy 3 hexes away
    ]);
    expect(hit(r, 'A2')).toBe(-20);
    expect(hit(r, 'A3')).toBe(0);
    expect(hit(r, 'B1')).toBe(10);
    expect(hit(r, 'B2')).toBe(0);
    // A2 is not engaged, so it also rests: 50 − 20 + 5.
    expect(r.get('A2').endurance).toBe(35);
  });

  it('a loss costs friends within 3 hexes 10 endurance', () => {
    const r = moraleOf([
      { ...inf('A1', 2), hp: 0 },
      inf('A2', 5, 1), // 3 hexes away
      inf('A3', 6, 1), // 4 hexes away
    ]);
    expect(hit(r, 'A2')).toBe(-10);
    expect(hit(r, 'A3')).toBe(0);
  });

  it('rear hits cost 10 per attacking unit, volleys included; flank hits cost nothing extra', () => {
    const units = [inf('A1', 4), inf('B1', 5), inf('B2', 3), inf('B3', 6)];
    expect(hit(moraleOf(units, [melee('B1', 'A1', 'flank')]), 'A1')).toBe(0);
    expect(hit(moraleOf(units, [melee('B1', 'A1', 'rear')]), 'A1')).toBe(-10);
    const volley: TurnEvent = {
      kind: 'volley',
      unitId: 'B3',
      target: at(4, 1),
      targetId: 'A1',
      arc: 'rear',
      amount: 1,
    };
    const r = moraleOf(units, [melee('B1', 'A1', 'rear'), melee('B2', 'A1', 'flank'), volley]);
    expect(hit(r, 'A1')).toBe(-10 - 10);
    expect(r.get('A1').endurance).toBe(100 - 20);
  });

  it("a friendly volley that lands in a friend's flank or rear costs nothing extra (only enemies count)", () => {
    const volley: TurnEvent = {
      kind: 'volley',
      unitId: 'A2',
      target: at(4, 1),
      targetId: 'A1',
      arc: 'rear',
      amount: 1,
    };
    expect(hit(moraleOf([inf('A1', 4), inf('A2', 1), inf('B1', 5)], [volley]), 'A1')).toBe(0);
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
    expect(hit(r, 'A1')).toBe(-10);
  });

  it('front hits cost nothing extra; endurance stays between 0 and 100', () => {
    expect(hit(moraleOf([inf('A1', 4), inf('B1', 5)], [melee('B1', 'A1', 'front')]), 'A1')).toBe(0);
    const high = { ...inf('B1', 5, 0, WEST), endurance: 95 };
    expect(moraleOf([{ ...inf('A1', 4), endurance: 0 }, high]).get('B1').endurance).toBe(100);
  });
});

describe('no separate panic: a unit routs only when its endurance runs out (Nathan 2026-12-11)', () => {
  it('a unit that morale events bring to 0 endurance routs that turn', () => {
    const r = moraleOf(
      [{ ...inf('A1', 2), endurance: 8 }, inf('B1', 3)],
      [melee('B1', 'A1', 'rear')],
    );
    expect(r.get('A1')).toMatchObject({ endurance: 0, status: 'routing' });
    expect(r.events).toContainEqual({ kind: 'routed', unitId: 'A1', cause: 'endurance' });
  });

  it('a unit left with any endurance holds, however low', () => {
    const r = moraleOf(
      [{ ...inf('A1', 2), endurance: 11 }, inf('B1', 3)],
      [melee('B1', 'A1', 'rear')],
    );
    expect(r.get('A1')).toMatchObject({ endurance: 1, status: 'steady' });
  });

  it('a collapse spreads one step per turn', () => {
    const first = moraleOf([
      { ...inf('A1', 2), endurance: 0 }, // routs now
      { ...inf('A2', 3), endurance: 10 }, // A1's rout takes it to 0: it routs this turn too
      { ...inf('A3', 5), endurance: 10 }, // 2 hexes from A2, 3 from A1
    ]);
    expect(first.get('A1').status).toBe('routing');
    expect(first.get('A2').status).toBe('routing');
    // A2's rout takes A3 to 0, but it breaks only at the next check.
    expect(first.get('A3')).toMatchObject({ endurance: 0, status: 'steady' });
    const next = moralePhase(first.state, []);
    expect(unitById(next.state, 'A3').status).toBe('routing');
  });
});

describe('rally (GDD → Rally)', () => {
  const routing = (): Unit => ({ ...inf('A1', 2), status: 'routing', endurance: 0 });

  it('rallies after 2 turns in a row without being attacked, regaining 30 endurance', () => {
    const once = moraleOf([routing()]);
    expect(once.get('A1')).toMatchObject({ status: 'routing', quietTurns: 1 });
    const twice = moralePhase(once.state, []);
    expect(unitById(twice.state, 'A1')).toMatchObject({
      status: 'steady',
      endurance: 30,
      quietTurns: 0,
    });
    expect(twice.events).toContainEqual({ kind: 'rallied', unitId: 'A1' });
  });

  it('the 30 is added to what endurance the unit kept (an HP rout keeps its endurance)', () => {
    const r = moraleOf([{ ...routing(), endurance: 50, quietTurns: 1 }]);
    expect(r.get('A1')).toMatchObject({ status: 'steady', endurance: 80 });
  });

  it('a rallied unit routs again only when its endurance runs out', () => {
    let s = moraleOf([{ ...routing(), quietTurns: 1, hp: 15, lowHpRoutUsed: true }]).state;
    expect(unitById(s, 'A1')).toMatchObject({ status: 'steady', endurance: 30 });
    s = moralePhase(s, []).state;
    expect(unitById(s, 'A1').status).toBe('steady');
  });

  it('being attacked or shot starts the count again, friendly fire included', () => {
    const r = moraleOf(
      [{ ...routing(), quietTurns: 1 }, inf('B1', 3)],
      [melee('B1', 'A1', 'rear')],
    );
    expect(r.get('A1')).toMatchObject({ status: 'routing', quietTurns: 0 });
    const friendly: TurnEvent = {
      kind: 'volley',
      unitId: 'A2',
      target: at(2, 1),
      targetId: 'A1',
      arc: 'rear',
      amount: 1,
    };
    const ff = moraleOf([{ ...routing(), quietTurns: 1 }, inf('A2', 6)], [friendly]);
    expect(ff.get('A1')).toMatchObject({ status: 'routing', quietTurns: 0 });
  });

  it('the turn a unit routs does not count as quiet', () => {
    const r = moraleOf([{ ...inf('A1', 2), endurance: 0 }]);
    expect(r.get('A1').quietTurns).toBe(0);
  });

  it('dropping below 20% HP while already routing uses up the HP trigger', () => {
    const r = moraleOf([{ ...routing(), hp: 15 }]);
    expect(r.get('A1').lowHpRoutUsed).toBe(true);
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

  it('none while engaged, after being shot, or with endurance below 25', () => {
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
    expect(moraleOf([{ ...tired, endurance: 24 }]).get('A1').endurance).toBe(24);
    expect(moraleOf([{ ...tired, endurance: 25 }]).get('A1').endurance).toBe(30);
  });
});
