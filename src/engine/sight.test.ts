import { describe, expect, it } from 'vitest';
import { offsetToAxial } from './hex';
import { type MapFile, loadMap } from './map';
import { lineOfSight } from './sight';

const at = (col: number, row: number) => offsetToAxial({ col, row });

/** A 9 x 3 board; row 1 holds the terrain and elevation under test. */
function row(terrain: string, elevation = '000000000') {
  return loadMap({
    id: 'sight',
    name: 'Sight',
    width: 9,
    height: 3,
    budget: 1000,
    terrain: ['.........', terrain, '.........'],
    elevation: ['000000000', elevation, '000000000'],
    zones: ['A.......B', 'A.......B', 'A.......B'],
    defaultArmy: {
      A: [{ type: 'infantry', size: 'medium', col: 0, row: 0, facing: 0 }],
      B: [{ type: 'infantry', size: 'medium', col: 8, row: 0, facing: 3 }],
    },
  } satisfies MapFile);
}

describe('line of sight (decided 2026-12-10)', () => {
  it('open ground and rivers do not block', () => {
    expect(lineOfSight(row('.........'), at(1, 1), at(5, 1))).toBe(true);
    expect(lineOfSight(row('...~.....'), at(1, 1), at(5, 1))).toBe(true);
  });

  it('a mountain in between blocks', () => {
    expect(lineOfSight(row('...^.....'), at(1, 1), at(5, 1))).toBe(false);
  });

  it('woods in between block, but the target hex itself never does', () => {
    expect(lineOfSight(row('...w.....'), at(1, 1), at(5, 1))).toBe(false);
    expect(lineOfSight(row('.....w...'), at(1, 1), at(5, 1))).toBe(true);
    // Beyond the first woods hex: blocked.
    expect(lineOfSight(row('....ww...'), at(1, 1), at(5, 1))).toBe(false);
  });

  it('a viewer on higher ground sees over lower woods', () => {
    expect(lineOfSight(row('...w.....', '010000000'), at(1, 1), at(5, 1))).toBe(true);
    // Woods on the same level as the viewer still block.
    expect(lineOfSight(row('...w.....', '011100000'), at(1, 1), at(5, 1))).toBe(false);
  });

  it('a hex higher than both ends blocks; one no higher than an end does not', () => {
    expect(lineOfSight(row('.........', '000100000'), at(1, 1), at(5, 1))).toBe(false);
    expect(lineOfSight(row('.........', '010100000'), at(1, 1), at(5, 1))).toBe(true);
    expect(lineOfSight(row('.........', '000110200'), at(1, 1), at(6, 1))).toBe(true);
  });

  it('a line along a hex edge is clear if either side is', () => {
    const edge = (terrain: string[]) =>
      loadMap({
        id: 'edge',
        name: 'Edge',
        width: 5,
        height: 5,
        budget: 1000,
        terrain,
        elevation: Array(5).fill('00000'),
        zones: ['AAAAA', '.....', '.....', '.....', 'BBBBB'],
        defaultArmy: {
          A: [{ type: 'infantry', size: 'medium', col: 0, row: 0, facing: 0 }],
          B: [{ type: 'infantry', size: 'medium', col: 0, row: 4, facing: 3 }],
        },
      } satisfies MapFile);
    // From (1,2) to (2,3) two steps away: the line's midpoint lies exactly on
    // the edge between (2,2) and (1,3).
    const oneSide = edge(['.....', '.....', '..^..', '.....', '.....']);
    const otherSide = edge(['.....', '.....', '.....', '.^...', '.....']);
    const both = edge(['.....', '.....', '..^..', '.^...', '.....']);
    expect(lineOfSight(oneSide, at(1, 2), at(2, 3))).toBe(true);
    expect(lineOfSight(otherSide, at(1, 2), at(2, 3))).toBe(true);
    expect(lineOfSight(both, at(1, 2), at(2, 3))).toBe(false);
  });

  it('is symmetric on level ground', () => {
    const m = row('...w.....');
    expect(lineOfSight(m, at(5, 1), at(1, 1))).toBe(lineOfSight(m, at(1, 1), at(5, 1)));
  });
});
