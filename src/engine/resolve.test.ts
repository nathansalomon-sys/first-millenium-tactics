import { describe, expect, it } from 'vitest';
import type { Facing } from './facing';
import { type Hex, hexDistance, hexKey, offsetToAxial } from './hex';
import { type MapFile, loadMap } from './map';
import type { Order } from './orders';
import { movementRange } from './range';
import { resolveTurn } from './resolve';
import { type MatchState, type Unit, createUnit } from './unit';

const at = (col: number, row: number): Hex => offsetToAxial({ col, row });
// Facing corners that make an east or west step cost no turning.
const EAST: Facing = 0;
const WEST: Facing = 3;

/** An 11 x 3 board; row 1 is the test lane, given as one string. */
function lane(row1 = '...........'): MatchState['map'] {
  return loadMap({
    id: 'lane',
    name: 'Lane',
    width: 11,
    height: 3,
    budget: 1000,
    terrain: ['...........', row1, '...........'],
    elevation: Array(3).fill('00000000000'),
    zones: ['A.........B', 'A.........B', 'A.........B'],
    defaultArmy: {
      A: [{ type: 'infantry', size: 'medium', col: 0, row: 0, facing: EAST }],
      B: [{ type: 'infantry', size: 'medium', col: 10, row: 0, facing: WEST }],
    },
  } satisfies MapFile);
}

function match(map: MatchState['map'], units: Unit[], seed = 7): MatchState {
  return { map, units, turn: 1, rng: seed };
}

/** A Move order along the row from `u` to column `toCol` (straight east or west). */
function moveAlong(u: Unit, toCol: number): Order {
  const { r } = u.position;
  const path: Hex[] = [u.position];
  const fromCol = u.position.q + (r - (r & 1)) / 2;
  const dir = toCol > fromCol ? 1 : -1;
  for (let c = fromCol + dir; dir > 0 ? c <= toCol : c >= toCol; c += dir) path.push(at(c, r));
  return { kind: 'move', unitId: u.id, path };
}

const positionOf = (s: MatchState, id: string): Hex => s.units.find((u) => u.id === id)!.position;

