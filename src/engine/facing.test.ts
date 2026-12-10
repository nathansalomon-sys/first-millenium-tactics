import { describe, expect, it } from 'vitest';
import { DIRECTIONS, type Direction, hex, neighbor, rotate } from './hex';
import {
  FACINGS,
  arcOf,
  arcOfSide,
  facingAfterStep,
  frontSides,
  turnCost,
  turnSteps,
} from './facing';

describe('arcs for adjacent attackers (GDD: Facing arcs, corner facing)', () => {
  it('facing corner 0: front = sides 0 and 1, flank = 5 and 2, rear = 3 and 4', () => {
    expect(DIRECTIONS.map((d) => arcOfSide(0, d))).toEqual([
      'front',
      'front',
      'flank',
      'rear',
      'rear',
      'flank',
    ]);
  });

  it('holds for every facing, by rotation, and gives 2 / 2 / 2 hexsides', () => {
    for (const f of FACINGS) {
      const arcs = DIRECTIONS.map((d) => arcOfSide(f, rotate(d as Direction, f)));
      expect(arcs).toEqual(['front', 'front', 'flank', 'rear', 'rear', 'flank']);
      expect(frontSides(f).map((d) => arcOfSide(f, d))).toEqual(['front', 'front']);
    }
  });

  it('arcOf uses the hexside between the two hexes', () => {
    const at = hex(3, 3);
    // Corner 1 points south on the pointy-top board: SE (1) and SW (2) are front.
    expect(arcOf(at, 1, neighbor(at, 1))).toBe('front');
    expect(arcOf(at, 1, neighbor(at, 2))).toBe('front');
    expect(arcOf(at, 1, neighbor(at, 0))).toBe('flank');
    expect(arcOf(at, 1, neighbor(at, 3))).toBe('flank');
    expect(arcOf(at, 1, neighbor(at, 4))).toBe('rear');
    expect(arcOf(at, 1, neighbor(at, 5))).toBe('rear');
  });
});

describe('arcs for attackers at range (volleys)', () => {
  const at = hex(0, 0);

  it('a shot straight along the facing is front, straight behind is rear', () => {
    // Facing corner 1 (south): two rows straight down is hex(-1, 2).
    expect(arcOf(at, 1, hex(-1, 2))).toBe('front');
    expect(arcOf(at, 1, hex(1, -2))).toBe('rear');
  });

  it('agrees with the adjacent rule when the shooter is further out along a hexside', () => {
    for (const f of FACINGS) {
      for (const d of DIRECTIONS) {
        const far = neighbor(neighbor(neighbor(at, d), d), d);
        expect(arcOf(at, f, far)).toBe(arcOfSide(f, d));
      }
    }
  });

  it('a shot exactly on the front/flank line counts as front, flank/rear as flank', () => {
    // Facing corner 1 points south (90°). hex(1, 1) lies exactly at 30°, 60° off
    // the facing; hex(2, -1) lies exactly at -30°, 120° off the facing.
    expect(arcOf(at, 1, hex(1, 1))).toBe('front');
    expect(arcOf(at, 1, hex(2, -1))).toBe('flank');
  });
});

describe('turning (GDD: Units → Turning)', () => {
  it('counts facing steps the short way round, 0 to 3', () => {
    expect(turnSteps(0, 0)).toBe(0);
    expect(turnSteps(0, 1)).toBe(1);
    expect(turnSteps(0, 5)).toBe(1);
    expect(turnSteps(1, 4)).toBe(3);
    expect(turnSteps(5, 1)).toBe(2);
  });

  it('first step each turn is free, then 1 MP per step', () => {
    expect(turnCost(0, false)).toBe(0);
    expect(turnCost(1, false)).toBe(0);
    expect(turnCost(2, false)).toBe(1);
    expect(turnCost(3, false)).toBe(2);
  });

  it('engaged units get no free step: one step costs their 1 MP', () => {
    expect(turnCost(1, true)).toBe(1);
    expect(turnCost(2, true)).toBe(2);
  });

  it('no second free step once the unit has turned this turn', () => {
    expect(turnCost(1, false, true)).toBe(1);
  });
});

describe('facing after a step (decided 2026-12-10)', () => {
  it('a straight advance keeps the facing', () => {
    // Facing corner 1 (south), stepping SE (1) or SW (2): both sides of the faced corner.
    expect(facingAfterStep(1, 1)).toBe(1);
    expect(facingAfterStep(1, 2)).toBe(1);
  });

  it('a sideways step ends on the corner nearer the old facing', () => {
    // Facing south (1), stepping E (0): corners beside side 0 are 0 and 5; 0 is nearer.
    expect(facingAfterStep(1, 0)).toBe(0);
    // Facing south (1), stepping NW (4): corners 4 and 3; 3 is nearer (2 steps vs 3).
    expect(facingAfterStep(1, 4)).toBe(3);
  });
});
