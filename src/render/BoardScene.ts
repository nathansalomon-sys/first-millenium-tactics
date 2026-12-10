/**
 * The battlefield: draws a loaded map (terrain, elevation) and the units, fits
 * it on screen, lets the player zoom, pan and tap, and shows the orders being
 * planned (reachable hexes, path arrows, final facings). What each tap does
 * is decided in planning.ts.
 *
 * Gestures: one finger (or mouse) drags to pan, two fingers pinch to zoom,
 * the mouse wheel zooms toward the cursor, and a tap that did not move selects
 * a hex. The camera math lives in layout.ts so it can be unit-tested.
 */
import Phaser from 'phaser';
import riverCrossing from '../data/maps/river-crossing.json';
import { arcOfSide } from '../engine/facing';
import { DIRECTIONS, type Hex, axialToOffset, neighbor, offsetToAxial } from '../engine/hex';
import { type GameMap, type MapFile, cellAt, isOnMap, loadMap } from '../engine/map';
import { type MatchState, createMatch, unitAt } from '../engine/unit';
import {
  type Plan,
  clearOrder,
  confirm,
  newPlan,
  plannedFacing,
  selectedRange,
  selectedUnit,
  tap,
} from './planning';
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
import { ARC_TINT, OWNER_STYLE, drawOrderBadge, drawToken, facingAngle } from './tokens';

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
/** Board → HUD: the plan changed. Payload: PlanStatus. */
export const PLAN_CHANGED = 'plan-changed';
/** HUD → board: clear the selected unit's order. */
export const CLEAR_ORDER = 'clear-order';
/** HUD → board: the player confirms their orders. */
export const CONFIRM_ORDERS = 'confirm-orders';

export interface PlanStatus {
  readonly ordered: number;
  readonly units: number;
  readonly selectedHasOrder: boolean;
  readonly confirmed: boolean;
}

export class BoardScene extends Phaser.Scene {
  private map!: GameMap;
  private match!: MatchState;
  private board!: Size;
  private highlight!: Phaser.GameObjects.Graphics;
  private tokens!: Phaser.GameObjects.Graphics;
  private orderLayer!: Phaser.GameObjects.Graphics;
  private facingLayer!: Phaser.GameObjects.Graphics;
  /** Until pass-and-play arrives, Blue (player A) plans and Red stands still. */
  private plan: Plan = newPlan('A');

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
    this.orderLayer = this.add.graphics();
    this.tokens = this.add.graphics();
    this.facingLayer = this.add.graphics();
    this.drawUnits();

    this.input.addPointer(1);
    this.input.on(Phaser.Input.Events.POINTER_DOWN, this.onDown, this);
    this.input.on(Phaser.Input.Events.POINTER_MOVE, this.onMove, this);
    this.input.on(Phaser.Input.Events.POINTER_UP, this.onUp, this);
    this.input.on(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.onUp, this);
    this.input.on(Phaser.Input.Events.POINTER_WHEEL, this.onWheel, this);

