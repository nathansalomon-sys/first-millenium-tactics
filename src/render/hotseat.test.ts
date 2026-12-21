import { describe, expect, it } from 'vitest';
import type { Facing } from '../engine/facing';
import { type Hex, offsetToAxial } from '../engine/hex';
import { type MapFile, loadMap } from '../engine/map';
import { type MatchState, createUnit } from '../engine/unit';
import {
  confirmDeployment,
  confirmOrders,
  handOverDone,
  newLoop,
  playbackDone,
  timeRanOut,
} from './hotseat';
import type { Order } from '../engine/orders';

const at = (col: number, row: number): Hex => offsetToAxial({ col, row });
const N: Facing = 4;
const S: Facing = 1;

const map = loadMap({
  id: 'loop',
  name: 'Loop',
  width: 5,
  height: 7,
  budget: 1000,
  terrain: Array(7).fill('.....'),
  elevation: Array(7).fill('00000'),
  zones: ['BBBBB', '.....', '.....', '.....', '.....', '.....', 'AAAAA'],
  defaultArmy: {
    A: [{ type: 'infantry', size: 'medium', col: 0, row: 6, facing: N }],
    B: [{ type: 'infantry', size: 'medium', col: 0, row: 0, facing: S }],
  },
} satisfies MapFile);

const a1 = createUnit('A1', 'A', 'infantry', 'medium', at(2, 6), N);
const b1 = createUnit('B1', 'B', 'infantry', 'medium', at(2, 0), S);
const start: MatchState = { map, units: [a1, b1], turn: 1, rng: 1 };

const moveA: Order = { kind: 'move', unitId: 'A1', path: [at(2, 6), at(2, 5)] };
const moveB: Order = { kind: 'move', unitId: 'B1', path: [at(2, 0), at(2, 1)] };

describe('pass-and-play turn loop', () => {
  it('starts with Blue planning turn 1', () => {
    const loop = newLoop(start);
    expect(loop.phase).toEqual({ kind: 'planning', player: 'A' });
    expect(loop.match.turn).toBe(1);
  });

  it('Blue confirms, the device is handed to Red, then Red plans', () => {
    let loop = confirmOrders(newLoop(start), [moveA]);
    expect(loop.phase).toEqual({ kind: 'handover', to: 'B' });
    expect(loop.match).toBe(start); // nothing resolves yet
    loop = handOverDone(loop);
    expect(loop.phase).toEqual({ kind: 'planning', player: 'B' });
  });

  it('after Red confirms, the turn resolves and plays back from the old state', () => {
    let loop = handOverDone(confirmOrders(newLoop(start), [moveA]));
    loop = confirmOrders(loop, [moveB]);
    expect(loop.phase.kind).toBe('playback');
    if (loop.phase.kind !== 'playback') return;
    expect(loop.phase.from).toBe(start);
    expect(loop.phase.events.filter((e) => e.kind === 'moved').map((e) => e.unitId)).toEqual([
      'A1',
      'B1',
    ]);
    expect(loop.match.turn).toBe(2);
    expect(loop.match.units.find((u) => u.id === 'A1')!.position).toEqual(at(2, 5));
  });

  it('after playback the device goes back to Blue for the next turn', () => {
    let loop = handOverDone(confirmOrders(newLoop(start), [moveA]));
    loop = playbackDone(confirmOrders(loop, [moveB]));
    expect(loop.phase).toEqual({ kind: 'handover', to: 'A' });
    loop = handOverDone(loop);
    expect(loop.phase).toEqual({ kind: 'planning', player: 'A' });
    expect(loop.match.turn).toBe(2);
  });

  it('steps out of order are ignored', () => {
    const loop = newLoop(start);
    expect(handOverDone(loop)).toBe(loop);
    expect(playbackDone(loop)).toBe(loop);
    const handing = confirmOrders(loop, []);
    expect(confirmOrders(handing, [])).toBe(handing);
  });
});

