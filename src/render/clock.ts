/**
 * The three match timers (GDD → Timers & win conditions), kept in the client:
 * the engine never sees a clock, only which timers ran out. Pure functions fed
 * the milliseconds since the last frame, so they can be tested without Phaser.
 *
 * - Turn, 1:30: counts down while a player gives orders; restarts each time a
 *   player starts planning (in pass-and-play each player gets their own 1:30).
 * - Player, 10:00 each: counts only while that player gives orders.
 * - Match, 25:00: counts the whole match, from deployment onward, hand-overs
 *   and replays included.
 *
 * Pause (Nathan, 2026-12-13) stops all three, and the game with them.
 */
import { rules } from '../data';
import type { PlayerId } from '../engine/map';
import type { Phase } from './hotseat';

export interface Clock {
  /** Timers off (?timers=off, for testing): nothing counts down or runs out. */
  readonly enabled: boolean;
  readonly paused: boolean;
  /** Milliseconds left on each timer. */
  readonly turn: number;
  readonly player: Readonly<Record<PlayerId, number>>;
  readonly match: number;
}

const SECOND = 1000;

export function newClock(enabled = true): Clock {
  const t = rules.timers;
  return {
    enabled,
    paused: false,
    turn: t.turnSeconds * SECOND,
    player: { A: t.playerSeconds * SECOND, B: t.playerSeconds * SECOND },
    match: t.matchSeconds * SECOND,
  };
}

/** A player starts giving orders: a fresh 1:30 on the turn timer. */
export function startTurnTimer(clock: Clock): Clock {
  return { ...clock, turn: rules.timers.turnSeconds * SECOND };
}

export function setPaused(clock: Clock, paused: boolean): Clock {
  return clock.paused === paused ? clock : { ...clock, paused };
}

/** What ran out during one tick. */
export interface Expired {
  /** The planning player's orders are due: the turn timer or their player timer hit 0. */
  readonly ordersDue: boolean;
  /** The planning player's own 10:00 hit 0 this tick. */
  readonly playerUp: PlayerId | null;
  /** The 25:00 match timer hit 0 this tick. */
  readonly matchUp: boolean;
}

const NOTHING: Expired = { ordersDue: false, playerUp: null, matchUp: false };

/** Counts `ms` off the timers that run in this phase. */
export function tick(clock: Clock, phase: Phase, ms: number): { clock: Clock; expired: Expired } {
  if (!clock.enabled || clock.paused || phase.kind === 'ended' || ms <= 0) {
    return { clock, expired: NOTHING };
  }
  const match = Math.max(0, clock.match - ms);
  const matchUp = clock.match > 0 && match === 0;
  if (phase.kind !== 'planning') {
    return { clock: { ...clock, match }, expired: { ...NOTHING, matchUp } };
  }
  const p = phase.player;
  const player = Math.max(0, clock.player[p] - ms);
  const turn = Math.max(0, clock.turn - ms);
  return {
    clock: { ...clock, match, turn, player: { ...clock.player, [p]: player } },
    expired: {
      ordersDue: turn === 0 || player === 0,
      playerUp: clock.player[p] > 0 && player === 0 ? p : null,
      matchUp,
    },
  };
}

/** "1:30", "0:07", "25:00": whole seconds, rounded up so 0:00 means time is up. */
export function formatTime(ms: number): string {
  const s = Math.ceil(Math.max(0, ms) / SECOND);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Below this many milliseconds a timer is shown as running low. */
export const LOW_TIME_MS = 15 * SECOND;
