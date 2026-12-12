import { describe, expect, it } from 'vitest';
import { resolveTurn } from '../engine/resolve';
import { at, EAST, WEST, lane, match, unitById } from '../engine/testkit';
import { type Unit, createUnit } from '../engine/unit';
import {
  availableActions,
  chooseAction,
  newPlan,
  orderPath,
  predictedFlights,
  selectedPursueTargets,
  tap,
} from './planning';

const inf = (id: string, col: number, row = 1, facing = EAST): Unit =>
  createUnit(id, id[0] as 'A' | 'B', 'infantry', 'medium', at(col, row), facing);
const routing = (u: Unit): Unit => ({ ...u, status: 'routing', endurance: 0 });

describe('Pursue in the order menu (Nathan, 2026-12-11)', () => {
  const s = match(lane(), [inf('A1', 4), routing(inf('B1', 5, 1, WEST)), inf('B2', 9, 0, WEST)]);

  it('shows Pursue when a routing enemy is in sight, and tapping it gives the order', () => {
    let plan = tap(s, newPlan('A'), at(4, 1));
    expect(availableActions(s, plan)).toContain('pursue');
    plan = chooseAction(s, plan, 'pursue');
    expect(selectedPursueTargets(s, plan).map((u) => u.id)).toEqual(['B1']);
    plan = tap(s, plan, at(5, 1));
    expect(plan.orders.A1).toEqual({ kind: 'pursue', unitId: 'A1', target: 'B1' });
  });

  it('no Pursue without a routing enemy, or while engaged with a steady one', () => {
    const calm = match(lane(), [inf('A1', 4), inf('B2', 9, 0, WEST)]);
    expect(availableActions(calm, tap(calm, newPlan('A'), at(4, 1)))).not.toContain('pursue');
    const engaged = match(lane(), [
      inf('A1', 4),
      inf('B2', 5, 1, WEST),
      routing(inf('B1', 4, 0, WEST)),
    ]);
    expect(availableActions(engaged, tap(engaged, newPlan('A'), at(4, 1)))).not.toContain('pursue');
  });

  it('the predicted flight matches where the router actually ends', () => {
    const flights = predictedFlights(s);
    const flight = flights.get('B1')!;
    const { state } = resolveTurn(s, [], []);
    expect(flight[flight.length - 1]).toEqual(unitById(state, 'B1').position);
  });

  it("the Pursue order's arrow is the predicted chase path", () => {
    const path = orderPath(s, { kind: 'pursue', unitId: 'A1', target: 'B1' })!;
    const { state } = resolveTurn(s, [{ kind: 'pursue', unitId: 'A1', target: 'B1' }], []);
    expect(path[path.length - 1]).toEqual(unitById(state, 'A1').position);
  });
});
