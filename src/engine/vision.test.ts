import { describe, expect, it } from 'vitest';
import { hexKey } from './hex';
import { orderProblem } from './orders';
import { resolveTurn } from './resolve';
import { routPhase } from './rout';
import { EAST, WEST, at, lane, match, moveAlong, unitById } from './testkit';
import { type MatchState, type Unit, createUnit } from './unit';
import {
  canSee,
  enduranceBand,
  ghosts,
  isVisibleTo,
  updateMemory,
  viewFor,
  visibleHexes,
  visionRange,
} from './vision';

const unit = (id: string, type: Unit['type'], col: number, row = 1, facing = EAST): Unit =>
  createUnit(id, id[0] as 'A' | 'B', type, 'medium', at(col, row), facing);
const fogged = (state: MatchState): MatchState => ({ ...state, fog: true });

describe('vision range and sight (GDD → Fog of war)', () => {
  it('every unit sees 7 hexes (Nathan, 2026-12-12)', () => {
    const map = lane();
    for (const [type, range] of [
      ['infantry', 7],
      ['archers', 7],
      ['cavalry', 7],
    ] as const) {
      const v = unit('A1', type, 0);
      expect(visionRange(map, v, v.position, at(range, 1))).toBe(range);
      expect(canSee(map, v, at(range, 1))).toBe(true);
      expect(canSee(map, v, at(range + 1, 1))).toBe(false);
    }
  });

  it('higher ground adds 2', () => {
    const map = lane('...........', '10000000000');
    const v = unit('A1', 'infantry', 0);
    expect(canSee(map, v, at(9, 1))).toBe(true);
    expect(canSee(map, v, at(10, 1))).toBe(false);
  });

  it('a unit inside woods is seen only from next door; the woods also block sight past them', () => {
    const map = lane('....w......');
    expect(canSee(map, unit('A1', 'infantry', 3), at(4, 1))).toBe(true);
    expect(canSee(map, unit('A1', 'infantry', 2), at(4, 1))).toBe(false);
    expect(canSee(map, unit('A1', 'infantry', 2), at(6, 1))).toBe(false);
  });
});

describe('what each player sees', () => {
  const s = fogged(
    match(lane(), [
      unit('A1', 'infantry', 0),
      unit('B1', 'infantry', 4, 1, WEST),
      unit('B2', 'infantry', 8, 1, WEST),
    ]),
  );

  it('sees enemies in sight, not the others; always sees its own units', () => {
    expect(isVisibleTo(s, 'A', unitById(s, 'B1'))).toBe(true);
    expect(isVisibleTo(s, 'A', unitById(s, 'B2'))).toBe(false);
    expect(isVisibleTo(s, 'B', unitById(s, 'A1'))).toBe(true);
    expect(viewFor(s, 'A').units.map((u) => u.id)).toEqual(['A1', 'B1']);
    expect(visibleHexes(s, 'A').has(hexKey(at(4, 1)))).toBe(true);
    expect(visibleHexes(s, 'A').has(hexKey(at(8, 1)))).toBe(false);
  });

  it('with fog off, everything is visible (for testing)', () => {
    const open = { ...s, fog: false };
    expect(viewFor(open, 'A').units).toHaveLength(3);
    expect(visibleHexes(open, 'A').size).toBe(33);
  });

  it('enemy endurance shows only as a band', () => {
    expect(enduranceBand(67)).toBe('Fresh');
    expect(enduranceBand(66)).toBe('Worn');
    expect(enduranceBand(33)).toBe('Worn');
    expect(enduranceBand(32)).toBe('Shaken');
  });
});

describe('last-known markers', () => {
  it('an enemy that drops out of sight leaves a ghost where it was last seen', () => {
    let s = updateMemory(
      fogged(match(lane(), [unit('A1', 'infantry', 2, 1, WEST), unit('B1', 'infantry', 8)])),
    );
    expect(ghosts(s, 'A')).toEqual([]);
    // A1 falls back west; B1 at 8 hexes is now beyond its 7-hex vision.
    s = resolveTurn(s, [moveAlong(unitById(s, 'A1'), 0)], []).state;
    expect(ghosts(s, 'A').map((g) => [g.unitId, g.position, g.turn])).toEqual([
      ['B1', at(8, 1), 1],
    ]);
  });

  it('a ghost is dropped once its hex is back in sight and empty', () => {
    let s = updateMemory(
      fogged(match(lane(), [unit('A1', 'cavalry', 2, 1, WEST), unit('B1', 'infantry', 8)])),
    );
    s = resolveTurn(s, [moveAlong(unitById(s, 'A1'), 0)], []).state;
    expect(ghosts(s, 'A')).toHaveLength(1);
    // A1 comes back and sees (8,1) empty; B1 has slipped away east, out of sight.
    s = resolveTurn(s, [moveAlong(unitById(s, 'A1'), 2)], [moveAlong(unitById(s, 'B1'), 10)]).state;
    expect(isVisibleTo(s, 'A', unitById(s, 'B1'))).toBe(false);
    expect(ghosts(s, 'A')).toHaveLength(0);
  });
});

