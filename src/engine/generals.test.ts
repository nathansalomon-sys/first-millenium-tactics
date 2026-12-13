/**
 * The three starter generals' passive buffs, applied by the engine
 * (GDD → Army building & generals; Vanguard cavalry endurance: Nathan, 2026-12-13).
 */
import { describe, expect, it } from 'vitest';
import { type GeneralId, enduranceMultiplier } from '../data';
import { applyDamage, meleeDamage, shockDamage, volleyDamage } from './damage';
import { moralePhase } from './morale';
import { volleyRange } from './sight';
import { EAST, WEST, at, lane, match } from './testkit';
import riverCrossing from '../data/maps/river-crossing.json';
import { type MapFile, loadMap } from './map';
import { type Unit, createMatch, createUnit } from './unit';
import { viewFor } from './vision';

const make = (
  id: string,
  type: Unit['type'],
  col: number,
  general: GeneralId | null = null,
  facing = EAST,
): Unit => createUnit(id, id[0] as 'A' | 'B', type, 'medium', at(col, 1), facing, general);

describe('The Vanguard: shock +15%, cavalry start at 120 endurance', () => {
  it('its units charge 15% harder', () => {
    const map = lane();
    const target = make('B1', 'archers', 4, null, EAST); // charged in the rear
    const plain = shockDamage(map, make('A1', 'cavalry', 3), target).amount;
    const vanguard = shockDamage(map, make('A1', 'cavalry', 3, 'vanguard'), target).amount;
    expect(vanguard).toBeCloseTo(plain * 1.15);
  });

  it('only its cavalry start at 120; infantry and archers start at 100', () => {
    expect(make('A1', 'cavalry', 0, 'vanguard').endurance).toBe(120);
    expect(make('A2', 'infantry', 1, 'vanguard').endurance).toBe(100);
    expect(make('A3', 'cavalry', 2).endurance).toBe(100);
  });

  it('the extra 20 is a cushion: it soaks hits, rest never refills above 100, and it hits no harder', () => {
    const cav = make('A1', 'cavalry', 0, 'vanguard');
    expect(applyDamage(cav, 'melee', 30).endurance).toBe(90);
    // Resting at 120 keeps 120; a gain from an event never takes it below what it has.
    const rested = moralePhase(match(lane(), [cav]), []).state.units[0]!;
    expect(rested.endurance).toBe(120);
    const worn = moralePhase(match(lane(), [{ ...cav, endurance: 98 }]), []).state.units[0]!;
    expect(worn.endurance).toBe(100);
    expect(enduranceMultiplier(120)).toBe(enduranceMultiplier(100));
  });
});

describe('The Bulwark: infantry front reduction 40%, endurance regen +3', () => {
  it('its infantry take 40% less in the front instead of 30%', () => {
    const map = lane();
    const attacker = make('B1', 'infantry', 4, null, WEST);
    const plain = meleeDamage(map, attacker, make('A1', 'infantry', 3)).amount;
    const bulwark = meleeDamage(map, attacker, make('A1', 'infantry', 3, 'bulwark')).amount;
    expect(bulwark / plain).toBeCloseTo(0.6 / 0.7);
  });

  it('a resting unit regains 8 a turn instead of 5', () => {
    const tired = (general: GeneralId | null) => ({
      ...make('A1', 'archers', 0, general),
      endurance: 50,
    });
    const after = (u: Unit) => moralePhase(match(lane(), [u]), []).state.units[0]!.endurance;
    expect(after(tired(null))).toBe(55);
    expect(after(tired('bulwark'))).toBe(58);
  });
});

describe('The Marksman: archers +1 range and +2 ammo', () => {
  it('its archers shoot 5 hexes on level ground and carry 8 volleys', () => {
    const map = lane();
    const archers = make('A1', 'archers', 0, 'marksman');
    expect(volleyRange(map, archers, at(0, 1), at(5, 1))).toEqual([2, 5]);
    expect(archers.ammo).toBe(8);
    expect(volleyRange(map, make('A2', 'archers', 0), at(0, 1), at(5, 1))).toEqual([2, 4]);
  });

  it('a volley at 5 hexes does damage, the same as one at 4 (Nathan, 2026-12-13)', () => {
    const map = lane();
    const archers = make('A1', 'archers', 0, 'marksman');
    const at4 = volleyDamage(map, archers, make('B1', 'infantry', 4, null, WEST)).amount;
    const at5 = volleyDamage(map, archers, make('B1', 'infantry', 5, null, WEST)).amount;
    expect(at5).toBeGreaterThan(0);
    expect(at5).toBeCloseTo(at4);
  });
});

describe('generals and fog of war', () => {
  it("a player can't see which general the enemy picked", () => {
    const s = {
      ...match(lane(), [
        make('A1', 'infantry', 1, 'bulwark'),
        make('B1', 'cavalry', 3, 'vanguard'),
      ]),
      fog: true,
    };
    expect(viewFor(s, 'A').units.find((u) => u.id === 'B1')!.general).toBeNull();
    expect(viewFor(s, 'A').units.find((u) => u.id === 'A1')!.general).toBe('bulwark');
  });
});

describe('createMatch with generals', () => {
  it("gives each player's units their general", () => {
    const s = createMatch(loadMap(riverCrossing as MapFile), 1, { generals: { A: 'vanguard' } });
    const blueCav = s.units.filter((u) => u.owner === 'A' && u.type === 'cavalry');
    const redCav = s.units.filter((u) => u.owner === 'B' && u.type === 'cavalry');
    expect(blueCav.length).toBeGreaterThan(0);
    expect(blueCav.every((u) => u.general === 'vanguard' && u.endurance === 120)).toBe(true);
    expect(redCav.every((u) => u.general === null && u.endurance === 100)).toBe(true);
  });
});
