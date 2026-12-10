/**
 * Pass-and-play on one device (backlog B-14): who is holding the phone and
 * what they may see. Pure functions, so the loop can be tested without Phaser.
 *
 * Each turn: Blue plans and confirms → hand-over screen → Red plans and
 * confirms → the turn resolves and plays back → hand-over screen → Blue plans
 * the next turn. A player's orders are never shown to the other player; they
 * are kept here until both have confirmed.
 */
import type { PlayerId } from '../engine/map';
import type { Order } from '../engine/orders';
import { type TurnEvent, resolveTurn } from '../engine/resolve';
import type { MatchState } from '../engine/unit';

export type Phase =
  | { readonly kind: 'planning'; readonly player: PlayerId }
  /** The board is covered until the named player says they hold the device. */
  | { readonly kind: 'handover'; readonly to: PlayerId }
  /** The turn has resolved; the board animates from `from` to the loop's match. */
  | {
      readonly kind: 'playback';
      readonly from: MatchState;
      readonly events: readonly TurnEvent[];
    };

export interface Loop {
  readonly match: MatchState;
  readonly phase: Phase;
  /** Blue's confirmed orders, held back until Red has confirmed too. */
  readonly ordersA: readonly Order[] | null;
}

export function newLoop(match: MatchState): Loop {
  return { match, phase: { kind: 'planning', player: 'A' }, ordersA: null };
}

/** The planning player confirms their orders. */
export function confirmOrders(loop: Loop, orders: readonly Order[]): Loop {
  if (loop.phase.kind !== 'planning') return loop;
  if (loop.phase.player === 'A') {
    return { ...loop, phase: { kind: 'handover', to: 'B' }, ordersA: orders };
  }
  const { state, events } = resolveTurn(loop.match, loop.ordersA ?? [], orders);
  return {
    match: state,
    phase: { kind: 'playback', from: loop.match, events },
    ordersA: null,
  };
}

/** The player the device was handed to taps to continue. */
export function handOverDone(loop: Loop): Loop {
  if (loop.phase.kind !== 'handover') return loop;
  return { ...loop, phase: { kind: 'planning', player: loop.phase.to } };
}

/** The turn's playback has finished: hand the device back to Blue. */
export function playbackDone(loop: Loop): Loop {
  if (loop.phase.kind !== 'playback') return loop;
  return { ...loop, phase: { kind: 'handover', to: 'A' } };
}
