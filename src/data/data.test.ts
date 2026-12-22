/**
 * Pins the balance data to the numbers written in docs/GDD.md.
 * If a playtest changes a number, change the GDD and this test together.
 */
import { describe, expect, it } from 'vitest';
import {
  GENERAL_IDS,
  UNIT_TYPES,
  arcMultiplier,
  enduranceMultiplier,
  generalBuffs,
  generals,
  rules,
  sizes,
  terrain,
  unitCost,
  unitMp,
  units,
} from './index';

describe('unit costs (GDD: Army building & generals)', () => {
  it('matches the cost table', () => {
    expect(unitCost('infantry', 'small')).toBe(60);
    expect(unitCost('infantry', 'medium')).toBe(100);
    expect(unitCost('infantry', 'large')).toBe(150);
    expect(unitCost('archers', 'small')).toBe(54);
    expect(unitCost('archers', 'medium')).toBe(90);
    expect(unitCost('archers', 'large')).toBe(135);
    expect(unitCost('cavalry', 'small')).toBe(96);
    expect(unitCost('cavalry', 'medium')).toBe(160);
    expect(unitCost('cavalry', 'large')).toBe(240);
  });

  it('prices the example default army at 960 points, inside the budget and unit cap', () => {
    const army = rules.army.exampleDefaultArmy;
    const total = army.reduce(
      (sum, entry) =>
        sum +
        entry.count * unitCost(entry.type as keyof typeof units, entry.size as keyof typeof sizes),
      0,
    );
    const unitCount = army.reduce((sum, entry) => sum + entry.count, 0);
    expect(total).toBe(960);
    expect(total).toBeLessThanOrEqual(rules.army.defaultBudget);
    expect(unitCount).toBeLessThanOrEqual(rules.army.maxUnits);
  });
});

describe('endurance multiplier (GDD: Combat model)', () => {
  it('is x0.75 at endurance 0 and x1.1 when fresh at 100', () => {
    expect(enduranceMultiplier(0)).toBeCloseTo(0.75);
    expect(enduranceMultiplier(50)).toBeCloseTo(0.925);
    expect(enduranceMultiplier(100)).toBeCloseTo(1.1);
  });
});

describe('worked examples (GDD: Combat model, Draft balance tables)', () => {
  const infantry = units.infantry;
  const arc = rules.damage.arcMultiplier;

  const frontHit = (endurance: number): number =>
    infantry.melee *
    (sizes.medium.hp / 100) *
    arc.front *
    enduranceMultiplier(endurance) *
    (1 - infantry.frontDamageReduction);

  it('fresh medium infantry into an infantry front on open ground deals about 31, 3 HP', () => {
    expect(frontHit(infantry.endurance)).toBeCloseTo(30.8);
    expect(frontHit(infantry.endurance) * rules.damage.steadyDamageSplit.melee.hp).toBeCloseTo(
      3.08,
    );
  });

  it('two infantry units trading blows head-on: one breaks on turn 4 (Nathan: at most 4)', () => {
    // Both tire at the same rate, so each hits softer every turn.
    let endurance = infantry.endurance;
    let turns = 0;
    while (endurance > 0) {
      endurance -= frontHit(endurance);
      turns++;
    }
    expect(turns).toBe(4);
  });

  it('a fresh attack into the flank deals 66 per turn and breaks the target in 2 turns', () => {
    const damage = infantry.melee * arc.flank * enduranceMultiplier(infantry.endurance);
    expect(damage).toBeCloseTo(66);
    expect(Math.ceil(infantry.endurance / damage)).toBe(2);
  });

  it('volleys are the only attack that takes more HP than endurance (Nathan, 2026-12-11)', () => {
    const split = rules.damage.steadyDamageSplit;
    expect(split.volley.hp).toBeGreaterThan(split.volley.endurance);
    expect(split.melee.hp).toBeLessThan(split.melee.endurance);
    expect(split.shock.hp).toBeLessThan(split.shock.endurance);
    expect(split.shockRear.hp).toBeLessThan(split.shockRear.endurance);
  });

  it('a medium cavalry charge into a flank deals 45 shock', () => {
    expect(units.cavalry.shock * sizes.medium.shockMultiplier * arc.flank).toBeCloseTo(45);
  });

  it('every unit sees 7 hexes, +2 from higher ground (Nathan, 2026-12-12)', () => {
    expect([units.infantry.vision, units.archers.vision, units.cavalry.vision]).toEqual([7, 7, 7]);
    expect(rules.elevation.visionBonusFromHigherGround).toBe(2);
  });

  it('units change at most one elevation level per step, up or down (Nathan, 2026-12-21, issue #58)', () => {
    expect(rules.elevation.maxLevelChangePerStep).toBe(1);
    expect(rules.elevation.uphillMoveCost).toBe(1);
  });

  it('cavalry has twice the infantry MP', () => {
    expect(units.cavalry.mp).toBe(2 * infantry.mp);
  });
});

describe('timers (GDD: Timers & win conditions)', () => {
  it('uses 1:30 per turn, 15:00 per player and 25:00 per match', () => {
    expect(rules.timers).toEqual({ turnSeconds: 90, playerSeconds: 900, matchSeconds: 1500 });
  });
});

