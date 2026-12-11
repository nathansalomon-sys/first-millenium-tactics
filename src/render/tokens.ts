/**
 * Unit tokens: owner (color + shape), type symbol, size pips, facing wedge,
 * and endurance / HP bars. Drawn with plain shapes so they stay crisp at any zoom.
 */
import type Phaser from 'phaser';
import { sizes } from '../data';
import type { Arc } from '../data';
import type { PlayerId } from '../engine/map';
import type { Unit } from '../engine/unit';
import { type Sighting, enduranceBand } from '../engine/vision';
import type { Point } from './layout';

export const OWNER_STYLE = {
  A: { fill: 0x2f5f9e, edge: 0xdce8f7, label: 'Blue' },
  B: { fill: 0xa23a2c, edge: 0xf7e0d6, label: 'Red' },
} as const;

export const ARC_TINT: Record<Arc, number> = {
  front: 0x4caf50,
  flank: 0xffb300,
  rear: 0xe53935,
};

const INK = 0xffffff;
const SIZE_PIPS = { small: 1, medium: 2, large: 3 } as const;

/** Angle (radians, clockwise from east) a facing corner points at. */
export function facingAngle(facing: number): number {
  return ((60 * facing + 30) * Math.PI) / 180;
}

/**
 * Draws one token centered at `c` in a hex of radius `size`.
 * Player A's token is round, player B's is a rounded square, so the owner reads
 * without relying on color.
 */
export function drawToken(
  g: Phaser.GameObjects.Graphics,
  unit: Unit,
  c: Point,
  size: number,
  selected: boolean,
  /** An enemy seen through fog of war: only its endurance band shows, no HP. */
  foggy = false,
): void {
  const style = OWNER_STYLE[unit.owner];
  const r = size * 0.62;

  // Facing wedge: a triangle outside the token, pointing at the faced corner.
  const a = facingAngle(unit.facing);
  const tip = { x: c.x + Math.cos(a) * size * 0.9, y: c.y + Math.sin(a) * size * 0.9 };
  const spread = 0.42;
  const baseR = r * 0.92;
  g.fillStyle(style.edge, 1);
  g.lineStyle(size * 0.05, 0x1b1b1b, 0.8);
  g.fillTriangle(
    tip.x,
    tip.y,
    c.x + Math.cos(a - spread) * baseR,
    c.y + Math.sin(a - spread) * baseR,
    c.x + Math.cos(a + spread) * baseR,
    c.y + Math.sin(a + spread) * baseR,
  );
  g.strokeTriangle(
    tip.x,
    tip.y,
    c.x + Math.cos(a - spread) * baseR,
    c.y + Math.sin(a - spread) * baseR,
    c.x + Math.cos(a + spread) * baseR,
    c.y + Math.sin(a + spread) * baseR,
  );

  // Body.
  g.fillStyle(style.fill, 1);
  g.lineStyle(size * (selected ? 0.12 : 0.07), selected ? 0xffd54a : style.edge, 1);
  if (unit.owner === 'A') {
    g.fillCircle(c.x, c.y, r);
    g.strokeCircle(c.x, c.y, r);
  } else {
    const s = r * 0.9;
    g.fillRoundedRect(c.x - s, c.y - s, 2 * s, 2 * s, s * 0.3);
    g.strokeRoundedRect(c.x - s, c.y - s, 2 * s, 2 * s, s * 0.3);
  }

  drawTypeSymbol(g, unit.type, { x: c.x, y: c.y - r * 0.08 }, r * 0.5);

  // Size pips above the symbol: 1 small, 2 medium, 3 large.
  const pips = SIZE_PIPS[unit.size];
  g.fillStyle(INK, 1);
  for (let i = 0; i < pips; i++) {
    const x = c.x + (i - (pips - 1) / 2) * r * 0.3;
    g.fillCircle(x, c.y - r * 0.62, r * 0.1);
  }

  // Endurance (gold) and HP (green) bars inside the lower part of the token,
  // so nothing outside the token competes with the facing wedge.
  const w = r * 1.2;
  const h = r * 0.13;
  const x0 = c.x - w / 2;
  const y0 = c.y + r * 0.38;
  if (foggy) {
    // Thirds: Fresh, Worn or Shaken (GDD → Fog of war). No HP bar.
    bar(g, x0, y0, w, h, BAND_FILL[enduranceBand(unit.endurance)], 0xf2c14e);
  } else {
    bar(g, x0, y0, w, h, unit.endurance / 100, 0xf2c14e);
    bar(g, x0, y0 + h * 1.35, w, h, unit.hp / sizes[unit.size].hp, 0x7bd389);
  }

  // Routing: the token is greyed out and ringed in white, so a broken unit
  // reads at a glance (it takes no orders).
  if (unit.status === 'routing') {
    g.fillStyle(0x1b1b1b, 0.45);
    g.fillCircle(c.x, c.y, r * 1.02);
    g.lineStyle(size * 0.08, 0xffffff, 0.95);
    g.strokeCircle(c.x, c.y, r * 1.15);
  }
}

