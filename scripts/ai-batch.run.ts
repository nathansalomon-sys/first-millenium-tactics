/**
 * Plays AI-vs-AI matches on every map and prints a balance report.
 *   npm run ai:batch                     20 matches per map
 *   AI_GAMES=100 AI_SEED=1 npm run ai:batch
 *   AI_FOG=off AI_MAX_TURNS=60 npm run ai:batch
 * It runs through Vitest so it can load the game's TypeScript and data files
 * with no extra tools.
 */
import { it } from 'vitest';
import { playAiMatch, formatSummary, summarize } from '../src/ai/batch';
import { MAPS } from '../src/render/maps';

const games = Number(process.env.AI_GAMES ?? 20);
const firstSeed = Number(process.env.AI_SEED ?? 1);
const fog = process.env.AI_FOG !== 'off';
const maxTurns = Number(process.env.AI_MAX_TURNS ?? 40);

it('plays AI-vs-AI matches', () => {
  for (const map of MAPS) {
    const matches = [];
    for (let i = 0; i < games; i++) {
      matches.push(playAiMatch(map, firstSeed + i, { fog, maxTurns }));
    }
    console.log(`\n${formatSummary(map.name, summarize(matches))}\n`);
    if (process.env.AI_VERBOSE) {
      for (const m of matches)
        console.log(
          `  seed ${m.seed}: ${m.result.winner ?? 'draw'} by ${m.result.reason} on turn ${m.turns} (first rout ${m.firstRout}), HP A ${Math.round(m.hp.A * 100)}% B ${Math.round(m.hp.B * 100)}%, ${m.generals.A} v ${m.generals.B}`,
        );
    }
  }
}, 600_000);
