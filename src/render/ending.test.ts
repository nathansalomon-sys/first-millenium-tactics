import { describe, expect, it } from 'vitest';
import { EAST, WEST, at, lane, match } from '../engine/testkit';
import { createUnit } from '../engine/unit';
import { endSummary } from './ending';

const a1 = createUnit('A1', 'A', 'infantry', 'medium', at(1, 1), EAST);
const a2 = createUnit('A2', 'A', 'infantry', 'medium', at(2, 1), EAST);
const b1 = createUnit('B1', 'B', 'infantry', 'medium', at(9, 1), WEST);
const b2 = createUnit('B2', 'B', 'infantry', 'medium', at(8, 1), WEST);

describe('end screen text', () => {
  it('names the winner, why, and what each side has left', () => {
    const s = {
      ...match(lane(), [
        { ...a1, hp: 90, endurance: 50 },
        { ...a2, hp: 70, endurance: 30 },
        { ...b1, status: 'fled' as const, hp: 40, endurance: 0 },
        { ...b2, status: 'destroyed' as const, hp: 0, endurance: 0 },
      ]),
      turn: 9,
    };
    const e = endSummary({ winner: 'A', reason: 'decisive' }, s);
    expect(e.headline).toBe('Blue wins');
    expect(e.reason).toBe('Every Red unit is destroyed or has fled the field.');
    expect(e.sides).toEqual([
      {
        player: 'A',
        name: 'Blue',
        strength: 'HP 80% · Endurance 40%',
        units: '2 steady · 0 routing · 0 lost',
      },
      {
        player: 'B',
        name: 'Red',
        strength: 'HP 0% · Endurance 0%',
        units: '0 steady · 0 routing · 2 lost',
      },
    ]);
    expect(e.turns).toBe('8 turns played');
    expect(endSummary({ winner: 'A', reason: 'decisive' }, { ...s, turn: 2 }).turns).toBe(
      '1 turn played',
    );
  });

  it('explains timer endings and draws', () => {
    const s = match(lane(), [
      { ...a1, hp: 60 },
      { ...b1, hp: 50 },
    ]);
    expect(endSummary({ winner: 'B', reason: 'playerTimer' }, s).reason).toBe(
      "Blue's 15-minute clock ran out.",
    );
    expect(endSummary({ winner: 'A', reason: 'matchTimer' }, s).reason).toBe(
      "Time's up: Blue kept more of their army (HP 60% to 50%).",
    );
    const level = match(lane(), [
      { ...a1, endurance: 60 },
      { ...b1, endurance: 50 },
    ]);
    expect(endSummary({ winner: 'A', reason: 'tiebreaker' }, level).reason).toBe(
      "Time's up: HP is level, and Blue's troops are fresher (endurance 60% to 50%).",
    );
    const draw = endSummary({ winner: null, reason: 'tiebreaker' }, s);
    expect(draw.headline).toBe('Draw');
    expect(draw.winner).toBeNull();
    expect(endSummary({ winner: null, reason: 'decisive' }, s).reason).toBe(
      'Both armies were destroyed or fled in the same turn.',
    );
  });
});
