/**
 * Maps: the JSON file format, the loader that checks it, and lookups by hex.
 *
 * A map file stores the board in odd-r offset coordinates as rows of
 * characters, one character per hex, so a map can be read and edited by eye.
 * The loader converts it into a `GameMap`, which is plain data (it survives a
 * round trip through JSON) and is looked up in axial coordinates.
 *
 * The format is described in docs/ARCHITECTURE.md → Map files.
 */
import {
  UNIT_SIZES,
  UNIT_TYPES,
  rules,
  terrain,
  unitCost,
  type TerrainType,
  type UnitSize,
  type UnitType,
} from '../data';
import { type Facing, isFacing } from './facing';
import { type Hex, axialToOffset, hexKey, neighbors, offsetToAxial } from './hex';
import { stepCost } from './movement';

export type PlayerId = 'A' | 'B';

/** The other side in a 1v1 match. */
export function opponent(player: PlayerId): PlayerId {
  return player === 'A' ? 'B' : 'A';
}
export const PLAYERS: readonly PlayerId[] = ['A', 'B'];

/** One unit of a map's default army, as written in the map file. */
export interface MapFileUnit {
  type: string;
  size: string;
  col: number;
  row: number;
  /** Hex corner the unit starts facing, 0–5 (see facing.ts). */
  facing: number;
}

/** The JSON shape of a map file. */
export interface MapFile {
  id: string;
  name: string;
  width: number;
  height: number;
  budget: number;
  /** One string per row; one character per hex, from each terrain's `mapChar`. */
  terrain: string[];
  /** One string per row; one digit (elevation level) per hex. */
  elevation: string[];
  /** One string per row; `A` or `B` marks a player's deployment hex, `.` neither. */
  zones: string[];
  defaultArmy: Record<PlayerId, MapFileUnit[]>;
}

export interface Cell {
  readonly terrain: TerrainType;
  readonly elevation: number;
  readonly zone: PlayerId | null;
}

export interface StartingUnit {
  readonly type: UnitType;
  readonly size: UnitSize;
  readonly position: Hex;
  readonly facing: Facing;
}

export interface GameMap {
  readonly id: string;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly budget: number;
  /** Row by row, `cells[row * width + col]`. */
  readonly cells: readonly Cell[];
  readonly defaultArmy: Readonly<Record<PlayerId, readonly StartingUnit[]>>;
}

export class MapError extends Error {
  constructor(mapId: string, message: string) {
    super(`Map "${mapId}": ${message}`);
    this.name = 'MapError';
  }
}

const TERRAIN_BY_CHAR = new Map<string, TerrainType>(
  (Object.keys(terrain) as TerrainType[]).map((t) => [terrain[t].mapChar, t]),
);

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

export function isOnMap(map: GameMap, h: Hex): boolean {
  const { col, row } = axialToOffset(h);
  return col >= 0 && col < map.width && row >= 0 && row < map.height;
}

/** The cell at a hex, or null if the hex is off the map. */
export function cellAt(map: GameMap, h: Hex): Cell | null {
  if (!isOnMap(map, h)) return null;
  const { col, row } = axialToOffset(h);
  return map.cells[row * map.width + col] ?? null;
}

export function isPassable(map: GameMap, h: Hex): boolean {
  const cell = cellAt(map, h);
  return cell !== null && terrain[cell.terrain].passable;
}

/** Every hex on the map, row by row. */
export function allHexes(map: GameMap): Hex[] {
  const hexes: Hex[] = [];
  for (let row = 0; row < map.height; row++) {
    for (let col = 0; col < map.width; col++) hexes.push(offsetToAxial({ col, row }));
  }
  return hexes;
}

/** Every hex in a player's deployment zone, row by row. */
export function deploymentZone(map: GameMap, player: PlayerId): Hex[] {
  return allHexes(map).filter((h) => cellAt(map, h)?.zone === player);
}

// ---------------------------------------------------------------------------
// Loader
// ---------------------------------------------------------------------------

/**
 * Checks a parsed map file and turns it into a `GameMap`.
 * Throws a `MapError` that says what is wrong if the map breaks a rule.
 */
