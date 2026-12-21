/**
 * Pass-and-play on one device (backlog B-14): who is holding the phone and
 * what they may see. Pure functions, so the loop can be tested without Phaser.
 *
 * Each turn: Blue plans and confirms → hand-over screen → Red plans and
 * confirms → the turn resolves and plays back → hand-over screen → Blue plans
 * the next turn. A player's orders are never shown to the other player; they
 * are kept here until both have confirmed.
 *
 * With fog of war on, nobody watches a shared replay, since it would show
 * hidden enemies. Instead each player, right after taking the device, watches
 * the last turn from their own view and then plans (Nathan, 2026-12-11).
 *
 * Against the AI (issue #51) there is nobody to hand the device to: the person
 * deploys and plans, the AI gives its orders from its own view the moment they
 * confirm (src/ai/plan.ts), and they watch the turn from their own view.
 */
import { aiOrders } from '../ai/plan';
import { type Slots, applyDeployment } from '../engine/deploy';
import { type PlayerId, opponent } from '../engine/map';
import type { Order } from '../engine/orders';
import { type TurnEvent, resolveTurn } from '../engine/resolve';
import type { MatchState } from '../engine/unit';
import { fogOn } from '../engine/vision';
import { type MatchResult, NO_TIME_UP, type TimeUp, matchResult } from '../engine/victory';

export type Phase =
  /** Before turn 1: the player places their units in their zone (issue #8). */
  | { readonly kind: 'deploy'; readonly player: PlayerId }
  | { readonly kind: 'planning'; readonly player: PlayerId }
  /** The board is covered until the named player says they hold the device. */
  | { readonly kind: 'handover'; readonly to: PlayerId }
  /**
   * The turn has resolved; the board animates from `from` to the loop's match.
   * `viewer` is the player watching their own view (fog on), or null for a
   * shared replay that shows everything (fog off).
   */
  | {
      readonly kind: 'playback';
      readonly from: MatchState;
      readonly events: readonly TurnEvent[];
      readonly viewer: PlayerId | null;
    }
  /** The match is over (GDD → Timers & win conditions): the end screen shows. */
  | { readonly kind: 'ended'; readonly result: MatchResult };

export interface Loop {
  readonly match: MatchState;
  readonly phase: Phase;
  /** Blue's confirmed orders, held back until Red has confirmed too. */
  readonly ordersA: readonly Order[] | null;
  /** With fog on: the last turn, and the players who have not watched it yet. */
  readonly lastTurn: {
    readonly from: MatchState;
    readonly events: readonly TurnEvent[];
    readonly toWatch: readonly PlayerId[];
  } | null;
  /** Players who still have to place their units before turn 1. */
  readonly toDeploy: readonly PlayerId[];
  /** Timers that have run out; the result is checked at the end of the turn. */
  readonly timeUp: TimeUp;
  /** Set once the last turn has resolved with a result; the end screen follows its replay. */
  readonly result: MatchResult | null;
  /** The side the AI plays, or null in pass-and-play. */
  readonly ai: PlayerId | null;
}

/** The side the person plays against the AI. */
function humanOf(ai: PlayerId): PlayerId {
  return opponent(ai);
}

/**
 * A new match. With `deploy`, the device goes to Blue, who places their
 * units and hands over; Red places theirs and hands back to Blue for turn 1; without it, turn 1 starts at once
 * from the starting layout.
 */
export function newLoop(match: MatchState, deploy = false, ai: PlayerId | null = null): Loop {
  if (ai !== null) {
    // Against the AI: the person deploys (the AI's army is auto-deployed) and plans.
    const human = humanOf(ai);
    return {
      match,
      phase: deploy ? { kind: 'deploy', player: human } : { kind: 'planning', player: human },
      ordersA: null,
      lastTurn: null,
      toDeploy: deploy ? [human] : [],
      timeUp: NO_TIME_UP,
      result: null,
      ai,
    };
  }
  return {
    match,
    // Red built their army last, so the device goes back to Blue first.
    phase: deploy ? { kind: 'handover', to: 'A' } : { kind: 'planning', player: 'A' },
    ordersA: null,
    lastTurn: null,
    toDeploy: deploy ? ['A', 'B'] : [],
    timeUp: NO_TIME_UP,
    result: null,
    ai: null,
  };
}

/**
 * A timer ran out (the client keeps the clocks): a player's 15:00, or the
 * 25:00 match timer. The match is decided at the end of the current turn.
 */
