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
import type { PlayerId } from '../engine/map';
import type { Order } from '../engine/orders';
import { type TurnEvent, resolveTurn } from '../engine/resolve';
import type { MatchState } from '../engine/unit';
import { fogOn } from '../engine/vision';

export type Phase =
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
}

export function newLoop(match: MatchState): Loop {
  return { match, phase: { kind: 'planning', player: 'A' }, ordersA: null, lastTurn: null };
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
    };
  }
  return {
    match: state,
    phase: { kind: 'playback', from: loop.match, events, viewer: null },
    ordersA: null,
    lastTurn: null,
  };
}

/** The player the device was handed to taps to continue. */
export function handOverDone(loop: Loop): Loop {
  if (loop.phase.kind !== 'handover') return loop;
  const to = loop.phase.to;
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
