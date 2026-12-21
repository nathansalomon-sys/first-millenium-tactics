import { describe, expect, it } from 'vitest';
import riverCrossing from '../data/maps/river-crossing.json';
import { offsetToAxial } from './hex';
import { type MapFile, MapError, allHexes, cellAt, deploymentZone, isOnMap, loadMap } from './map';

/** A 4 x 3 open map: zone A is column 0, zone B is column 3, one unit each. */
function tinyMap(overrides: Partial<MapFile> = {}): MapFile {
  return {
    id: 'tiny',
    name: 'Tiny',
    width: 4,
    height: 3,
    budget: 1000,
    terrain: ['....', '....', '....'],
    elevation: ['0000', '0000', '0000'],
    zones: ['A..B', 'A..B', 'A..B'],
    defaultArmy: {
      A: [{ type: 'infantry', size: 'medium', col: 0, row: 1, facing: 1 }],
      B: [{ type: 'infantry', size: 'medium', col: 3, row: 1, facing: 1 }],
    },
    ...overrides,
  };
}

function expectRejected(file: MapFile, message: RegExp): void {
  expect(() => loadMap(file)).toThrow(MapError);
  expect(() => loadMap(file)).toThrow(message);
}

describe('loadMap: worked examples', () => {
  it('loads a 4 x 3 all-open map; every hex is open at elevation 0', () => {
    const map = loadMap(tinyMap());
    const hexes = allHexes(map);
    expect(hexes).toHaveLength(12);
    for (const h of hexes) expect(cellAt(map, h)).toMatchObject({ terrain: 'open', elevation: 0 });
  });

  it('rejects the same map with a full column of river between the zones', () => {
    expectRejected(tinyMap({ terrain: ['..~.', '.~..', '..~.'] }), /not connected/);
  });

  it('loads the same river column with one open hex in it', () => {
    expect(() => loadMap(tinyMap({ terrain: ['..~.', '....', '..~.'] }))).not.toThrow();
  });

  it('rejects a map whose only route crosses a cliff (level 0 next to level 2, issue #61)', () => {
    const cliff = ['0022', '0022', '0022'];
    expectRejected(tinyMap({ elevation: cliff }), /not connected/);
  });

  it('loads the same map once a level-1 step joins the two levels', () => {
    const ramp = ['0022', '0122', '0022'];
    expect(() => loadMap(tinyMap({ elevation: ramp }))).not.toThrow();
  });
});

describe('loadMap: lookups', () => {
  const map = loadMap(
    tinyMap({ terrain: ['.w..', '....', '..^.'], elevation: ['0120', '0000', '0000'] }),
  );

  it('reports terrain and elevation by hex', () => {
    expect(cellAt(map, offsetToAxial({ col: 1, row: 0 }))).toMatchObject({
      terrain: 'woods',
      elevation: 1,
    });
    expect(cellAt(map, offsetToAxial({ col: 2, row: 0 }))?.elevation).toBe(2);
    expect(cellAt(map, offsetToAxial({ col: 2, row: 2 }))?.terrain).toBe('mountain');
  });

  it('knows which hexes are on the map', () => {
    expect(isOnMap(map, offsetToAxial({ col: 3, row: 2 }))).toBe(true);
    expect(isOnMap(map, offsetToAxial({ col: 4, row: 0 }))).toBe(false);
    expect(isOnMap(map, offsetToAxial({ col: 0, row: -1 }))).toBe(false);
    expect(cellAt(map, offsetToAxial({ col: -1, row: 1 }))).toBeNull();
  });

  it('lists each deployment zone', () => {
    expect(deploymentZone(map, 'A')).toHaveLength(3);
    expect(deploymentZone(map, 'B')).toHaveLength(3);
  });

  it('converts starting units to axial positions', () => {
    expect(map.defaultArmy.B[0]?.position).toEqual(offsetToAxial({ col: 3, row: 1 }));
  });

  it('is plain data that survives a JSON round trip', () => {
    expect(JSON.parse(JSON.stringify(map))).toEqual(map);
  });
});

