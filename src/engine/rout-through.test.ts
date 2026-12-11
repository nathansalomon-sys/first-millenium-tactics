/**
 * Routers run through their own lines (Nathan, 2026-12-11: "Yes, and disorder
 * them"; designer spec fmt-design/specs/routers-through-friends.md).
 */
import { describe, expect, it } from 'vitest';
import { rules } from '../data';
import { hexKey } from './hex';
import { resolveTurn, type TurnEvent } from './resolve';
import { EAST, WEST, at, lane, match, unitById } from './testkit';
import { type Unit, createUnit } from './unit';

const inf = (id: string, col: number, row = 1, facing = EAST): Unit =>
  createUnit(id, id[0] as 'A' | 'B', 'infantry', 'medium', at(col, row), facing);
const routing = (u: Unit): Unit => ({ ...u, status: 'routing', endurance: 0 });
const disorder = (events: readonly TurnEvent[], id: string) =>
  events.filter((e) => e.kind === 'morale' && e.unitId === id && e.cause === 'routerPassesThrough');

describe('routers pass through their own units', () => {
  // Blue's home edge is col 0. From an odd row, the only step closer to it is
  // due west, so a friend there is in the way.
  it('flees through a friend with a free hex beyond, and ends in the free hex', () => {
    const s = match(lane(), [routing(inf('A1', 5)), inf('A3', 4), inf('B1', 9, 1, WEST)]);
    const { state, events } = resolveTurn(s, [], []);
    expect(unitById(state, 'A1').position).toEqual(at(3, 1));
    // Never ends sharing a hex.
    const keys = state.units.filter((u) => u.status !== 'fled').map((u) => hexKey(u.position));
    expect(new Set(keys).size).toBe(keys.length);
    expect(disorder(events, 'A3')).toHaveLength(1);
  });

  it('the friend it passed through loses 10 endurance that turn', () => {
    expect(rules.endurance.events.routerPassesThrough).toBe(-10);
    const s = match(lane(), [routing(inf('A1', 5)), inf('A3', 4), inf('B1', 9, 1, WEST)]);
    const { state } = resolveTurn(s, [], []);
    // −10, then A3 rests (+5): being passed through is not an attack.
    expect(unitById(state, 'A3').endurance).toBe(100 - 10 + 5);
  });

  it('goes around rather than through when a free hex is just as close to home', () => {
    // From an even row, west and south-west are both a step closer; a friend
    // stands west, south-west is free.
    const s = match(lane(), [routing(inf('A1', 5, 0)), inf('A2', 4, 0), inf('B1', 9, 1, WEST)]);
    const { events } = resolveTurn(s, [], []);
    expect(disorder(events, 'A2')).toHaveLength(0);
  });

  it('two lines deep with no free hex beyond: still cornered', () => {
    const s = match(lane(), [
      routing(inf('A1', 5)),
      inf('A3', 4),
      inf('A6', 3),
      inf('B1', 9, 1, WEST),
    ]);
    const { state, events } = resolveTurn(s, [], []);
    expect(unitById(state, 'A1').position).toEqual(at(5, 1));
    expect(events).toContainEqual({ kind: 'cornered', unitId: 'A1' });
  });

  it('never ends its flight in a friend’s hex, even when its MP runs out there', () => {
    // Large infantry flees with 1 MP: it can't step in and out in one turn.
    const large = routing(createUnit('A1', 'A', 'infantry', 'large', at(5, 1), EAST));
    const s = match(lane(), [large, inf('A3', 4), inf('B1', 9, 1, WEST)]);
    const { state } = resolveTurn(s, [], []);
    expect(unitById(state, 'A1').position).toEqual(at(5, 1));
  });

  it('being passed through does not count as an attack for a routing friend', () => {
    const s = match(lane(), [
      routing(inf('A1', 5)),
      { ...routing(inf('A3', 4)), quietTurns: 0 },
      inf('B1', 9, 1, WEST),
    ]);
    const { state, events } = resolveTurn(s, [], []);
    expect(unitById(state, 'A3').quietTurns).toBe(1);
    // A routing friend takes no disorder either: it is already broken.
    expect(disorder(events, 'A3')).toHaveLength(0);
  });
});
