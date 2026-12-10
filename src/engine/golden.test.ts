/**
 * Golden scenarios: the GDD's playtest targets (GDD → Combat model, backlog
 * M4), played through the real turn resolution over many seeds. "Breaks"
 * means endurance reaches 0, which is when a unit routs (rout itself arrives
 * with milestone M5).
 */
import { describe, expect, it } from 'vitest';
import { rules } from '../data';
import type { Facing } from './facing';
import { resolveTurn } from './resolve';
import { EAST, WEST, at, lane, match, moveAlong, unitById } from './testkit';
import { type MatchState, createUnit } from './unit';

const N: Facing = 4;
const SEEDS = Array.from({ length: 100 }, (_, i) => i + 1);

/** Turns until `id`'s endurance reaches 0, with everyone holding. */
function turnsToBreak(start: MatchState, id: string): number {
  let s = start;
  let turns = 0;
  while (unitById(s, id).endurance > 0 && turns < 50) {
    s = resolveTurn(s, [], []).state;
    turns++;
  }
  return turns;
}

describe('golden scenarios (GDD playtest targets)', () => {
  it('a frontal Medium infantry clash breaks a side in about 6 to 10 turns', () => {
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
      expect(t).toBeGreaterThanOrEqual(6);
      expect(t).toBeLessThanOrEqual(10);
    }
  });

  it('a Medium infantry flank attack breaks the defender in about 3 turns (3 to 4)', () => {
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
      expect(t).toBeGreaterThanOrEqual(3);
      expect(t).toBeLessThanOrEqual(4);
    }
  });

  it('a Medium cavalry flank charge plus one round of melee leaves the target Shaken, not broken', () => {
    const shaken = rules.visibility.enduranceBands.shakenBelow;
    let broken = 0;
    for (const seed of SEEDS) {
      const cav = createUnit('A1', 'A', 'cavalry', 'medium', at(1, 1), EAST);
      const inf = createUnit('B1', 'B', 'infantry', 'medium', at(6, 1), N);
      const { state } = resolveTurn(match(lane(), [cav, inf], seed), [moveAlong(cav, 5)], []);
      const left = unitById(state, 'B1');
      expect(left.endurance).toBeLessThan(shaken);
      if (left.endurance <= 0) broken++;
    }
    // Shock 60 + melee about 35 (±15%) = about 95: a top roll can still break it.
    expect(broken).toBeLessThanOrEqual(10);
  });
});