    this.layout();
    this.scale.on(Phaser.Scale.Events.RESIZE, this.layout, this);
    this.game.events.on(CLEAR_ORDER, this.onClearOrder, this);
    this.game.events.on(CONFIRM_ORDERS, this.onConfirm, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.layout, this);
      this.game.events.off(CLEAR_ORDER, this.onClearOrder, this);
      this.game.events.off(CONFIRM_ORDERS, this.onConfirm, this);
    });

    this.scene.launch('hud', { mapName: this.map.name });
    this.time.delayedCall(0, () => this.emitPlan());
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

  private hexPoint(h: Hex): Point {
    const { col, row } = axialToOffset(h);
    return cellCenter(col, row, HEX_SIZE);
  }

  private drawUnits(): void {
    this.tokens.clear();
    const selected = selectedUnit(this.match, this.plan);
    for (const unit of this.match.units) {
      const c = this.hexPoint(unit.position);
      drawToken(this.tokens, unit, c, HEX_SIZE, selected?.id === unit.id);
      if (this.plan.orders[unit.id] !== undefined) drawOrderBadge(this.tokens, c, HEX_SIZE);
    }
  }

  /** Path arrows for Move orders, and ghost wedges for the facing each unit will end on. */
  private drawOrders(): void {
    const g = this.orderLayer;
    g.clear();
    const ghosts = this.facingLayer;
    ghosts.clear();
    for (const unit of this.match.units) {
      const order = this.plan.orders[unit.id];
      if (order === undefined) continue;
      const style = OWNER_STYLE[unit.owner];
      let end = unit.position;
      if (order.kind === 'move') {
        const points = order.path.map((h) => this.hexPoint(h));
        g.lineStyle(HEX_SIZE * 0.2, 0x1b1b1b, 0.55);
        strokePolyline(g, points);
        g.lineStyle(HEX_SIZE * 0.12, style.edge, 1);
        strokePolyline(g, points);
        end = order.path[order.path.length - 1]!;
        g.fillStyle(style.fill, 0.9);
        g.lineStyle(HEX_SIZE * 0.05, style.edge, 1);
        g.fillCircle(this.hexPoint(end).x, this.hexPoint(end).y, HEX_SIZE * 0.22);
        g.strokeCircle(this.hexPoint(end).x, this.hexPoint(end).y, HEX_SIZE * 0.22);
      }
      // Ghost wedge: where the unit will face at the end of its order.
      const c = this.hexPoint(end);
      const a = facingAngle(plannedFacing(this.match, this.plan, unit));
      const tip = {
        x: c.x + Math.cos(a) * HEX_SIZE * 0.92,
        y: c.y + Math.sin(a) * HEX_SIZE * 0.92,
      };
      const base = HEX_SIZE * 0.6;
      // Drawn above the tokens so it shows over the unit's current wedge.
      ghosts.fillStyle(BOARD.highlight, 1);
      ghosts.lineStyle(HEX_SIZE * 0.04, 0x1b1b1b, 0.9);
      ghosts.fillTriangle(
        tip.x,
        tip.y,
        c.x + Math.cos(a - 0.45) * base,
        c.y + Math.sin(a - 0.45) * base,
        c.x + Math.cos(a + 0.45) * base,
        c.y + Math.sin(a + 0.45) * base,
      );
      ghosts.strokeTriangle(
        tip.x,
        tip.y,
        c.x + Math.cos(a - 0.45) * base,
        c.y + Math.sin(a - 0.45) * base,
        c.x + Math.cos(a + 0.45) * base,
        c.y + Math.sin(a + 0.45) * base,
      );
    }
  }

  /** Selection overlay: reachable hexes for your unit, arcs for an enemy, a ring for ground. */
  private drawSelection(tappedHex: Hex | null): void {
    const g = this.highlight;
    g.clear();
    const unit = selectedUnit(this.match, this.plan);
    if (unit !== null) {
      const range = selectedRange(this.match, this.plan);
      if (range.size > 0) {
        for (const reach of range.values()) {
          g.fillStyle(reach.contact ? 0xffb74d : 0xffffff, reach.contact ? 0.5 : 0.38);
          tracePolygon(g, hexCorners(this.hexPoint(reach.hex), HEX_SIZE * 0.96));
          g.fillPath();
        }
      } else {
        for (const side of DIRECTIONS) {
          const n = neighbor(unit.position, side);
          if (!isOnMap(this.map, n)) continue;
          g.fillStyle(ARC_TINT[arcOfSide(unit.facing, side)], 0.45);
          tracePolygon(g, hexCorners(this.hexPoint(n), HEX_SIZE));
          g.fillPath();
        }
      }
    } else if (tappedHex !== null) {
      g.lineStyle(HEX_SIZE * 0.12, BOARD.highlight, 1);
      tracePolygon(g, hexCorners(this.hexPoint(tappedHex), HEX_SIZE * 0.94));
      g.strokePath();
    }
  }

  private onTap(hex: Hex | null): void {
    this.plan = tap(this.match, this.plan, hex);
    this.redraw(hex);
    if (hex === null) {
      this.game.events.emit(HEX_SELECTED, null);
    } else {
      const { col, row } = axialToOffset(hex);
      const cell = cellAt(this.map, hex)!;
      const unit = unitAt(this.match, hex) ?? null;
      this.game.events.emit(HEX_SELECTED, { hex, col, row, cell, unit });
    }
  }

  private redraw(tappedHex: Hex | null = null): void {
    this.drawSelection(tappedHex);
    this.drawOrders();
    this.drawUnits();
    this.emitPlan();
  }

  private emitPlan(): void {
    const own = this.match.units.filter((u) => u.owner === this.plan.player);
    const selected = selectedUnit(this.match, this.plan);
    const status: PlanStatus = {
      ordered: own.filter((u) => this.plan.orders[u.id] !== undefined).length,
      units: own.length,
      selectedHasOrder: selected !== null && this.plan.orders[selected.id] !== undefined,
      confirmed: this.plan.confirmed,
    };
    this.game.events.emit(PLAN_CHANGED, status);
  }

  private onClearOrder(): void {
    if (this.plan.selected === null || this.plan.confirmed) return;
    this.plan = clearOrder(this.plan, this.plan.selected);
    this.redraw();
  }

  private onConfirm(): void {
    this.plan = confirm(this.plan);
    this.redraw();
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
    // Touches on a HUD button belong to the button, not the board.
    if (this.scene.get('hud').input.hitTestPointer(pointer).length > 0) return;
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
      this.onTap(cell === null ? null : offsetToAxial(cell));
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

function strokePolyline(g: Phaser.GameObjects.Graphics, points: Point[]): void {
  g.beginPath();
  points.forEach((pt, i) => (i === 0 ? g.moveTo(pt.x, pt.y) : g.lineTo(pt.x, pt.y)));
  g.strokePath();
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
