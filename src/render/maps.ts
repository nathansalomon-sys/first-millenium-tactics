/**
 * The maps a match can be played on: every map file in src/data/maps, loaded
 * and checked once. Adding a map is adding a file there; no code changes.
 * Map selection lists them in file-name order.
 */
import { type GameMap, type MapFile, loadMap } from '../engine/map';

const files = import.meta.glob<MapFile>('../data/maps/*.json', { eager: true, import: 'default' });

export const MAPS: readonly GameMap[] = Object.keys(files)
  .sort()
  .map((path) => loadMap(files[path]!));

export function mapById(id: string): GameMap {
  const map = MAPS.find((m) => m.id === id);
  if (map === undefined) throw new Error(`No map "${id}"`);
  return map;
}
