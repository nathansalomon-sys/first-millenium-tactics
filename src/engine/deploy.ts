/**
 * Placing an army in its deployment zone (GDD → Match flow, 3). Until players
 * place units by hand (issue #8), every army is auto-deployed here.
 *
 * The map's default army keeps the map's own starting layout. Any other army
 * fills the zone deterministically (issue #8 proposal): infantry in the front
 * rank, from the centre out; cavalry next to them on the wings; archers in the
 * rank behind, from the centre out. Every unit faces the way the map's default
 * army faces, which points at the enemy's edge.
 */
import type { Army } from './army';
import { arcOf } from './facing';
import { type Hex, axialToOffset, hexDistance } from './hex';
import { type GameMap, type PlayerId, type StartingUnit, deploymentZone, isPassable } from './map';

/** Where each unit of `army` starts, in the army's order. Throws if the zone is too small. */
export function autoDeploy(map: GameMap, player: PlayerId, army: Army): StartingUnit[] {
  const preset = map.defaultArmy[player];
  if (sameUnits(army, preset)) return [...preset];

  const zone = deploymentZone(map, player).filter((h) => isPassable(map, h));
  if (army.units.length > zone.length)
    throw new Error(`${army.units.length} units do not fit in a zone of ${zone.length} hexes`);
  const enemy = deploymentZone(map, player === 'A' ? 'B' : 'A');
  const front = (h: Hex) => Math.min(...enemy.map((e) => hexDistance(h, e)));
  const centre = (map.width - 1) / 2;
  const fromCentre = (h: Hex) => Math.abs(axialToOffset(h).col - centre);
  const slots = [...zone].sort(
    (a, b) =>
      front(a) - front(b) ||
      fromCentre(a) - fromCentre(b) ||
      axialToOffset(a).col - axialToOffset(b).col,
  );
  const facing = preset[0]?.facing ?? facingToward(zone, enemy);

  const placed: (StartingUnit | null)[] = army.units.map(() => null);
  const free = [...slots];
  const frontRank = front(slots[0]!);
  // Infantry, then cavalry beside it: each takes the front-most, most central
  // free hex. Archers then take the most central free hex behind the front rank.
  for (const type of ['infantry', 'cavalry', 'archers'] as const) {
    army.units.forEach((u, i) => {
      if (u.type !== type) return;
      const behind = type === 'archers' ? free.findIndex((h) => front(h) > frontRank) : -1;
      const [position] = free.splice(Math.max(0, behind), 1);
      placed[i] = { type: u.type, size: u.size, position: position!, facing };
    });
  }
  return placed as StartingUnit[];
}

function sameUnits(army: Army, preset: readonly StartingUnit[]): boolean {
  return (
    preset.length > 0 &&
    army.units.length === preset.length &&
    army.units.every((u, i) => u.type === preset[i]!.type && u.size === preset[i]!.size)
  );
}

/** For a map with no default army: the facing whose front arc covers the enemy zone's middle. */
function facingToward(zone: readonly Hex[], enemy: readonly Hex[]): StartingUnit['facing'] {
  const mid = (hexes: readonly Hex[]) => hexes[Math.floor(hexes.length / 2)]!;
  for (const f of [0, 1, 2, 3, 4, 5] as const) {
    if (arcOf(mid(zone), f, mid(enemy)) === 'front') return f;
  }
  return 0;
}
