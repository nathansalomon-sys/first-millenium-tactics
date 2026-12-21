/**
 * AI-vs-AI matches in bulk, for balance checks (GDD → Opponent; docs/AI.md).
 * `npm run ai:batch` prints the report; tests use the same functions.
 *
 * There are no clocks here. A match that is still going after `maxTurns`
 * turns is decided as if the 25:00 match timer had run out (by HP%, then
 * endurance %).
 */
import { GENERAL_IDS, type GeneralId } from '../data';
import { type GameMap, type MapFile, type PlayerId, loadMap } from '../engine/map';
import { resolveTurn } from '../engine/resolve';
import { createRng, nextInt } from '../engine/rng';
import { type MatchState, createMatch } from '../engine/unit';
import { type MatchResult, matchResult, strength } from '../engine/victory';
import { aiOrders } from './plan';

export interface AiMatch {
  readonly map: string;
  readonly seed: number;
  readonly generals: Readonly<Record<PlayerId, GeneralId>>;
  readonly result: MatchResult;
  /** Turns played. */
  readonly turns: number;
  /** The first turn on which a unit routed, or null if none did. */
  readonly firstRout: number | null;
  /** HP% left at the end, 0 to 1. */
  readonly hp: Readonly<Record<PlayerId, number>>;
  /** The last state, for tests. */
  readonly final: MatchState;
}

export interface MatchOptions {
  readonly fog?: boolean;
  readonly maxTurns?: number;
  /** Each side's general; by default both are drawn from the seed. */
  readonly generals?: Readonly<Record<PlayerId, GeneralId>>;
}

/** The generals for a seeded match: each side draws one of the starter generals. */
export function generalsFor(seed: number): Record<PlayerId, GeneralId> {
  const a = nextInt(createRng(seed * 7919 + 1), 0, GENERAL_IDS.length - 1);
  const b = nextInt(a.rng, 0, GENERAL_IDS.length - 1);
  return { A: GENERAL_IDS[a.value]!, B: GENERAL_IDS[b.value]! };
}

/** Plays one AI-vs-AI match to its end, from the map's default armies. */
export function playAiMatch(map: GameMap, seed: number, options: MatchOptions = {}): AiMatch {
  const fog = options.fog ?? true;
  const maxTurns = options.maxTurns ?? 40;
  const generals = options.generals ?? generalsFor(seed);
  let state = createMatch(map, seed, { fog, generals });
  let result: MatchResult | null = null;
  let firstRout: number | null = null;
  let turns = 0;
  while (result === null) {
    const { state: next, events } = resolveTurn(state, aiOrders(state, 'A'), aiOrders(state, 'B'));
    turns++;
    if (firstRout === null && events.some((e) => e.kind === 'routed')) firstRout = turns;
    state = next;
    result = matchResult(state, { players: [], match: turns >= maxTurns });
  }
  return {
    map: map.id,
    seed,
    generals,
    result,
    turns,
    firstRout,
    hp: { A: strength(state, 'A').hp, B: strength(state, 'B').hp },
    final: state,
  };
}

export interface BatchSummary {
  readonly games: number;
  readonly wins: Readonly<Record<PlayerId | 'draw', number>>;
  readonly reasons: Readonly<Record<string, number>>;
  readonly winsByGeneral: Readonly<Record<string, { played: number; won: number }>>;
  readonly turns: { readonly median: number; readonly min: number; readonly max: number };
  readonly firstRout: { readonly median: number | null; readonly never: number };
  readonly winnerHp: number;
  readonly loserHp: number;
}

export function summarize(matches: readonly AiMatch[]): BatchSummary {
  const wins = { A: 0, B: 0, draw: 0 };
  const reasons: Record<string, number> = {};
  const byGeneral: Record<string, { played: number; won: number }> = {};
  let winnerHp = 0;
  let loserHp = 0;
  let decided = 0;
  for (const m of matches) {
    const w = m.result.winner;
    wins[w ?? 'draw']++;
    reasons[m.result.reason] = (reasons[m.result.reason] ?? 0) + 1;
    // A match between two of the same general says nothing about that general.
    if (m.generals.A !== m.generals.B) {
      for (const p of ['A', 'B'] as const) {
        const g = (byGeneral[m.generals[p]] ??= { played: 0, won: 0 });
        g.played++;
        if (w === p) g.won++;
      }
    }
    if (w !== null) {
      decided++;
      winnerHp += m.hp[w];
      loserHp += m.hp[w === 'A' ? 'B' : 'A'];
    }
  }
  const turns = matches.map((m) => m.turns).sort((a, b) => a - b);
  const routs = matches
    .map((m) => m.firstRout)
    .filter((t): t is number => t !== null)
    .sort((a, b) => a - b);
  return {
    games: matches.length,
    wins,
    reasons,
    winsByGeneral: byGeneral,
    turns: { median: median(turns) ?? 0, min: turns[0] ?? 0, max: turns[turns.length - 1] ?? 0 },
    firstRout: { median: median(routs), never: matches.length - routs.length },
    winnerHp: decided === 0 ? 0 : winnerHp / decided,
    loserHp: decided === 0 ? 0 : loserHp / decided,
  };
}

function median(sorted: readonly number[]): number | null {
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const pct = (x: number): string => `${Math.round(x * 100)}%`;

/** A plain-text report of a batch on one map. */
export function formatSummary(map: string, s: BatchSummary): string {
  const generals =
    Object.entries(s.winsByGeneral)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([g, r]) => `${g} ${r.won}/${r.played} (${pct(r.won / r.played)})`)
      .join(', ') || 'no matches between different generals';
  const reasons = Object.entries(s.reasons)
    .map(([r, n]) => `${r} ${n}`)
    .join(', ');
  return [
    `Map ${map}: ${s.games} AI-vs-AI matches`,
    `  Wins: Blue ${s.wins.A} (${pct(s.wins.A / s.games)}), Red ${s.wins.B} (${pct(s.wins.B / s.games)}), draws ${s.wins.draw}`,
    `  How they ended: ${reasons}`,
    `  Turns: median ${s.turns.median}, range ${s.turns.min}–${s.turns.max}`,
    `  First rout: median turn ${s.firstRout.median ?? '–'}, no rout in ${s.firstRout.never} matches`,
    `  HP left: winner ${pct(s.winnerHp)}, loser ${pct(s.loserHp)}`,
    `  Wins by general (matches between different generals): ${generals}`,
  ].join('\n');
}

/**
 * A fairness board for the AI (designer review of PR 52): `file`'s size and
 * Blue army on open ground with no terrain, and Red's army Blue's turned
 * 180°. Neither side has an edge, so over many matches each should win about
 * half; a lopsided result points at a bias in the AI, not the rules.
 */
export function fairnessMap(file: MapFile): GameMap {
  const { width: w, height: h } = file;
  const red = file.defaultArmy.A.map((u) => ({
    ...u,
    col: w - 1 - u.col,
    row: h - 1 - u.row,
    facing: (u.facing + 3) % 6,
  }));
  return loadMap({
    ...file,
    id: `${file.id}-fair`,
    name: `${file.name} (open, mirrored armies)`,
    terrain: Array(h).fill('.'.repeat(w)),
    elevation: Array(h).fill('0'.repeat(w)),
    zones: file.zones,
    defaultArmy: { A: file.defaultArmy.A, B: red },
  });
}