describe('loadMap: rejections', () => {
  it('unknown terrain', () => {
    expectRejected(tinyMap({ terrain: ['....', '..x.', '....'] }), /unknown terrain "x"/);
  });

  it('wrong number of rows or hexes', () => {
    expectRejected(tinyMap({ terrain: ['....', '....'] }), /3 rows/);
    expectRejected(tinyMap({ elevation: ['0000', '000', '0000'] }), /4 hexes/);
  });

  it('elevation outside 0 to 2', () => {
    expectRejected(tinyMap({ elevation: ['0000', '0300', '0000'] }), /elevation "3"/);
  });

  it('a missing deployment zone', () => {
    expectRejected(tinyMap({ zones: ['A...', 'A...', 'A...'] }), /player B has no deployment zone/);
  });

  it('a default army over budget', () => {
    expectRejected(tinyMap({ budget: 90 }), /costs 100 points, over the 90-point budget/);
  });

  it('a default army over 10 units', () => {
    const big = tinyMap({
      width: 11,
      terrain: Array(3).fill('...........'),
      elevation: Array(3).fill('00000000000'),
      zones: ['AAAAAAAAAAA', '...........', 'BBBBBBBBBBB'],
      budget: 5000,
      defaultArmy: {
        A: Array.from({ length: 11 }, (_, col) => ({
          type: 'infantry',
          size: 'small',
          col,
          row: 0,
          facing: 1,
        })),
        B: [{ type: 'infantry', size: 'small', col: 0, row: 2, facing: 1 }],
      },
    });
    expectRejected(big, /11 units, over the 10-unit limit/);
  });

  it('a starting unit outside its deployment zone', () => {
    const file = tinyMap();
    file.defaultArmy.A = [{ type: 'infantry', size: 'medium', col: 1, row: 1, facing: 1 }];
    expectRejected(file, /outside its deployment zone/);
  });

  it('a starting unit on impassable terrain', () => {
    // A zone hex cannot be impassable either, so test the unit check on a river
    // hex just outside the zone too.
    expectRejected(tinyMap({ terrain: ['....', '~...', '....'] }), /impassable river/);
    const file = tinyMap({ terrain: ['....', '.~..', '....'] });
    file.defaultArmy.A = [{ type: 'infantry', size: 'medium', col: 1, row: 1, facing: 1 }];
    expectRejected(file, /impassable river/);
  });

  it('a starting facing outside 0 to 5', () => {
    const file = tinyMap();
    file.defaultArmy.A = [{ type: 'infantry', size: 'medium', col: 0, row: 1, facing: 6 }];
    expectRejected(file, /facing "6"/);
  });

  it('a starting unit off the map, of unknown type, or sharing a hex', () => {
    const off = tinyMap();
    off.defaultArmy.A = [{ type: 'infantry', size: 'medium', col: 0, row: 5, facing: 1 }];
    expectRejected(off, /off the map/);

    const unknown = tinyMap();
    unknown.defaultArmy.A = [{ type: 'elephant', size: 'medium', col: 0, row: 1, facing: 1 }];
    expectRejected(unknown, /unknown type "elephant"/);

    const stacked = tinyMap();
    stacked.defaultArmy.A = [
      { type: 'infantry', size: 'medium', col: 0, row: 1, facing: 1 },
      { type: 'archers', size: 'medium', col: 0, row: 1, facing: 1 },
    ];
    expectRejected(stacked, /two starting units/);
  });
});

describe('first handmade map (river-crossing)', () => {
  const map = loadMap(riverCrossing as MapFile);

  it('is 20 x 14 with a 1,000-point budget', () => {
    expect([map.width, map.height, map.budget]).toEqual([20, 14, 1000]);
  });

  it('has open ground, woods, a river, and a hill using both elevation levels', () => {
    const cells = map.cells;
    expect(cells.some((c) => c.terrain === 'open')).toBe(true);
    expect(cells.some((c) => c.terrain === 'woods')).toBe(true);
    expect(cells.some((c) => c.terrain === 'river')).toBe(true);
    expect(cells.some((c) => c.elevation === 1)).toBe(true);
    expect(cells.some((c) => c.elevation === 2)).toBe(true);
  });

  it("fields the GDD's example default army for both sides", () => {
    for (const player of ['A', 'B'] as const) {
      const counts: Record<string, number> = {};
      for (const u of map.defaultArmy[player]) {
        const key = `${u.size} ${u.type}`;
        counts[key] = (counts[key] ?? 0) + 1;
      }
      expect(counts).toEqual({
        'medium infantry': 4,
        'small infantry': 1,
        'medium archers': 2,
        'medium cavalry': 2,
      });
    }
  });
});
