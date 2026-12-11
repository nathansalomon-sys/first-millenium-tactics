/**
 * Golden scenarios: the GDD's playtest targets (GDD → Combat model, backlog
 * M4), played through the real turn resolution over many seeds. "Breaks"
 * means the unit routs, which happens when its endurance reaches 0.
 */
import { describe, expect, it } from 'vitest';
import { rules } from '../data';
import type { Facing } from './facing';
import { resolveTurn } from './resolve';
import { EAST, WEST, at, lane, match, moveAlong, unitById } from './testkit';
import { type MatchState, createUnit } from './unit';

const N: Facing = 4;
const SEEDS = Array.from({ length: 100 }, (_, i) => i + 1);

/** Turns until `id` routs, with everyone holding. */
function turnsToBreak(start: MatchState, id: string): number {
  let s = start;
  let turns = 0;
  while (unitById(s, id).status === 'steady' && turns < 50) {
    s = resolveTurn(s, [], []).state;
    turns++;
  }
  return turns;
}

describe('golden scenarios (GDD playtest targets)', () => {
  it('a frontal Medium infantry clash breaks a side in about 4 turns (4, at most 5; Nathan 2026-12-11)', () => {
    for (const seed of SEEDS) {
      const s = match(
        lane(),
        [
          createUnit('A1', 'A', 'infantry', 'medium', at(4, 1), EAST),
          createUnit('B1', 'B', 'infantry', 'medium', at(5, 1), WEST),
        ],
        seed,
      );
      const t = Math.min(turnsToBreak(s, 'A1'), turnsToBreak(s, 'B1'));
      expect(t).toBeGreaterThanOrEqual(4);
      expect(t).toBeLessThanOrEqual(5);
    }
  });

  it('a Medium infantry flank attack breaks the defender in about 2 turns (1 to 2)', () => {
    for (const seed of SEEDS) {
      // B1 faces north, so A1 on its east hexside is in its flank.
      const s = match(
        lane(),
        [
          createUnit('A1', 'A', 'infantry', 'medium', at(5, 1), WEST),
          createUnit('B1', 'B', 'infantry', 'medium', at(4, 1), N),
        ],
        seed,
      );
      const t = turnsToBreak(s, 'B1');
      expect(t).toBeGreaterThanOrEqual(1);
      expect(t).toBeLessThanOrEqual(2);
    }
  });

  it('a fresh Medium cavalry flank charge plus one round of melee can break infantry', () => {
    let broken = 0;
    for (const seed of SEEDS) {
      const cav = createUnit('A1', 'A', 'cavalry', 'medium', at(1, 1), EAST);
      const inf = createUnit('B1', 'B', 'infantry', 'medium', at(6, 1), N);
      const { state } = resolveTurn(match(lane(), [cav, inf], seed), [moveAlong(cav, 5)], []);
      if (unitById(state, 'B1').status !== 'steady') broken++;
    }
    // Shock 60 + melee 32 × 2.0 × 1.1 ≈ 70: more than 100 (Nathan: "flank could break").
    expect(broken).toBeGreaterThanOrEqual(50);
  });

  it('a cavalry charge into the rear breaks infantry and takes a big chunk of its HP', () => {
    for (const seed of SEEDS) {
      const cav = createUnit('A1', 'A', 'cavalry', 'medium', at(1, 1), EAST);
      const inf = createUnit('B1', 'B', 'infantry', 'medium', at(6, 1), EAST); // back turned
      const { state } = resolveTurn(match(lane(), [cav, inf], seed), [moveAlong(cav, 5)], []);
      const left = unitById(state, 'B1');
      expect(left.status).toBe('routing');
      // Shock 75 sends 37.5 to HP ("rear shocks spell doom"), plus the melee bleed.
      expect(100 - left.hp).toBeGreaterThanOrEqual(40);
    }
  });

  it('six volleys at an infantry front: a free shield wall blocks most, an engaged one loses about half its men', () => {
    const { freshAbove } = rules.visibility.enduranceBands;
    for (const seed of SEEDS) {
      const archers = createUnit('A1', 'A', 'archers', 'medium', at(2, 1), EAST);
      const inf = createUnit('B1', 'B', 'infantry', 'medium', at(4, 1), WEST);
      // An enemy in B1's front arc, its back to B1, keeps B1 engaged without
      // hitting it, so only the volleys wear B1 down. It is made too sturdy
      // to rout, which would end the engagement.
      const fighter = {
        ...createUnit('A2', 'A', 'infantry', 'medium', at(4, 0), 4),
        hp: 1e6,
        endurance: 1e6,
      };
      for (const engaged of [false, true]) {
        let s = match(lane(), engaged ? [archers, inf, fighter] : [archers, inf], seed);
        for (let turn = 0; turn < 6; turn++) {
          s = resolveTurn(s, [{ kind: 'volley', unitId: 'A1', target: inf.position }], []).state;
          // Endurance is capped at 100 each turn, so top the fighter back up.
          s = { ...s, units: s.units.map((u) => (u.id === 'A2' ? { ...u, endurance: 1e6 } : u)) };
        }
        const left = unitById(s, 'B1');
        // Arrows take more HP than endurance (Nathan, 2026-12-11).
        expect(left.endurance).toBeGreaterThan(freshAbove);
        expect(100 - left.hp).toBeGreaterThan(100 - left.endurance);
        if (engaged) {
          // It can't watch for arrows: about half its men are lost.
          expect(left.hp).toBeGreaterThanOrEqual(35);
          expect(left.hp).toBeLessThanOrEqual(60);
        } else {
          // A shield wall free to watch for arrows blocks most of it (Nathan, 2026-12-11).
          expect(left.hp).toBeGreaterThan(75);
        }
      }
    }
  });
});
