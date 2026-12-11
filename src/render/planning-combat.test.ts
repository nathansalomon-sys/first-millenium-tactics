import { describe, expect, it } from 'vitest';
import { at, EAST, WEST, lane, match } from '../engine/testkit';
import { createUnit } from '../engine/unit';
import {
  availableActions,
  chooseAction,
  friendlyFireRisk,
  newPlan,
  selectedAttackTargets,
  selectedTargets,
  tap,
} from './planning';

describe('picking a melee target (Attack)', () => {
  const a = createUnit('A1', 'A', 'infantry', 'medium', at(4, 1), EAST);
  const east = createUnit('B1', 'B', 'infantry', 'medium', at(5, 1), WEST);
  const southEast = createUnit('B2', 'B', 'infantry', 'medium', at(5, 2), WEST);
  const behind = createUnit('B3', 'B', 'infantry', 'medium', at(3, 1), EAST);
  const s = match(lane(), [a, east, southEast, behind]);

  it('Attack rings the adjacent enemies in the front arc; tapping one sets the Hold target', () => {
    let plan = tap(s, newPlan('A'), a.position);
    expect(availableActions(s, plan)).toContain('attack');
    plan = chooseAction(s, plan, 'attack');
    expect(
      selectedAttackTargets(s, plan)
        .map((u) => u.id)
        .sort(),
    ).toEqual(['B1', 'B2']);
    plan = tap(s, plan, southEast.position);
    expect(plan.orders.A1).toEqual({ kind: 'hold', unitId: 'A1', target: 'B2' });
    expect(plan).toMatchObject({ selected: 'A1', mode: null });
  });

  it('keeps a rotation already ordered', () => {
    let plan = tap(s, newPlan('A'), a.position);
    plan = { ...plan, orders: { A1: { kind: 'hold', unitId: 'A1', facing: EAST } } };
    plan = tap(s, chooseAction(s, plan, 'attack'), east.position);
    expect(plan.orders.A1).toEqual({ kind: 'hold', unitId: 'A1', facing: EAST, target: 'B1' });
  });

  it('an enemy outside the front arc cannot be picked; tapping it inspects it', () => {
    let plan = chooseAction(s, tap(s, newPlan('A'), a.position), 'attack');
    plan = tap(s, plan, behind.position);
    expect(plan.selected).toBe('B3');
    expect(plan.orders.A1).toBeUndefined();
  });
});

describe('aiming a volley (Shoot)', () => {
  const archers = createUnit('A1', 'A', 'archers', 'medium', at(2, 1), EAST);
  const friend = createUnit('A2', 'A', 'infantry', 'medium', at(4, 2), EAST);
  const enemy = createUnit('B1', 'B', 'infantry', 'medium', at(6, 1), WEST);
  const s = match(lane(), [archers, friend, enemy]);

  it('Shoot shows the hexes the archers can shoot', () => {
    let plan = tap(s, newPlan('A'), archers.position);
    expect(selectedTargets(s, plan).size).toBe(0);
    plan = chooseAction(s, plan, 'shoot');
    expect(plan.mode).toBe('shoot');
    expect(selectedTargets(s, plan).size).toBeGreaterThan(0);
  });

  it('tapping a shootable hex sets a Volley and goes back to the menu', () => {
    let plan = chooseAction(s, tap(s, newPlan('A'), archers.position), 'shoot');
    plan = tap(s, plan, enemy.position);
    expect(plan.orders.A1).toEqual({ kind: 'volley', unitId: 'A1', target: enemy.position });
    expect(plan.mode).toBeNull();
  });

  it('a 1-hex move planned first becomes the volley step, and range counts from there', () => {
    let plan = chooseAction(s, tap(s, newPlan('A'), archers.position), 'move');
    plan = tap(s, plan, at(3, 1)); // move 1 east
    plan = chooseAction(s, plan, 'shoot');
    plan = tap(s, plan, at(7, 1)); // 4 from (3,1), 5 from (2,1)
    expect(plan.orders.A1).toEqual({
      kind: 'volley',
      unitId: 'A1',
      target: at(7, 1),
      path: [at(2, 1), at(3, 1)],
    });
  });

  it('only archers can shoot, and not after moving more than 1 hex', () => {
    expect(availableActions(s, tap(s, newPlan('A'), friend.position))).not.toContain('shoot');
    let plan = chooseAction(s, tap(s, newPlan('A'), archers.position), 'move');
    plan = tap(s, plan, at(4, 1)); // 2 hexes
    expect(availableActions(s, plan)).not.toContain('shoot');
  });

  it('warns when a friend will be standing in the target hex', () => {
    let plan = chooseAction(s, tap(s, newPlan('A'), archers.position), 'shoot');
    plan = tap(s, plan, at(4, 2));
    expect(friendlyFireRisk(s, plan, 'A1')).toBe(true);
    plan = tap(s, chooseAction(s, plan, 'shoot'), enemy.position);
    expect(friendlyFireRisk(s, plan, 'A1')).toBe(false);
  });
});
