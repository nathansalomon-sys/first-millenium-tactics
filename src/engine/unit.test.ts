import { describe, expect, it } from 'vitest';
import riverCrossing from '../data/maps/river-crossing.json';
import { hex } from './hex';
import { type MapFile, loadMap } from './map';
import { checkUnits, createMatch, createUnit, mpOf, unitAt } from './unit';

describe('createUnit: starting stats from the data (GDD: Units)', () => {
  it('Small / Medium / Large infantry start with 60 / 100 / 150 HP and 4 / 3 / 2 MP', () => {
    const made = (['small', 'medium', 'large'] as const).map((size) =>
      createUnit('u', 'A', 'infantry', size, hex(0, 0), 0),
    );
    expect(made.map((u) => u.hp)).toEqual([60, 100, 150]);
    expect(made.map(mpOf)).toEqual([4, 3, 2]);
  });

  it('Small / Medium / Large cavalry have 7 / 6 / 5 MP', () => {
    expect(
      (['small', 'medium', 'large'] as const).map((size) => mpOf({ type: 'cavalry', size })),
    ).toEqual([7, 6, 5]);
  });

  it('every unit starts at endurance 100 and morale 70, steady', () => {
    const u = createUnit('u', 'B', 'cavalry', 'large', hex(1, 2), 3);
    expect([u.endurance, u.morale, u.status]).toEqual([100, 70, 'steady']);
  });

  it('Medium archers start with 6 ammo; infantry and cavalry have none', () => {
    expect(createUnit('a', 'A', 'archers', 'medium', hex(0, 0), 0).ammo).toBe(6);
    expect(createUnit('i', 'A', 'infantry', 'medium', hex(0, 0), 0).ammo).toBe(0);
    expect(createUnit('c', 'A', 'cavalry', 'medium', hex(0, 0), 0).ammo).toBe(0);
  });
});

describe('createMatch', () => {
  const map = loadMap(riverCrossing as MapFile);
  const state = createMatch(map, 42);

  it('creates both default armies with their map positions and facings', () => {
    expect(state.units).toHaveLength(18);
    expect(state.units.filter((u) => u.owner === 'A').every((u) => u.facing === 4)).toBe(true);
    expect(state.units.filter((u) => u.owner === 'B').every((u) => u.facing === 1)).toBe(true);
    const first = map.defaultArmy.A[0]!;
    expect(unitAt(state, first.position)?.id).toBe('A1');
    expect(state.turn).toBe(1);
  });

  it('is plain data that survives a JSON round trip unchanged', () => {
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });

  it('rejects two units on the same hex', () => {
    const [a, b] = state.units;
    const clash = { ...state, units: [a!, { ...b!, position: a!.position }] };
    expect(() => checkUnits(clash)).toThrow(/Two units/);
  });
});
