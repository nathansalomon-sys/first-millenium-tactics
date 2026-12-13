/**
 * What the end-of-match screen says, kept apart from Phaser so it can be tested.
 */
import { rules } from '../data';
import { PLAYERS, type PlayerId } from '../engine/map';
import type { MatchState } from '../engine/unit';
import { type MatchResult, strength } from '../engine/victory';
import { OWNER_STYLE } from './tokens';

export interface SideSummary {
  readonly player: PlayerId;
  readonly name: string;
  /** "HP 62% · Endurance 40%" */
  readonly strength: string;
  /** "3 steady · 1 routing · 2 lost" */
  readonly units: string;
}

export interface EndSummary {
  /** "Blue wins", "Red wins" or "Draw". */
  readonly headline: string;
  readonly winner: PlayerId | null;
  /** One sentence on why the match ended. */
  readonly reason: string;
  readonly sides: readonly SideSummary[];
  /** "12 turns played" */
  readonly turns: string;
}

const pct = (fraction: number): string => `${Math.round(fraction * 100)}%`;

export function endSummary(result: MatchResult, match: MatchState): EndSummary {
  const name = (p: PlayerId) => OWNER_STYLE[p].label;
  const w = result.winner;
  const loser: PlayerId | null = w === null ? null : w === 'A' ? 'B' : 'A';
  const s = { A: strength(match, 'A'), B: strength(match, 'B') };
  let reason: string;
  if (result.reason === 'decisive') {
    reason =
      loser === null
        ? 'Both armies were destroyed or fled in the same turn.'
        : `Every ${name(loser)} unit is destroyed or has fled the field.`;
  } else if (result.reason === 'playerTimer') {
    reason =
      loser === null
        ? "Both players' clocks ran out."
        : `${name(loser)}'s ${rules.timers.playerSeconds / 60}-minute clock ran out.`;
  } else if (result.reason === 'matchTimer') {
    reason = `Time's up: ${name(w!)} kept more of their army (HP ${pct(s[w!].hp)} to ${pct(s[loser!].hp)}).`;
  } else if (w === null) {
    reason = "Time's up: both armies are level in HP and endurance.";
  } else {
    reason = `Time's up: HP is level, and ${name(w)}'s troops are fresher (endurance ${pct(s[w].endurance)} to ${pct(s[loser!].endurance)}).`;
  }
  const sides = PLAYERS.map((p): SideSummary => {
    const own = match.units.filter((u) => u.owner === p);
    const count = (...statuses: string[]) => own.filter((u) => statuses.includes(u.status)).length;
    return {
      player: p,
      name: name(p),
      strength: `HP ${pct(s[p].hp)} · Endurance ${pct(s[p].endurance)}`,
      units: `${count('steady')} steady · ${count('routing')} routing · ${count('destroyed', 'fled')} lost`,
    };
  });
  return {
    headline: w === null ? 'Draw' : `${name(w)} wins`,
    winner: w,
    reason,
    sides,
    // The state is already set up for the next turn, so the last one played is one less.
    turns: turnsPlayed(Math.max(1, match.turn - 1)),
  };
}

const turnsPlayed = (n: number): string => `${n} ${n === 1 ? 'turn' : 'turns'} played`;
