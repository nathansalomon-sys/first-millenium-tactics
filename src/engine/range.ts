/**
 * Where a unit can move this turn, and whether a given path is a legal move.
 * GDD → Board & terrain (move costs), Units → Turning, Turn structure → Move,
 * Morale, engagement → Engagement.
 *
 * Rules applied:
 * - MP per turn from the unit's type and size; engaged units have
 *   `rules.engagement.engagedMp` and no free turning step.
 * - Terrain and uphill costs from movement.ts.
 * - A unit cannot enter or pass through an enemy's hex. It may plan a route
 *   through or into a friendly unit's hex, because that unit may move away
 *   during the turn; resolution stops it if the hex is still occupied.
 * - Entering a hex next to an enemy ends the move.
 * - The unit turns to face each step it takes (the corner nearer its old
 *   facing); each facing step costs MP as in facing.ts, the first one each
 *   turn free.
 */
import { rules } from '../data';
import { type Facing, arcOf, facingAfterStep, turnCost, turnSteps } from './facing';
import { type Hex, directionTo, hexEquals, hexKey, neighbors } from './hex';
import { stepCost } from './movement';
import { type MatchState, type Unit, mpOf, unitAt } from './unit';

/** Steady enemies of `unit` standing next to hex `h`: the ones that engage it. */
export function adjacentEnemies(state: MatchState, unit: Unit, h: Hex): Unit[] {
  return enemiesAround(state, unit, h).filter((u) => u.status === 'steady');
}

/**
 * Every enemy of `unit` next to hex `h`, routing ones included. Moving next to
 * any enemy ends a move, and routing enemies can be struck in melee, but only
 * steady enemies engage (GDD → Engagement).
 */
export function enemiesAround(state: MatchState, unit: Unit, h: Hex): Unit[] {
  return neighbors(h)
    .map((n) => unitAt(state, n))
    .filter((u): u is Unit => u !== undefined && u.owner !== unit.owner);
}

/**
 * Engaged: next to an enemy, and either unit has the other in its front arc.
 * (Units that fought in melee this turn also count as engaged; that part
 * arrives with combat.)
 */
export function isEngaged(state: MatchState, unit: Unit): boolean {
  return adjacentEnemies(state, unit, unit.position).some(
    (enemy) =>
      arcOf(unit.position, unit.facing, enemy.position) === 'front' ||
      arcOf(enemy.position, enemy.facing, unit.position) === 'front',
  );
}

/**
 * Why `unit` cannot disengage into `to`, or null if it can. Disengaging is a
 * single step away from the enemy for an engaged unit: into a neighboring
 * passable hex that no enemy stands in or next to. It ignores the hex's MP
 * cost and the unit keeps its facing, backing away from the enemy (decided
 * 2026-12-10).
 */
export function disengageProblem(state: MatchState, unit: Unit, to: Hex): string | null {
  if (!isEngaged(state, unit)) return 'Only an engaged unit can disengage';
  if (directionTo(unit.position, to) === null) return 'Disengaging is a step to a neighboring hex';
  if (stepCost(state.map, unit.position, to, unit.type) === null)
    return 'That hex is impassable or off the map';
  const occupant = unitAt(state, to);
  if (occupant !== undefined && occupant.owner !== unit.owner) return "That is an enemy's hex";
  if (enemiesAround(state, unit, to).length > 0) return 'That hex is still next to an enemy';
  return null;
}

/** Hexes `unit` could disengage into this turn (empty if it is not engaged). */
export function disengageHexes(state: MatchState, unit: Unit): Hex[] {
  return neighbors(unit.position).filter((h) => disengageProblem(state, unit, h) === null);
}

/** MP the unit has this turn. */
export function mpThisTurn(state: MatchState, unit: Unit): number {
  return isEngaged(state, unit) ? rules.engagement.engagedMp : mpOf(unit);
}

