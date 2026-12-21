import { describe, expect, it } from 'vitest';
import type { UnitSize, UnitType } from '../data';
import type { Facing } from './facing';
import { type Hex, hexKey, offsetToAxial } from './hex';
import { type MapFile, type PlayerId, loadMap } from './map';
import { checkMove, isEngaged, movementRange, mpThisTurn } from './range';
import { type MatchState, type Unit, createUnit } from './unit';

const at = (col: number, row: number): Hex => offsetToAxial({ col, row });
const N: Facing = 4; // corner 4 points straight up the map
const S: Facing = 1;

/**
 * A 5-wide, 7-tall board. Each terrain/elevation string is one row, top to
 * bottom, so "row 5 is woods" means every hex in that row is woods.
 */
function board(terrain: string[], elevation?: string[]): MatchState['map'] {
  const file: MapFile = {
    id: 'test',
    name: 'Test',
    width: 5,
    height: 7,
    budget: 1000,
    terrain,
    elevation: elevation ?? Array(7).fill('00000'),
    zones: ['BBBBB', '.....', '.....', '.....', '.....', '.....', 'AAAAA'],
    defaultArmy: {
      A: [{ type: 'infantry', size: 'medium', col: 0, row: 6, facing: N }],
      B: [{ type: 'infantry', size: 'medium', col: 0, row: 0, facing: S }],
    },
  };
  return loadMap(file);
}

const OPEN = Array(7).fill('.....');

function unit(
  id: string,
  owner: PlayerId,
  type: UnitType,
  size: UnitSize,
  hex: Hex,
  facing: Facing,
): Unit {
  return createUnit(id, owner, type, size, hex, facing);
}

function match(map: MatchState['map'], units: Unit[]): MatchState {
  return { map, units, turn: 1, rng: 1 };
}

function reachable(state: MatchState, u: Unit): Set<string> {
  return new Set([...movementRange(state, u).keys()]);
}

describe('movement range: worked examples (backlog B-09)', () => {
  it('a Medium infantry unit (3 MP) on open ground reaches hexes up to 3 steps away', () => {
    const u = unit('a', 'A', 'infantry', 'medium', at(2, 6), N);
    const range = movementRange(match(board(OPEN), [u]), u);
    // Straight ahead, 3 rows up, costs 3 MP with no turning.
    const ahead = range.get(hexKey(at(2, 3)));
    expect(ahead?.cost).toBe(3);
    expect(range.has(hexKey(at(2, 2)))).toBe(false);
  });

  it('can enter one woods hex and then one open hex, but not two woods hexes', () => {
    const terrain = ['.....', '.....', '.....', 'wwwww', '.....', 'wwwww', '.....'];
    const u = unit('a', 'A', 'infantry', 'medium', at(2, 6), N);
    const state = match(board(terrain), [u]);
    const r = reachable(state, u);
    expect(r.has(hexKey(at(2, 4)))).toBe(true); // woods (2) then open (1)
    expect(r.has(hexKey(at(2, 3)))).toBe(false); // a second woods hex would cost 2 more
  });

  it('a Medium cavalry unit (6 MP) can enter two woods hexes and no more', () => {
    const terrain = ['.....', '.....', '.....', 'wwwww', 'wwwww', 'wwwww', '.....'];
    const u = unit('c', 'A', 'cavalry', 'medium', at(2, 6), N);
    const r = movementRange(match(board(terrain), [u]), u);
    expect(r.get(hexKey(at(2, 4)))?.cost).toBe(6);
    expect(r.has(hexKey(at(2, 3)))).toBe(false);
  });

  it('a step from elevation 0 to an open hex at elevation 1 costs 2 MP', () => {
    const elevation = ['00000', '00000', '00000', '00000', '00000', '11111', '00000'];
    const u = unit('a', 'A', 'infantry', 'medium', at(2, 6), N);
    const r = movementRange(match(board(OPEN, elevation), [u]), u);
    expect(r.get(hexKey(at(2, 5)))?.cost).toBe(2);
  });

  it('a unit next to a river cannot cross it, whatever its MP', () => {
    const terrain = ['.....', '.....', '.....', '.....', '.....', '~~~~~', '.....'];
    // The loader needs a way round the river, so leave a gap at the far edge.
    terrain[5] = '~~~~.';
    const u = unit('c', 'A', 'cavalry', 'large', at(1, 6), N);
    const r = reachable(match(board(terrain), [u]), u);
    expect(r.has(hexKey(at(1, 5)))).toBe(false);
    expect(r.has(hexKey(at(1, 4)))).toBe(false); // only reachable via the gap, too far
  });

  it('a unit that steps next to an enemy stops there, even with MP left', () => {
    const u = unit('c', 'A', 'cavalry', 'medium', at(2, 6), N);
    const enemy = unit('e', 'B', 'infantry', 'medium', at(2, 3), S);
    const state = match(board(OPEN), [u, enemy]);
    const range = movementRange(state, u);
    const contactHex = range.get(hexKey(at(2, 4)));
    expect(contactHex?.contact).toBe(true);
    // Nothing beyond the enemy's neighbors on that line is reached through it.
    for (const reach of range.values()) {
      const stopsEarly = reach.path.slice(1, -1).some((h) => range.get(hexKey(h))?.contact);
      expect(stopsEarly).toBe(false);
    }
  });
});

