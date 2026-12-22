/**
 * The battlefield: draws a loaded map (terrain, elevation) and the units, fits
 * it on screen, lets the player zoom, pan and tap, and shows the orders being
 * planned (reachable hexes, path arrows, final facings). What each tap does
 * is decided in planning.ts; whose turn it is, in hotseat.ts. After both
 * players confirm, it plays the turn back tick by tick.
 *
 * Gestures: one finger (or mouse) drags to pan, two fingers pinch to zoom,
 * the mouse wheel zooms toward the cursor, and a tap that did not move selects
 * a hex. The camera math lives in layout.ts so it can be unit-tested.
 */
import Phaser from 'phaser';
import { type Facing, arcOfSide } from '../engine/facing';
import {
  DIRECTIONS,
  type Hex,
  axialToOffset,
  hexKey,
  neighbor,
  offsetToAxial,
} from '../engine/hex';
import { type GameMap, type PlayerId, cellAt, isOnMap, opponent } from '../engine/map';
import { MAPS, mapById } from './maps';
import type { MatchSetup } from './PrepScene';
import type { Order } from '../engine/orders';
import type { TurnEvent } from '../engine/resolve';
import { type MatchState, type Unit, isOnBoard, unitAt } from '../engine/unit';
import { fogOn, ghosts, viewFor, visibleHexes } from '../engine/vision';
import {
  type Loop,
  type Phase,
  confirmDeployment,
  confirmOrders,
  handOverDone,
  playbackDone,
  timeRanOut,
} from './hotseat';
import { type Clock, newClock, setPaused, startTurnTimer, tick } from './clock';
import type { MatchResult } from '../engine/victory';
import { GENERAL_IDS, sizes, units } from '../data';
import { allPlaced } from '../engine/deploy';
import {
  type Deploy,
  armyOf,
  autoDeployAll,
  deployView,
  newDeploy,
  pickFromRoster,
  rotateSelected,
  sendToRoster,
  tapHex,
  undo,
} from './deployment';
import { freshMatch } from './home';
import {
  type Plan,
  clearOrder,
  confirm,
  newPlan,
  friendlyFireRisk,
  orderPath,
  plannedFacing,
  selectedDisengage,
  selectedRange,
  selectedAttackTargets,
  selectedPursueTargets,
  predictedFlights,
  selectedFaceFrom,
  selectedTargets,
  selectedUnit,
  tap,
  type Action,
  type Mode,
  availableActions,
  backToMenu,
  chooseAction,
  unorderedUnits,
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
import { ARC_TINT, OWNER_STYLE, drawGhost, drawOrderBadge, drawToken, facingAngle } from './tokens';

/** Hex radius in world pixels. The camera zoom scales it to the screen. */
const HEX_SIZE = 48;
/** Height of the HUD bar at the top of the screen, in canvas pixels. */
export const HEADER_HEIGHT = px(34);
/** While deploying, the board leaves this much room on the left for the "To place" list. */
export const DEPLOY_ROSTER_WIDTH = px(190);
/**
 * The board always leaves this much room at the bottom for the buttons
 * (Restart, Confirm, the deployment buttons), so none of them covers a hex.
 */
export const BOTTOM_BAR_HEIGHT = px(52);
/** Space kept around the board when it is fitted to the screen. */
const FIT_MARGIN = px(8);
/** Largest zoom: a hex about 100 CSS pixels across. */
const MAX_HEX_ON_SCREEN = px(50);
/** A finger must move this far before a touch counts as a drag. */
const DRAG_THRESHOLD = px(8);

/** How long the "thinking" note shows before the AI plans, so it is drawn first. */
const AI_THINKING_DELAY_MS = 60;

export const HEX_SELECTED = 'hex-selected';
/** Board → HUD: the plan changed. Payload: PlanStatus. */
export const PLAN_CHANGED = 'plan-changed';
/** HUD → board: clear the selected unit's order. */
export const CLEAR_ORDER = 'clear-order';
/** HUD → board: the player confirms their orders. */
export const CONFIRM_ORDERS = 'confirm-orders';
/** Board → HUD: the turn loop moved on. Payload: PhaseStatus. */
export const PHASE_CHANGED = 'phase-changed';
/** HUD → board: the player the device was handed to is ready. */
export const HANDOVER_DONE = 'handover-done';
/** HUD → board: start the match again from the starting layout. */
export const RESTART = 'restart';
/** HUD → board: leave the match for the home screen (end screen). */
export const GO_HOME = 'go-home';
/** HUD → board: pause or resume the game and its timers. Payload: boolean (paused). */
export const SET_PAUSED = 'set-paused';
/** Board → HUD: the timers changed. Payload: Clock. */
export const CLOCK_CHANGED = 'clock-changed';

/** The longest gap between two frames the timers count, in milliseconds. */
const MAX_FRAME_GAP_MS = 1000;
/** How long one movement tick takes to play back, in milliseconds. */
const TICK_MS = 260;
/** Pause after the last tick before the hand-over screen. */
const PLAYBACK_END_MS = 700;
/** How long each combat phase (volleys, shock, melee) stays on screen. */
const COMBAT_PHASE_MS = 900;
/** HUD → board: an action was picked from the selected unit's menu. Payload: Action. */
export const ACTION_CHOSEN = 'action-chosen';
/** HUD → board: leave the current action and show the menu again. */
export const BACK_TO_MENU = 'back-to-menu';

/** Board → HUD: the deployment changed. Payload: DeployStatus. */
export const DEPLOY_CHANGED = 'deploy-changed';
/** HUD → board: a deployment button was tapped. Payload: DeployAction. */
export const DEPLOY_ACTION = 'deploy-action';
/** Board → HUD: the AI is planning its turn (issue #51). Payload: the AI's side. */
export const AI_THINKING = 'ai-thinking';

export interface DeployStatus {
  /** Units still to place, by army index. */
  readonly roster: readonly { readonly index: number; readonly label: string }[];
  readonly selected: number | null;
  /** The selected unit is on the board (so it can be rotated or sent back). */
  readonly selectedPlaced: boolean;
  readonly canUndo: boolean;
  readonly complete: boolean;
}

export type DeployAction =
  | { readonly kind: 'pick'; readonly index: number }
  | { readonly kind: 'rotate'; readonly by: 1 | -1 }
  | { readonly kind: 'roster' | 'auto' | 'undo' | 'confirm' };

export interface PhaseStatus {
  readonly phase: Phase['kind'];
  /** The planning player, or the one the device goes to. Null during playback. */
  readonly player: PlayerId | null;
  readonly turn: number;
  /** True until both players have placed their units (deployment hand-overs too). */
  readonly deploying: boolean;
  /** Once the match is over: who won and why. */
  readonly result: MatchResult | null;
  /** The match as it ended, for the end screen; null before then. */
  readonly final: MatchState | null;
}

/** Where a unit is drawn during playback, when that differs from its state. */
interface Shown {
  readonly point: Point;
  readonly facing: Facing;
}

export interface PlanStatus {
  readonly ordered: number;
  readonly units: number;
  readonly selectedHasOrder: boolean;
  readonly confirmed: boolean;
  /** The selected unit's order menu (empty when no menu shows). */
  readonly actions: readonly Action[];
  /** The action waiting for a tap on the board, if any. */
  readonly mode: Mode | null;
  /** Where the selected unit is on screen, in canvas pixels, for placing the menu. */
  readonly unitAt: Point | null;
  /** Your steady units with no order yet. */
  readonly unordered: number;
  /** The selected archers' volley will land on one of your own units. */
  readonly friendlyFire: boolean;
}

export class BoardScene extends Phaser.Scene {
  private map!: GameMap;
  private loop!: Loop;
  private board!: Size;
  private highlight!: Phaser.GameObjects.Graphics;
  private fogLayer!: Phaser.GameObjects.Graphics;
  private ghostLabels: Phaser.GameObjects.Text[] = [];
  private tokens!: Phaser.GameObjects.Graphics;
  private orderLayer!: Phaser.GameObjects.Graphics;
  private facingLayer!: Phaser.GameObjects.Graphics;
  private plan: Plan = newPlan('A');
  private lastStatus: PlanStatus | null = null;
  /** The state drawn on the board: the match, or the turn's start during playback. */
  private shown!: MatchState;
  private override = new Map<string, Shown>();
  private contactLayer!: Phaser.GameObjects.Graphics;
  private combatLayer!: Phaser.GameObjects.Graphics;

  private zoom = 1;
  private center: Point = { x: 0, y: 0 };
  private atFit = true;
  /** Screen space kept free of the board (the deployment panels). */
  private inset = { left: 0, bottom: BOTTOM_BAR_HEIGHT };

  /** Touches and mouse buttons currently down, by pointer id, in screen pixels. */
  private down = new Map<number, Point>();
  private dragStart: Point | null = null;
  private dragging = false;
  private gestureHadTwoFingers = false;

  constructor() {
    super('board');
  }

  /** The map and armies from the prep screen; kept so Restart replays the same setup. */
  private setup: MatchSetup | null = null;

  /** The turn, player and match timers (GDD → Timers & win conditions). */
  private clock: Clock = newClock();

  create(data?: Partial<MatchSetup>): void {
    // Phaser reuses this object when the scene starts again (a new match from
    // the home screen), so clear everything left from the last match (issue #7).
    this.ghostLabels = [];
    this.override = new Map();
    this.down = new Map();
    this.dragStart = null;
    this.dragging = false;
    this.gestureHadTwoFingers = false;
    this.zoom = 1;
    this.center = { x: 0, y: 0 };
    this.atFit = true;
    this.inset = { left: 0, bottom: BOTTOM_BAR_HEIGHT };
    this.lastStatus = null;
    this.deploy = null;
    this.sight = null;
    this.playbackAt = null;
    this.lastFrame = null;
    this.thinking = false;
    // Started from the prep screen with a map and armies; otherwise the first
    // map with its default armies.
    this.setup =
      data?.mapId === undefined
        ? null
        : { mapId: data.mapId, armies: data.armies ?? {}, ai: data.ai ?? null };
    this.map = this.setup === null ? MAPS[0]! : mapById(this.setup.mapId);
    const px = boardPixelSize(this.map.width, this.map.height, HEX_SIZE);
    this.board = { width: px.x, height: px.y };

    this.drawMap();
    this.fogLayer = this.add.graphics();
    this.highlight = this.add.graphics();
    this.orderLayer = this.add.graphics();
    this.tokens = this.add.graphics();
    this.facingLayer = this.add.graphics();
    this.contactLayer = this.add.graphics();
    this.combatLayer = this.add.graphics();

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
    this.game.events.on(HANDOVER_DONE, this.onHandOverDone, this);
    this.game.events.on(ACTION_CHOSEN, this.onAction, this);
    this.game.events.on(BACK_TO_MENU, this.onBack, this);
    this.game.events.on(RESTART, this.startMatch, this);
    this.game.events.on(DEPLOY_ACTION, this.onDeployAction, this);
    this.game.events.on(GO_HOME, this.onGoHome, this);
    this.game.events.on(SET_PAUSED, this.onSetPaused, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.layout, this);
      this.game.events.off(CLEAR_ORDER, this.onClearOrder, this);
      this.game.events.off(CONFIRM_ORDERS, this.onConfirm, this);
      this.game.events.off(HANDOVER_DONE, this.onHandOverDone, this);
      this.game.events.off(ACTION_CHOSEN, this.onAction, this);
      this.game.events.off(BACK_TO_MENU, this.onBack, this);
      this.game.events.off(RESTART, this.startMatch, this);
      this.game.events.off(DEPLOY_ACTION, this.onDeployAction, this);
      this.game.events.off(GO_HOME, this.onGoHome, this);
      this.game.events.off(SET_PAUSED, this.onSetPaused, this);
    });

    this.scene.launch('hud', { mapName: this.map.name });
    this.startMatch();
  }

  private get match(): MatchState {
    return this.loop.match;
  }

  /** The match as the planning player knows it: hidden enemies left out (fog of war). */
  private get known(): MatchState {
    return viewFor(this.match, this.plan.player);
  }

  /** Whose view the board shows: the planner, the replay's viewer, or null for everything. */
  private get viewer(): PlayerId | null {
    const phase = this.loop.phase;
    if (!fogOn(this.match)) return null;
    if (phase.kind === 'planning') return phase.player;
    if (phase.kind === 'playback') return phase.viewer;
    return null;
  }

  /** A new match from the map's starting layout, with a fresh seed for its rolls. */
  private startMatch(): void {
    this.tweens.killAll();
    this.time.removeAllEvents();
    this.time.paused = false;
    // The timers are on unless the page address says ?timers=off (for testing, like ?fog=off).
    this.clock = newClock(new URLSearchParams(window.location.search).get('timers') !== 'off');
    // The engine stays deterministic: the seed is picked once here and stored in the state.
    const seed = Math.floor(Math.random() * 0x7fffffff);
    // Against the AI, every match (Restart and Play again too) draws its
    // general afresh, so a rematch doesn't face the same hidden general.
    const ai = this.setup?.ai ?? null;
    if (this.setup !== null && ai !== null) {
      const army = this.setup.armies[ai];
      const general = GENERAL_IDS[Math.floor(Math.random() * GENERAL_IDS.length)]!;
      if (army !== undefined)
        this.setup = {
          ...this.setup,
          armies: { ...this.setup.armies, [ai]: { ...army, general } },
        };
    }
    // Fog of war is on unless the page address says ?fog=off (for testing, Nathan 2026-12-10).
    const fog = new URLSearchParams(window.location.search).get('fog') !== 'off';
    // From the prep screen, each player places their units by hand first (issue #8).
    // Against the AI, it plays its side from its own view (issue #51).
    this.loop = freshMatch(
      this.map,
      seed,
      fog,
      this.setup?.armies,
      this.setup !== null,
      this.setup?.ai ?? null,
    );
    this.enterPhase();
  }

  // -------------------------------------------------------------------------
  // Turn loop
  // -------------------------------------------------------------------------

  private enterPhase(): void {
    const phase = this.loop.phase;
    this.deploy =
      phase.kind === 'deploy' ? newDeploy(phase.player, armyOf(this.match, phase.player)) : null;
    const inset =
      this.deploy !== null
        ? { left: DEPLOY_ROSTER_WIDTH, bottom: BOTTOM_BAR_HEIGHT }
        : { left: 0, bottom: BOTTOM_BAR_HEIGHT };
    if (inset.left !== this.inset.left || inset.bottom !== this.inset.bottom) {
      this.inset = inset;
      this.atFit = true;
      this.layout();
    }
    this.shown =
      phase.kind === 'playback'
        ? phase.from
        : this.deploy !== null
          ? deployView(this.match, this.deploy)
          : this.match;
    this.playbackAt = null;
    this.override.clear();
    this.contactLayer.clear();
    this.combatLayer.clear();
    // A fresh plan each time: nothing from the previous player stays drawn.
    this.plan = newPlan(
      phase.kind === 'planning'
        ? phase.player
        : phase.kind === 'playback' && phase.viewer !== null
          ? phase.viewer
          : 'A',
    );
    this.updateSight(this.shown);
    this.redraw();
    this.game.events.emit(HEX_SELECTED, null);
    // Each player gets a fresh 1:30 to give their orders.
    if (phase.kind === 'planning') this.clock = startTurnTimer(this.clock);
    const status: PhaseStatus = {
      phase: phase.kind,
      player:
        phase.kind === 'planning' || phase.kind === 'deploy'
          ? phase.player
          : phase.kind === 'handover'
            ? phase.to
            : null,
      turn: phase.kind === 'playback' ? phase.from.turn : this.match.turn,
      deploying: this.loop.toDeploy.length > 0,
      result: phase.kind === 'ended' ? phase.result : null,
      final: phase.kind === 'ended' ? this.match : null,
    };
    // Deferred so the HUD scene has finished creating on the first call.
    this.time.delayedCall(0, () => {
      this.game.events.emit(PHASE_CHANGED, status);
      this.game.events.emit(CLOCK_CHANGED, this.clock);
      this.emitPlan();
      if (this.deploy !== null) this.emitDeploy();
    });
    if (phase.kind === 'playback') this.playBack(phase.events);
  }

  // -------------------------------------------------------------------------
  // Deployment (issue #8)

  /** The deploying player's placements, during the deploy phase. */
  private deploy: Deploy | null = null;

  private onDeployAction(action: DeployAction): void {
    const d = this.deploy;
    if (d === null) return;
    if (action.kind === 'confirm') {
      if (!allPlaced(d.slots)) return;
      this.loop = confirmDeployment(this.loop, d.slots);
      this.enterPhase();
      return;
    }
    this.setDeploy(
      action.kind === 'pick'
        ? pickFromRoster(d, action.index)
        : action.kind === 'rotate'
          ? rotateSelected(d, action.by)
          : action.kind === 'roster'
            ? sendToRoster(d)
            : action.kind === 'auto'
              ? autoDeployAll(this.map, d)
              : undo(d),
    );
  }

  private setDeploy(d: Deploy): void {
    this.deploy = d;
    this.shown = deployView(this.match, d);
    this.drawDeployZone();
    this.drawUnits();
    this.emitDeploy();
  }

  /** Dims every hex outside the zone and marks the selected unit's hex. */
  private drawDeployZone(): void {
    const d = this.deploy;
    const g = this.highlight;
    g.clear();
    this.fogLayer.clear();
    if (d === null) return;
    this.fogLayer.fillStyle(0x0b0f0a, 0.5);
    for (let row = 0; row < this.map.height; row++) {
      for (let col = 0; col < this.map.width; col++) {
        if (cellAt(this.map, offsetToAxial({ col, row }))?.zone === d.player) continue;
        tracePolygon(this.fogLayer, hexCorners(cellCenter(col, row, HEX_SIZE), HEX_SIZE));
        this.fogLayer.fillPath();
      }
    }
    const p = d.selected === null ? null : d.slots[d.selected];
    if (p !== null && p !== undefined) {
      g.lineStyle(HEX_SIZE * 0.12, BOARD.highlight, 1);
      tracePolygon(g, hexCorners(this.hexPoint(p.position), HEX_SIZE * 0.94));
      g.strokePath();
    }
  }

  private emitDeploy(): void {
    const d = this.deploy;
    if (d === null) return;
    const status: DeployStatus = {
      roster: d.army.units.flatMap((u, index) =>
        d.slots[index] === null
          ? [{ index, label: `${sizes[u.size].name} ${units[u.type].name}` }]
          : [],
      ),
      selected: d.selected,
      selectedPlaced: d.selected !== null && d.slots[d.selected] !== null,
      canUndo: d.history.length > 0,
      complete: allPlaced(d.slots),
    };
    this.game.events.emit(DEPLOY_CHANGED, status);
  }

  private get planning(): boolean {
    return this.loop.phase.kind === 'planning';
  }

  /** True while the AI works out its orders after the person confirmed. */
  private thinking = false;

  private onConfirm(): void {
    if (!this.planning || this.clock.paused || this.thinking) return;
    this.plan = confirm(this.plan);
    const orders = Object.values(this.plan.orders);
    if (this.loop.ai === null) {
      this.loop = confirmOrders(this.loop, orders);
      this.enterPhase();
      return;
    }
    // The AI takes a moment to plan: say so, and let the screen draw it first.
    this.thinking = true;
    this.game.events.emit(AI_THINKING, this.loop.ai);
    this.time.delayedCall(AI_THINKING_DELAY_MS, () => {
      this.thinking = false;
      this.loop = confirmOrders(this.loop, orders);
      this.enterPhase();
    });
  }

  // -------------------------------------------------------------------------
  // Timers and pause (GDD → Timers & win conditions; pause: Nathan, 2026-12-13)
  // -------------------------------------------------------------------------

  /** Wall-clock time of the last frame, in milliseconds. */
  private lastFrame: number | null = null;

  /**
   * Phaser calls this every frame. The timers follow the wall clock rather
   * than Phaser's smoothed frame time, which runs slow when frames are slow.
   * A gap of more than a second (the tab was hidden, the phone slept) counts
   * as one second, so leaving the game doesn't burn a player's time.
   */
  override update(): void {
    if (this.loop === undefined) return;
    const now = performance.now();
    const delta = this.lastFrame === null ? 0 : Math.min(MAX_FRAME_GAP_MS, now - this.lastFrame);
    this.lastFrame = now;
    const before = this.clock;
    const { clock, expired } = tick(this.clock, this.loop.phase, delta);
    this.clock = clock;
    if (expired.matchUp) this.loop = timeRanOut(this.loop, 'match');
    if (expired.playerUp !== null) this.loop = timeRanOut(this.loop, expired.playerUp);
    if (clock !== before) this.game.events.emit(CLOCK_CHANGED, clock);
    // Out of time: the orders given so far are sent; units without a new
    // order repeat their last one (GDD).
    if (expired.ordersDue && this.planning) this.onConfirm();
  }

  private onSetPaused(paused: boolean): void {
    if (this.loop === undefined || this.loop.phase.kind === 'ended') return;
    this.clock = setPaused(this.clock, paused);
    // Pause the game too: a replay stops where it is.
    this.time.paused = paused;
    if (paused) this.tweens.pauseAll();
    else this.tweens.resumeAll();
    this.game.events.emit(CLOCK_CHANGED, this.clock);
  }

  /** From the end screen: back to the title, leaving nothing of this match behind. */
  private onGoHome(): void {
    this.tweens.killAll();
    this.time.removeAllEvents();
    this.scene.stop('hud');
    this.scene.start('home');
  }

  private onAction(action: Action): void {
    if (!this.planning) return;
    this.plan = chooseAction(this.known, this.plan, action);
    this.redraw();
  }

  private onBack(): void {
    if (!this.planning) return;
    this.plan = backToMenu(this.plan);
    this.redraw();
  }

  private onHandOverDone(): void {
    this.loop = handOverDone(this.loop);
    this.enterPhase();
  }

  /** Animate the turn tick by tick, then hand the device back. */
  private playBack(events: readonly TurnEvent[]): void {
    const at = new Map<string, { hex: Hex; facing: Facing }>(
      this.shown.units.map((u) => [u.id, { hex: u.position, facing: u.facing }]),
    );
    this.playbackAt = at;
    // Routing units flee first, one step at a time, before anyone else moves.
    const fled = events.filter((e) => e.kind === 'fled');
    const steps: TurnEvent[][] = [];
    const count = new Map<string, number>();
    for (const e of fled) {
      const n = count.get(e.unitId) ?? 0;
      count.set(e.unitId, n + 1);
      (steps[n] ??= []).push(e);
    }
    const playFlight = (i: number): void => {
      if (i >= steps.length) {
        this.playMoves(events, at);
        return;
      }
      this.tweenSteps(steps[i]!, at, () => playFlight(i + 1));
    };
    playFlight(0);
  }

  /** One batch of steps (moves or flights) animated together. */
  private tweenSteps(
    batch: readonly TurnEvent[],
    at: Map<string, { hex: Hex; facing: Facing }>,
    done: () => void,
  ): void {
    const stepsOf = batch.filter(
      (e): e is Extract<TurnEvent, { kind: 'moved' | 'fled' }> =>
        e.kind === 'moved' || e.kind === 'fled',
    );
    this.tweens.addCounter({
      from: 0,
      to: 1,
      duration: TICK_MS,
      ease: 'Sine.easeInOut',
      onUpdate: (tween) => {
        const t = tween.getValue() ?? 1;
        for (const e of stepsOf) {
          const a = this.hexPoint(e.from);
          const b = this.hexPoint(e.to);
          this.override.set(e.unitId, {
            point: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t },
            facing: e.facing,
          });
        }
        this.drawUnits();
      },
      onComplete: () => {
        for (const e of stepsOf) at.set(e.unitId, { hex: e.to, facing: e.facing });
        // With fog on, the viewer's sight follows their own units step by step.
        if (this.viewer !== null && stepsOf.length > 0) this.updateSightFrom(at);
        done();
      },
    });
  }

  private playMoves(
    events: readonly TurnEvent[],
    at: Map<string, { hex: Hex; facing: Facing }>,
  ): void {
    const lastTick = Math.max(0, ...events.map((e) => ('tick' in e ? e.tick : 0)));
    const playTick = (tick: number): void => {
      if (tick > lastTick) {
        // Facings ordered at the end of a path, and Hold rotations.
        for (const e of events) {
          if (e.kind !== 'turned') continue;
          const u = at.get(e.unitId)!;
          this.override.set(e.unitId, { point: this.hexPoint(u.hex), facing: e.facing });
        }
        this.drawUnits();
        this.playCombat(events, at, () => {
          // Show the units' endurance and HP after the fighting.
          this.shown = this.match;
          this.playbackAt = null;
          this.updateSight(this.match);
          this.drawUnits();
          const labels = this.showStatusChanges(events, at);
          // Leave time to read "Routed!" and the like before the hand-over.
          const pause =
            labels > 0 ? Math.max(PLAYBACK_END_MS, COMBAT_PHASE_MS + 300) : PLAYBACK_END_MS;
          this.time.delayedCall(pause, () => {
            this.loop = playbackDone(this.loop);
            this.enterPhase();
          });
        });
        return;
      }
      const moves = events.filter((e) => e.kind === 'moved' && e.tick === tick);
      const contacts = events.filter((e) => e.kind === 'contact' && e.tick === tick);
      this.tweenSteps(moves, at, () => {
        for (const e of contacts) {
          if (e.kind === 'contact') this.drawContact(at.get(e.unitId)!.hex);
        }
        playTick(tick + 1);
      });
    };
    playTick(1);
  }

  /**
   * Volleys, then shock, then melee, one phase at a time: a line from attacker
   * to target and the damage dealt floating over the target.
   */
  private playCombat(
    events: readonly TurnEvent[],
    at: Map<string, { hex: Hex; facing: Facing }>,
    done: () => void,
  ): void {
    const phases = (['volley', 'shock', 'melee'] as const)
      .map((kind) => events.filter((e) => e.kind === kind))
      .filter((list) => list.length > 0);
    const step = (i: number): void => {
      if (i >= phases.length) {
        this.combatLayer.clear();
        done();
        return;
      }
      this.combatLayer.clear();
      for (const e of phases[i]!) {
        if (e.kind !== 'volley' && e.kind !== 'shock' && e.kind !== 'melee') continue;
        const from = this.hexPoint(at.get(e.unitId)!.hex);
        const targetHex =
          e.kind === 'volley' ? e.target : e.targetId !== null ? at.get(e.targetId)!.hex : null;
        if (targetHex === null) continue;
        // Fog of war: the viewer sees a line only from an attacker they can see,
        // and the damage only where they can see the target (always on their own units).
        const mine = this.viewer === null || this.ownerOf(e.unitId) === this.viewer;
        const attackerSeen = mine || this.sees(at.get(e.unitId)!.hex);
        const targetMine = e.targetId !== null && this.ownerOf(e.targetId) === this.viewer;
        const targetSeen = this.viewer === null || targetMine || this.sees(targetHex);
        if (!attackerSeen && !targetSeen) continue;
        const to = this.hexPoint(targetHex);
        const color = e.kind === 'volley' ? 0xfff3c4 : e.kind === 'shock' ? 0xffb74d : 0xff5252;
        if (attackerSeen) {
          this.combatLayer.lineStyle(HEX_SIZE * 0.08, color, 0.9);
          strokePolyline(this.combatLayer, [from, to]);
        }
        const hit = !targetSeen
          ? '?'
          : e.kind === 'volley' && e.targetId === null
            ? 'miss'
            : `−${Math.round(e.amount)}`;
        this.floatText(to, hit, e.kind === 'shock' ? '#ffb74d' : '#ffffff');
      }
      this.time.delayedCall(COMBAT_PHASE_MS, () => step(i + 1));
    };
    step(0);
  }

  /** Routs, rallies and losses at the end of the turn, as words over the units. */
  private showStatusChanges(
    events: readonly TurnEvent[],
    at: Map<string, { hex: Hex; facing: Facing }>,
  ): number {
    let shown = 0;
    for (const e of events) {
      const where = 'unitId' in e ? at.get(e.unitId)?.hex : undefined;
      if (where === undefined) continue;
      if (this.viewer !== null && this.ownerOf(e.unitId) !== this.viewer && !this.sees(where))
        continue;
      const label =
        e.kind === 'routed'
          ? ['Routed!', '#ffb74d']
          : e.kind === 'rallied'
            ? ['Rallied', '#a5d6a7']
            : e.kind === 'destroyed'
              ? ['Destroyed', '#ff5252']
              : e.kind === 'left-map'
                ? ['Fled the field', '#ffb74d']
                : e.kind === 'disengaged'
                  ? [`${e.enduranceChange} endurance`, '#ffffff']
                  : e.kind === 'morale' && e.cause === 'routerPassesThrough'
                    ? [`${e.change} disordered`, '#ffb74d']
                    : null;
      if (label === null) continue;
      this.floatText(this.hexPoint(where), label[0]!, label[1]!);
      shown++;
    }
    return shown;
  }

  /** Damage text that rises and fades over a hex. */
  private floatText(at: Point, text: string, color: string): void {
    const label = this.add
      .text(at.x, at.y - HEX_SIZE * 0.3, text, {
        fontFamily: UI.fontFamily,
        fontSize: `${Math.round(HEX_SIZE * 0.5)}px`,
        fontStyle: 'bold',
        color,
        stroke: '#1b1b1b',
        strokeThickness: Math.round(HEX_SIZE * 0.1),
      })
      .setOrigin(0.5, 1)
      .setResolution(3);
    this.tweens.add({
      targets: label,
      y: at.y - HEX_SIZE * 0.9,
      alpha: { from: 1, to: 0 },
      duration: COMBAT_PHASE_MS,
      ease: 'Sine.easeIn',
      onComplete: () => label.destroy(),
    });
  }

  /** A ring around a unit that made contact this turn. */
  private drawContact(h: Hex): void {
    const c = this.hexPoint(h);
    this.contactLayer.lineStyle(HEX_SIZE * 0.1, 0xffb74d, 1);
    this.contactLayer.strokeCircle(c.x, c.y, HEX_SIZE * 0.8);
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

  /** Hexes the viewer can see now (null: everything). */
  private sight: Set<string> | null = null;
  /** Where each unit stands during playback, as the replay goes. */
  private playbackAt: Map<string, { hex: Hex; facing: Facing }> | null = null;

  /** Recompute what the viewer sees, from units standing as in `state`. */
  private updateSight(state: MatchState): void {
    const viewer = this.viewer;
    this.sight = viewer === null ? null : visibleHexes(state, viewer);
    this.drawFog();
  }

  /** Sight during playback, from where every unit stands at this point of the replay. */
  private updateSightFrom(at: Map<string, { hex: Hex; facing: Facing }>): void {
    const units = this.shown.units.map((u) => {
      const p = at.get(u.id);
      return p === undefined ? u : { ...u, position: p.hex, facing: p.facing };
    });
    this.updateSight({ ...this.shown, units });
  }

  private ownerOf(unitId: string): PlayerId | undefined {
    return this.shown.units.find((u) => u.id === unitId)?.owner;
  }

  private sees(h: Hex): boolean {
    return this.sight === null || this.sight.has(hexKey(h));
  }

  private displayedHex(u: Unit): Hex {
    return this.playbackAt?.get(u.id)?.hex ?? u.position;
  }

  /** Shade every hex the viewer cannot see. */
  private drawFog(): void {
    const g = this.fogLayer;
    g.clear();
    if (this.sight === null) return;
    g.fillStyle(0x0b0f0a, 0.45);
    for (let row = 0; row < this.map.height; row++) {
      for (let col = 0; col < this.map.width; col++) {
        const h = offsetToAxial({ col, row });
        if (this.sight.has(hexKey(h))) continue;
        tracePolygon(g, hexCorners(cellCenter(col, row, HEX_SIZE), HEX_SIZE));
        g.fillPath();
      }
    }
  }

  private hexPoint(h: Hex): Point {
    const { col, row } = axialToOffset(h);
    return cellCenter(col, row, HEX_SIZE);
  }

  private drawUnits(): void {
    this.tokens.clear();
    const selected = selectedUnit(this.known, this.plan);
    const viewer = this.viewer;
    // Last-known markers: faded tokens where hidden enemies were last seen,
    // labelled with the turn they were seen.
    for (const label of this.ghostLabels) label.destroy();
    this.ghostLabels = [];
    if (viewer !== null && this.loop.phase.kind === 'planning') {
      for (const g of ghosts(this.match, viewer)) {
        const c = this.hexPoint(g.position);
        drawGhost(this.tokens, opponent(viewer), g, c, HEX_SIZE);
        this.ghostLabels.push(
          this.add
            .text(c.x, c.y + HEX_SIZE * 0.42, `T${g.turn}`, {
              fontFamily: UI.fontFamily,
              fontSize: `${Math.round(HEX_SIZE * 0.3)}px`,
              fontStyle: 'bold',
              color: '#e8e8e8',
              stroke: '#1b1b1b',
              strokeThickness: Math.round(HEX_SIZE * 0.07),
            })
            .setOrigin(0.5, 0.5)
            .setAlpha(0.85)
            .setResolution(3),
        );
      }
    }
    for (const base of this.shown.units) {
      if (!isOnBoard(base)) continue; // destroyed or fled
      const moved = this.override.get(base.id);
      const unit: Unit = moved === undefined ? base : { ...base, facing: moved.facing };
      const hidden = viewer !== null && unit.owner !== viewer;
      if (hidden && !this.sees(this.displayedHex(unit))) continue;
      const c = moved?.point ?? this.hexPoint(unit.position);
      drawToken(this.tokens, unit, c, HEX_SIZE, selected?.id === unit.id, hidden);
      if (this.plan.orders[unit.id] !== undefined) drawOrderBadge(this.tokens, c, HEX_SIZE);
    }
  }

  /** Path arrows for Move orders, and ghost wedges for the facing each unit will end on. */
  private drawOrders(): void {
    const g = this.orderLayer;
    g.clear();
    const ghosts = this.facingLayer;
    ghosts.clear();
    // Where each routing unit will run this turn: a faint dashed arrow (Pursue spec).
    if (this.planning) {
      for (const path of predictedFlights(this.known).values()) {
        const points = path.map((h) => this.hexPoint(h));
        g.lineStyle(HEX_SIZE * 0.08, 0xffffff, 0.75);
        strokeDashed(g, points, HEX_SIZE * 0.25);
        const end = points[points.length - 1]!;
        g.lineStyle(HEX_SIZE * 0.06, 0xffffff, 0.75);
        g.strokeCircle(end.x, end.y, HEX_SIZE * 0.3);
      }
    }
    for (const unit of this.known.units) {
      const order = this.plan.orders[unit.id];
      if (order === undefined) continue;
      const style = OWNER_STYLE[unit.owner];
      if (
        order.kind === 'volley' ||
        order.kind === 'pursue' ||
        (order.kind === 'hold' && order.target !== undefined)
      ) {
        this.drawTargetLine(unit, order);
      }
      if (order.kind === 'volley' && (order.path === undefined || order.path.length < 2)) continue;
      let end = unit.position;
      const path = orderPath(this.known, order);
      if (path !== undefined) {
        const points = path.map((h) => this.hexPoint(h));
        g.lineStyle(HEX_SIZE * 0.2, 0x1b1b1b, 0.55);
        strokePolyline(g, points);
        g.lineStyle(HEX_SIZE * 0.12, style.edge, 1);
        strokePolyline(g, points);
        end = path[path.length - 1]!;
        g.fillStyle(style.fill, 0.9);
        g.lineStyle(HEX_SIZE * 0.05, style.edge, 1);
        g.fillCircle(this.hexPoint(end).x, this.hexPoint(end).y, HEX_SIZE * 0.22);
        g.strokeCircle(this.hexPoint(end).x, this.hexPoint(end).y, HEX_SIZE * 0.22);
      }
      // Ghost wedge: where the unit will face at the end of its order.
      const c = this.hexPoint(end);
      const a = facingAngle(plannedFacing(this.known, this.plan, unit));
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

  /** A red line from a unit to its volley hex or melee target, with a ring on the target. */
  private drawTargetLine(unit: Unit, order: Order): void {
    const g = this.orderLayer;
    let from = unit.position;
    let to: Hex | null = null;
    if (order.kind === 'volley') {
      if (order.path !== undefined && order.path.length > 1)
        from = order.path[order.path.length - 1]!;
      to = order.target;
    } else if (order.kind === 'hold' && order.target !== undefined) {
      to = this.known.units.find((u) => u.id === order.target)?.position ?? null;
    } else if (order.kind === 'pursue') {
      // From the end of the chase to where the target is predicted to run.
      const path = orderPath(this.known, order);
      if (path !== undefined) from = path[path.length - 1]!;
      const flight = predictedFlights(this.known).get(order.target);
      to =
        flight?.[flight.length - 1] ??
        this.known.units.find((u) => u.id === order.target)?.position ??
        null;
    }
    if (to === null) return;
    const a = this.hexPoint(from);
    const b = this.hexPoint(to);
    const danger = order.kind === 'volley' && friendlyFireRisk(this.known, this.plan, unit.id);
    const color = danger ? 0xffb74d : 0xe53935;
    g.lineStyle(HEX_SIZE * 0.09, color, 0.95);
    strokePolyline(g, [a, b]);
    g.lineStyle(HEX_SIZE * (danger ? 0.16 : 0.1), color, 1);
    tracePolygon(g, hexCorners(b, HEX_SIZE * 0.8));
    g.strokePath();
  }

  /** Selection overlay: what the current action can tap, or arcs around the selected unit. */
  private drawSelection(tappedHex: Hex | null): void {
    const g = this.highlight;
    g.clear();
    const unit = selectedUnit(this.known, this.plan);
    const fill = (h: Hex, color: number, alpha: number): void => {
      g.fillStyle(color, alpha);
      tracePolygon(g, hexCorners(this.hexPoint(h), HEX_SIZE * 0.96));
      g.fillPath();
    };
    const ring = (h: Hex, color: number): void => {
      g.lineStyle(HEX_SIZE * 0.1, color, 0.95);
      tracePolygon(g, hexCorners(this.hexPoint(h), HEX_SIZE * 0.8));
      g.strokePath();
    };
    if (unit === null) {
      if (tappedHex !== null) {
        g.lineStyle(HEX_SIZE * 0.12, BOARD.highlight, 1);
        tracePolygon(g, hexCorners(this.hexPoint(tappedHex), HEX_SIZE * 0.94));
        g.strokePath();
      }
      return;
    }
    switch (this.plan.mode) {
      case 'move':
        for (const reach of selectedRange(this.known, this.plan).values()) {
          fill(reach.hex, reach.contact ? 0xffb74d : 0xffffff, reach.contact ? 0.5 : 0.38);
        }
        return;
      case 'shoot':
        for (const h of selectedTargets(this.known, this.plan).values()) fill(h, 0xe53935, 0.4);
        return;
      case 'disengage':
        for (const h of selectedDisengage(this.known, this.plan).values()) {
          fill(h, 0xffffff, 0.3);
          ring(h, 0xffffff);
        }
        return;
      case 'attack':
        for (const e of selectedAttackTargets(this.known, this.plan)) ring(e.position, 0xe53935);
        return;
      case 'pursue':
        for (const e of selectedPursueTargets(this.known, this.plan)) ring(e.position, 0xe53935);
        return;
      case 'face': {
        const from = selectedFaceFrom(this.known, this.plan);
        if (from !== null) {
          for (const side of DIRECTIONS) {
            const n = neighbor(from, side);
            if (isOnMap(this.map, n)) fill(n, 0xffffff, 0.22);
          }
        }
        return;
      }
      default:
        // The menu is showing (or an enemy is being inspected): its arcs.
        for (const side of DIRECTIONS) {
          const n = neighbor(unit.position, side);
          if (!isOnMap(this.map, n)) continue;
          g.fillStyle(ARC_TINT[arcOfSide(unit.facing, side)], 0.45);
          tracePolygon(g, hexCorners(this.hexPoint(n), HEX_SIZE));
          g.fillPath();
        }
    }
  }

  private onTap(hex: Hex | null): void {
    if (this.deploy !== null) {
      if (hex !== null) this.setDeploy(tapHex(this.map, this.deploy, hex));
      return;
    }
    if (!this.planning) return;
    this.plan = tap(this.known, this.plan, hex);
    this.redraw(hex);
    if (hex === null) {
      this.game.events.emit(HEX_SELECTED, null);
    } else {
      const { col, row } = axialToOffset(hex);
      const cell = cellAt(this.map, hex)!;
      const unit = unitAt(this.known, hex) ?? null;
      this.game.events.emit(HEX_SELECTED, {
        hex,
        col,
        row,
        cell,
        unit,
        foggy: unit !== null && unit.owner !== this.plan.player && fogOn(this.match),
      });
    }
  }

  private redraw(tappedHex: Hex | null = null): void {
    if (this.deploy !== null) this.drawDeployZone();
    else this.drawSelection(tappedHex);
    this.drawOrders();
    this.drawUnits();
    this.emitPlan();
  }

  private emitPlan(): void {
    const own = this.known.units.filter(
      (u) => u.owner === this.plan.player && u.status === 'steady',
    );
    const selected = selectedUnit(this.known, this.plan);
    const status: PlanStatus = {
      ordered: own.filter((u) => this.plan.orders[u.id] !== undefined).length,
      units: own.length,
      selectedHasOrder: selected !== null && this.plan.orders[selected.id] !== undefined,
      confirmed: this.plan.confirmed,
      actions: this.plan.mode === null ? availableActions(this.known, this.plan) : [],
      mode: this.plan.mode,
      unitAt: selected === null ? null : this.toScreen(this.hexPoint(selected.position)),
      unordered: unorderedUnits(this.known, this.plan).length,
      friendlyFire: selected !== null && friendlyFireRisk(this.known, this.plan, selected.id),
    };
    this.lastStatus = status;
    this.game.events.emit(PLAN_CHANGED, status);
  }

  /** World pixel to canvas pixel. */
  private toScreen(world: Point): Point {
    return {
      x: (world.x - this.center.x) * this.zoom + this.view.width / 2 + this.inset.left,
      y: (world.y - this.center.y) * this.zoom + this.view.height / 2 + HEADER_HEIGHT,
    };
  }

  private onClearOrder(): void {
    if (this.plan.selected === null || this.plan.confirmed) return;
    this.plan = clearOrder(this.plan, this.plan.selected);
    this.redraw();
  }

  // -------------------------------------------------------------------------
  // Camera
  // -------------------------------------------------------------------------

  private get view(): Size {
    return {
      width: Math.max(1, this.scale.width - this.inset.left),
      height: Math.max(1, this.scale.height - HEADER_HEIGHT - this.inset.bottom),
    };
  }

  private get minZoom(): number {
    return fitZoom(this.board, this.view, FIT_MARGIN);
  }

  private get maxZoom(): number {
    return Math.max(this.minZoom, MAX_HEX_ON_SCREEN / HEX_SIZE);
  }

  /** Re-fit on resize or rotation; keep the player's zoom if they had zoomed in. */
  private layout(): void {
    const view = this.view;
    this.cameras.main.setViewport(this.inset.left, HEADER_HEIGHT, view.width, view.height);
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
    // Keep the order menu next to its unit while the board pans and zooms.
    const status = this.lastStatus;
    const selected = this.loop === undefined ? null : selectedUnit(this.known, this.plan);
    if (status !== null && selected !== null) {
      this.lastStatus = { ...status, unitAt: this.toScreen(this.hexPoint(selected.position)) };
      this.game.events.emit(PLAN_CHANGED, this.lastStatus);
    }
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
    return { x: pointer.x - this.inset.left, y: pointer.y - HEADER_HEIGHT };
  }

  private onDown(pointer: Phaser.Input.Pointer): void {
    if (this.clock.paused) return;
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

/** A dashed polyline: dashes of length `dash` with equal gaps. */
function strokeDashed(g: Phaser.GameObjects.Graphics, points: Point[], dash: number): void {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    for (let d = 0; d < length; d += dash * 2) {
      const t0 = d / length;
      const t1 = Math.min(1, (d + dash) / length);
      g.lineBetween(
        a.x + (b.x - a.x) * t0,
        a.y + (b.y - a.y) * t0,
        a.x + (b.x - a.x) * t1,
        a.y + (b.y - a.y) * t1,
      );
    }
  }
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
