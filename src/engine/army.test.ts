import { describe, expect, it } from 'vitest';
import { rules, unitCost } from '../data';
import { type Army, armyCost, defaultArmy, derivedStats, validateArmy } from './army';
import { lane } from './testkit';

const map = { ...lane(), budget: 1000 };
const army = (units: Army['units'], general: Army['general'] = 'vanguard'): Army => ({
  units,
  general,
});

describe('army costs (GDD → Army building & generals)', () => {
  it('matches the GDD table, e.g. Small infantry 60 and Large cavalry 240', () => {
    expect(unitCost('infantry', 'small')).toBe(60);
    expect(unitCost('archers', 'large')).toBe(135);
    expect(unitCost('cavalry', 'large')).toBe(240);
  });

  it('prices the example default army at 960', () => {
    const example: Army['units'] = rules.army.exampleDefaultArmy.flatMap((e) =>
      Array.from({ length: e.count }, () => ({
        type: e.type as 'infantry',
        size: e.size as 'medium',
      })),
    );
    expect(armyCost(army(example))).toBe(960);
    expect(validateArmy(army(example), map)).toEqual([]);
  });
});

describe('validateArmy lists every problem', () => {
  it('an empty army with no general', () => {
    expect(validateArmy(army([], null), map)).toEqual(['Add at least one unit', 'Pick a general']);
  });

  it('more than 10 units and over budget', () => {
    const eleven = Array.from({ length: 11 }, () => ({
      type: 'infantry' as const,
      size: 'medium' as const,
    }));
    expect(validateArmy(army(eleven), map)).toEqual([
      'At most 10 units (you have 11)',
      'Over budget by 100 points',
    ]);
  });

  it('exactly on budget is fine', () => {
    const ten = Array.from({ length: 10 }, () => ({
      type: 'infantry' as const,
      size: 'medium' as const,
    }));
    expect(validateArmy(army(ten), map)).toEqual([]);
  });
});

describe('derived stats for the builder', () => {
  it('bigger units have more HP and shock but fewer MP', () => {
    const small = derivedStats('cavalry', 'small');
    const large = derivedStats('cavalry', 'large');
    expect([small.hp, large.hp]).toEqual([60, 150]);
    expect(small.mp).toBeGreaterThan(large.mp);
    expect(large.shock).toBeGreaterThan(small.shock);
  });

  it("include the general's buffs", () => {
    expect(derivedStats('cavalry', 'medium', 'vanguard').endurance).toBe(120);
    expect(derivedStats('cavalry', 'medium', 'vanguard').shock).toBeCloseTo(30 * 1.15);
    expect(derivedStats('archers', 'medium', 'marksman')).toMatchObject({ range: 5, ammo: 8 });
    expect(derivedStats('archers', 'medium')).toMatchObject({ range: 4, ammo: 6 });
  });

  it("the map's default army is a starting point, with no general picked yet", () => {
    const m = { ...map, defaultArmy: { A: [], B: [] } };
    expect(defaultArmy(m, 'A')).toEqual({ units: [], general: null });
  });
});