describe('resolveTurn: movement worked examples (backlog B-13)', () => {
  it('two units contest an empty hex: endurance 100 beats endurance 90', () => {
    const a = createUnit('A1', 'A', 'infantry', 'medium', at(4, 1), EAST);
    const b = { ...createUnit('B1', 'B', 'infantry', 'medium', at(6, 1), WEST), endurance: 90 };
    const { state, events } = resolveTurn(
      match(lane(), [a, b]),
      [moveAlong(a, 5)],
      [moveAlong(b, 5)],
    );
    expect(positionOf(state, 'A1')).toEqual(at(5, 1));
    expect(positionOf(state, 'B1')).toEqual(at(6, 1));
    expect(events).toContainEqual(
      expect.objectContaining({ kind: 'blocked', unitId: 'B1', reason: 'contested' }),
    );
  });

  it('equal endurance: the smaller unit (fewer HP) gets the hex', () => {
    const a = createUnit('A1', 'A', 'infantry', 'large', at(4, 1), EAST);
    const b = createUnit('B1', 'B', 'infantry', 'small', at(6, 1), WEST);
    const { state } = resolveTurn(match(lane(), [a, b]), [moveAlong(a, 5)], [moveAlong(b, 5)]);
    expect(positionOf(state, 'B1')).toEqual(at(5, 1));
    expect(positionOf(state, 'A1')).toEqual(at(4, 1));
  });

  it('equal endurance and size: the seed decides, the same way every time', () => {
    const a = createUnit('A1', 'A', 'infantry', 'medium', at(4, 1), EAST);
    const b = createUnit('B1', 'B', 'infantry', 'medium', at(6, 1), WEST);
    const winners = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) {
      const s = match(lane(), [a, b], seed);
      const first = resolveTurn(s, [moveAlong(a, 5)], [moveAlong(b, 5)]);
      const again = resolveTurn(s, [moveAlong(a, 5)], [moveAlong(b, 5)]);
      expect(again).toEqual(first);
      winners.add(hexKey(positionOf(first.state, 'A1')) === hexKey(at(5, 1)) ? 'A1' : 'B1');
    }
    expect(winners).toEqual(new Set(['A1', 'B1'])); // both sides win with some seed
  });

  it('cavalry and infantry each 3 open steps away arrive on tick 3, so initiative decides', () => {
    const cav = createUnit('A1', 'A', 'cavalry', 'medium', at(2, 1), EAST);
    const inf = createUnit('B1', 'B', 'infantry', 'medium', at(8, 1), WEST);
    const { events } = resolveTurn(
      match(lane(), [cav, inf]),
      [moveAlong(cav, 5)],
      [moveAlong(inf, 5)],
    );
    const contest = events.find((e) => e.kind === 'blocked');
    expect(contest).toMatchObject({ tick: 3, reason: 'contested' });
  });

  it('cavalry 2 open steps away beats infantry whose first step is woods', () => {
    // Infantry at col 7, woods at col 6, target col 5; cavalry at col 3.
    const map = lane('......w....');
    const cav = createUnit('A1', 'A', 'cavalry', 'medium', at(3, 1), EAST);
    const inf = createUnit('B1', 'B', 'infantry', 'medium', at(7, 1), WEST);
    const { state } = resolveTurn(match(map, [cav, inf]), [moveAlong(cav, 5)], [moveAlong(inf, 5)]);
    expect(positionOf(state, 'A1')).toEqual(at(5, 1));
    expect(positionOf(state, 'B1')).toEqual(at(6, 1)); // stopped in the woods
  });

  it('a 6-step cavalry move and a 3-step infantry move that never meet both finish', () => {
    const map = lane();
    const cav = createUnit('A1', 'A', 'cavalry', 'medium', at(0, 0), EAST);
    const inf = createUnit('B1', 'B', 'infantry', 'medium', at(10, 2), WEST);
    const cavOrder: Order = {
      kind: 'move',
      unitId: 'A1',
      path: [0, 1, 2, 3, 4, 5, 6].map((c) => at(c, 0)),
    };
    const infOrder: Order = {
      kind: 'move',
      unitId: 'B1',
      path: [10, 9, 8, 7].map((c) => at(c, 2)),
    };
    const { state } = resolveTurn(match(map, [cav, inf]), [cavOrder], [infOrder]);
    expect(positionOf(state, 'A1')).toEqual(at(6, 0));
    expect(positionOf(state, 'B1')).toEqual(at(7, 2));
  });
});

