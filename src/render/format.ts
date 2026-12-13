/**
 * Number formatting for the HUD. The engine keeps exact values (damage is
 * fractional); the screen shows whole numbers (issue #37).
 */

/** A stat such as HP or endurance as a whole number. Anything above 0 shows at least 1. */
export function statText(value: number): string {
  if (value > 0 && value < 1) return '1';
  return String(Math.round(value));
}
