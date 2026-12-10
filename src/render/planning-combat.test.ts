import { describe, expect, it } from 'vitest';
import { at, EAST, WEST, lane, match } from '../engine/testkit';
import { createUnit } from '../engine/unit';
import { friendlyFireRisk, newPlan, selectedTargets, tap, toggleAim } from './planning';

describe('picking a melee target', () => {
  const a = createUnit('A1', 'A', 'infantry', 'medium', at(4, 1), EAST);
  const east = createUnit('B1', 'B', 'infantry', 'medium', at(5, 1), WEST);
  const southEast = createUnit('B2', 'B', 'infantry', 'medium', at(5, 2), WEST);
  const behind = createUnit('B3', 'B', 'infantry', 'medium', at(3, 1), EAST);
  const s = match(lane(), [a, east, southEast, behind]);

  it('tapping an adjacent front-arc enemy sets it as the Hold target; tapping again clears it', () => {
    let plan = tap(s, newPlan('A'), a.position);
    plan = tap(s, plan, southEast.position);
    expect(plan.orders.A1).toEqual({ kind: 'hold', unitId: 'A1', target: 'B2' });
    expect(plan.selected).toBe('A1');
    plan = tap(s, plan, southEast.position);
    expect(plan.orders.A1).toBeUndefined();
  });

  it('keeps a rotation already ordered', () => {
    let plan = tap(s, newPlan('A'), a.position);
    plan = { ...plan, orders: { A1: { kind: 'hold', unitId: 'A1', facing: EAST } } };
    plan = tap(s, plan, east.position);
    expect(plan.orders.A1).toEqual({ kind: 'hold', unitId: 'A1', facing: EAST, target: 'B1' });
  });

  it('an enemy outside the front arc is just inspected', () => {
    let plan = tap(s, newPlan('A'), a.position);
    plan = tap(s, plan, behind.position);
    expect(plan.selected).toBe('B3');
    expect(plan.orders.A1).toBeUndefined();
  });
});

describe('aiming a volley', () => {
  const archers = createUnit('A1', 'A', 'archers', 'medium', at(2, 1), EAST);
  const friend = createUnit('A2', 'A', 'infantry', 'medium', at(4, 2), EAST);
  const enemy = createUnit('B1', 'B', 'infantry', 'medium', at(6, 1), WEST);
  const s = match(lane(), [archers, friend, enemy]);

  it('aim mode shows the hexes the archers can shoot', () => {
    let plan = tap(s, newPlan('A'), archers.position);
    expect(selectedTargets(s, plan).size).toBe(0);
    plan = toggleAim(s, plan);
    expect(plan.aiming).toBe(true);
    const targets = selectedTargets(s, plan);
    expect(targets.has('4,1') || targets.size > 0).toBe(true);
  });

  it('tapping a shootable hex while aiming sets a Volley and leaves aim mode', () => {
    let plan = toggleAim(s, tap(s, newPlan('A'), archers.position));
    plan = tap(s, plan, enemy.position);
    expect(plan.orders.A1).toEqual({ kind: 'volley', unitId: 'A1', target: enemy.position });
    expect(plan.aiming).toBe(false);
  });

  it('a 1-hex move planned first becomes the volley step, and range counts from there', () => {
    let plan = tap(s, newPlan('A'), archers.position);
    plan = tap(s, plan, at(3, 1)); // move 1 east
    plan = toggleAim(s, plan);
    plan = tap(s, plan, at(7, 1)); // 4 from (3,1), 5 from (2,1)
    expect(plan.orders.A1).toEqual({
      kind: 'volley',
      unitId: 'A1',
      target: at(7, 1),
      path: [at(2, 1), at(3, 1)],
    });
  });

  it('only archers can aim, and not after moving more than 1 hex', () => {
    const inf = tap(s, newPlan('A'), friend.position);
    expect(toggleAim(s, inf).aiming).toBe(false);
    let plan = tap(s, newPlan('A'), archers.position);
    plan = tap(s, plan, at(4, 1)); // 2 hexes
    expect(toggleAim(s, plan).aiming).toBe(false);
  });

  it('warns when a friend will be standing in the target hex', () => {
    let plan = toggleAim(s, tap(s, newPlan('A'), archers.position));
    plan = tap(s, plan, at(4, 2));
    expect(friendlyFireRisk(s, plan, 'A1')).toBe(true);
    plan = toggleAim(s, tap(s, plan, archers.position));
    plan = tap(s, plan, enemy.position);
    expect(friendlyFireRisk(s, plan, 'A1')).toBe(false);
  });
});
