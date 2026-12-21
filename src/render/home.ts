/**
 * What the home screen shows and what Start does (issue #6), kept apart from
 * Phaser so it can be tested.
 */
import { version } from '../../package.json';
import { createMatch } from '../engine/unit';
import type { Army } from '../engine/army';
import type { GameMap, PlayerId } from '../engine/map';
import { type Loop, newLoop } from './hotseat';

export const TITLE = 'First-Millennium Tactics';
export const COPYRIGHT = '© 2026 Nathan Salomon';
/** Read from package.json when the game is built. */
export const VERSION = `v${version}`;

/**
 * A brand-new hot-seat match on `map`: fresh units, turn 1, Blue plans first.
 * Each player brings the army from the prep screen, or the map's default army.
 * With `deploy`, each player first places their units by hand. With `ai`, the
 * AI plays that side (issue #51).
 */
export function freshMatch(
  map: GameMap,
  seed: number,
  fog: boolean,
  armies: Partial<Record<PlayerId, Army>> = {},
  deploy = false,
  ai: PlayerId | null = null,
): Loop {
  return newLoop(createMatch(map, seed, { fog, armies }), deploy, ai);
}
