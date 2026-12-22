import { describe, expect, it } from 'vitest';
import riverCrossing from '../data/maps/river-crossing.json';
import type { Army, ArmyUnit } from './army';
import { autoDeploy } from './deploy';
import { axialToOffset, hexKey } from './hex';
import { type MapFile, cellAt, isPassable, loadMap } from './map';
import { createMatch } from './unit';

const map = loadMap(riverCrossing as MapFile);
const army = (units: ArmyUnit[]): Army => ({ units, general: 'bulwark' });
const n = (count: number, type: ArmyUnit['type'], size: ArmyUnit['size'] = 'medium') =>
  Array.from({ length: count }, () => ({ type, size }));

describe('auto-deploy (until units are placed by hand, issue #8)', () => {
  it("the map's default army keeps the map's starting layout", () => {
    const def = army(map.defaultArmy.A.map((u) => ({ type: u.type, size: u.size })));
    expect(autoDeploy(map, 'A', def)).toEqual(map.defaultArmy.A);
  });

  it('a custom army: every unit on its own passable hex in its zone, facing the enemy', () => {
    const custom = army([...n(3, 'cavalry'), ...n(3, 'archers'), ...n(4, 'infantry', 'large')]);
    for (const player of ['A', 'B'] as const) {
      const layout = autoDeploy(map, player, custom);
      expect(layout.map((u) => [u.type, u.size])).toEqual(
        custom.units.map((u) => [u.type, u.size]),
      );
      expect(new Set(layout.map((u) => hexKey(u.position))).size).toBe(10);
      for (const u of layout) {
        expect(cellAt(map, u.position)?.zone).toBe(player);
        expect(isPassable(map, u.position)).toBe(true);
        expect(u.facing).toBe(map.defaultArmy[player][0]!.facing);
      }
    }
  });

  it('infantry in the front rank at the centre, cavalry on its wings, archers behind', () => {
    const layout = autoDeploy(
      map,
      'A',
      army([...n(2, 'archers'), ...n(2, 'cavalry'), ...n(4, 'infantry')]),
    );
    const at = (i: number) => axialToOffset(layout[i]!.position);
    // Blue's front rank is row 11, the one nearest Red.
    const inf = [4, 5, 6, 7].map(at);
    expect(inf.every((h) => h.row === 11)).toBe(true);
    expect(inf.map((h) => h.col).sort((a, b) => a - b)).toEqual([8, 9, 10, 11]);
    const cav = [2, 3].map(at);
    expect(cav.every((h) => h.row === 11)).toBe(true);
    expect(cav.map((h) => h.col).sort((a, b) => a - b)).toEqual([7, 12]);
    expect([0, 1].map(at).every((h) => h.row === 12)).toBe(true);
  });

  it('is deterministic, and createMatch uses it with each army and its general', () => {
    const custom = army(n(5, 'cavalry'));
    expect(autoDeploy(map, 'B', custom)).toEqual(autoDeploy(map, 'B', custom));
    const s = createMatch(map, 3, { armies: { A: custom } });
    const blue = s.units.filter((u) => u.owner === 'A');
    expect(blue).toHaveLength(5);
    expect(blue.every((u) => u.type === 'cavalry' && u.general === 'bulwark')).toBe(true);
    expect(s.units.filter((u) => u.owner === 'B')).toHaveLength(map.defaultArmy.B.length);
  });
});

describe('auto-deploy skips impassable hexes in a zone (QA note on PR 47)', () => {
  it('never places a unit on a river hex inside the zone', () => {
    // Turn Blue's front-centre hexes into river.
    const front = new Set(['8,11', '9,11', '10,11', '11,11']);
    const wet = {
      ...map,
      cells: map.cells.map((c, i) =>
        front.has(`${i % map.width},${Math.floor(i / map.width)}`)
          ? { ...c, terrain: 'river' as const }
          : c,
      ),
    };
    const layout = autoDeploy(wet, 'A', army(n(6, 'infantry')));
    expect(layout.every((u) => isPassable(wet, u.position))).toBe(true);
    expect(new Set(layout.map((u) => hexKey(u.position))).size).toBe(6);
  });
});

describe('auto-deploy works for zones on any pair of opposite edges (issue #56)', () => {
  // A 9 x 9 board with Blue on the two left columns and Red on the two right ones.
  const row = 'AA.....BB';
  const side = loadMap({
    id: 'side',
    name: 'Side',
    width: 9,
    height: 9,
    budget: 1000,
    terrain: Array(9).fill('.........'),
    elevation: Array(9).fill('000000000'),
    zones: Array(9).fill(row),
    defaultArmy: {
      A: [{ type: 'archers', size: 'small', col: 0, row: 0, facing: 0 }],
      B: [{ type: 'archers', size: 'small', col: 8, row: 0, facing: 3 }],
    },
  } satisfies MapFile);

  it('front rank is the column nearest the enemy, centred on the middle row; archers behind', () => {
    const layout = autoDeploy(
      side,
      'A',
      army([...n(2, 'archers'), ...n(2, 'cavalry'), ...n(3, 'infantry')]),
    );
    const at = (i: number) => axialToOffset(layout[i]!.position);
    const inf = [4, 5, 6].map(at);
    expect(inf.every((h) => h.col === 1)).toBe(true);
    expect(inf.map((h) => h.row).sort((a, b) => a - b)).toEqual([3, 4, 5]);
    const cav = [2, 3].map(at);
    expect(cav.every((h) => h.col === 1)).toBe(true);
    expect(cav.map((h) => h.row).sort((a, b) => a - b)).toEqual([2, 6]);
    expect([0, 1].map(at).every((h) => h.col === 0)).toBe(true);
  });
});
