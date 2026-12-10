/**
 * The battlefield: draws a loaded map (terrain, elevation), fits it on screen,
 * and lets the player zoom, pan and tap a hex to inspect it.
 *
 * Gestures: one finger (or mouse) drags to pan, two fingers pinch to zoom,
 * the mouse wheel zooms toward the cursor, and a tap that did not move selects
 * a hex. The camera math lives in layout.ts so it can be unit-tested.
 */
import Phaser from 'phaser';
import riverCrossing from '../data/maps/river-crossing.json';
import { arcOfSide } from '../engine/facing';
import {
  DIRECTIONS,
  type Hex,
  axialToOffset,
  hexEquals,
  neighbor,
  offsetToAxial,
} from '../engine/hex';
import { type GameMap, type MapFile, cellAt, isOnMap, loadMap } from '../engine/map';
import { type MatchState, type Unit, createMatch, unitAt } from '../engine/unit';
import {
  type Point,
  type Size,
  boardPixelSize,
  cellAtPoint,
  cellCenter,
  clampCenter,
  fitZoom,
  hexCorners,
  zoomAbout,
} from './layout';
import { px } from './screen';
import { BOARD, UI, drawTerrainSymbol, hexFill } from './theme';
import { ARC_TINT, drawToken } from './tokens';

/** Hex radius in world pixels. The camera zoom scales it to the screen. */
const HEX_SIZE = 48;
/** Height of the HUD bar at the top of the screen, in canvas pixels. */
export const HEADER_HEIGHT = px(34);
/** Space kept around the board when it is fitted to the screen. */
const FIT_MARGIN = px(8);
/** Largest zoom: a hex about 100 CSS pixels across. */
const MAX_HEX_ON_SCREEN = px(50);
/** A finger must move this far before a touch counts as a drag. */
const DRAG_THRESHOLD = px(8);

export const HEX_SELECTED = 'hex-selected';

export class BoardScene extends Phaser.Scene {
  private map!: GameMap;
  private match!: MatchState;
  private board!: Size;
  private highlight!: Phaser.GameObjects.Graphics;
  private tokens!: Phaser.GameObjects.Graphics;
  private selectedUnit: Unit | null = null;

  private zoom = 1;
  private center: Point = { x: 0, y: 0 };
  private atFit = true;

  /** Touches and mouse buttons currently down, by pointer id, in screen pixels. */
  private down = new Map<number, Point>();
  private dragStart: Point | null = null;
  private dragging = false;
  private gestureHadTwoFingers = false;

  constructor() {
    super('board');
  }