export interface Reach {
  readonly hex: Hex;
  /** MP spent to get there, terrain and turning included. */
  readonly cost: number;
  /** Hexes from the unit's position to `hex`, both included. */
  readonly path: readonly Hex[];
  /** Facing on arrival (it faces its last step). */
  readonly facing: Facing;
  /** True if it ends next to an enemy, which stops the move there. */
  readonly contact: boolean;
}

interface Search {
  hex: Hex;
  facing: Facing;
  turned: boolean;
  cost: number;
  path: Hex[];
  order: number;
}

/**
 * Every hex the unit can reach this turn, with the cheapest way to get there.
 * The unit's own hex is not included. Ties are broken the same way every run.
 */
export function movementRange(state: MatchState, unit: Unit): Map<string, Reach> {
  return reachable(state, unit, mpThisTurn(state, unit));
}

/** Like movementRange, with a given MP budget (Infinity: anywhere on the map). */
function reachable(state: MatchState, unit: Unit, mp: number): Map<string, Reach> {
  const result = new Map<string, Reach>();
  // Engaged units can only turn in place or disengage (GDD → Engagement).
  if (isEngaged(state, unit)) return result;
  const engaged = false;
  const best = new Map<string, number>();
  const stateKey = (s: Pick<Search, 'hex' | 'facing' | 'turned'>): string =>
    `${hexKey(s.hex)}|${s.facing}|${s.turned ? 1 : 0}`;

  let order = 0;
  const open: Search[] = [
    {
      hex: unit.position,
      facing: unit.facing,
      turned: false,
      cost: 0,
      path: [unit.position],
      order: order++,
    },
  ];
  best.set(stateKey(open[0]!), 0);

  while (open.length > 0) {
    open.sort((a, b) => a.cost - b.cost || a.order - b.order);
    const current = open.shift()!;
    if (current.cost > (best.get(stateKey(current)) ?? Infinity)) continue;

    const isStart = hexEquals(current.hex, unit.position);
    if (!isStart) {
      const key = hexKey(current.hex);
      const contact = enemiesAround(state, unit, current.hex).length > 0;
      if (!result.has(key)) {
        result.set(key, {
          hex: current.hex,
          cost: current.cost,
          path: current.path,
          facing: current.facing,
          contact,
        });
      }
      if (contact) continue; // Moving next to an enemy ends the move.
    }

    for (const next of neighbors(current.hex)) {
      const step = stepInto(state, unit, current, next, engaged);
      if (step === null || current.cost + step.cost > mp) continue;
      const candidate: Search = {
        hex: next,
        facing: step.facing,
        turned: current.turned || step.turned,
        cost: current.cost + step.cost,
        path: [...current.path, next],
        order: order++,
      };
      const key = stateKey(candidate);
      if (candidate.cost < (best.get(key) ?? Infinity)) {
        best.set(key, candidate.cost);
        open.push(candidate);
      }
    }
  }
  return result;
}

/** Cost and new facing of one step, or null if the hex cannot be entered. */
function stepInto(
  state: MatchState,
  unit: Unit,
  from: { hex: Hex; facing: Facing; turned: boolean },
  to: Hex,
  engaged: boolean,
): { cost: number; facing: Facing; turned: boolean } | null {
  const side = directionTo(from.hex, to);
  if (side === null) return null;
  const terrainCost = stepCost(state.map, from.hex, to, unit.type);
  if (terrainCost === null) return null;
  // A friendly unit may move out of the way during the turn (decided
  // 2026-12-10), so planning may route through or into its hex; resolution
  // blocks the move if the hex is still occupied when the unit gets there.
  const occupant = unitAt(state, to);
  if (occupant !== undefined && occupant.id !== unit.id && occupant.owner !== unit.owner)
    return null;
  const facing = facingAfterStep(from.facing, side);
  const steps = turnSteps(from.facing, facing);
  return {
    cost: terrainCost + turnCost(steps, engaged, from.turned),
    facing,
    turned: steps > 0,
  };
}

/** One step of a checked move: the hex entered, its MP (terrain + turning) and the facing after it. */
export interface MoveStep {
  readonly hex: Hex;
  readonly cost: number;
  readonly facing: Facing;
}