describe('orders under fog', () => {
  it('a path through a hidden enemy is legal to plan, and the mover stops when it meets it', () => {
    // B1 hides in woods at (5,1): A1 at (1,1) cannot see it.
    const s = fogged(
      match(lane('.....w.....'), [
        createUnit('A1', 'A', 'cavalry', 'medium', at(1, 1), EAST),
        unit('B1', 'infantry', 5, 1, WEST),
      ]),
    );
    const order = moveAlong(unitById(s, 'A1'), 5); // ends in the woods hex B1 holds
    expect(orderProblem(s, 'A', order)).toMatch(/enemy/);
    expect(orderProblem(viewFor(s, 'A'), 'A', order)).toBeNull();
    const { state, events } = resolveTurn(s, [order], []);
    expect(unitById(state, 'A1').position).toEqual(at(4, 1));
    expect(events.some((e) => e.kind === 'contact' && e.unitId === 'A1')).toBe(true);
  });
});

describe('fog meets rout and pursuit', () => {
  // B1 (Red) routs east from (0,1). A1 (Blue) at (0,2) is in plain sight; A2
  // (Blue) hides in the woods at (3,1), which Red cannot see from 3 hexes away.
  const routing = (u: Unit): Unit => ({ ...u, status: 'routing', endurance: 0 });
  const setup = (): MatchState =>
    fogged(
      match(lane('...w.......'), [
        unit('A1', 'infantry', 0, 2),
        unit('A2', 'infantry', 3, 1),
        routing(unit('B1', 'infantry', 0, 1, WEST)),
      ]),
    );

  it('a router steers away only from the enemies its side can see', () => {
    const s = setup();
    expect(isVisibleTo(s, 'B', unitById(s, 'A2'))).toBe(false);
    const flight = routPhase(s).events;
    const ends = (events: typeof flight) =>
      events.flatMap((e) => (e.kind === 'fled' ? [e.to] : []));
    // Seeing only A1, to its south, it veers north, away from A1...
    expect(ends(flight)).toEqual([at(1, 1), at(2, 0)]);
    // ...while with fog off, weighing A2 in the woods too, it goes south-east.
    expect(ends(routPhase({ ...s, fog: false }).events)).toEqual([at(1, 1), at(2, 2)]);
  });

  it('a hidden router cannot be pursued: the order is dropped and the unit holds', () => {
    // B1 routs inside the woods at (5,1); A1 at (2,1) cannot see it.
    const s = fogged(
      match(lane('.....w.....'), [
        unit('A1', 'infantry', 2, 1),
        routing(unit('B1', 'infantry', 5, 1, WEST)),
      ]),
    );
    const order = { kind: 'pursue' as const, unitId: 'A1', target: 'B1' };
    expect(orderProblem(viewFor(s, 'A'), 'A', order)).not.toBeNull();
    const { state } = resolveTurn(s, [order], []);
    expect(unitById(state, 'A1').position).toEqual(at(2, 1));
  });
});

describe("a player's view of a seen enemy (issue #12: enemy HP never included)", () => {
  it('keeps type, size, facing, routing and the endurance band; hides HP, exact endurance and orders', () => {
    const hurt: Unit = {
      ...unit('B1', 'archers', 4, 1, WEST),
      hp: 37.5,
      endurance: 52,
      ammo: 3,
      quietTurns: 1,
      lastOrder: { kind: 'hold', unitId: 'B1' },
    };
    const s = fogged(match(lane(), [unit('A1', 'infantry', 1), hurt]));
    const seen = unitById(viewFor(s, 'A'), 'B1');
    expect([seen.type, seen.size, seen.facing, seen.status]).toEqual([
      hurt.type,
      hurt.size,
      hurt.facing,
      hurt.status,
    ]);
    expect(enduranceBand(seen.endurance)).toBe(enduranceBand(hurt.endurance));
    expect(seen.endurance).not.toBe(52);
    expect(seen.hp).not.toBe(37.5);
    expect([seen.ammo, seen.quietTurns, seen.lastOrder]).toEqual([0, 0, null]);
    // Your own units and the fog-off match are untouched.
    expect(unitById(viewFor(s, 'B'), 'B1')).toEqual(hurt);
    expect(unitById(viewFor({ ...s, fog: false }, 'A'), 'B1')).toEqual(hurt);
  });

  it('every band survives the masking', () => {
    for (const endurance of [100, 67, 66, 33, 32, 0]) {
      const s = fogged(
        match(lane(), [unit('A1', 'infantry', 1), { ...unit('B1', 'infantry', 3), endurance }]),
      );
      expect(enduranceBand(unitById(viewFor(s, 'A'), 'B1').endurance)).toBe(
        enduranceBand(endurance),
      );
    }
  });
});
