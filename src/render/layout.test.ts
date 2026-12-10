import { describe, expect, it } from 'vitest';
import { hex } from '../engine/hex';
import {
  boardPixelSize,
  cellAtPoint,
  cellCenter,
  clampCenter,
  fitHexSize,
  fitZoom,
  hexCorners,
  hexToPixel,
  pixelToHex,
  zoomAbout,
} from './layout';

describe('board layout', () => {
  it('fits a 20 x 14 board inside the screen in landscape and portrait', () => {
    for (const [width, height] of [
      [1280, 720],
      [844, 390],
      [390, 844],
    ] as const) {
      const size = fitHexSize(20, 14, width, height);
      const board = boardPixelSize(20, 14, size);
      expect(board.x).toBeLessThanOrEqual(width + 1e-6);
      expect(board.y).toBeLessThanOrEqual(height + 1e-6);
    }
  });

  it('keeps every hex corner inside the board bounds', () => {
    const size = 20;
    const board = boardPixelSize(20, 14, size);
    for (let row = 0; row < 14; row++) {
      for (let col = 0; col < 20; col++) {
        for (const corner of hexCorners(cellCenter(col, row, size), size)) {
          expect(corner.x).toBeGreaterThanOrEqual(-1e-6);
          expect(corner.y).toBeGreaterThanOrEqual(-1e-6);
          expect(corner.x).toBeLessThanOrEqual(board.x + 1e-6);
          expect(corner.y).toBeLessThanOrEqual(board.y + 1e-6);
        }
      }
    }
  });
});

describe('screen position to hex', () => {
  const size = 30;

  it('maps every hex center back to its own hex', () => {
    for (const h of [hex(0, 0), hex(3, -1), hex(-2, 5), hex(7, 2)]) {
      expect(pixelToHex(hexToPixel(h, size), size)).toEqual(h);
    }
  });

  it('maps points just inside each hex corner and edge to that hex', () => {
    const center = cellCenter(5, 3, size);
    const corners = hexCorners(center, size);
    corners.forEach((corner, i) => {
      // 95% of the way to a corner, and 95% of the way to an edge midpoint.
      const next = corners[(i + 1) % 6]!;
      const nearCorner = {
        x: center.x + 0.95 * (corner.x - center.x),
        y: center.y + 0.95 * (corner.y - center.y),
      };
      const nearEdge = {
        x: center.x + 0.95 * ((corner.x + next.x) / 2 - center.x),
        y: center.y + 0.95 * ((corner.y + next.y) / 2 - center.y),
      };
      expect(cellAtPoint(nearCorner, 20, 14, size)).toEqual({ col: 5, row: 3 });
      expect(cellAtPoint(nearEdge, 20, 14, size)).toEqual({ col: 5, row: 3 });
    });
  });

  it('maps points just across an edge to the neighboring hex', () => {
    const center = cellCenter(5, 3, size);
    const right = { x: center.x + ((Math.sqrt(3) * size) / 2) * 1.05, y: center.y };
    expect(cellAtPoint(right, 20, 14, size)).toEqual({ col: 6, row: 3 });
  });

  it('returns null outside the board', () => {
    const board = boardPixelSize(20, 14, size);
    expect(cellAtPoint({ x: -5, y: 50 }, 20, 14, size)).toBeNull();
    expect(cellAtPoint({ x: 50, y: -5 }, 20, 14, size)).toBeNull();
    expect(cellAtPoint({ x: board.x + 5, y: 50 }, 20, 14, size)).toBeNull();
    expect(cellAtPoint({ x: 50, y: board.y + 5 }, 20, 14, size)).toBeNull();
    // The gap left of an odd row, which is shoved half a hex to the right.
    expect(cellAtPoint({ x: 1, y: size * 2.5 }, 20, 14, size)).toBeNull();
  });
});

describe('camera math', () => {
  const board = { width: 1000, height: 600 };
  const view = { width: 844, height: 390 };

  it('fit zoom shows the whole board inside the margin', () => {
    const z = fitZoom(board, view, 10);
    expect(board.width * z).toBeLessThanOrEqual(view.width - 20 + 1e-6);
    expect(board.height * z).toBeLessThanOrEqual(view.height - 20 + 1e-6);
  });

  it('keeps the board centered when zoomed out, and on screen when zoomed in', () => {
    const z = fitZoom(board, view, 10);
    expect(clampCenter({ x: 0, y: 0 }, board, view, z)).toEqual({ x: 500, y: 300 });
    const zoomed = clampCenter({ x: -100, y: 2000 }, board, view, 2);
    expect(zoomed.x).toBeCloseTo(view.width / 4);
    expect(zoomed.y).toBeCloseTo(600 - view.height / 4);
  });

  it('zooming about a screen point keeps the world point under it', () => {
    const center = { x: 400, y: 250 };
    const screen = { x: 600, y: 100 };
    const before = {
      x: center.x + (screen.x - view.width / 2) / 1.5,
      y: center.y + (screen.y - view.height / 2) / 1.5,
    };
    const next = zoomAbout(center, 1.5, 3, screen, view);
    expect(next.x + (screen.x - view.width / 2) / 3).toBeCloseTo(before.x);
    expect(next.y + (screen.y - view.height / 2) / 3).toBeCloseTo(before.y);
  });
});
