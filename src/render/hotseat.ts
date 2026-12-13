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
 */
import { type Slots, applyDeployment } from '../engine/deploy';
import type { PlayerId } from '../engine/map';
import type { Order } from '../engine/orders';
import { type TurnEvent, resolveTurn } from '../engine/resolve';
import type { MatchState } from '../engine/unit';
import { fogOn } from '../engine/vision';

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
    };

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
}

/**
 * A new match. With `deploy`, the device goes to Blue, who places their
 * units and hands over; Red places theirs and hands back to Blue for turn 1; without it, turn 1 starts at once
 * from the starting layout.
 */
export function newLoop(match: MatchState, deploy = false): Loop {
  return {
    match,
    // Red built their army last, so the device goes back to Blue first.
    phase: deploy ? { kind: 'handover', to: 'A' } : { kind: 'planning', player: 'A' },
    ordersA: null,
    lastTurn: null,
    toDeploy: deploy ? ['A', 'B'] : [],
  };
}

/** The deploying player confirms where their units stand. */
export function confirmDeployment(loop: Loop, slots: Slots): Loop {
  if (loop.phase.kind !== 'deploy') return loop;
  const player = loop.phase.player;
  const match = applyDeployment(loop.match, player, slots);
  const toDeploy = loop.toDeploy.filter((p) => p !== player);
  const next: PlayerId = toDeploy[0] ?? 'A';
  return { ...loop, match, toDeploy, phase: { kind: 'handover', to: next } };
}

/** The planning player confirms their orders. */
export function confirmOrders(loop: Loop, orders: readonly Order[]): Loop {
  if (loop.phase.kind !== 'planning') return loop;
  if (loop.phase.player === 'A') {
    return { ...loop, phase: { kind: 'handover', to: 'B' }, ordersA: orders };
  }
  const { state, events } = resolveTurn(loop.match, loop.ordersA ?? [], orders);
  if (fogOn(loop.match)) {
    return {
      match: state,
      phase: { kind: 'handover', to: 'A' },
      ordersA: null,
      lastTurn: { from: loop.match, events, toWatch: ['A', 'B'] },
      toDeploy: [],
    };
  }
  return {
    match: state,
    phase: { kind: 'playback', from: loop.match, events, viewer: null },
    ordersA: null,
    lastTurn: null,
    toDeploy: [],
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
 * a player's own replay goes straight on to their planning.
 */
export function playbackDone(loop: Loop): Loop {
  if (loop.phase.kind !== 'playback') return loop;
  const viewer = loop.phase.viewer;
  if (viewer !== null) return { ...loop, phase: { kind: 'planning', player: viewer } };
  return { ...loop, phase: { kind: 'handover', to: 'A' } };
}
