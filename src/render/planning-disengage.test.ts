import { describe, expect, it } from 'vitest';
import { hexKey } from '../engine/hex';
import { at, EAST, WEST, lane, match } from '../engine/testkit';
import { createUnit } from '../engine/unit';
import { newPlan, plannedFacing, selectedDisengage, selectedRange, tap } from './planning';

describe('disengaging an engaged unit', () => {
  const a = createUnit('A1', 'A', 'infantry', 'medium', at(4, 1), EAST);
  const b = createUnit('B1', 'B', 'infantry', 'medium', at(5, 1), WEST);
  const s = match(lane(), [a, b]);

  it('shows no moves, only the hexes it can disengage into', () => {
    const plan = tap(s, newPlan('A'), a.position);
    expect(selectedRange(s, plan).size).toBe(0);
    expect([...selectedDisengage(s, plan).keys()].sort()).toEqual(
      [at(3, 1), at(4, 0), at(4, 2)].map(hexKey).sort(),
    );
  });

  it('tapping a ringed hex sets Disengage, keeping the facing; tapping it again clears it', () => {
    let plan = tap(s, newPlan('A'), a.position);
    plan = tap(s, plan, at(3, 1));
    expect(plan.orders.A1).toEqual({ kind: 'disengage', unitId: 'A1', to: at(3, 1) });
    expect(plannedFacing(s, plan, a)).toBe(EAST);
    plan = tap(s, plan, at(3, 1));
    expect(plan.orders.A1).toBeUndefined();
  });

  it("the other player's engaged unit shows nothing to disengage into", () => {
    const plan = tap(s, newPlan('A'), b.position);
    expect(selectedDisengage(s, plan).size).toBe(0);
  });
});