describe('unit powers and movement (GDD: Units, decided 2026-12-10)', () => {
  it('infantry takes 30% less damage into its front; archers take x1.25 melee damage', () => {
    expect(units.infantry.frontDamageReduction).toBe(0.3);
    expect(units.archers.meleeDamageTaken).toBe(1.25);
  });

  it('cavalry hits flanks x2.0 and rears x2.5; other types x1.5 and x2.0', () => {
    expect(arcMultiplier('cavalry', 'flank')).toBe(2.0);
    expect(arcMultiplier('cavalry', 'rear')).toBe(2.5);
    expect(arcMultiplier('infantry', 'flank')).toBe(1.5);
    expect(arcMultiplier('archers', 'rear')).toBe(2.0);
    expect(arcMultiplier('cavalry', 'front')).toBe(1.0);
  });

  it('MP is the type MP plus the size modifier', () => {
    expect(['small', 'medium', 'large'].map((s) => unitMp('infantry', s as 'small'))).toEqual([
      4, 3, 2,
    ]);
    expect(['small', 'medium', 'large'].map((s) => unitMp('cavalry', s as 'small'))).toEqual([
      7, 6, 5,
    ]);
  });

  it('turning: 1 MP per facing step, first step each turn free, none free when engaged', () => {
    expect(rules.turning).toEqual({ mpPerStep: 1, freeStepsPerTurn: 1, freeStepsWhenEngaged: 0 });
  });
});

describe('morale is endurance (Nathan, 2026-12-11)', () => {
  it('pins the arrow split, cover, morale events, rally and rest values', () => {
    expect(rules.damage.steadyDamageSplit).toEqual({
      melee: { endurance: 1.0, hp: 0.1 },
      volley: { endurance: 0.5, hp: 1.0 },
      shock: { endurance: 1.0, hp: 0.2 },
      shockRear: { endurance: 1.0, hp: 0.5 },
    });
    expect(rules.volley.engagedTargetMultiplier).toBe(1.5);
    expect(rules.volley.notEngagedTargetMultiplier).toBe(0.5);
    expect(rules.endurance.events).toEqual({
      friendlyRoutsWithin2: -20,
      friendlyDestroyedWithin3: -10,
      disengaging: -10,
      attackedInFlank: 0,
      attackedInRear: -10,
      adjacentEnemyRouts: 10,
      routerPassesThrough: -10,
    });
    expect(rules.rally.regainsEndurance).toBe(30);
    expect(rules.endurance.noRegenBelow).toBe(25);
  });
});

describe('faster clashes (Nathan, 2026-12-11)', () => {
  it('pins doubled melee, 30% infantry front cover and the Bulwark at 40%', () => {
    expect([units.infantry.melee, units.archers.melee, units.cavalry.melee]).toEqual([40, 12, 32]);
    expect(units.infantry.frontDamageReduction).toBe(0.3);
    expect(generals.bulwark.buffs.frontDamageReduction.infantry).toBe(0.4);
  });
});

describe('generals (GDD → Army building & generals)', () => {
  it('pins the three starter generals', () => {
    expect(generals.vanguard.buffs).toEqual({
      shockMultiplier: 1.15,
      startingEndurance: { cavalry: 120 },
    });
    expect(generals.bulwark.buffs).toEqual({
      frontDamageReduction: { infantry: 0.4 },
      enduranceRegenBonus: 3,
    });
    expect(generals.marksman.buffs).toEqual({ volleyRangeBonus: 1, volleyAmmoBonus: 2 });
  });

  it('volleys fall off to x0.6 at 4 hexes and stay there at 5 and 6 (Nathan, 2026-12-13)', () => {
    expect(rules.volley.rangeFalloff).toEqual({ '2': 1.0, '3': 0.8, '4': 0.6, '5': 0.6, '6': 0.6 });
  });
});

describe('special cases live in data, not code (issue #56)', () => {
  it('cavalry shock is halved into an infantry front, into woods and uphill; woods cut cavalry melee to x0.7', () => {
    expect(rules.shock.penaltyMultiplier).toBe(0.5);
    expect(rules.shock.penalties).toEqual({
      cavalry: { intoFrontOf: ['infantry'], intoTerrain: ['woods'], uphill: true },
    });
    expect(terrain.woods.meleeMultiplier).toEqual({ cavalry: 0.7 });
  });

  it('morale events spread 2 hexes (friend routs), 3 (friend destroyed), 1 (adjacent enemy routs)', () => {
    expect(rules.endurance.eventRadius).toEqual({
      friendlyRoutsWithin2: 2,
      friendlyDestroyedWithin3: 3,
      adjacentEnemyRouts: 1,
    });
  });

  it('auto-deploy: infantry then cavalry in the front rank, archers behind', () => {
    const order = [...UNIT_TYPES].sort((a, b) => units[a].deploy.order - units[b].deploy.order);
    expect(order).toEqual(['infantry', 'cavalry', 'archers']);
    expect(UNIT_TYPES.map((t) => units[t].deploy.rank)).toEqual(
      UNIT_TYPES.map((t) => (t === 'archers' ? 'behind' : 'front')),
    );
  });

  it('volley range falloff covers the longest possible shot (range + general + high ground)', () => {
    const bonus =
      Math.max(...GENERAL_IDS.map((g) => generalBuffs(g).volleyRangeBonus)) +
      rules.elevation.archerRangeBonusFromHigherGround;
    const falloff: Record<string, number> = rules.volley.rangeFalloff;
    for (const t of UNIT_TYPES) {
      const v = units[t].volley;
      if (v === null) continue;
      for (let d = v.rangeMin; d <= v.rangeMax + bonus; d++)
        expect(falloff[String(d)]).toBeGreaterThan(0);
    }
  });
});
