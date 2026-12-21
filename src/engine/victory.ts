/**
 * Win conditions (GDD → Timers & win conditions), checked at the end of every
 * turn. The timers themselves run in the client; the engine is only told
 * which have run out, so it stays free of clocks.
 */
import { generalBuffs, sizes, units } from '../data';
import { PLAYERS, type PlayerId } from './map';
import type { MatchState, Unit } from './unit';

export type WinReason =
  /** Every enemy unit is destroyed or has left the map (Nathan, 2026-12-13). */
  | 'decisive'
  /** The loser's 15:00 player timer ran out. */
  | 'playerTimer'
  /** At 25:00, the higher remaining HP% wins. */
  | 'matchTimer'
  /** At 25:00 with HP% equal, the higher remaining endurance % wins. */
  | 'tiebreaker';

export interface MatchResult {
  /** Null for a draw. */
  readonly winner: PlayerId | null;
  /** Why the match ended; for a draw, the condition that ended it. */
  readonly reason: WinReason;
}

/** Which timers had run out by the end of the turn. */
export interface TimeUp {
  /** Players whose player timer reached 0. */
  readonly players: readonly PlayerId[];
  /** The match timer reached 0. */
  readonly match: boolean;
}

export const NO_TIME_UP: TimeUp = { players: [], match: false };

/** A player's remaining strength, each as a fraction of what the army started with. */
export interface Strength {
  /** Current HP over starting HP; destroyed and fled units count as 0. */
  readonly hp: number;
  /** Current endurance over starting endurance, counted the same way. */
  readonly endurance: number;
}

function startingEndurance(u: Unit): number {
  return generalBuffs(u.general).startingEndurance[u.type] ?? units[u.type].endurance;
}

function gone(u: Unit): boolean {
  return u.status === 'destroyed' || u.status === 'fled';
}

export function strength(state: MatchState, player: PlayerId): Strength {
  let hp = 0;
  let hpStart = 0;
  let end = 0;
  let endStart = 0;
  for (const u of state.units) {
    if (u.owner !== player) continue;
    hpStart += sizes[u.size].hp;
    endStart += startingEndurance(u);
    if (gone(u)) continue;
    hp += u.hp;
    end += u.endurance;
  }
  return {
    hp: hpStart === 0 ? 0 : hp / hpStart,
    endurance: endStart === 0 ? 0 : end / endStart,
  };
}

/**
 * True when none of the player's units is left on the field: every one is
 * destroyed or has fled. Routing units still count as on the field, so the
 * match goes on while they can rally or be caught (Nathan, 2026-12-13).
 */
export function eliminated(state: MatchState, player: PlayerId): boolean {
  return state.units.filter((u) => u.owner === player).every(gone);
}

/** Equal up to floating-point noise. */
const EPSILON = 1e-9;

/** The higher of two scores wins, or null when they are equal. */
function higher(a: number, b: number): PlayerId | null {
  if (Math.abs(a - b) < EPSILON) return null;
  return a > b ? 'A' : 'B';
}

/**
 * The match result at the end of a turn, or null if the match goes on.
 * Conditions are checked in the GDD's order: decisive victory, player timer,
 * match timer by HP%, then endurance %. If both armies are destroyed or flee
 * in the same turn, the match is a draw (Nathan, 2026-12-13); so is both
 * player timers running out (engineering reading).
 */
export function matchResult(state: MatchState, timeUp: TimeUp = NO_TIME_UP): MatchResult | null {
  const out = PLAYERS.filter((p) => eliminated(state, p));
  if (out.length === 2) return { winner: null, reason: 'decisive' };
  if (out.length === 1) return { winner: out[0] === 'A' ? 'B' : 'A', reason: 'decisive' };
  const outOfTime = PLAYERS.filter((p) => timeUp.players.includes(p));
  if (outOfTime.length === 2) return { winner: null, reason: 'playerTimer' };
  if (outOfTime.length === 1) {
    return { winner: outOfTime[0] === 'A' ? 'B' : 'A', reason: 'playerTimer' };
  }
  if (!timeUp.match) return null;
  const a = strength(state, 'A');
  const b = strength(state, 'B');
  const byHp = higher(a.hp, b.hp);
  if (byHp !== null) return { winner: byHp, reason: 'matchTimer' };
  return { winner: higher(a.endurance, b.endurance), reason: 'tiebreaker' };
}
