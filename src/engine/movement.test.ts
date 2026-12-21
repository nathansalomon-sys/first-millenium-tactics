import { describe, expect, it } from 'vitest';
import { type Hex, hexDistance, offsetToAxial } from './hex';
import { type MapFile, loadMap } from './map';
import { findPath, stepCost } from './movement';

const at = (col: number, row: number): Hex => offsetToAxial({ col, row });

/** A 6 x 3 map. Row 1 is the test lane; zones on the far columns. */
function lane(terrainRow1: string, elevationRow1 = '000000'): ReturnType<typeof loadMap> {
  const file: MapFile = {
    id: 'lane',
    name: 'Lane',
    width: 6,
    height: 3,
    budget: 1000,
    terrain: ['......', terrainRow1, '......'],
    elevation: ['000000', elevationRow1, '000000'],
    zones: ['A....B', 'A....B', 'A....B'],
    defaultArmy: {
      A: [{ type: 'infantry', size: 'medium', col: 0, row: 0, facing: 1 }],
      B: [{ type: 'infantry', size: 'medium', col: 5, row: 0, facing: 1 }],
    },
  };
  return loadMap(file);
}

describe('stepCost (GDD: Board & terrain)', () => {
  const map = lane('.w~^..', '001000');

  it('open costs 1', () => {
    expect(stepCost(map, at(0, 1), at(0, 0), 'infantry')).toBe(1);
  });

  it('woods costs 2, or 3 for cavalry', () => {
    // col 1 is woods at elevation 0; stepping from col 0 at the same height.
    expect(stepCost(map, at(0, 1), at(1, 1), 'infantry')).toBe(2);
    expect(stepCost(map, at(0, 1), at(1, 1), 'archers')).toBe(2);
    expect(stepCost(map, at(0, 1), at(1, 1), 'cavalry')).toBe(3);
  });

  it('river and mountain are impassable, and so is off the map', () => {
    expect(stepCost(map, at(1, 1), at(2, 1), 'infantry')).toBeNull();
    expect(stepCost(map, at(4, 1), at(3, 1), 'cavalry')).toBeNull();
    expect(stepCost(map, at(0, 1), at(-1, 1), 'infantry')).toBeNull();
  });

  it('a step from elevation 0 to an open hex at elevation 1 costs 2; downhill is normal', () => {
    const hill = lane('......', '010000');
    expect(stepCost(hill, at(0, 1), at(1, 1), 'infantry')).toBe(2);
    expect(stepCost(hill, at(1, 1), at(2, 1), 'infantry')).toBe(1);
  });

  it('climbs one elevation level per step: 0 to 1 to 2 is legal, 0 to 2 is not (issue #58)', () => {
    const hill = lane('......', '012000');
    expect(stepCost(hill, at(0, 1), at(1, 1), 'infantry')).toBe(2);
    expect(stepCost(hill, at(1, 1), at(2, 1), 'infantry')).toBe(2);
    const cliff = lane('......', '020000');
    expect(stepCost(cliff, at(0, 1), at(1, 1), 'infantry')).toBeNull();
    expect(stepCost(cliff, at(0, 1), at(1, 1), 'cavalry')).toBeNull();
  });

  it('stepping down is limited too: 2 to 1 costs the normal amount, 2 to 0 is impassable', () => {
    const hill = lane('......', '021000');
    expect(stepCost(hill, at(1, 1), at(2, 1), 'infantry')).toBe(1);
    expect(stepCost(hill, at(1, 1), at(0, 1), 'infantry')).toBeNull();
    expect(stepCost(hill, at(1, 1), at(0, 1), 'cavalry')).toBeNull();
  });

  it('golden: a unit on level 2 next to level 0 comes down through level 1', () => {
    const file: MapFile = {
      id: 'descend',
      name: 'Descend',
      width: 6,
      height: 3,
      budget: 1000,
      terrain: ['......', '......', '......'],
      elevation: ['000100', '000200', '000000'],
      zones: ['A....B', 'A....B', 'A....B'],
      defaultArmy: {
        A: [{ type: 'infantry', size: 'medium', col: 0, row: 0, facing: 1 }],
        B: [{ type: 'infantry', size: 'medium', col: 5, row: 0, facing: 1 }],
      },
    };
    const path = findPath(loadMap(file), at(3, 1), at(1, 1), 'infantry')!;
    expect(path.hexes[1]).toEqual(at(3, 0));
  });

  it('uphill into woods adds to the woods cost', () => {
    const hill = lane('.w....', '010000');
    expect(stepCost(hill, at(0, 1), at(1, 1), 'infantry')).toBe(3);
    expect(stepCost(hill, at(0, 1), at(1, 1), 'cavalry')).toBe(4);
  });
});