describe('pass-and-play with fog on: each player watches their own replay', () => {
  const fogged: MatchState = { ...start, fog: true };

  it('after Red confirms, the device goes to Blue, who watches the turn from their own view, then plans', () => {
    let loop = handOverDone(confirmOrders(newLoop(fogged), [moveA]));
    loop = confirmOrders(loop, [moveB]);
    expect(loop.phase).toEqual({ kind: 'handover', to: 'A' });
    loop = handOverDone(loop);
    expect(loop.phase).toMatchObject({ kind: 'playback', viewer: 'A', from: fogged });
    loop = playbackDone(loop);
    expect(loop.phase).toEqual({ kind: 'planning', player: 'A' });
  });

  it('Red watches the same turn from their view when the device comes to them', () => {
    let loop = handOverDone(confirmOrders(newLoop(fogged), [moveA]));
    loop = playbackDone(handOverDone(confirmOrders(loop, [moveB]))); // Blue watched
    loop = confirmOrders(loop, []); // Blue's next orders
    expect(loop.phase).toEqual({ kind: 'handover', to: 'B' });
    loop = handOverDone(loop);
    expect(loop.phase).toMatchObject({ kind: 'playback', viewer: 'B' });
    loop = playbackDone(loop);
    expect(loop.phase).toEqual({ kind: 'planning', player: 'B' });
    // Each player watches once.
    loop = confirmOrders(loop, []);
    expect(loop.phase).toEqual({ kind: 'handover', to: 'A' });
  });

  it('on turn 1 there is nothing to watch', () => {
    const loop = handOverDone(confirmOrders(newLoop(fogged), [moveA]));
    expect(loop.phase).toEqual({ kind: 'planning', player: 'B' });
  });
});

describe('the end of the match (GDD: Timers & win conditions)', () => {
  /** Blue plans, hands over, Red plans: one full turn. */
  const playTurn = (loop: ReturnType<typeof newLoop>) =>
    confirmOrders(handOverDone(confirmOrders(loop, [])), []);

  it('a player whose clock ran out loses at the end of the turn, after its replay', () => {
    let loop = timeRanOut(newLoop(start), 'B');
    expect(loop.timeUp).toEqual({ players: ['B'], match: false });
    loop = playTurn(loop);
    expect(loop.result).toEqual({ winner: 'A', reason: 'playerTimer' });
    expect(loop.phase.kind).toBe('playback');
    loop = playbackDone(loop);
    expect(loop.phase).toEqual({ kind: 'ended', result: { winner: 'A', reason: 'playerTimer' } });
  });

  it('with fog on, the last turn is replayed for both players with nothing hidden', () => {
    let loop = timeRanOut(newLoop({ ...start, fog: true }), 'match');
    loop = playTurn(loop);
    expect(loop.phase).toMatchObject({ kind: 'playback', viewer: null });
    expect(loop.result).toEqual({ winner: null, reason: 'tiebreaker' });
    expect(playbackDone(loop).phase.kind).toBe('ended');
  });

  it('the match goes on while no condition is met', () => {
    const loop = playbackDone(playTurn(newLoop(start)));
    expect(loop.result).toBeNull();
    expect(loop.phase).toEqual({ kind: 'handover', to: 'A' });
  });

  it('a timer running out twice changes nothing', () => {
    const once = timeRanOut(timeRanOut(newLoop(start), 'A'), 'match');
    expect(timeRanOut(timeRanOut(once, 'A'), 'match')).toBe(once);
  });
});

describe('against the AI (issue #51)', () => {
  it('the person plans first; there is no hand-over', () => {
    expect(newLoop(start, false, 'B').phase).toEqual({ kind: 'planning', player: 'A' });
  });

  it('with deployment, only the person places units, then plans turn 1 at once', () => {
    let loop = newLoop(start, true, 'B');
    expect(loop.phase).toEqual({ kind: 'deploy', player: 'A' });
    expect(loop.toDeploy).toEqual(['A']);
    loop = confirmDeployment(loop, [{ position: at(2, 6), facing: N }]);
    expect(loop.phase).toEqual({ kind: 'planning', player: 'A' });
  });

  it('confirming resolves the turn with the AI orders and the person watches it', () => {
    let loop = newLoop(start, false, 'B');
    loop = confirmOrders(loop, [moveA]);
    expect(loop.match.turn).toBe(2);
    expect(loop.phase.kind).toBe('playback');
    expect(loop.match.units.find((u) => u.id === 'A1')!.position).toEqual(at(2, 5));
    loop = playbackDone(loop);
    expect(loop.phase).toEqual({ kind: 'planning', player: 'A' });
  });

  it('with fog on, the person watches the turn from their own view', () => {
    let loop = newLoop({ ...start, fog: true }, false, 'B');
    loop = confirmOrders(loop, [moveA]);
    expect(loop.phase).toMatchObject({ kind: 'playback', viewer: 'A' });
    expect(playbackDone(loop).phase).toEqual({ kind: 'planning', player: 'A' });
  });

  it('the match still ends with the end screen', () => {
    // Red has no units left after this turn: Blue wins.
    const gone: MatchState = { ...start, units: [a1, { ...b1, status: 'fled' }] };
    let loop = newLoop(gone, false, 'B');
    loop = confirmOrders(loop, []);
    expect(loop.result).toEqual({ winner: 'A', reason: 'decisive' });
    expect(playbackDone(loop).phase.kind).toBe('ended');
  });
});
