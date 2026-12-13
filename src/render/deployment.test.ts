import { describe, expect, it } from 'vitest';
import { allPlaced, applyDeployment, placeProblem } from '../engine/deploy';
import { hexKey, offsetToAxial } from '../engine/hex';
import { cellAt, isPassable } from '../engine/map';
import { createMatch } from '../engine/unit';
import { ghosts } from '../engine/vision';
import {
  armyOf,
  autoDeployAll,
  deployView,
  newDeploy,
  pickFromRoster,
  rotateSelected,
  sendToRoster,
  tapHex,
  undo,
  rosterGroups,
} from './deployment';
import { confirmDeployment, handOverDone, newLoop } from './hotseat';
import { MAPS } from './maps';

const map = MAPS[0]!;
const at = (col: number, row: number) => offsetToAxial({ col, row });
const match = () => createMatch(map, 5, { fog: true });
const blue = () => newDeploy('A', armyOf(match(), 'A'));

describe('placement rules (issue #8)', () => {
  it('only your own zone, on passable ground, one unit per hex', () => {
    const slots = [null, null];
    expect(placeProblem(map, 'A', slots, 0, at(5, 12))).toBeNull();
    expect(placeProblem(map, 'A', slots, 0, at(5, 5))).toBe('Outside your deployment zone');
    expect(placeProblem(map, 'A', slots, 0, at(5, 1))).toBe('Outside your deployment zone');
    const taken = [{ position: at(5, 12), facing: 4 as const }, null];
    expect(placeProblem(map, 'A', taken, 1, at(5, 12))).toBe('Another unit is already there');
    expect(placeProblem(map, 'A', taken, 0, at(5, 12))).toBeNull(); // its own hex
  });
});

describe('deploying by hand', () => {
  it('starts with every unit in the roster and the first one picked', () => {
    const d = blue();
    expect(d.slots.every((p) => p === null)).toBe(true);
    expect(d.selected).toBe(0);
  });

  it('tap a zone hex to place the picked unit, facing the enemy; the next unit is then picked', () => {
    let d = tapHex(map, blue(), at(5, 12));
    expect(d.slots[0]).toEqual({ position: at(5, 12), facing: map.defaultArmy.A[0]!.facing });
    expect(d.selected).toBe(1);
    d = tapHex(map, d, at(5, 5)); // outside the zone: nothing happens
    expect(d.slots[1]).toBeNull();
  });

  it('tap a placed unit to pick it, then rotate it, move it or send it back', () => {
    let d = tapHex(map, blue(), at(5, 12));
    d = tapHex(map, pickFromRoster(d, 1), at(5, 12)); // tapping A1's hex picks A1
    expect(d.selected).toBe(0);
    d = rotateSelected(d, 1);
    expect(d.slots[0]!.facing).toBe((map.defaultArmy.A[0]!.facing + 1) % 6);
    d = tapHex(map, d, at(6, 12));
    expect(d.slots[0]!.position).toEqual(at(6, 12));
    d = sendToRoster(d);
    expect(d.slots[0]).toBeNull();
  });

  it('auto-deploy places every unit validly; undo steps back one change at a time', () => {
    let d = tapHex(map, blue(), at(5, 12));
    d = autoDeployAll(map, d);
    expect(allPlaced(d.slots)).toBe(true);
    for (const p of d.slots) {
      expect(cellAt(map, p!.position)?.zone).toBe('A');
      expect(isPassable(map, p!.position)).toBe(true);
    }
    expect(new Set(d.slots.map((p) => hexKey(p!.position))).size).toBe(d.slots.length);
    d = undo(d);
    expect(d.slots[0]).toEqual({ position: at(5, 12), facing: map.defaultArmy.A[0]!.facing });
    expect(d.slots.slice(1).every((p) => p === null)).toBe(true);
    d = undo(undo(d));
    expect(d.slots.every((p) => p === null)).toBe(true);
  });

  it("the board shows only the deploying player's placed units, never the enemy's", () => {
    const d = tapHex(map, blue(), at(5, 12));
    const view = deployView(match(), d);
    expect(view.units).toHaveLength(1);
    expect(view.units[0]!.owner).toBe('A');
  });
});

describe('the deployment turn flow', () => {
  it('hand-over → Blue deploys → hand-over → Red deploys → hand-over → Blue plans turn 1', () => {
    let loop = newLoop(match(), true);
    // Red built their army last, so the device goes to Blue first.
    expect(loop.phase).toEqual({ kind: 'handover', to: 'A' });
    loop = handOverDone(loop);
    expect(loop.phase).toEqual({ kind: 'deploy', player: 'A' });
    const a = autoDeployAll(map, newDeploy('A', armyOf(loop.match, 'A')));
    const moved = tapHex(map, { ...a, selected: 0 }, at(0, 13));
    loop = confirmDeployment(loop, moved.slots);
    expect(loop.phase).toEqual({ kind: 'handover', to: 'B' });
    loop = handOverDone(loop);
    expect(loop.phase).toEqual({ kind: 'deploy', player: 'B' });
    loop = confirmDeployment(
      loop,
      autoDeployAll(map, newDeploy('B', armyOf(loop.match, 'B'))).slots,
    );
    expect(loop.phase).toEqual({ kind: 'handover', to: 'A' });
    loop = handOverDone(loop);
    expect(loop.phase).toEqual({ kind: 'planning', player: 'A' });
    expect(loop.match.turn).toBe(1);
    expect(loop.match.units.find((u) => u.id === 'A1')!.position).toEqual(at(0, 13));
  });

  it('applying a deployment leaves no ghosts from the auto-deployed spots', () => {
    const s = match();
    const slots = autoDeployAll(map, newDeploy('A', armyOf(s, 'A'))).slots;
    const after = applyDeployment(s, 'A', slots);
    expect(ghosts(after, 'B')).toEqual([]);
    expect(() => applyDeployment(s, 'A', [null])).toThrow();
  });
});

describe('roster groups', () => {
  it('groups units of the same kind in army order', () => {
    const groups = rosterGroups([
      { index: 0, label: 'Medium Infantry' },
      { index: 1, label: 'Medium Cavalry' },
      { index: 3, label: 'Medium Infantry' },
    ]);
    expect(groups).toEqual([
      { label: 'Medium Infantry', count: 2, first: 0, indexes: [0, 3] },
      { label: 'Medium Cavalry', count: 1, first: 1, indexes: [1] },
    ]);
  });
});
