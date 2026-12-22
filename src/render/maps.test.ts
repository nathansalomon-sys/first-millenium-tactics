import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAPS } from './maps';

describe('map registry (issue #56)', () => {
  it('lists every map file in src/data/maps, with no code change per map', () => {
    const files = readdirSync(new URL('../data/maps', import.meta.url)).filter((f) =>
      f.endsWith('.json'),
    );
    expect(MAPS).toHaveLength(files.length);
    expect(new Set(MAPS.map((m) => m.id)).size).toBe(MAPS.length);
  });
});