describe('resolveTurn: decided rules (2026-12-10)', () => {
  it('a unit can step into a hex its neighbor leaves in the same tick (a column flows)', () => {
    const lead = createUnit('A1', 'A', 'infantry', 'medium', at(3, 1), EAST);
    const back = createUnit('A2', 'A', 'infantry', 'medium', at(2, 1), EAST);
    const { state } = resolveTurn(
      match(lane(), [lead, back]),
      [moveAlong(lead, 5), moveAlong(back, 4)],
      [],
    );
    expect(positionOf(state, 'A1')).toEqual(at(5, 1));
    expect(positionOf(state, 'A2')).toEqual(at(4, 1));
  });

  it('two units trying to swap hexes both stop', () => {
    const a = createUnit('A1', 'A', 'infantry', 'medium', at(4, 1), EAST);
    const a2 = createUnit('A2', 'A', 'infantry', 'medium', at(5, 1), WEST);
    const { state, events } = resolveTurn(
      match(lane(), [a, a2]),
      [
        { kind: 'move', unitId: 'A1', path: [at(4, 1), at(5, 1)] },
        { kind: 'move', unitId: 'A2', path: [at(5, 1), at(4, 1)] },
      ],
      [],
    );
    expect(positionOf(state, 'A1')).toEqual(at(4, 1));
    expect(positionOf(state, 'A2')).toEqual(at(5, 1));
    expect(
      events.filter((e) => e.kind === 'blocked').map((e) => e.kind === 'blocked' && e.reason),
    ).toEqual(['swap', 'swap']);
  });

  it('a unit heading into a friend that does not move is stopped', () => {
    const a = createUnit('A1', 'A', 'infantry', 'medium', at(3, 1), EAST);
    const still = createUnit('A2', 'A', 'infantry', 'medium', at(5, 1), EAST);
    const { state, events } = resolveTurn(match(lane(), [a, still]), [moveAlong(a, 6)], []);
    expect(positionOf(state, 'A1')).toEqual(at(4, 1));
    expect(events).toContainEqual(
      expect.objectContaining({ kind: 'blocked', unitId: 'A1', reason: 'occupied' }),
    );
  });

  it('enemies that become adjacent mid-move both stop; the one that moved far enough charged', () => {
    const cav = createUnit('A1', 'A', 'cavalry', 'medium', at(1, 1), EAST);
    const inf = createUnit('B1', 'B', 'infantry', 'medium', at(6, 1), WEST);
    // Tick 1: cav to col 2, inf to col 5. Tick 2: cav to col 3, inf to col 4: adjacent.
    const { state, events } = resolveTurn(
      match(lane(), [cav, inf]),
      [moveAlong(cav, 5)],
      [moveAlong(inf, 3)],
    );
    const a = positionOf(state, 'A1');
    const b = positionOf(state, 'B1');
    // They end next to each other, short of their destinations.
    expect(a).toEqual(at(3, 1));
    expect(b).toEqual(at(4, 1));
    expect(hexDistance(a, b)).toBe(1);
    expect(a).not.toEqual(at(5, 1));
    expect(b).not.toEqual(at(3, 1));
    const cavContact = events.find((e) => e.kind === 'contact' && e.unitId === 'A1');
    expect(cavContact).toMatchObject({ charged: true });
  });

  it('a woods hex is entered only once its full 2 MP is paid', () => {
    const inf = createUnit('A1', 'A', 'infantry', 'medium', at(2, 1), EAST);
    const { events } = resolveTurn(match(lane('...w.......'), [inf]), [moveAlong(inf, 4)], []);
    const ticks = events.filter((e) => e.kind === 'moved').map((e) => e.tick);
    expect(ticks).toEqual([2, 3]); // woods on tick 2, then open on tick 3
  });
});

describe('resolveTurn: state handling', () => {
  const a = createUnit('A1', 'A', 'infantry', 'medium', at(2, 1), EAST);
  const s = match(lane(), [a]);

  it('does not modify its input, and advances the turn', () => {
    const before = JSON.stringify(s);
    const { state } = resolveTurn(s, [moveAlong(a, 4)], []);
    expect(JSON.stringify(s)).toBe(before);
    expect(state.turn).toBe(2);
  });

  it('applies final facing and Hold rotations, and remembers each order', () => {
    const order: Order = { ...moveAlong(a, 3), facing: 5 } as Order;
    const { state, events } = resolveTurn(s, [order], []);
    expect(state.units[0]?.facing).toBe(5);
    expect(state.units[0]?.lastOrder).toEqual(order);
    expect(events).toContainEqual({ kind: 'turned', unitId: 'A1', facing: 5 });

    const held = resolveTurn(s, [{ kind: 'hold', unitId: 'A1', facing: 1 }], []);
    expect(held.state.units[0]?.facing).toBe(1);
  });

  it('every unit only uses paths the engine allows', () => {
    // Sanity: the lane test helper builds paths the movement range agrees with.
    const reach = movementRange(s, a).get(hexKey(at(4, 1)));
    const order = moveAlong(a, 4);
    expect(reach?.path).toEqual(order.kind === 'move' ? order.path : []);
  });
});
