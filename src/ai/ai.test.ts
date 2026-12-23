/**
 * The scoring AI (issue #50; docs/AI.md): legal, fog-honest, deterministic
 * orders, and the few behaviours the GDD's pillars ask for.
 */
import { describe, expect, it } from 'vitest';
import { arcOf } from '../engine/facing';
import { hexDistance, hexEquals } from '../engine/hex';
import { type MapFile, loadMap } from '../engine/map';
import { validateOrders } from '../engine/orders';
import { resolveTurn } from '../engine/resolve';
import { EAST, WEST, at, match } from '../engine/testkit';
import { type MatchState, type Unit, createMatch, createUnit } from '../engine/unit';
import { matchResult } from '../engine/victory';
import { isVisibleTo } from '../engine/vision';
import { MAPS } from '../render/maps';
import { formatSummary, playAiMatch, summarize } from './batch';
import { aiOrders, aiView, armyPosture, losingOnTime } from './plan';

/** An open 12 x 9 field; Blue's zone on the left, Red's on the right. */
const field = loadMap({
  id: 'field',
  name: 'Field',
  width: 12,
  height: 9,
  budget: 1000,
  terrain: Array(9).fill('............'),
  elevation: Array(9).fill('000000000000'),
  zones: Array(9).fill('AA........BB'),
  defaultArmy: {
    A: [{ type: 'infantry', size: 'medium', col: 0, row: 0, facing: EAST }],
    B: [{ type: 'infantry', size: 'medium', col: 11, row: 0, facing: WEST }],
  },
} satisfies MapFile);

const unit = (id: string, type: Unit['type'], col: number, row: number, facing: Unit['facing']) =>
  createUnit(id, id[0] as 'A' | 'B', type, 'medium', at(col, row), facing);

const orderOf = (state: MatchState, id: string) =>
  aiOrders(state, id[0] as 'A' | 'B').find((o) => o.unitId === id)!;

describe('scoring AI', () => {
  it('gives every steady unit exactly one legal order, all match long', () => {
    let state = createMatch(MAPS[0]!, 3, { fog: true });
    for (let turn = 0; turn < 25; turn++) {
      const orders = { A: aiOrders(state, 'A'), B: aiOrders(state, 'B') };
      for (const p of ['A', 'B'] as const) {
        const check = validateOrders(aiView(state, p), p, orders[p]);
        expect(check.invalid).toEqual([]);
        const steady = state.units.filter((u) => u.owner === p && u.status === 'steady');
        expect(orders[p].map((o) => o.unitId).sort()).toEqual(steady.map((u) => u.id).sort());
      }
      state = resolveTurn(state, orders.A, orders.B).state;
    }
  }, 60_000);

  it('is deterministic: the same state gives the same orders', () => {
    const state = createMatch(MAPS[0]!, 5, { fog: true });
    expect(aiOrders(state, 'A')).toEqual(aiOrders(state, 'A'));
    expect(aiOrders(state, 'B')).toEqual(aiOrders(state, 'B'));
  });

  it('only uses what its side can see: moving a hidden enemy changes nothing', () => {
    const state = match(field, [
      unit('A1', 'infantry', 1, 4, EAST),
      unit('B1', 'infantry', 10, 4, WEST),
      unit('B2', 'cavalry', 10, 8, WEST),
    ]);
    const fogged = { ...state, fog: true };
    // At 9 hexes, beyond the 7-hex vision, Blue sees nobody.
    expect(
      fogged.units.filter((u) => u.owner === 'B').some((u) => isVisibleTo(fogged, 'A', u)),
    ).toBe(false);
    const moved = {
      ...fogged,
      units: fogged.units.map((u) => (u.id === 'B2' ? { ...u, position: at(11, 0) } : u)),
    };
    expect(aiOrders(moved, 'A')).toEqual(aiOrders(fogged, 'A'));
  });

  it('cavalry charges the flank of an enemy already fighting its infantry', () => {
    // A1 and B1 are locked in melee face to face; A2 cavalry waits behind A1.
    const state = match(field, [
      unit('A1', 'infantry', 5, 4, EAST),
      unit('B1', 'infantry', 6, 4, WEST),
      unit('A2', 'cavalry', 3, 2, EAST),
    ]);
    const order = orderOf(state, 'A2');
    expect(order.kind).toBe('move');
    if (order.kind !== 'move') return;
    const end = order.path[order.path.length - 1]!;
    const b1 = state.units.find((u) => u.id === 'B1')!;
    expect(hexDistance(end, b1.position)).toBe(1);
    expect(arcOf(b1.position, b1.facing, end)).not.toBe('front');
  });

  it('archers shoot an enemy that is engaged with their infantry', () => {
    const state = match(field, [
      unit('A1', 'infantry', 5, 4, EAST),
      unit('B1', 'infantry', 6, 4, WEST),
      unit('A2', 'archers', 3, 4, EAST),
    ]);
    const order = orderOf(state, 'A2');
    expect(order.kind).toBe('volley');
    if (order.kind !== 'volley') return;
    expect(hexEquals(order.target, at(6, 4))).toBe(true);
  });

  it('archers do not walk into melee', () => {
    const state = match(field, [
      unit('A2', 'archers', 4, 4, EAST),
      unit('B1', 'infantry', 7, 4, WEST),
    ]);
    const order = orderOf(state, 'A2');
    const end = order.kind === 'move' ? order.path[order.path.length - 1]! : at(4, 4);
    expect(hexDistance(end, at(7, 4))).toBeGreaterThan(1);
  });

  it('chases a routing enemy it can catch', () => {
    const router: Unit = { ...unit('B1', 'infantry', 7, 4, EAST), status: 'routing', endurance: 0 };
    const state = match(field, [unit('A1', 'cavalry', 4, 4, EAST), router]);
    expect(orderOf(state, 'A1')).toEqual({ kind: 'pursue', unitId: 'A1', target: 'B1' });
  });
});

