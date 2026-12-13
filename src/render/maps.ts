/** The maps a match can be played on, in the order map selection lists them. */
import riverCrossing from '../data/maps/river-crossing.json';
import { type GameMap, type MapFile, loadMap } from '../engine/map';

export const MAPS: readonly GameMap[] = [loadMap(riverCrossing as MapFile)];

export function mapById(id: string): GameMap {
  const map = MAPS.find((m) => m.id === id);
  if (map === undefined) throw new Error(`No map "${id}"`);
  return map;
}