const BAND_FILL = { Fresh: 1, Worn: 2 / 3, Shaken: 1 / 3 } as const;

/**
 * Where an enemy was last seen: a faint, see-through token with its type symbol,
 * so the player remembers it without mistaking it for a unit they can see.
 */
export function drawGhost(
  g: Phaser.GameObjects.Graphics,
  owner: PlayerId,
  sighting: Sighting,
  c: Point,
  size: number,
): void {
  const style = OWNER_STYLE[owner];
  const r = size * 0.62;
  g.fillStyle(style.fill, 0.22);
  g.lineStyle(size * 0.05, style.edge, 0.55);
  if (owner === 'A') {
    g.fillCircle(c.x, c.y, r);
    g.strokeCircle(c.x, c.y, r);
  } else {
    const s = r * 0.9;
    g.fillRoundedRect(c.x - s, c.y - s, 2 * s, 2 * s, s * 0.3);
    g.strokeRoundedRect(c.x - s, c.y - s, 2 * s, 2 * s, s * 0.3);
  }
  const a = facingAngle(sighting.facing);
  g.fillStyle(style.edge, 0.4);
  g.fillCircle(c.x + Math.cos(a) * size * 0.75, c.y + Math.sin(a) * size * 0.75, size * 0.09);
  drawTypeSymbol(g, sighting.type, { x: c.x, y: c.y - r * 0.08 }, r * 0.5, 0.45);
}

function bar(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  w: number,
  h: number,
  fraction: number,
  color: number,
): void {
  g.fillStyle(0x111111, 0.85);
  g.fillRect(x, y, w, h);
  g.fillStyle(color, 1);
  g.fillRect(x, y, w * Math.max(0, Math.min(1, fraction)), h);
}

/** Map-symbol style marks: infantry ✕, archers a bow, cavalry a slash. */
function drawTypeSymbol(
  g: Phaser.GameObjects.Graphics,
  type: Unit['type'],
  c: Point,
  s: number,
  alpha = 1,
): void {
  g.lineStyle(Math.max(1, s * 0.22), INK, alpha);
  switch (type) {
    case 'infantry':
      g.lineBetween(c.x - s * 0.7, c.y - s * 0.5, c.x + s * 0.7, c.y + s * 0.5);
      g.lineBetween(c.x - s * 0.7, c.y + s * 0.5, c.x + s * 0.7, c.y - s * 0.5);
      break;
    case 'cavalry':
      g.lineBetween(c.x - s * 0.7, c.y + s * 0.5, c.x + s * 0.7, c.y - s * 0.5);
      break;
    case 'archers':
      g.beginPath();
      g.arc(c.x - s * 0.15, c.y, s * 0.6, -Math.PI / 2.4, Math.PI / 2.4);
      g.strokePath();
      g.lineBetween(c.x - s * 0.7, c.y, c.x + s * 0.65, c.y);
      break;
  }
}

/** A small check mark at the token's top-right: this unit has an order this turn. */
export function drawOrderBadge(g: Phaser.GameObjects.Graphics, c: Point, size: number): void {
  const x = c.x + size * 0.48;
  const y = c.y - size * 0.48;
  const r = size * 0.2;
  g.fillStyle(0xffd54a, 1);
  g.lineStyle(size * 0.04, 0x1b1b1b, 1);
  g.fillCircle(x, y, r);
  g.strokeCircle(x, y, r);
  g.lineStyle(size * 0.06, 0x1b1b1b, 1);
  g.beginPath();
  g.moveTo(x - r * 0.5, y);
  g.lineTo(x - r * 0.1, y + r * 0.4);
  g.lineTo(x + r * 0.55, y - r * 0.4);
  g.strokePath();
}