describe('army posture (#53)', () => {
  const posture = (state: MatchState, p: 'A' | 'B') => {
    const view = aiView(state, p);
    return armyPosture(
      view,
      p,
      view.units.some((u) => u.owner !== p && u.status === 'steady'),
    );
  };
  const endOf = (state: MatchState, id: string) => {
    const o = orderOf(state, id);
    return o.kind === 'move'
      ? o.path[o.path.length - 1]!
      : state.units.find((u) => u.id === id)!.position;
  };
  const col = (h: { q: number; r: number }) => h.q + (h.r - (h.r & 1)) / 2;

  it('equal armies in sight of each other both attack; with the enemy out of sight they advance', () => {
    const state = match(field, [
      unit('A1', 'infantry', 3, 3, EAST),
      unit('A2', 'infantry', 3, 5, EAST),
      unit('B1', 'infantry', 8, 3, WEST),
      unit('B2', 'infantry', 8, 5, WEST),
    ]);
    expect(posture(state, 'A')).toBe('attack');
    expect(posture(state, 'B')).toBe('attack');
    const apart = {
      ...state,
      fog: true,
      units: state.units.map((u) =>
        u.owner === 'A'
          ? { ...u, position: at(0, u.id === 'A1' ? 3 : 5) }
          : { ...u, position: at(11, u.id === 'B1' ? 3 : 5) },
      ),
    };
    expect(posture(apart, 'A')).toBe('advance');
  });

  it('a clearly stronger army with the enemy in sight attacks; the weaker one falls back', () => {
    const state = match(field, [
      unit('A1', 'infantry', 3, 2, EAST),
      unit('A2', 'infantry', 3, 4, EAST),
      unit('A3', 'infantry', 3, 6, EAST),
      unit('B1', 'infantry', 8, 4, WEST),
    ]);
    expect(posture(state, 'A')).toBe('attack');
    expect(posture(state, 'B')).toBe('fallBack');
    // Falling back, B1 heads for its home edge (the east edge).
    expect(col(endOf(state, 'B1'))).toBeGreaterThan(8);
  });

  it('a weaker army not yet in contact holds and does not walk at the enemy', () => {
    const state = match(field, [
      unit('A1', 'infantry', 2, 3, EAST),
      unit('A2', 'infantry', 2, 5, EAST),
      unit('A3', 'infantry', 2, 7, EAST),
      unit('B1', 'infantry', 8, 2, WEST),
      unit('B2', 'infantry', 8, 4, WEST),
      unit('B3', 'infantry', 8, 6, WEST),
      unit('B4', 'archers', 9, 4, WEST),
    ]);
    expect(posture(state, 'A')).toBe('hold');
    for (const id of ['A1', 'A2', 'A3']) expect(col(endOf(state, id))).toBeLessThanOrEqual(2);
  });

  describe('a weaker army holds only while a time-out would go its way (#66)', () => {
    // A is weaker (3 infantry against 3 infantry and archers) and not in contact.
    const weaker = (extra: Unit[] = []) =>
      match(field, [
        unit('A1', 'infantry', 2, 3, EAST),
        unit('A2', 'infantry', 2, 5, EAST),
        unit('A3', 'infantry', 2, 7, EAST),
        unit('B1', 'infantry', 8, 2, WEST),
        unit('B2', 'infantry', 8, 4, WEST),
        unit('B3', 'infantry', 8, 6, WEST),
        unit('B4', 'archers', 9, 4, WEST),
        ...extra,
      ]);
    const gone = (id: string): Unit => ({
      ...unit(id, 'infantry', 0, 0, EAST),
      status: 'destroyed',
    });

    it('ahead on HP%, it holds', () => {
      const state = weaker([gone('B5')]);
      expect(losingOnTime(aiView(state, 'A'), 'A')).toBe(false);
      expect(posture(state, 'A')).toBe('hold');
    });

    it('behind on HP%, with the enemy in sight, it commits (attack)', () => {
      const state = weaker([gone('A4')]);
      expect(losingOnTime(aiView(state, 'A'), 'A')).toBe(true);
      expect(posture(state, 'A')).toBe('attack');
    });

    it('level on HP%, endurance decides', () => {
      const level = weaker();
      expect(posture(level, 'A')).toBe('hold');
      const tired = {
        ...level,
        units: level.units.map((u) => (u.owner === 'A' ? { ...u, endurance: 80 } : u)),
      };
      expect(losingOnTime(aiView(tired, 'A'), 'A')).toBe(true);
      expect(posture(tired, 'A')).toBe('attack');
    });

    it('is fog-honest: enemy HP it cannot see does not change the decision', () => {
      const state = { ...weaker(), fog: true };
      const hurt = {
        ...state,
        units: state.units.map((u) => (u.owner === 'B' ? { ...u, hp: Math.round(u.hp / 3) } : u)),
      };
      expect(losingOnTime(aiView(hurt, 'A'), 'A')).toBe(losingOnTime(aiView(state, 'A'), 'A'));
      expect(posture(hurt, 'A')).toBe(posture(state, 'A'));
    });
  });

  it('with the enemy broken and out of sight, the army hunts for the rest on their side', () => {
    const gone: Unit = { ...unit('B1', 'infantry', 11, 0, WEST), status: 'destroyed' };
    const state = {
      ...match(field, [
        unit('A1', 'infantry', 1, 4, EAST),
        unit('B2', 'infantry', 11, 8, WEST),
        gone,
      ]),
      fog: true,
    };
    expect(state.units.some((u) => u.id === 'B2' && isVisibleTo(state, 'A', u))).toBe(false);
    expect(col(endOf(state, 'A1'))).toBeGreaterThan(1);
  });
});