export function loadMap(file: MapFile): GameMap {
  const id = typeof file?.id === 'string' && file.id !== '' ? file.id : '(no id)';
  const fail = (message: string): never => {
    throw new MapError(id, message);
  };

  if (typeof file.name !== 'string' || file.name === '') fail('missing name');
  if (!isPositiveInt(file.width) || !isPositiveInt(file.height)) {
    fail('width and height must be whole numbers above 0');
  }
  if (!isPositiveInt(file.budget)) fail('budget must be a whole number above 0');
  const { width, height } = file;

  checkGrid(file.terrain, 'terrain', width, height, fail);
  checkGrid(file.elevation, 'elevation', width, height, fail);
  checkGrid(file.zones, 'zones', width, height, fail);

  const levels = rules.board.elevationLevels;
  const cells: Cell[] = [];
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const where = `at col ${col}, row ${row}`;
      const tChar = file.terrain[row]![col]!;
      const t = TERRAIN_BY_CHAR.get(tChar);
      if (t === undefined) fail(`unknown terrain "${tChar}" ${where}`);

      const eChar = file.elevation[row]![col]!;
      const elevation = Number(eChar);
      if (!/^\d$/.test(eChar) || !levels.includes(elevation)) {
        fail(`elevation "${eChar}" ${where} is outside ${levels[0]}–${levels[levels.length - 1]}`);
      }

      const zChar = file.zones[row]![col]!;
      if (zChar !== 'A' && zChar !== 'B' && zChar !== '.') {
        fail(`unknown zone "${zChar}" ${where} (use A, B or .)`);
      }
      const zone = zChar === '.' ? null : (zChar as PlayerId);
      if (zone !== null && !terrain[t!].passable) {
        fail(`deployment zone ${zone} includes impassable ${t} ${where}`);
      }
      cells.push({ terrain: t!, elevation, zone });
    }
  }

  const partial = { id, name: file.name, width, height, budget: file.budget, cells };
  const map: GameMap = { ...partial, defaultArmy: { A: [], B: [] } };

  for (const player of PLAYERS) {
    if (deploymentZone(map, player).length === 0) {
      fail(`player ${player} has no deployment zone`);
    }
  }

  if (!zonesConnected(map)) {
    fail('the deployment zones are not connected: impassable terrain cuts the map in two');
  }

  const defaultArmy = {
    A: loadArmy(map, file.defaultArmy?.A, 'A', fail),
    B: loadArmy(map, file.defaultArmy?.B, 'B', fail),
  };
  const occupied = new Set<string>();
  for (const player of PLAYERS) {
    for (const unit of defaultArmy[player]) {
      const key = hexKey(unit.position);
      if (occupied.has(key)) {
        const { col, row } = axialToOffset(unit.position);
        fail(`two starting units on col ${col}, row ${row}`);
      }
      occupied.add(key);
    }
  }

  return { ...partial, defaultArmy };
}

function loadArmy(
  map: GameMap,
  entries: MapFileUnit[] | undefined,
  player: PlayerId,
  fail: (message: string) => never,
): StartingUnit[] {
  if (!Array.isArray(entries) || entries.length === 0) {
    fail(`player ${player} has no default army`);
  }
  const list = entries!;
  if (list.length > rules.army.maxUnits) {
    fail(
      `player ${player}'s default army has ${list.length} units, over the ${rules.army.maxUnits}-unit limit`,
    );
  }

  let cost = 0;
  const units = list.map((entry, i) => {
    const label = `player ${player}'s unit ${i + 1}`;
    if (!isUnitType(entry.type)) fail(`${label} has unknown type "${entry.type}"`);
    if (!isUnitSize(entry.size)) fail(`${label} has unknown size "${entry.size}"`);
    const type = entry.type as UnitType;
    const size = entry.size as UnitSize;
    const position = offsetToAxial({ col: entry.col, row: entry.row });
    const where = `col ${entry.col}, row ${entry.row}`;
    const cell = cellAt(map, position);
    if (!Number.isInteger(entry.col) || !Number.isInteger(entry.row) || cell === null) {
      fail(`${label} at ${where} is off the map`);
    }
    if (!terrain[cell!.terrain].passable)
      fail(`${label} is on impassable ${cell!.terrain} at ${where}`);
    if (cell!.zone !== player) fail(`${label} at ${where} is outside its deployment zone`);
    if (!isFacing(entry.facing)) fail(`${label} has facing "${entry.facing}"; use a corner 0–5`);
    cost += unitCost(type, size);
    return { type, size, position, facing: entry.facing as Facing };
  });

  if (cost > map.budget) {
    fail(
      `player ${player}'s default army costs ${cost} points, over the ${map.budget}-point budget`,
    );
  }
  return units;
}

/**
 * True if some route joins deployment zone A to deployment zone B, stepping
 * only where at least one unit type could step (the same step rule as
 * movement, so impassable terrain and too-steep level changes both block it).
 */
function zonesConnected(map: GameMap): boolean {
  const start = deploymentZone(map, 'A');
  const seen = new Set(start.map(hexKey));
  const queue = [...start];
  while (queue.length > 0) {
    const h = queue.shift()!;
    if (cellAt(map, h)?.zone === 'B') return true;
    for (const n of neighbors(h)) {
      const key = hexKey(n);
      if (!seen.has(key) && UNIT_TYPES.some((t) => stepCost(map, h, n, t) !== null)) {
        seen.add(key);
        queue.push(n);
      }
    }
  }
  return false;
}

function checkGrid(
  grid: unknown,
  field: string,
  width: number,
  height: number,
  fail: (message: string) => never,
): void {
  if (!Array.isArray(grid) || grid.length !== height) {
    fail(`${field} must have ${height} rows (the map height)`);
  }
  (grid as unknown[]).forEach((line, row) => {
    if (typeof line !== 'string' || line.length !== width) {
      fail(`${field} row ${row} must have ${width} hexes (the map width)`);
    }
  });
}

function isPositiveInt(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n > 0;
}

function isUnitType(s: string): boolean {
  return (UNIT_TYPES as string[]).includes(s);
}

function isUnitSize(s: string): boolean {
  return (UNIT_SIZES as string[]).includes(s);
}