describe('movement range: occupied hexes and engagement', () => {
  it("cannot enter or pass through an enemy's hex", () => {
    // A wall of enemy units across row 4 except the far edge.
    const u = unit('a', 'A', 'infantry', 'medium', at(1, 6), N);
    const wall = [0, 1, 2, 3].map((c) => unit(`w${c}`, 'B', 'infantry', 'small', at(c, 4), S));
    const r = reachable(match(board(OPEN), [u, ...wall]), u);
    for (const w of wall) expect(r.has(hexKey(w.position))).toBe(false);
    expect(r.has(hexKey(at(1, 3)))).toBe(false);
  });

  it("may plan through a friend's hex, since the friend may move away first", () => {
    const u = unit('a', 'A', 'infantry', 'medium', at(2, 6), N);
    const friend = unit('f', 'A', 'infantry', 'small', at(2, 5), N);
    const r = reachable(match(board(OPEN), [u, friend]), u);
    expect(r.has(hexKey(friend.position))).toBe(true);
  });

  it('an engaged unit has 1 MP and no free turning step', () => {
    const u = unit('a', 'A', 'infantry', 'medium', at(2, 4), N);
    const enemy = unit('e', 'B', 'infantry', 'medium', at(2, 3), S); // in u's front arc
    const state = match(board(OPEN), [u, enemy]);
    expect(isEngaged(state, u)).toBe(true);
    expect(mpThisTurn(state, u)).toBe(1);
    // Rotating one facing step in place costs its 1 MP...
    expect(checkMove(state, u, [u.position], 5)).toMatchObject({ ok: true, cost: 1 });
    // ...so two steps is too much.
    expect(checkMove(state, u, [u.position], 0)).toMatchObject({ ok: false });
  });

  it('adjacent enemies back to back are not engaged', () => {
    const u = unit('a', 'A', 'infantry', 'medium', at(2, 4), S);
    const enemy = unit('e', 'B', 'infantry', 'medium', at(2, 3), N);
    expect(isEngaged(match(board(OPEN), [u, enemy]), u)).toBe(false);
  });
});

