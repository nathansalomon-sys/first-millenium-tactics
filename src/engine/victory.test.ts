import { describe, expect, it } from 'vitest';
import { EAST, WEST, at, lane, match } from './testkit';
import { type MatchState, type Unit, createUnit } from './unit';
import { eliminated, matchResult, strength } from './victory';

const map = lane();
const a1 = createUnit('A1', 'A', 'infantry', 'medium', at(1, 1), EAST);
const a2 = createUnit('A2', 'A', 'cavalry', 'medium', at(2, 1), EAST);
const b1 = createUnit('B1', 'B', 'infantry', 'medium', at(9, 1), WEST);
const b2 = createUnit('B2', 'B', 'archers', 'medium', at(8, 1), WEST);

const state = (units: Unit[]): MatchState => match(map, units);

describe('decisive victory (GDD: Timers & win conditions; Nathan, 2026-12-13)', () => {
  it('goes on while both sides have a steady unit', () => {
    expect(matchResult(state([a1, a2, b1, b2]))).toBeNull();
  });

  it('goes on while the enemy still has routing units on the field', () => {
    const s = state([a1, a2, { ...b1, status: 'routing' }, { ...b2, status: 'routing' }]);
    expect(eliminated(s, 'B')).toBe(false);
    expect(matchResult(s)).toBeNull();
  });

  it('wins when every enemy unit is destroyed or has fled', () => {
    const s = state([
      { ...a1, status: 'routing' },
      a2,
      { ...b1, status: 'fled' },
      { ...b2, status: 'destroyed', hp: 0 },
    ]);
    expect(eliminated(s, 'B')).toBe(true);
    expect(matchResult(s)).toEqual({ winner: 'A', reason: 'decisive' });
    const fled = state([{ ...a1, status: 'fled' }, { ...a2, status: 'destroyed' }, b1, b2]);
    expect(matchResult(fled)).toEqual({ winner: 'B', reason: 'decisive' });
  });

  it('is a draw when both armies are destroyed or flee in the same turn', () => {
    const s = state([
      { ...a1, status: 'destroyed' },
      { ...a2, status: 'fled' },
      { ...b1, status: 'fled' },
      { ...b2, status: 'destroyed' },
    ]);
    expect(matchResult(s)).toEqual({ winner: null, reason: 'decisive' });
  });

  it('comes before the timers', () => {
    const s = state([a1, a2, { ...b1, status: 'fled' }, { ...b2, status: 'destroyed' }]);
    expect(matchResult(s, { players: ['A'], match: true })).toEqual({
      winner: 'A',
      reason: 'decisive',
    });
  });
});

describe('player timer', () => {
  it('a player whose 15:00 runs out loses', () => {
    const s = state([a1, a2, b1, b2]);
    expect(matchResult(s, { players: ['B'], match: false })).toEqual({
      winner: 'A',
      reason: 'playerTimer',
    });
    expect(matchResult(s, { players: ['A'], match: true })).toEqual({
      winner: 'B',
      reason: 'playerTimer',
    });
  });

  it('is a draw if both run out', () => {
    expect(matchResult(state([a1, b1]), { players: ['A', 'B'], match: false })).toEqual({
      winner: null,
      reason: 'playerTimer',
    });
  });
});

describe('match timer', () => {
  it('higher remaining HP% wins; destroyed and fled units count as 0', () => {
    // Blue: 80 + 0 of 200 = 40%. Red: 50 + 40 of 200 = 45%.
    const s = state([
      { ...a1, hp: 80 },
      { ...a2, status: 'fled', hp: 60 },
      { ...b1, hp: 50 },
      { ...b2, hp: 40, status: 'routing' },
    ]);
    expect(strength(s, 'A').hp).toBeCloseTo(0.4);
    expect(strength(s, 'B').hp).toBeCloseTo(0.45);
    expect(matchResult(s, { players: [], match: true })).toEqual({
      winner: 'B',
      reason: 'matchTimer',
    });
  });

  it('measures HP against each unit size’s starting HP', () => {
    const big = createUnit('A3', 'A', 'infantry', 'large', at(3, 1), EAST);
    const s = state([{ ...big, hp: big.hp / 2 }, b1]);
    expect(strength(s, 'A').hp).toBeCloseTo(0.5);
  });

  it('ties on HP% go to the higher endurance %', () => {
    const s = state([
      { ...a1, hp: 70, endurance: 30 },
      { ...b1, hp: 70, endurance: 31 },
    ]);
    expect(matchResult(s, { players: [], match: true })).toEqual({
      winner: 'B',
      reason: 'tiebreaker',
    });
  });

  it('endurance % counts from each unit’s own start (Vanguard cavalry start at 120)', () => {
    const cav = createUnit('A2', 'A', 'cavalry', 'medium', at(2, 1), EAST, 'vanguard');
    expect(cav.endurance).toBe(120);
    expect(strength(state([{ ...cav, endurance: 60 }, b1]), 'A').endurance).toBeCloseTo(0.5);
  });

  it('a full tie is a draw', () => {
    const s = state([
      { ...a1, hp: 70, endurance: 30 },
      { ...b1, hp: 70, endurance: 30 },
    ]);
    expect(matchResult(s, { players: [], match: true })).toEqual({
      winner: null,
      reason: 'tiebreaker',
    });
  });

  it('does nothing until the match timer has run out', () => {
    const s = state([{ ...a1, hp: 10 }, b1]);
    expect(matchResult(s, { players: [], match: false })).toBeNull();
  });
});
