/**
 * Hex <-> pixel layout for pointy-top hexes. Pure math, no Phaser, so it can be
 * unit-tested. `size` is the distance from a hex's center to a corner.
 */
import { type Hex, type Offset, axialToOffset, hexRound, offsetToAxial } from '../engine/hex';

export interface Point {
  readonly x: number;
  readonly y: number;
}

const SQRT3 = Math.sqrt(3);

/** Pixel center of a hex, relative to the center of hex (0, 0). */
export function hexToPixel(h: Hex, size: number): Point {
  return { x: size * SQRT3 * (h.q + h.r / 2), y: size * 1.5 * h.r };
}

/** The six corners of a hex, clockwise from the top-right. */
export function hexCorners(center: Point, size: number): Point[] {
  const corners: Point[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    corners.push({ x: center.x + size * Math.cos(angle), y: center.y + size * Math.sin(angle) });
  }
  return corners;
}

/** Pixel size of a cols x rows board stored in odd-r offset coordinates. */
export function boardPixelSize(cols: number, rows: number, size: number): Point {
  return { x: SQRT3 * size * (cols + 0.5), y: size * (1.5 * rows + 0.5) };
}

/** Largest hex size that fits a cols x rows board inside the given area. */
export function fitHexSize(cols: number, rows: number, width: number, height: number): number {
  return Math.min(width / (SQRT3 * (cols + 0.5)), height / (1.5 * rows + 0.5));
}

/** Pixel center of an offset cell, with the board's top-left corner at (0, 0). */
export function cellCenter(col: number, row: number, size: number): Point {
  const p = hexToPixel(offsetToAxial({ col, row }), size);
  return { x: p.x + (SQRT3 * size) / 2, y: p.y + size };
}

/** The hex containing a pixel, relative to the center of hex (0, 0). Inverse of hexToPixel. */
export function pixelToHex(p: Point, size: number): Hex {
  const q = ((SQRT3 / 3) * p.x - p.y / 3) / size;
  const r = ((2 / 3) * p.y) / size;
  return hexRound(q, r);
}

/**
 * The offset cell under a board pixel (board top-left at (0, 0)), or null if the
 * pixel is not over any hex of a cols x rows board.
 */
export function cellAtPoint(p: Point, cols: number, rows: number, size: number): Offset | null {
  const h = pixelToHex({ x: p.x - (SQRT3 * size) / 2, y: p.y - size }, size);
  const cell = axialToOffset(h);
  if (cell.col < 0 || cell.col >= cols || cell.row < 0 || cell.row >= rows) return null;
  return cell;
}

// ---------------------------------------------------------------------------
// Camera math: zoom limits, zooming about a point, keeping the board on screen
// ---------------------------------------------------------------------------

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** Zoom at which the whole board fits the view, leaving `margin` pixels around it. */
export function fitZoom(board: Size, view: Size, margin: number): number {
  return Math.min(
    Math.max(1, view.width - 2 * margin) / board.width,
    Math.max(1, view.height - 2 * margin) / board.height,
  );
}

/**
 * Keeps the camera center so the board never leaves the screen: on an axis
 * where the board is smaller than the view it stays centered, otherwise the
 * view stays inside the board.
 */
export function clampCenter(center: Point, board: Size, view: Size, zoom: number): Point {
  const clampAxis = (c: number, boardLen: number, viewLen: number): number => {
    const visible = viewLen / zoom;
    if (visible >= boardLen) return boardLen / 2;
    return Math.min(Math.max(c, visible / 2), boardLen - visible / 2);
  };
  return {
    x: clampAxis(center.x, board.width, view.width),
    y: clampAxis(center.y, board.height, view.height),
  };
}

/**
 * New camera center after changing zoom so that the world point under the
 * screen point `screen` stays under it (zooming "toward the fingers").
 */
export function zoomAbout(
  center: Point,
  zoom: number,
  newZoom: number,
  screen: Point,
  view: Size,
): Point {
  const offX = screen.x - view.width / 2;
  const offY = screen.y - view.height / 2;
  const worldX = center.x + offX / zoom;
  const worldY = center.y + offY / zoom;
  return { x: worldX - offX / newZoom, y: worldY - offY / newZoom };
}
