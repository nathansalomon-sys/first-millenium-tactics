/**
 * Facing, arcs and turning (GDD → Board & terrain → Facing arcs; Units → Turning).
 *
 * A unit faces one of the 6 hex corners. Corner `c` is the corner between
 * hexside directions `c` and `c + 1` (see hex.ts), so on the pointy-top board
 * corner 1 points straight down (south) and corner 4 straight up (north).
 *
 * Arcs, for a unit facing corner c:
 * - front: hexsides c and c + 1 (the two beside the faced corner)
 * - flank: hexsides c - 1 and c + 2 (the next one each way)
 * - rear:  hexsides c + 3 and c + 4 (the two opposite the front)
 */
import { type Arc, rules } from '../data';
import { type Direction, type Hex, directionTo, rotate } from './hex';

/** A hex corner a unit points at, 0–5, clockwise. Corner c lies between hexsides c and c + 1. */
export type Facing = 0 | 1 | 2 | 3 | 4 | 5;

export const FACINGS: readonly Facing[] = [0, 1, 2, 3, 4, 5];

export function isFacing(n: unknown): n is Facing {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 5;
}

export function rotateFacing(facing: Facing, steps: number): Facing {
  return rotate(facing as Direction, steps) as Facing;
}

/** The two hexsides of the front arc. */
export function frontSides(facing: Facing): [Direction, Direction] {
  return [facing as Direction, rotate(facing as Direction, 1)];
}

/** The arc a hexside direction falls in, for a unit facing `facing`. */
export function arcOfSide(facing: Facing, side: Direction): Arc {
  const offset = (((side - facing) % 6) + 6) % 6; // 0..5, clockwise from hexside c
  if (offset === 0 || offset === 1) return 'front';
  if (offset === 2 || offset === 5) return 'flank';
  return 'rear';
}

/**
 * The arc an attack from `attacker` arrives in, for a defender at `position`
 * facing `facing`.
 *
 * Adjacent attackers: the arc of the hexside between the two hexes.
 *
 * Attackers further away (volleys): measured by angle from the defender's
 * center. Front is within 60° either side of the faced corner, flank between
 * 60° and 120°, rear beyond 120°. This is the same split the hexsides make for
 * adjacent hexes. A shot arriving exactly on a 60° or 120° line counts in the
 * more protected arc (front rather than flank, flank rather than rear).
 */
export function arcOf(position: Hex, facing: Facing, attacker: Hex): Arc {
  const side = directionTo(position, attacker);
  if (side !== null) return arcOfSide(facing, side);

  const dx = Math.sqrt(3) * (attacker.q - position.q + (attacker.r - position.r) / 2);
  const dy = 1.5 * (attacker.r - position.r);
  if (dx === 0 && dy === 0) return 'front';
  const attackAngle = (Math.atan2(dy, dx) * 180) / Math.PI; // hexside 0 at 0°, clockwise
  const facingAngle = 60 * facing + 30;
  let diff = Math.abs(attackAngle - facingAngle) % 360;
  if (diff > 180) diff = 360 - diff;
  const EPS = 1e-9;
  if (diff <= 60 + EPS) return 'front';
  if (diff <= 120 + EPS) return 'flank';
  return 'rear';
}

/** Number of 60° facing steps to turn from one facing to another, 0–3. */
export function turnSteps(from: Facing, to: Facing): number {
  const d = (((to - from) % 6) + 6) % 6;
  return Math.min(d, 6 - d);
}

/**
 * MP to turn `steps` facing steps in one turn: 1 MP per step, except the first
 * step each turn, which is free. Engaged units get no free step.
 * `freeStepUsed` is true if the unit already turned once this turn.
 */
export function turnCost(steps: number, engaged: boolean, freeStepUsed = false): number {
  const t = rules.turning;
  const free = freeStepUsed ? 0 : engaged ? t.freeStepsWhenEngaged : t.freeStepsPerTurn;
  return Math.max(0, steps - free) * t.mpPerStep;
}

/**
 * The facing after stepping through hexside `step`. The unit ends on one of the
 * two corners beside that hexside: the one closer to its facing before the
 * step (decided 2026-12-10, see docs/DECISIONS.md). The two candidates are
 * never equally near, so there is no tie.
 */
export function facingAfterStep(before: Facing, step: Direction): Facing {
  const clockwise = step as Facing; // corner between `step` and `step + 1`
  const counter = rotateFacing(step as Facing, -1); // corner between `step - 1` and `step`
  return turnSteps(before, clockwise) <= turnSteps(before, counter) ? clockwise : counter;
}