describe('AI strength', () => {
  it.each(['A', 'B'] as const)(
    'as %s, beats an army that only holds',
    (side) => {
      let state = createMatch(MAPS[0]!, 2, { fog: true });
      let result = null;
      for (let turn = 1; result === null; turn++) {
        const orders = aiOrders(state, side);
        state = resolveTurn(state, side === 'A' ? orders : [], side === 'B' ? orders : []).state;
        result = matchResult(state, { players: [], match: turn >= 40 });
      }
      expect(result.winner).toBe(side);
    },
    60_000,
  );
});

describe('AI-vs-AI runner', () => {
  it('plays a match to a result and reports it', () => {
    const m = playAiMatch(MAPS[0]!, 1, { maxTurns: 40 });
    expect(m.result).not.toBeNull();
    expect(m.turns).toBeLessThanOrEqual(40);
    const report = formatSummary('River Crossing', summarize([m]));
    expect(report).toContain('1 AI-vs-AI matches');
  }, 60_000);

  it('a match cut off at the turn cap is decided as if the match timer ran out', () => {
    const m = playAiMatch(MAPS[0]!, 1, { maxTurns: 2 });
    expect(m.turns).toBe(2);
    expect(['matchTimer', 'tiebreaker', 'decisive']).toContain(m.result.reason);
  });
});
