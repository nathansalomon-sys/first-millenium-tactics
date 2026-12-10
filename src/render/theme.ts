/**
 * Every color and terrain symbol the board uses, in one place.
 * Terrain is told apart by color AND symbol, so it reads without color vision.
 */
import type Phaser from 'phaser';
import type { TerrainType } from '../data';
import type { Point } from './layout';

export const UI = {
  background: 0x1f2421,
  headerBackground: 0x151916,
  text: '#e8e6d9',
  mutedText: '#a9ad9c',
  fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
};

export const BOARD = {
  hexLine: 0x3d4a31,
  highlight: 0xffd54a,
  elevationText: '#2b2f22',
};

export const TERRAIN_FILL: Record<TerrainType, number> = {
  open: 0xa7b88a,
  woods: 0x5e8a46,
  river: 0x4f86c0,
  mountain: 0x8a8070,
};

/** Higher ground is drawn lighter and warmer: each level blends toward this color. */
const HIGH_GROUND = 0xf0dfa8;
const BLEND_PER_LEVEL = 0.38;

export function hexFill(terrain: TerrainType, elevation: number): number {
  return blend(TERRAIN_FILL[terrain], HIGH_GROUND, Math.min(1, elevation * BLEND_PER_LEVEL));
}

/** Draws a terrain's symbol centered in a hex of radius `size`. Open ground has none. */
export function drawTerrainSymbol(
  g: Phaser.GameObjects.Graphics,
  terrain: TerrainType,
  c: Point,
  size: number,
): void {
  const s = size;
  switch (terrain) {
    case 'woods': {
      // Three small trees: a dark crown on a short trunk.
      const trees: Point[] = [
        { x: c.x - 0.32 * s, y: c.y + 0.12 * s },
        { x: c.x + 0.32 * s, y: c.y + 0.12 * s },
        { x: c.x, y: c.y - 0.22 * s },
      ];
      for (const t of trees) {
        g.fillStyle(0x6b4a2b, 1);
        g.fillRect(t.x - 0.03 * s, t.y, 0.06 * s, 0.2 * s);
        g.fillStyle(0x2f5524, 1);
        g.fillTriangle(
          t.x,
          t.y - 0.26 * s,
          t.x - 0.17 * s,
          t.y + 0.06 * s,
          t.x + 0.17 * s,
          t.y + 0.06 * s,
        );
      }
      break;
    }
    case 'river': {
      // Two wavy lines.
      g.lineStyle(Math.max(1, 0.07 * s), 0xd6e8f7, 1);
      for (const dy of [-0.18, 0.18]) {
        g.beginPath();
        for (let i = 0; i <= 12; i++) {
          const t = i / 12;
          const x = c.x - 0.5 * s + t * s;
          const y = c.y + dy * s + Math.sin(t * Math.PI * 2) * 0.08 * s;
          if (i === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.strokePath();
      }
      break;
    }
    case 'mountain': {
      // A peak with a snow cap.
      g.fillStyle(0x4e463c, 1);
      g.fillTriangle(
        c.x,
        c.y - 0.5 * s,
        c.x - 0.55 * s,
        c.y + 0.4 * s,
        c.x + 0.55 * s,
        c.y + 0.4 * s,
      );
      g.fillStyle(0xf2f2ee, 1);
      g.fillTriangle(
        c.x,
        c.y - 0.5 * s,
        c.x - 0.18 * s,
        c.y - 0.2 * s,
        c.x + 0.18 * s,
        c.y - 0.2 * s,
      );
      break;
    }
    case 'open':
      break;
  }
}

function blend(a: number, b: number, t: number): number {
  const ch = (shift: number): number => {
    const x = (a >> shift) & 0xff;
    const y = (b >> shift) & 0xff;
    return Math.round(x + (y - x) * t) << shift;
  };
  return ch(16) | ch(8) | ch(0);
}
