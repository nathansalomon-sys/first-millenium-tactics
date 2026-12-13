import { describe, expect, it } from 'vitest';
import type { Facing } from './facing';
import { type Hex, offsetToAxial } from './hex';
import { type MapFile, loadMap } from './map';
import {
  applyDamage,
  attackMultiplier,
  elevationMultiplier,
  meleeDamage,
  rollSpread,
  shockDamage,
  volleyDamage,
} from './damage';
import { createRng } from './rng';
import { createUnit } from './unit';

const at = (col: number, row: number): Hex => offsetToAxial({ col, row });
const N: Facing = 4;
const S: Facing = 1;

const map = loadMap({
  id: 'dmg',
  name: 'Damage',
  width: 5,
  height: 5,
  budget: 1000,
  terrain: ['.....', '.....', '.....', '.....', '.....'],
  elevation: ['00000', '00000', '00110', '00000', '00000'],
  zones: ['BBBBB', '.....', '.....', '.....', 'AAAAA'],
  defaultArmy: {
    A: [{ type: 'infantry', size: 'medium', col: 0, row: 4, facing: N }],
    B: [{ type: 'infantry', size: 'medium', col: 0, row: 0, facing: S }],
  },
} satisfies MapFile);

const inf = (id: string, col: number, row: number, facing: Facing) =>
  createUnit(id, id.startsWith('A') ? 'A' : 'B', 'infantry', 'medium', at(col, row), facing);

describe('damage formula (GDD → Combat model)', () => {
  it('worked example: fresh Medium infantry into an infantry front on open ground ≈ 31', () => {
    const attacker = inf('A1', 1, 1, N);
    const defender = inf('B1', 1, 0, S); // faces S, so the attacker below is in its front
    const d = meleeDamage(map, attacker, defender);
    expect(d.arc).toBe('front');
    expect(d.amount).toBeCloseTo(40 * 1.1 * 0.7, 6); // 30.8 before the ±15% spread
  });

  it('worked example: the same attack into the flank = 66', () => {
    const attacker = inf('A1', 2, 1, N);
    const defender = inf('B1', 1, 1, N); // faces N, so its east hexside is a flank
    const d = meleeDamage(map, attacker, defender);
    expect(d.arc).toBe('flank');
    expect(d.amount).toBeCloseTo(40 * 1.5 * 1.1, 6); // 66
  });

  it("attacks scale with the attacker's HP and endurance", () => {
    const defender = inf('B1', 1, 1, N);
    const weak = { ...inf('A1', 2, 1, N), hp: 50, endurance: 50 };
    expect(meleeDamage(map, weak, defender).amount).toBeCloseTo(40 * 0.5 * 1.5 * 0.925, 6);
  });

  it('archers take ×1.25 melee damage, and have no front reduction', () => {
    const attacker = inf('A1', 1, 1, N);
    const archers = createUnit('B1', 'B', 'archers', 'medium', at(1, 0), S);
    expect(meleeDamage(map, attacker, archers).amount).toBeCloseTo(40 * 1.1 * 1.25, 6);
  });

  it('cavalry use their own flank and rear bonus', () => {
    const cav = createUnit('A1', 'A', 'cavalry', 'medium', at(2, 1), N);
    const defender = inf('B1', 1, 1, N);
    expect(meleeDamage(map, cav, defender).amount).toBeCloseTo(32 * 2.0 * 1.1, 6);
  });

  it('attacking downhill ×1.2, uphill ×0.8', () => {
    expect(elevationMultiplier(map, at(2, 2), at(2, 1))).toBe(1.2);
    expect(elevationMultiplier(map, at(2, 1), at(2, 2))).toBe(0.8);
    expect(elevationMultiplier(map, at(0, 0), at(1, 0))).toBe(1);
  });

  it('the ±15% spread comes from the seeded RNG, the same every time', () => {
    const a = rollSpread(createRng(42));
    const b = rollSpread(createRng(42));
    expect(a).toEqual(b);
    expect(a.value).toBeGreaterThanOrEqual(0.85);
    expect(a.value).toBeLessThan(1.15);
    expect(a.rng).not.toBe(createRng(42));
  });

  it('attackMultiplier combines arc, terrain, endurance and front reduction', () => {
    const attacker = inf('A1', 1, 1, N);
    const defender = inf('B1', 1, 0, S);
    expect(attackMultiplier(map, attacker, defender)).toMatchObject({ arc: 'front' });
  });
});

