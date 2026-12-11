/**
 * Pursue order (Nathan, 2026-12-11; designer spec fmt-design/specs/pursue-order.md).
 * A unit chases a routing enemy after it flees, and strikes it if it catches it.
 */
import { describe, expect, it } from 'vitest';
import { hexDistance } from './hex';
import { orderProblem } from './orders';
import { resolveTurn, type TurnEvent } from './resolve';
import { EAST, WEST, at, lane, match, unitById } from './testkit';
import { type Unit, createUnit } from './unit';

const inf = (id: string, col: number, row = 1, facing = EAST): Unit =>
  createUnit(id, id[0] as 'A' | 'B', 'infantry', 'medium', at(col, row), facing);
const routing = (u: Unit): Unit => ({ ...u, status: 'routing', endurance: 0 });
const pursue = (unitId: string, target: string) => ({ kind: 'pursue' as const, unitId, target });
const of = (events: readonly TurnEvent[], kind: TurnEvent['kind'], unitId: string) =>
  events.filter((e) => e.kind === kind && 'unitId' in e && e.unitId === unitId);

describe('Pursue order', () => {
  it('a unit next to an enemy that just routed may pursue it: the order is legal', () => {
    // B1 (Red) routs toward Red's edge in the east; A1 (Blue) stands next to it.
    const s = match(lane(), [inf('A1', 4), routing(inf('B1', 5, 1, WEST))]);
    expect(orderProblem(s, 'A', pursue('A1', 'B1'))).toBeNull();
  });

  it('Medium infantry catches an adjacent Medium infantry router on open ground and strikes it', () => {
    const s = match(lane(), [inf('A1', 4), routing(inf('B1', 5, 1, WEST))]);
    const { state, events } = resolveTurn(s, [pursue('A1', 'B1')], []);
    const a = unitById(state, 'A1');
    const b = unitById(state, 'B1');
    // B1 fled 2 hexes east (3 MP − 1); A1 followed and ended next to it.
    expect(hexDistance(a.position, b.position)).toBe(1);
    expect(of(events, 'melee', 'A1')).toContainEqual(
      expect.objectContaining({ targetId: 'B1', arc: 'rear' }),
    );
    expect(b.hp).toBeLessThan(100);
  });

  it('Medium cavalry 4 hexes from an infantry router reaches it and strikes with shock and melee', () => {
    const cav = createUnit('A1', 'A', 'cavalry', 'medium', at(1, 1), EAST);
    const s = match(lane(), [cav, routing(inf('B1', 5, 1, WEST))]);
    const { events } = resolveTurn(s, [pursue('A1', 'B1')], []);
    expect(of(events, 'shock', 'A1')).toContainEqual(expect.objectContaining({ targetId: 'B1' }));
    expect(of(events, 'melee', 'A1')).toContainEqual(expect.objectContaining({ targetId: 'B1' }));
  });

  it('out of reach: it ends as close as its MP allows, with no strike', () => {
    const s = match(lane(), [inf('A1', 0), routing(inf('B1', 6, 1, WEST))]);
    const { state, events } = resolveTurn(s, [pursue('A1', 'B1')], []);
    expect(unitById(state, 'A1').position).toEqual(at(3, 1));
    expect(of(events, 'melee', 'A1')).toHaveLength(0);
  });

  it('if the target is gone before movement (it fled the field), the pursuer holds', () => {
    // B1 stands on Red's home edge: it runs off the map in rout movement.
    const s = match(lane(), [inf('A1', 7), routing(inf('B1', 10, 1, EAST))]);
    expect(orderProblem(s, 'A', pursue('A1', 'B1'))).toBeNull();
    const { state } = resolveTurn(s, [pursue('A1', 'B1')], []);
    expect(unitById(state, 'B1').status).toBe('fled');
    expect(unitById(state, 'A1').position).toEqual(at(7, 1));
  });

  it('a pursuer already next to its target stays put and fights: no sidestep, no charge', () => {
    // B1 (Red) is cornered at (0,1) by A2 in front and Blue units above and below it.
    const s = match(lane(), [
      inf('A2', 1, 1, WEST),
      inf('A3', 0, 0),
      inf('A4', 0, 2),
      routing(inf('B1', 0, 1, WEST)),
    ]);
    const { state, events } = resolveTurn(s, [pursue('A2', 'B1')], []);
    expect(unitById(state, 'B1').position).toEqual(at(0, 1));
    expect(unitById(state, 'A2').position).toEqual(at(1, 1));
    expect(of(events, 'shock', 'A2')).toHaveLength(0);
    expect(of(events, 'melee', 'A2')).toContainEqual(expect.objectContaining({ targetId: 'B1' }));
  });

  it('a unit engaged with a steady enemy cannot pursue', () => {
    const s = match(lane(), [
      inf('A1', 4),
      inf('B2', 5, 1, WEST), // steady, face to face: A1 is engaged
      routing(inf('B1', 4, 0, WEST)),
    ]);
    expect(orderProblem(s, 'A', pursue('A1', 'B1'))).toMatch(/engaged/i);
  });

  it('only a routing enemy can be pursued', () => {
    const s = match(lane(), [inf('A1', 2), inf('B1', 7, 1, WEST), inf('A2', 0)]);
    expect(orderProblem(s, 'A', pursue('A1', 'B1'))).toMatch(/routing/i);
    expect(orderProblem(s, 'A', pursue('A1', 'A2'))).not.toBeNull();
  });

  it('is deterministic', () => {
    const s = match(lane(), [inf('A1', 4), routing(inf('B1', 5, 1, WEST))]);
    expect(resolveTurn(s, [pursue('A1', 'B1')], [])).toEqual(
      resolveTurn(s, [pursue('A1', 'B1')], []),
    );
  });
});
