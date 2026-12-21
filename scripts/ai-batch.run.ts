/**
 * Plays AI-vs-AI matches on every map and prints a balance report.
 *   npm run ai:batch                     20 matches per map
 *   AI_GAMES=100 AI_SEED=1 npm run ai:batch
 *   AI_FOG=off AI_MAX_TURNS=60 npm run ai:batch
 *   AI_FAIRNESS=1 npm run ai:batch        also plays the open, mirrored fairness board
 * It runs through Vitest so it can load the game's TypeScript and data files
 * with no extra tools.
 */
import { it } from 'vitest';
import { fairnessMap, playAiMatch, formatSummary, summarize } from '../src/ai/batch';
import type { MapFile } from '../src/engine/map';
import riverCrossing from '../src/data/maps/river-crossing.json';
import { MAPS } from '../src/render/maps';

const games = Number(process.env.AI_GAMES ?? 20);
const firstSeed = Number(process.env.AI_SEED ?? 1);
const fog = process.env.AI_FOG !== 'off';
const maxTurns = Number(process.env.AI_MAX_TURNS ?? 40);

it('plays AI-vs-AI matches', () => {
  const maps = process.env.AI_FAIRNESS ? [...MAPS, fairnessMap(riverCrossing as MapFile)] : MAPS;
  for (const map of maps) {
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