export type MoveCheck =
  | {
      readonly ok: true;
      readonly cost: number;
      readonly facing: Facing;
      readonly contact: boolean;
      readonly steps: readonly MoveStep[];
    }
  | { readonly ok: false; readonly reason: string };

/**
 * Checks a Move: a path from the unit's hex, plus an optional final facing.
 * Returns the MP it costs and where the unit ends up facing, or why it is not
 * legal.
 */
export function checkMove(
  state: MatchState,
  unit: Unit,
  path: readonly Hex[],
  finalFacing?: Facing,
): MoveCheck {
  if (path.length === 0 || !hexEquals(path[0]!, unit.position)) {
    return { ok: false, reason: 'The path must start at the unit' };
  }
  const engaged = isEngaged(state, unit);
  if (engaged && path.length > 1) {
    return { ok: false, reason: 'An engaged unit can only turn in place or disengage' };
  }
  const mp = mpThisTurn(state, unit);
  let at = { hex: unit.position, facing: unit.facing, turned: false };
  let cost = 0;
  let contact = false;
  const steps: MoveStep[] = [];

  for (let i = 1; i < path.length; i++) {
    const to = path[i]!;
    if (contact) return { ok: false, reason: 'The move must end where it first meets an enemy' };
    if (directionTo(at.hex, to) === null)
      return { ok: false, reason: `Step ${i} is not to a neighboring hex` };
    const occupant = unitAt(state, to);
    if (occupant !== undefined && occupant.owner !== unit.owner)
      return { ok: false, reason: `Step ${i} enters an enemy's hex` };
    const step = stepInto(state, unit, at, to, engaged);
    if (step === null)
      return { ok: false, reason: `Step ${i} enters impassable ground or leaves the map` };
    cost += step.cost;
    steps.push({ hex: to, cost: step.cost, facing: step.facing });
    at = { hex: to, facing: step.facing, turned: at.turned || step.turned };
    contact = enemiesAround(state, unit, to).length > 0;
  }

  let facing = at.facing;
  if (finalFacing !== undefined && finalFacing !== facing) {
    cost += turnCost(turnSteps(facing, finalFacing), engaged, at.turned);
    facing = finalFacing;
  }
  if (cost > mp) return { ok: false, reason: `The move costs ${cost} MP; the unit has ${mp}` };
  return { ok: true, cost, facing, contact, steps };
}

/**
 * The path a pursuing unit takes toward a routing enemy (Pursue order, Nathan
 * 2026-12-11): the cheapest way to a free hex next to the target, a hex in the
 * target's rear arc winning ties, cut short where the unit runs out of MP. It
 * ends where it first meets any enemy, like any move. Null if the unit can't
 * take a single step toward it (or is engaged).
 */
export function pursuitPath(state: MatchState, unit: Unit, target: Unit): Hex[] | null {
  // Already next to the target: the cheapest hex is its own, so it stays and fights (QA B1).
  if (neighbors(target.position).some((h) => hexEquals(h, unit.position))) return null;
  const all = reachable(state, unit, Infinity);
  let best: { reach: Reach; rear: boolean; key: string } | null = null;
  for (const h of neighbors(target.position)) {
    const key = hexKey(h);
    const reach = all.get(key);
    if (reach === undefined || unitAt(state, h) !== undefined) continue;
    const rear = arcOf(target.position, target.facing, h) === 'rear';
    const better =
      best === null ||
      reach.cost < best.reach.cost ||
      (reach.cost === best.reach.cost && rear && !best.rear) ||
      (reach.cost === best.reach.cost && rear === best.rear && key < best.key);
    if (better) best = { reach, rear, key };
  }
  if (best === null) return null;
  const path = best.reach.path;
  for (let end = path.length; end >= 2; end--) {
    const prefix = path.slice(0, end);
    if (checkMove(state, unit, prefix).ok) return prefix;
  }
  return null;
}
