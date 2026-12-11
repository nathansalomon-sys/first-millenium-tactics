import { describe, expect, it } from 'vitest';
import riverCrossing from '../data/maps/river-crossing.json';
import { meleeDamage } from './damage';
import { axialToOffset, hexDistance, hexKey } from './hex';
import { type MapFile, loadMap } from './map';
import { checkMove } from './range';
import { resolveTurn, type TurnEvent } from './resolve';
import { distanceHome, homeEdge, routMp } from './rout';
import { EAST, WEST, at, lane, match, moveAlong, unitById } from './testkit';
import { type Unit, createUnit } from './unit';

const inf = (id: string, col: number, row = 1, facing = EAST): Unit =>
  createUnit(id, id[0] as 'A' | 'B', 'infantry', 'medium', at(col, row), facing);
const routing = (u: Unit): Unit => ({ ...u, status: 'routing', endurance: 0 });
const kinds = (events: readonly TurnEvent[], unitId: string) =>
  events.filter((e) => 'unitId' in e && e.unitId === unitId).map((e) => e.kind);

describe('where routing units run (decided 2026-12-10: home edge first)', () => {
  it('home is the map edge nearest the deployment zone', () => {
    const map = lane();
    expect(homeEdge(map, 'A').map((h) => axialToOffset(h).col)).toEqual([0, 0, 0]);
    expect(homeEdge(map, 'B').map((h) => axialToOffset(h).col)).toEqual([10, 10, 10]);
    const river = loadMap(riverCrossing as MapFile);
    expect(new Set(homeEdge(river, 'A').map((h) => axialToOffset(h).row))).toEqual(new Set([13]));
    expect(new Set(homeEdge(river, 'B').map((h) => axialToOffset(h).row))).toEqual(new Set([0]));
  });

  it('routing units flee with MP −1, minimum 1', () => {
    expect(routMp(inf('A1', 5))).toBe(2);
    expect(routMp(createUnit('A1', 'A', 'cavalry', 'large', at(5, 1), EAST))).toBe(4);
  });

  it('flees straight for home, ignoring orders', () => {
    const s = match(lane(), [routing(inf('A1', 6)), inf('B1', 9, 1, WEST)]);
    const { state, events } = resolveTurn(s, [moveAlong(inf('A1', 6), 8)], []);
    expect(unitById(state, 'A1').position).toEqual(at(4, 1));
    expect(kinds(events, 'A1').filter((k) => k === 'fled')).toHaveLength(2);
  });

  it('can always take one step toward home, whatever the hex costs (Nathan, 2026-12-11)', () => {
    // A woods column at col 3 across the whole map. A Large router flees with 1 MP,
    // and woods cost 2: it still gets through, one hex a turn.
    const woods = loadMap({
      id: 'woods-wall',
      name: 'Woods wall',
      width: 11,
      height: 3,
      budget: 1000,
      terrain: ['...w.......', '...w.......', '...w.......'],
      elevation: ['00000000000', '00000000000', '00000000000'],
      zones: ['A.........B', 'A.........B', 'A.........B'],
      defaultArmy: {
        A: [{ type: 'infantry', size: 'medium', col: 0, row: 0, facing: EAST }],
        B: [{ type: 'infantry', size: 'medium', col: 10, row: 0, facing: WEST }],
      },
    } satisfies MapFile);
    const large = routing(createUnit('A1', 'A', 'infantry', 'large', at(4, 1), WEST));
    expect(routMp(large)).toBe(1);
    let s = match(woods, [large]);
    let r = resolveTurn(s, [], []);
    expect(axialToOffset(unitById(r.state, 'A1').position).col).toBe(3); // into the woods
    expect(kinds(r.events, 'A1')).not.toContain('cornered');
    s = r.state;
    r = resolveTurn(s, [], []);
    expect(axialToOffset(unitById(r.state, 'A1').position).col).toBe(2); // and out again
  });

  it('runs off the map from its home edge and is gone', () => {
    const s = match(lane(), [routing(inf('A1', 1)), inf('B1', 9, 1, WEST)]);
    const { state, events } = resolveTurn(s, [], []);
    expect(unitById(state, 'A1').status).toBe('fled');
    expect(events).toContainEqual({ kind: 'left-map', unitId: 'A1', from: at(0, 1) });
  });

  it('never steps next to a steady enemy, and still gets closer to home', () => {
    // B2 stands in A1's way home: the straight step west would end next to it.
    const s = match(lane(), [routing(inf('A1', 4, 0)), inf('B2', 2, 0, WEST)]);
    const home = distanceHome(s.map, 'A', 'infantry');
    const { state } = resolveTurn(s, [], []);
    const a = unitById(state, 'A1');
    expect(a.position).toEqual(at(3, 1));
    expect(home.get(hexKey(a.position))!).toBeLessThan(home.get(hexKey(at(4, 0)))!);
    expect(hexDistance(a.position, at(2, 0))).toBeGreaterThan(1);
  });
});