  create(): void {
    this.map = loadMap(riverCrossing as MapFile);
    const px = boardPixelSize(this.map.width, this.map.height, HEX_SIZE);
    this.board = { width: px.x, height: px.y };

    // Fixed seed for now: nothing random happens until turns resolve.
    this.match = createMatch(this.map, 1);

    this.drawMap();
    this.highlight = this.add.graphics();
    this.tokens = this.add.graphics();
    this.drawUnits();

    this.input.addPointer(1);
    this.input.on(Phaser.Input.Events.POINTER_DOWN, this.onDown, this);
    this.input.on(Phaser.Input.Events.POINTER_MOVE, this.onMove, this);
    this.input.on(Phaser.Input.Events.POINTER_UP, this.onUp, this);
    this.input.on(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.onUp, this);
    this.input.on(Phaser.Input.Events.POINTER_WHEEL, this.onWheel, this);

    this.layout();
    this.scale.on(Phaser.Scale.Events.RESIZE, this.layout, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.layout, this);
    });

    this.scene.launch('hud', { mapName: this.map.name });
  }

  // -------------------------------------------------------------------------
  // Drawing
  // -------------------------------------------------------------------------

  private drawMap(): void {
    const g = this.add.graphics();
    for (let row = 0; row < this.map.height; row++) {
      for (let col = 0; col < this.map.width; col++) {
        const cell = cellAt(this.map, offsetToAxial({ col, row }))!;
        const center = cellCenter(col, row, HEX_SIZE);
        const corners = hexCorners(center, HEX_SIZE);

        g.fillStyle(hexFill(cell.terrain, cell.elevation), 1);
        g.lineStyle(1.5, BOARD.hexLine, 1);
        tracePolygon(g, corners);
        g.fillPath();
        g.strokePath();

        drawTerrainSymbol(g, cell.terrain, center, HEX_SIZE);

        if (cell.elevation > 0) {
          this.add
            .text(center.x, center.y + HEX_SIZE * 0.62, String(cell.elevation), {
              fontFamily: UI.fontFamily,
              fontSize: `${Math.round(HEX_SIZE * 0.42)}px`,
              fontStyle: 'bold',
              color: BOARD.elevationText,
            })
            .setOrigin(0.5, 1)
            .setResolution(3);
        }
      }
    }
  }

  private drawUnits(): void {
    this.tokens.clear();
    for (const unit of this.match.units) {
      const { col, row } = axialToOffset(unit.position);
      const selected = this.selectedUnit !== null && this.selectedUnit.id === unit.id;
      drawToken(this.tokens, unit, cellCenter(col, row, HEX_SIZE), HEX_SIZE, selected);
    }
  }

  /** Tapping a unit selects it and shows its arcs; tapping ground inspects the hex. */
  private select(hex: Hex | null): void {
    this.highlight.clear();
    const unit = hex === null ? undefined : unitAt(this.match, hex);
    this.selectedUnit = unit ?? null;
    this.drawUnits();
    if (hex === null) {
      this.game.events.emit(HEX_SELECTED, null);
      return;
    }
    const cell = cellAt(this.map, hex)!;
    const { col, row } = axialToOffset(hex);

    if (unit !== undefined) {
      // Tint the six neighbors by the arc they fall in: front, flank, rear.
      for (const side of DIRECTIONS) {
        const n = neighbor(hex, side);
        if (!isOnMap(this.map, n)) continue;
        const o = axialToOffset(n);
        this.highlight.fillStyle(ARC_TINT[arcOfSide(unit.facing, side)], 0.45);
        tracePolygon(this.highlight, hexCorners(cellCenter(o.col, o.row, HEX_SIZE), HEX_SIZE));
        this.highlight.fillPath();
      }
    } else {
      const corners = hexCorners(cellCenter(col, row, HEX_SIZE), HEX_SIZE * 0.94);
      this.highlight.lineStyle(HEX_SIZE * 0.12, BOARD.highlight, 1);
      tracePolygon(this.highlight, corners);
      this.highlight.strokePath();
    }
    this.game.events.emit(HEX_SELECTED, { hex, col, row, cell, unit: unit ?? null });
  }

  // -------------------------------------------------------------------------
  // Camera
  // -------------------------------------------------------------------------

  private get view(): Size {
    return { width: this.scale.width, height: Math.max(1, this.scale.height - HEADER_HEIGHT) };
  }

  private get minZoom(): number {
    return fitZoom(this.board, this.view, FIT_MARGIN);
  }

  private get maxZoom(): number {
    return Math.max(this.minZoom, MAX_HEX_ON_SCREEN / HEX_SIZE);
  }

  /** Re-fit on resize or rotation; keep the player's zoom if they had zoomed in. */
  private layout(): void {
    const { width, height } = this.scale;
    this.cameras.main.setViewport(0, HEADER_HEIGHT, width, Math.max(1, height - HEADER_HEIGHT));
    if (this.atFit) {
      this.zoom = this.minZoom;
      this.center = { x: this.board.width / 2, y: this.board.height / 2 };
    }
    this.applyCamera();
  }

  private setZoomAbout(newZoom: number, screen: Point): void {
    const z = Phaser.Math.Clamp(newZoom, this.minZoom, this.maxZoom);
    this.center = zoomAbout(this.center, this.zoom, z, screen, this.view);
    this.zoom = z;
    this.atFit = z <= this.minZoom + 1e-6;
    this.applyCamera();
  }

  private applyCamera(): void {
    this.zoom = Phaser.Math.Clamp(this.zoom, this.minZoom, this.maxZoom);
    this.center = clampCenter(this.center, this.board, this.view, this.zoom);
    const cam = this.cameras.main;
    cam.setZoom(this.zoom);
    cam.centerOn(this.center.x, this.center.y);
  }

  /** Screen pixel (relative to the board area) to world pixel. */
  private toWorld(screen: Point): Point {
    return {
      x: this.center.x + (screen.x - this.view.width / 2) / this.zoom,
      y: this.center.y + (screen.y - this.view.height / 2) / this.zoom,
    };
  }

  // -------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------

  private screenPoint(pointer: Phaser.Input.Pointer): Point {
    return { x: pointer.x, y: pointer.y - HEADER_HEIGHT };
  }

  private onDown(pointer: Phaser.Input.Pointer): void {
    const p = this.screenPoint(pointer);
    if (p.y < 0) return; // Touches on the HUD bar are not board gestures.
    this.down.set(pointer.id, p);
    if (this.down.size === 1) {
      this.dragStart = p;
      this.dragging = false;
      this.gestureHadTwoFingers = false;
    } else {
      this.gestureHadTwoFingers = true;
    }
  }

  private onMove(pointer: Phaser.Input.Pointer): void {
    const previous = this.down.get(pointer.id);
    if (previous === undefined) return;
    const p = this.screenPoint(pointer);

    if (this.down.size >= 2) {
      // Pinch: zoom by the change in finger spread, about the fingers' midpoint,
      // and pan by how far the midpoint moved.
      const [a, b] = [...this.down.entries()].slice(0, 2);
      const other = a![0] === pointer.id ? b![1] : a![1];
      const before = distance(previous, other);
      const after = distance(p, other);
      const midBefore = midpoint(previous, other);
      const midAfter = midpoint(p, other);
      if (before > 0) this.setZoomAbout(this.zoom * (after / before), midAfter);
      this.center = {
        x: this.center.x - (midAfter.x - midBefore.x) / this.zoom,
        y: this.center.y - (midAfter.y - midBefore.y) / this.zoom,
      };
      this.applyCamera();
    } else if (this.dragStart !== null) {
      if (!this.dragging && distance(p, this.dragStart) > DRAG_THRESHOLD) this.dragging = true;
      if (this.dragging) {
        this.center = {
          x: this.center.x - (p.x - previous.x) / this.zoom,
          y: this.center.y - (p.y - previous.y) / this.zoom,
        };
        this.applyCamera();
      }
    }
    this.down.set(pointer.id, p);
  }

  private onUp(pointer: Phaser.Input.Pointer): void {
    if (!this.down.has(pointer.id)) return;
    const p = this.screenPoint(pointer);
    const wasTap = this.down.size === 1 && !this.dragging && !this.gestureHadTwoFingers;
    this.down.delete(pointer.id);
    if (this.down.size === 0) this.dragStart = null;

    if (wasTap) {
      const world = this.toWorld(p);
      const cell = cellAtPoint(world, this.map.width, this.map.height, HEX_SIZE);
      this.select(cell === null ? null : offsetToAxial(cell));
    }
  }

  private onWheel(pointer: Phaser.Input.Pointer, _over: unknown, _dx: number, dy: number): void {
    const p = this.screenPoint(pointer);
    if (p.y < 0) return;
    this.setZoomAbout(this.zoom * Math.exp(-dy * 0.0015), p);
  }
}

function tracePolygon(g: Phaser.GameObjects.Graphics, points: Point[]): void {
  g.beginPath();
  points.forEach((pt, i) => (i === 0 ? g.moveTo(pt.x, pt.y) : g.lineTo(pt.x, pt.y)));
  g.closePath();
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