describe('shock (GDD → Combat model → Shock)', () => {
  it('Medium cavalry into a flank: Shock 30 × size 1.0 × flank 2.0', () => {
    const cav = createUnit('A1', 'A', 'cavalry', 'medium', at(2, 1), N);
    const defender = inf('B1', 1, 1, N);
    expect(shockDamage(map, cav, defender).amount).toBeCloseTo(60, 6);
  });

  it('cavalry into an infantry front: ×0.5 penalty and the 0.30 front reduction', () => {
    const cav = createUnit('A1', 'A', 'cavalry', 'large', at(1, 1), S);
    const defender = inf('B1', 1, 0, S);
    expect(shockDamage(map, cav, defender).amount).toBeCloseTo(30 * 1.3 * 0.5 * 0.7, 6);
  });

  it('cavalry penalties stack: uphill into an infantry front', () => {
    const cav = createUnit('A1', 'A', 'cavalry', 'medium', at(2, 1), S);
    const defender = inf('B1', 2, 2, N);
    // (2,2) is a hill; cav at (2,1) is below it, so it charges uphill.
    expect(shockDamage(map, cav, defender).amount).toBeCloseTo(30 * 0.5 * 0.5 * 0.7, 6);
  });

  it('infantry shock has no cavalry penalty and ignores HP and endurance', () => {
    const attacker = { ...inf('A1', 2, 1, N), hp: 10, endurance: 0 };
    const defender = inf('B1', 1, 1, N);
    expect(shockDamage(map, attacker, defender).amount).toBeCloseTo(12 * 1.5, 6);
  });

  it('archers deal no shock', () => {
    const archers = createUnit('A1', 'A', 'archers', 'medium', at(2, 1), N);
    expect(shockDamage(map, archers, inf('B1', 1, 1, N)).amount).toBe(0);
  });
});

describe('volley damage (GDD → Combat model → Volleys)', () => {
  const archers = createUnit('A1', 'A', 'archers', 'medium', at(1, 4), N);
  it('range falloff: 2 hexes ×1.0, 3 ×0.8, 4 ×0.6', () => {
    const t2 = inf('B1', 1, 2, S);
    const t4 = inf('B1', 1, 0, S);
    // Archers' volley 8 × endurance 1.1 × front reduction 0.7 × falloff, ×0.5 for a
    // steady target not engaged in melee (it raises its shields).
    expect(volleyDamage(map, archers, t2).amount).toBeCloseTo(8 * 1.1 * 0.7 * 1.0 * 0.5, 6);
    expect(volleyDamage(map, archers, t4).amount).toBeCloseTo(8 * 1.1 * 0.7 * 0.6 * 0.5, 6);
    const routing = { ...t2, status: 'routing' as const };
    expect(volleyDamage(map, archers, routing).amount).toBeGreaterThan(
      volleyDamage(map, archers, t2).amount,
    );
  });
});

describe('where damage lands', () => {
  const unit = createUnit('B1', 'B', 'infantry', 'medium', at(0, 0), S);
  it('steady: melee and shock wear endurance, a share bleeds to HP; arrows thin the ranks', () => {
    expect(applyDamage(unit, 'melee', 15)).toMatchObject({ endurance: 85, hp: 98.5 });
    // Volleys take more HP than endurance (Nathan, 2026-12-11).
    expect(applyDamage(unit, 'volley', 10)).toMatchObject({ endurance: 95, hp: 90 });
    expect(applyDamage(unit, 'shock', 60)).toMatchObject({ endurance: 40, hp: 88 });
  });

  it('a charge into the rear sends half its shock to HP (rear shocks spell doom)', () => {
    expect(applyDamage(unit, 'shock', 60, 'rear')).toMatchObject({ endurance: 40, hp: 70 });
    expect(applyDamage(unit, 'shock', 60, 'flank')).toMatchObject({ endurance: 40, hp: 88 });
  });

  it('endurance and HP never go below 0', () => {
    expect(applyDamage({ ...unit, endurance: 5, hp: 1 }, 'shock', 60)).toMatchObject({
      endurance: 0,
      hp: 0,
    });
  });

  it('routing: all damage straight to HP', () => {
    const routing = { ...unit, status: 'routing' as const, endurance: 0 };
    expect(applyDamage(routing, 'melee', 20)).toMatchObject({ endurance: 0, hp: 80 });
  });

  it('does not modify its input', () => {
    applyDamage(unit, 'melee', 50);
    expect(unit.endurance).toBe(100);
  });
});
