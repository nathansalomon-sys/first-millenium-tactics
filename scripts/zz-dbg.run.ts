import { it } from 'vitest';
import { ai } from '../src/data';
import { playAiMatch } from '../src/ai/batch';
import { MAPS } from '../src/render/maps';
const base = { ...ai };
const configs: Record<string, object> = JSON.parse(process.env.CFG ?? '{"base":{}}');
it('sweep', () => {
  for (const [name, o] of Object.entries(configs)) {
    Object.assign(ai, base, o);
    const ms = [];
    for (let i = 1; i <= Number(process.env.N ?? 16); i++) ms.push(playAiMatch(MAPS[0]!, i));
    const t = ms.map((m) => m.turns).sort((a, b) => a - b);
    const a = ms.filter((m) => m.result.winner === 'A').length;
    console.log(
      `CFG ${name}: median ${t[Math.floor(t.length / 2)]}, mean ${(t.reduce((x, y) => x + y, 0) / t.length).toFixed(1)}, A wins ${a}/${ms.length}, timer ${ms.filter((m) => m.result.reason !== 'decisive').length}`,
    );
  }
}, 1200000);