describe('turning while moving (each facing change costs, first step free)', () => {
  it('a straight advance costs no turning', () => {
    const u = unit('a', 'A', 'infantry', 'medium', at(2, 6), N);
    expect(movementRange(match(board(OPEN), [u]), u).get(hexKey(at(2, 4)))?.cost).toBe(2);
  });

  it('stepping straight back turns the unit around, which costs MP', () => {
    const u = unit('a', 'A', 'infantry', 'medium', at(2, 3), N);
    const back = movementRange(match(board(OPEN), [u]), u).get(hexKey(at(2, 4)));
    // 1 MP of terrain + 2 facing steps (first free) = 2 MP, ending facing away.
    expect(back?.cost).toBe(2);
  });

  it('adding a final turn is charged on top', () => {
    const u = unit('a', 'A', 'infantry', 'medium', at(2, 6), N);
    const state = match(board(OPEN), [u]);
    const path = movementRange(state, u).get(hexKey(at(2, 4)))!.path;
    expect(checkMove(state, u, path)).toMatchObject({ ok: true, cost: 2, facing: N });
    expect(checkMove(state, u, path, 5)).toMatchObject({ ok: true, cost: 2 }); // first step free
    expect(checkMove(state, u, path, 0)).toMatchObject({ ok: true, cost: 3 });
    expect(checkMove(state, u, path, 1)).toMatchObject({ ok: false }); // 3 steps: 4 MP
  });
});

describe('checkMove reasons', () => {
  const u = unit('a', 'A', 'infantry', 'medium', at(2, 6), N);
  const blocker = unit('b', 'B', 'infantry', 'small', at(2, 5), S);
  const state = match(board(OPEN), [u, blocker]);

  it('rejects a path that does not start at the unit', () => {
    expect(checkMove(state, u, [at(0, 0)])).toMatchObject({
      ok: false,
      reason: /start at the unit/,
    });
  });

  it('rejects a jump to a non-neighbor', () => {
    expect(checkMove(state, u, [u.position, at(2, 3)])).toMatchObject({
      ok: false,
      reason: /neighboring/,
    });
  });

  it("rejects entering an enemy's hex", () => {
    expect(checkMove(state, u, [u.position, at(2, 5)])).toMatchObject({
      ok: false,
      reason: /enemy's hex/,
    });
  });

  it('rejects a move over its MP', () => {
    const lone = match(board(OPEN), [u]);
    const cav = unit('c', 'A', 'cavalry', 'medium', at(2, 6), N);
    const long = movementRange(match(board(OPEN), [cav]), cav).get(hexKey(at(2, 1)))!.path;
    expect(checkMove(lone, u, long)).toMatchObject({
      ok: false,
      reason: /costs 5 MP; the unit has 3/,
    });
  });

  it('rejects continuing past the first hex next to an enemy', () => {
    const enemy = unit('e', 'B', 'infantry', 'medium', at(4, 3), S);
    const s = match(board(OPEN), [u, enemy]);
    const toContact = movementRange(s, u);
    const contact = [...toContact.values()].find((r) => r.contact)!;
    const beyond = [...contact.path, at(0, 0)];
    expect(checkMove(s, u, beyond)).toMatchObject({ ok: false, reason: /first meets an enemy/ });
  });
});

describe('movement range on hills: one elevation level per step (issue #58)', () => {
  // (2,5) is level 2 straight ahead; (1,5) is the only level-1 hex next to it.
  const elevation = ['00000', '00000', '00000', '00000', '00000', '01200', '00000'];

  it('a direct 0 to 2 move is rejected; the level-1 route is accepted', () => {
    const u = unit('c', 'A', 'cavalry', 'medium', at(2, 6), N);
    const state = match(board(OPEN, elevation), [u]);
    expect(checkMove(state, u, [at(2, 6), at(2, 5)]).ok).toBe(false);
    expect(checkMove(state, u, [at(2, 6), at(1, 5), at(2, 5)]).ok).toBe(true);
  });

  it('a Medium infantry unit (3 MP) on level 0 cannot reach level 2 in one turn here', () => {
    // Up to level 1 costs 2 MP and up again would cost 2 more.
    const u = unit('a', 'A', 'infantry', 'medium', at(2, 6), N);
    const r = reachable(match(board(OPEN, elevation), [u]), u);
    expect(r.has(hexKey(at(1, 5)))).toBe(true);
    expect(r.has(hexKey(at(2, 5)))).toBe(false);
  });
});
