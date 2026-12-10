/**
 * Small helpers shared by engine tests: a straight test lane and Move orders
 * along it. Not used by the game itself.
 */
import type { Facing } from './facing';
import { type Hex, offsetToAxial } from './hex';
import { type MapFile, loadMap } from './map';
import type { Order } from './orders';
import type { MatchState, Unit } from './unit';

export const at = (col: number, row: number): Hex => offsetToAxial({ col, row });

/** Facing corners that make an east or west step cost no turning. */
export const EAST: Facing = 0;
export const WEST: Facing = 3;

/** An 11 x 3 board; row 1 is the test lane, given as one string. */
export function lane(row1 = '...........', elevation1 = '00000000000'): MatchState['map'] {
  return loadMap({
    id: 'lane',
    name: 'Lane',
    width: 11,
    height: 3,
    budget: 1000,
    terrain: ['...........', row1, '...........'],
    elevation: ['00000000000', elevation1, '00000000000'],
    zones: ['A.........B', 'A.........B', 'A.........B'],
    defaultArmy: {
      A: [{ type: 'infantry', size: 'medium', col: 0, row: 0, facing: EAST }],
      B: [{ type: 'infantry', size: 'medium', col: 10, row: 0, facing: WEST }],
    },
  } satisfies MapFile);
}

export function match(map: MatchState['map'], units: Unit[], seed = 7): MatchState {
  return { map, units, turn: 1, rng: seed };
}

/** A Move order along the row from `u` to column `toCol` (straight east or west). */
export function moveAlong(u: Unit, toCol: number): Order {
  const { r } = u.position;
  const path: Hex[] = [u.position];
  const fromCol = u.position.q + (r - (r & 1)) / 2;
  const dir = toCol > fromCol ? 1 : -1;
  for (let c = fromCol + dir; dir > 0 ? c <= toCol : c >= toCol; c += dir) path.push(at(c, r));
  return { kind: 'move', unitId: u.id, path };
}

export const unitById = (s: MatchState, id: string): Unit => s.units.find((u) => u.id === id)!;
