import { describe, expect, it } from 'vitest';
import riverCrossing from '../data/maps/river-crossing.json';
import { type MapFile, loadMap } from '../engine/map';
import { isOnBoard } from '../engine/unit';
import { version } from '../../package.json';
import { COPYRIGHT, TITLE, VERSION, freshMatch } from './home';

describe('home screen (issue #6)', () => {
  it('shows the title, the copyright line and the version from package.json', () => {
    expect(TITLE).toBe('First-Millennium Tactics');
    expect(COPYRIGHT).toBe('© 2026 Nathan Salomon');
    expect(VERSION).toBe(`v${version}`);
  });

  it('Start gives a valid fresh match: turn 1, every unit steady and on the board, Blue plans', () => {
    const map = loadMap(riverCrossing as MapFile);
    const loop = freshMatch(map, 12345, true);
    expect(loop.match.turn).toBe(1);
    expect(loop.match.fog).toBe(true);
    expect(loop.match.units.length).toBeGreaterThan(0);
    expect(loop.match.units.every((u) => u.status === 'steady' && isOnBoard(u))).toBe(true);
    expect(new Set(loop.match.units.map((u) => u.owner))).toEqual(new Set(['A', 'B']));
    expect(loop.phase).toEqual({ kind: 'planning', player: 'A' });
    expect(loop.ordersA).toBeNull();
    expect(loop.lastTurn).toBeNull();
  });

  it('each Start uses its own seed, and the same seed gives the same match', () => {
    const map = loadMap(riverCrossing as MapFile);
    expect(freshMatch(map, 1, true)).toEqual(freshMatch(map, 1, true));
    expect(freshMatch(map, 1, true).match.rng).not.toEqual(freshMatch(map, 2, true).match.rng);
  });
});