export function timeRanOut(loop: Loop, who: PlayerId | 'match'): Loop {
  const t = loop.timeUp;
  if (who === 'match') return t.match ? loop : { ...loop, timeUp: { ...t, match: true } };
  if (t.players.includes(who)) return loop;
  return { ...loop, timeUp: { ...t, players: [...t.players, who] } };
}

/** The deploying player confirms where their units stand. */
export function confirmDeployment(loop: Loop, slots: Slots): Loop {
  if (loop.phase.kind !== 'deploy') return loop;
  const player = loop.phase.player;
  const match = applyDeployment(loop.match, player, slots);
  const toDeploy = loop.toDeploy.filter((p) => p !== player);
  if (loop.ai !== null) return { ...loop, match, toDeploy, phase: { kind: 'planning', player } };
  const next: PlayerId = toDeploy[0] ?? 'A';
  return { ...loop, match, toDeploy, phase: { kind: 'handover', to: next } };
}

/** The planning player confirms their orders. */
export function confirmOrders(loop: Loop, orders: readonly Order[]): Loop {
  if (loop.phase.kind !== 'planning') return loop;
  if (loop.ai !== null) return againstAi(loop, loop.ai, orders);
  if (loop.phase.player === 'A') {
    return { ...loop, phase: { kind: 'handover', to: 'B' }, ordersA: orders };
  }
  const { state, events } = resolveTurn(loop.match, loop.ordersA ?? [], orders);
  // Win conditions are checked at the end of every turn (GDD).
  const result = matchResult(state, loop.timeUp);
  const base = { ...loop, match: state, ordersA: null, toDeploy: [], result };
  // Once the match is over nothing is hidden any more: both players watch the
  // last turn together, with fog lifted, and then see the end screen.
  if (fogOn(loop.match) && result === null) {
    return {
      ...base,
      phase: { kind: 'handover', to: 'A' },
      lastTurn: { from: loop.match, events, toWatch: ['A', 'B'] },
    };
  }
  return {
    ...base,
    phase: { kind: 'playback', from: loop.match, events, viewer: null },
    lastTurn: null,
  };
}

/**
 * The person confirmed: the AI gives its orders from its own view of the same
 * state, the turn resolves, and the person watches it from their own view (or,
 * once the match is over, with fog lifted).
 */
function againstAi(loop: Loop, ai: PlayerId, orders: readonly Order[]): Loop {
  const human = humanOf(ai);
  const theirs = aiOrders(loop.match, ai);
  const [ordersA, ordersB] = human === 'A' ? [orders, theirs] : [theirs, orders];
  const { state, events } = resolveTurn(loop.match, ordersA, ordersB);
  const result = matchResult(state, loop.timeUp);
  const viewer = fogOn(loop.match) && result === null ? human : null;
  return {
    ...loop,
    match: state,
    ordersA: null,
    toDeploy: [],
    result,
    lastTurn: null,
    phase: { kind: 'playback', from: loop.match, events, viewer },
  };
}

/** The player the device was handed to taps to continue. */
export function handOverDone(loop: Loop): Loop {
  if (loop.phase.kind !== 'handover') return loop;
  const to = loop.phase.to;
  if (loop.toDeploy.includes(to)) return { ...loop, phase: { kind: 'deploy', player: to } };
  const last = loop.lastTurn;
  if (last !== null && last.toWatch.includes(to)) {
    return {
      ...loop,
      phase: { kind: 'playback', from: last.from, events: last.events, viewer: to },
      lastTurn: { ...last, toWatch: last.toWatch.filter((p) => p !== to) },
    };
  }
  return { ...loop, phase: { kind: 'planning', player: to } };
}

/**
 * The playback has finished. A shared replay hands the device back to Blue;
 * a player's own replay goes straight on to their planning. After the last
 * turn of the match, the end screen shows.
 */
export function playbackDone(loop: Loop): Loop {
  if (loop.phase.kind !== 'playback') return loop;
  if (loop.result !== null) return { ...loop, phase: { kind: 'ended', result: loop.result } };
  const viewer = loop.phase.viewer;
  if (viewer !== null) return { ...loop, phase: { kind: 'planning', player: viewer } };
  if (loop.ai !== null) return { ...loop, phase: { kind: 'planning', player: humanOf(loop.ai) } };
  return { ...loop, phase: { kind: 'handover', to: 'A' } };
}