describe('findPath', () => {
  it('golden: to reach a level-2 hex next to level 0, the path goes through level 1 (issue #58)', () => {
    // (3,1) is at level 2. Its row-1 neighbours are at level 0, so it can only
    // be climbed from (3,0), the one level-1 hex next to it.
    const file: MapFile = {
      id: 'climb',
      name: 'Climb',
      width: 6,
      height: 3,
      budget: 1000,
      terrain: ['......', '......', '......'],
      elevation: ['000100', '000200', '000000'],
      zones: ['A....B', 'A....B', 'A....B'],
      defaultArmy: {
        A: [{ type: 'infantry', size: 'medium', col: 0, row: 0, facing: 1 }],
        B: [{ type: 'infantry', size: 'medium', col: 5, row: 0, facing: 1 }],
      },
    };
    const map = loadMap(file);
    const path = findPath(map, at(1, 1), at(3, 1), 'infantry')!;
    expect(path.hexes.some((h) => h.q === at(3, 0).q && h.r === at(3, 0).r)).toBe(true);
    // Open 1, then up to level 1 (1 + 1), then up to level 2 (1 + 1).
    expect(path.cost).toBe(5);
    for (let i = 1; i < path.hexes.length; i++) {
      expect(stepCost(map, path.hexes[i - 1]!, path.hexes[i]!, 'infantry')).not.toBeNull();
    }
  });

  it('walks straight across open ground', () => {
    const map = lane('......');
    const path = findPath(map, at(0, 1), at(5, 1), 'infantry');
    expect(path?.cost).toBe(5);
    expect(path?.hexes).toHaveLength(6);
  });

  it('goes around woods when that is cheaper', () => {
    const map = lane('..w...');
    const path = findPath(map, at(1, 1), at(3, 1), 'cavalry');
    // Through the woods costs 3 + 1 = 4 MP; the detour through the row above is
    // three open steps, 3 MP.
    expect(path?.cost).toBe(3);
    expect(path?.hexes.some((h) => h.r !== 1)).toBe(true);
  });

  it('every step of a path is between neighbors', () => {
    const map = lane('.w.w..', '000110');
    const path = findPath(map, at(0, 1), at(5, 1), 'infantry')!;
    for (let i = 1; i < path.hexes.length; i++) {
      expect(hexDistance(path.hexes[i - 1]!, path.hexes[i]!)).toBe(1);
    }
  });

  it('returns null when the goal is impassable', () => {
    const map = lane('..^...');
    expect(findPath(map, at(0, 1), at(2, 1), 'infantry')).toBeNull();
  });

  it('gives the same path every time', () => {
    const map = lane('......');
    const a = findPath(map, at(0, 0), at(5, 2), 'infantry');
    const b = findPath(map, at(0, 0), at(5, 2), 'infantry');
    expect(a).toEqual(b);
  });

  it('a zero-length path costs nothing', () => {
    const map = lane('......');
    expect(findPath(map, at(2, 1), at(2, 1), 'infantry')).toEqual({ hexes: [at(2, 1)], cost: 0 });
  });
});