describe('cornered routing units (decided 2026-12-10)', () => {
  // A1 is one step from its edge; B1 next to the only hex nearer home blocks it.
  // B2 stands next to A1 and faces it.
  const trapped = () =>
    match(lane(), [routing(inf('A1', 1)), inf('B1', 0, 0, EAST), inf('B2', 2, 1, WEST)]);

  it('stays put and strikes the weakest adjacent enemy, in any arc, at ×0.25', () => {
    const s = trapped();
    const { state, events } = resolveTurn(s, [], []);
    expect(unitById(state, 'A1').position).toEqual(at(1, 1));
    expect(events).toContainEqual({ kind: 'cornered', unitId: 'A1' });
    const hit = events.find((e) => e.kind === 'melee' && e.unitId === 'A1');
    expect(hit).toMatchObject({ targetId: 'B2' });
    const full = meleeDamage(s.map, unitById(s, 'A1'), unitById(s, 'B2')).amount;
    const ratio = (hit as { amount: number }).amount / (full * 0.25);
    expect(ratio).toBeGreaterThanOrEqual(0.85);
    expect(ratio).toBeLessThan(1.15);
  });

  it('a routing unit that could flee does not attack', () => {
    const s = match(lane(), [routing(inf('A1', 5)), inf('B1', 6, 1, WEST)]);
    const { events } = resolveTurn(s, [], []);
    expect(events.some((e) => e.kind === 'melee' && e.unitId === 'A1')).toBe(false);
  });

  it('a steady unit strikes a routing enemy in front of it, all on HP, as a rear attack', () => {
    const s = trapped();
    const { state, events } = resolveTurn(s, [], []);
    const hit = events.find((e) => e.kind === 'melee' && e.unitId === 'B2') as
      { targetId: string; arc: string; amount: number } | undefined;
    expect(hit).toMatchObject({ targetId: 'A1', arc: 'rear' });
    expect(unitById(state, 'A1').hp).toBeCloseTo(100 - hit!.amount, 6);
  });
});

describe('routing units on the board', () => {
  it('moving next to a routing enemy ends a move, but it does not engage', () => {
    const r = routing(inf('B1', 5, 1, WEST));
    const a = inf('A1', 1);
    const s = match(lane(), [a, r]);
    expect(checkMove(s, a, [at(1, 1), at(2, 1), at(3, 1), at(4, 1)]).ok).toBe(true);
    expect(checkMove(s, a, [at(1, 1), at(2, 1), at(3, 1), at(4, 1), at(5, 0)]).ok).toBe(false);
    const next = match(lane(), [inf('A1', 4), r]);
    expect(checkMove(next, unitById(next, 'A1'), [at(4, 1)], 5)).toMatchObject({
      ok: true,
      cost: 0,
    });
  });
});
