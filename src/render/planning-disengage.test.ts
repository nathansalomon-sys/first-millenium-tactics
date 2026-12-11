import { describe, expect, it } from 'vitest';
import { hexKey } from '../engine/hex';
import { at, EAST, WEST, lane, match } from '../engine/testkit';
import { createUnit } from '../engine/unit';
import {
  availableActions,
  chooseAction,
  newPlan,
  plannedFacing,
  selectedDisengage,
  tap,
} from './planning';

describe('disengaging an engaged unit', () => {
  const a = createUnit('A1', 'A', 'infantry', 'medium', at(4, 1), EAST);
  const b = createUnit('B1', 'B', 'infantry', 'medium', at(5, 1), WEST);
  const s = match(lane(), [a, b]);

  it('its menu has no Move, but offers Disengage, which rings the hexes it can back into', () => {
    let plan = tap(s, newPlan('A'), a.position);
    expect(availableActions(s, plan)).toEqual(['face', 'attack', 'disengage', 'hold']);
    plan = chooseAction(s, plan, 'disengage');
    expect([...selectedDisengage(s, plan).keys()].sort()).toEqual(
      [at(3, 1), at(4, 0), at(4, 2)].map(hexKey).sort(),
    );
  });

  it('tapping a ringed hex sets Disengage, keeping the facing', () => {
    let plan = chooseAction(s, tap(s, newPlan('A'), a.position), 'disengage');
    plan = tap(s, plan, at(3, 1));
    expect(plan.orders.A1).toEqual({ kind: 'disengage', unitId: 'A1', to: at(3, 1) });
    expect(plannedFacing(s, plan, a)).toBe(EAST);
    // Facing can't be changed on a disengage.
    expect(availableActions(s, plan)).not.toContain('face');
  });

  it("the other player's engaged unit has no menu", () => {
    const plan = tap(s, newPlan('A'), b.position);
    expect(availableActions(s, plan)).toEqual([]);
  });
});
