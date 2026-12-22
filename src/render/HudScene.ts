/**
 * The HUD bar across the top of the screen: the map name, the turn and whose
 * turn it is to plan, and what the selected hex is (terrain, elevation,
 * movement cost), the timers and the pause button at the top right. Also the
 * order buttons, the Restart button, the pass-and-play hand-over screen and
 * the end-of-match screen. It sits in its own scene so the board
 * camera's zoom and pan never move it.
 */
import Phaser from 'phaser';
import { type TerrainType, rules, sizes, terrain, units } from '../data';
import type { Cell, PlayerId } from '../engine/map';
import { type Unit, mpOf } from '../engine/unit';
import { enduranceBand } from '../engine/vision';
import { statText } from './format';
import {
  CLEAR_ORDER,
  CONFIRM_ORDERS,
  HANDOVER_DONE,
  DEPLOY_ROSTER_WIDTH,
  HEADER_HEIGHT,
  HEX_SELECTED,
  PHASE_CHANGED,
  AI_THINKING,
  PLAN_CHANGED,
  type PhaseStatus,
  type PlanStatus,
  RESTART,
  ACTION_CHOSEN,
  BACK_TO_MENU,
  DEPLOY_ACTION,
  DEPLOY_CHANGED,
  type DeployAction,
  type DeployStatus,
  CLOCK_CHANGED,
  GO_HOME,
  SET_PAUSED,
} from './BoardScene';
import { type Clock, LOW_TIME_MS, formatTime } from './clock';
import { endSummary } from './ending';
import { rosterGroups } from './deployment';
import { ACTION_LABELS, type Action, type Mode } from './planning';
import { px } from './screen';
import { UI } from './theme';
import { OWNER_STYLE } from './tokens';

/** What to do next, shown while an action waits for a tap. */
const MODE_HINTS: Record<Mode, string> = {
  move: 'Tap a highlighted hex to move there',
  face: 'Tap any hex to face toward it',
  attack: 'Tap a ringed enemy to fight it',
  pursue: 'Tap a routing enemy to chase it after it flees',
  shoot: 'Tap a red hex to shoot at it',
  disengage: `Tap a ringed hex to back away (${rules.endurance.events.disengaging} endurance)`,
};
const MENU_ORDER: readonly Action[] = [
  'move',
  'face',
  'attack',
  'pursue',
  'shoot',
  'disengage',
  'hold',
];

/** Text colours for each side, matching the token fills but readable on the dark bar. */
const PLAYER_TEXT: Record<PlayerId, string> = { A: '#8fb8f0', B: '#f08f80' };
/** How long "Tap again to restart" waits for the second tap, in milliseconds. */
const RESTART_CONFIRM_MS = 3000;
const RESTART_BACKGROUND = '#3a4136';

interface Selection {
  col: number;
  row: number;
  cell: Cell;
  unit: Unit | null;
  /** An enemy seen through fog of war: show only what the GDD lets you see. */
  foggy?: boolean;
}

export class HudScene extends Phaser.Scene {
  private bar!: Phaser.GameObjects.Rectangle;
  private title!: Phaser.GameObjects.Text;
  private info!: Phaser.GameObjects.Text;
  private mapName = '';
  private confirmButton!: Phaser.GameObjects.Text;
  private clearButton!: Phaser.GameObjects.Text;
  private backButton!: Phaser.GameObjects.Text;
  private menu = new Map<Action, Phaser.GameObjects.Text>();
  private dialogCover!: Phaser.GameObjects.Rectangle;
  private dialogText!: Phaser.GameObjects.Text;
  private dialogSubmit!: Phaser.GameObjects.Text;
  private dialogBack!: Phaser.GameObjects.Text;
  private warning!: Phaser.GameObjects.Text;
  private status: PlanStatus | null = null;
  private phase: PhaseStatus | null = null;
  private turnText!: Phaser.GameObjects.Text;
  private restartButton!: Phaser.GameObjects.Text;
  private restartArmed = false;
  private handoverCover!: Phaser.GameObjects.Rectangle;
  private handoverText!: Phaser.GameObjects.Text;
  private handoverButton!: Phaser.GameObjects.Text;
  private rotateCover!: Phaser.GameObjects.Rectangle;
  private rotateText!: Phaser.GameObjects.Text;
  /** The deployment roster and buttons (issue #8), rebuilt on each change. */
  private deployPanel!: Phaser.GameObjects.Container;
  private deployStatus: DeployStatus | null = null;
  /** Timers, right of the header bar: the planner's turn and player time, and the match. */
  private turnClock!: Phaser.GameObjects.Text;
  private playerClock!: Phaser.GameObjects.Text;
  private matchClock!: Phaser.GameObjects.Text;
  private clock: Clock | null = null;
  private pauseButton!: Phaser.GameObjects.Rectangle;
  private pauseIcon!: Phaser.GameObjects.Graphics;
  private pauseCover!: Phaser.GameObjects.Rectangle;
  private pauseText!: Phaser.GameObjects.Text;
  private resumeButton!: Phaser.GameObjects.Text;
  /** The end-of-match screen, rebuilt when the match ends. */
  private endPanel!: Phaser.GameObjects.Container;

  constructor() {
    super('hud');
  }

  init(data: { mapName?: string }): void {
    this.mapName = data.mapName ?? '';
  }

  create(): void {
    // Phaser reuses this object for every match: start clean (issue #7).
    this.status = null;
    this.phase = null;
    this.deployStatus = null;
    this.clock = null;
    this.restartArmed = false;
    this.menu = new Map();

    this.bar = this.add.rectangle(0, 0, 1, HEADER_HEIGHT, UI.headerBackground).setOrigin(0, 0);
    const style = { fontFamily: UI.fontFamily, fontSize: `${px(15)}px`, color: UI.text };
    this.title = this.add
      .text(px(10), HEADER_HEIGHT / 2, this.mapName, { ...style, fontStyle: 'bold' })
      .setOrigin(0, 0.5)
      .setResolution(1);
    this.turnText = this.add
      .text(0, HEADER_HEIGHT / 2, '', { ...style, fontStyle: 'bold' })
      .setOrigin(0, 0.5)
      .setResolution(1);
    this.info = this.add
      .text(0, HEADER_HEIGHT / 2, '', { ...style, color: UI.mutedText })
      .setOrigin(0, 0.5)
      .setResolution(1);
    this.info.setColor(UI.mutedText).setText('Tap a unit or a hex');
    const clockStyle = { ...style, fontSize: `${px(14)}px`, fontStyle: 'bold' };
    this.turnClock = this.add.text(0, HEADER_HEIGHT / 2, '', clockStyle).setOrigin(1, 0.5);
    this.playerClock = this.add.text(0, HEADER_HEIGHT / 2, '', clockStyle).setOrigin(1, 0.5);
    this.matchClock = this.add
      .text(0, HEADER_HEIGHT / 2, '', { ...clockStyle, color: UI.mutedText })
      .setOrigin(1, 0.5);
    for (const t of [this.turnClock, this.playerClock, this.matchClock]) t.setResolution(1);

    // Pause, in the top right corner (Nathan, 2026-12-13).
    this.pauseButton = this.add
      .rectangle(0, HEADER_HEIGHT / 2, px(40), HEADER_HEIGHT - px(6), 0x3a4136)
      .setOrigin(1, 0.5)
      .setInteractive({ useHandCursor: true })
      .on(Phaser.Input.Events.POINTER_UP, () => this.togglePause());
    this.pauseIcon = this.add.graphics();

    // Order buttons, floating at the bottom right over the board.
    this.confirmButton = this.button('Confirm orders', () => this.onConfirm());
    this.clearButton = this.button('Clear order', () => this.game.events.emit(CLEAR_ORDER));
    this.backButton = this.button('Back', () => this.game.events.emit(BACK_TO_MENU))
      .setBackgroundColor(RESTART_BACKGROUND)
      .setColor(UI.text);

    // The selected unit's order menu, shown next to it on the board.
    for (const action of MENU_ORDER) {
      const item = this.add
        .text(0, 0, ACTION_LABELS[action], {
          fontFamily: UI.fontFamily,
          fontSize: `${px(14)}px`,
          fontStyle: 'bold',
          color: '#1b1b1b',
          backgroundColor: '#f4f1e6',
          align: 'center',
          padding: { x: px(12), y: px(8) },
        })
        .setOrigin(0, 0)
        .setResolution(1)
        .setVisible(false)
        .setInteractive({ useHandCursor: true })
        .on(Phaser.Input.Events.POINTER_UP, () => this.game.events.emit(ACTION_CHOSEN, action));
      this.menu.set(action, item);
    }
    const menuWidth = Math.max(...[...this.menu.values()].map((t) => t.width));
    for (const item of this.menu.values()) item.setFixedSize(menuWidth, 0);
    this.warning = this.add
      .text(0, 0, 'Careful: one of your units will be in that hex', {
        ...style,
        fontSize: `${px(13)}px`,
        color: '#1b1b1b',
        backgroundColor: '#ffb74d',
        padding: { x: px(8), y: px(5) },
      })
      .setOrigin(1, 1)
      .setResolution(1)
      .setVisible(false);

    // Restart, at the bottom left, out of the way. A second tap within 3 s confirms it.
    this.restartButton = this.button('Restart', () => this.onRestart())
      .setOrigin(0, 1)
      .setBackgroundColor(RESTART_BACKGROUND)
      .setColor(UI.text);

    // Pass-and-play hand-over: covers the whole board until the next player is ready.
    this.handoverCover = this.add
      .rectangle(0, 0, 1, 1, UI.background)
      .setOrigin(0, 0)
      .setInteractive(); // swallows taps so nothing reaches the board
    this.handoverText = this.add
      .text(0, 0, '', { ...style, fontSize: `${px(22)}px`, align: 'center' })
      .setOrigin(0.5, 1)
      .setResolution(1);
    this.handoverButton = this.button('', () => this.game.events.emit(HANDOVER_DONE)).setOrigin(
      0.5,
      0,
    );

    // Landscape only (decided 2026-12-10): held upright, cover the board and ask to rotate.
    this.rotateCover = this.add.rectangle(0, 0, 1, 1, UI.background).setOrigin(0, 0);
    this.rotateText = this.add
      .text(0, 0, 'Turn your phone sideways to play', {
        ...style,
        fontSize: `${px(20)}px`,
        align: 'center',
      })
      .setOrigin(0.5, 0.5)
      .setResolution(1);

    // "Submit incomplete orders?" check before confirming.
    this.dialogCover = this.add
      .rectangle(0, 0, 1, 1, 0x000000, 0.6)
      .setOrigin(0, 0)
      .setVisible(false)
      .setInteractive(); // swallows taps so nothing reaches the board
    this.dialogCover.disableInteractive();
    this.dialogText = this.add
      .text(0, 0, '', { ...style, fontSize: `${px(18)}px`, align: 'center' })
      .setOrigin(0.5, 1)
      .setResolution(1)
      .setVisible(false);
    this.dialogSubmit = this.button('Submit anyway', () => {
      this.closeDialog();
      this.game.events.emit(CONFIRM_ORDERS);
    }).setVisible(false);
    this.dialogBack = this.button('Keep planning', () => this.closeDialog())
      .setBackgroundColor(RESTART_BACKGROUND)
      .setColor(UI.text)
      .setVisible(false);
    for (const b of [this.dialogSubmit, this.dialogBack]) b.disableInteractive();

    this.deployPanel = this.add.container(0, 0);

    // Paused: the board is covered (so a paused game hides the plan too) until Resume.
    this.pauseCover = this.add
      .rectangle(0, 0, 1, 1, UI.background)
      .setOrigin(0, 0)
      .setVisible(false);
    this.pauseText = this.add
      .text(0, 0, 'Paused', { ...style, fontSize: `${px(24)}px`, fontStyle: 'bold' })
      .setOrigin(0.5, 1)
      .setResolution(1)
      .setVisible(false);
    this.resumeButton = this.button('Resume', () => this.togglePause())
      .setOrigin(0.5, 0)
      .setVisible(false);
    this.resumeButton.disableInteractive();

    this.endPanel = this.add.container(0, 0);

    // The rotate cover stays on top of everything.
    this.children.bringToTop(this.rotateCover);
    this.children.bringToTop(this.rotateText);

    this.layout();
    this.scale.on(Phaser.Scale.Events.RESIZE, this.layout, this);
    this.game.events.on(HEX_SELECTED, this.show, this);
    this.game.events.on(PLAN_CHANGED, this.onPlan, this);
    this.game.events.on(PHASE_CHANGED, this.onPhase, this);
    this.game.events.on(AI_THINKING, this.onAiThinking, this);
    this.game.events.on(DEPLOY_CHANGED, this.onDeploy, this);
    this.game.events.on(CLOCK_CHANGED, this.onClock, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.game.events.off(CLOCK_CHANGED, this.onClock, this);
      this.game.events.off(DEPLOY_CHANGED, this.onDeploy, this);
      this.scale.off(Phaser.Scale.Events.RESIZE, this.layout, this);
      this.game.events.off(HEX_SELECTED, this.show, this);
      this.game.events.off(PLAN_CHANGED, this.onPlan, this);
      this.game.events.off(PHASE_CHANGED, this.onPhase, this);
      this.game.events.off(AI_THINKING, this.onAiThinking, this);
    });
  }

  private layout(): void {
    const { width, height } = this.scale;
    this.bar.setSize(width, HEADER_HEIGHT);
    // On narrow phones, drop the map name before the bar's text runs off the edge.
    // Right side, right to left: pause, match time, player time, turn time.
    const gap = px(10);
    this.pauseButton.setPosition(width - px(4), HEADER_HEIGHT / 2);
    this.drawPauseIcon();
    let right = this.pauseButton.visible
      ? width - px(4) - this.pauseButton.width - gap
      : width - gap;
    for (const t of [this.matchClock, this.playerClock, this.turnClock]) {
      if (!t.visible || t.text === '') continue;
      t.setX(right);
      right -= t.width + px(12);
    }
    const roomy =
      this.title.width + this.turnText.width + this.info.width + px(52) < right + px(12);
    this.title.setVisible(roomy);
    this.turnText.setX(roomy ? this.title.x + this.title.width + px(14) : this.title.x);
    this.info.setX(this.turnText.x + this.turnText.width + px(14));
    // A long unit line drops to a smaller two-line font rather than run under the timers.
    const room = Math.max(px(60), right + px(12) - px(14) - this.info.x);
    this.info.setFontSize(px(15)).setWordWrapWidth(null);
    if (this.info.width > room) this.info.setFontSize(px(11)).setWordWrapWidth(room);

    this.restartButton.setPosition(gap, height - gap);
    this.confirmButton.setPosition(width - gap, height - gap);
    this.clearButton.setPosition(width - gap - this.confirmButton.width - gap, height - gap);
    const clearWidth = this.clearButton.visible ? this.clearButton.width + gap : 0;
    this.backButton.setPosition(
      width - gap - this.confirmButton.width - gap - clearWidth,
      height - gap,
    );
    this.warning.setPosition(width - gap, height - gap - this.confirmButton.height - gap);
    this.layoutMenu();
    this.drawDeployPanel();

    this.dialogCover.setSize(width, height).setPosition(0, 0);
    this.dialogCover.input?.hitArea.setSize(width, height);
    this.dialogText.setPosition(width / 2, height / 2 - px(10)).setWordWrapWidth(width * 0.8);
    this.dialogSubmit.setOrigin(0, 0).setPosition(width / 2 + gap / 2, height / 2 + px(6));
    this.dialogBack.setOrigin(1, 0).setPosition(width / 2 - gap / 2, height / 2 + px(6));

    // The hand-over screen covers everything below the top bar.
    this.handoverCover.setSize(width, height - HEADER_HEIGHT).setPosition(0, HEADER_HEIGHT);
    this.handoverCover.input?.hitArea.setSize(width, height - HEADER_HEIGHT);
    this.handoverText.setPosition(width / 2, (height + HEADER_HEIGHT) / 2 - px(8));
    this.handoverButton.setPosition(width / 2, (height + HEADER_HEIGHT) / 2 + px(8));

    this.pauseCover.setSize(width, height - HEADER_HEIGHT).setPosition(0, HEADER_HEIGHT);
    this.pauseCover.input?.hitArea.setSize(width, height - HEADER_HEIGHT);
    this.pauseText.setPosition(width / 2, (height + HEADER_HEIGHT) / 2 - px(8));
    this.resumeButton.setPosition(width / 2, (height + HEADER_HEIGHT) / 2 + px(8));
    this.drawEndPanel();

    const portrait = height > width;
    this.rotateCover.setVisible(portrait).setSize(width, height);
    this.rotateText
      .setVisible(portrait)
      .setPosition(width / 2, height / 2)
      .setWordWrapWidth(width * 0.8);
  }

  /** A pill-shaped text button anchored at its bottom-right corner. */
  private button(label: string, onTap: () => void): Phaser.GameObjects.Text {
    return this.add
      .text(0, 0, label, {
        fontFamily: UI.fontFamily,
        fontSize: `${px(15)}px`,
        fontStyle: 'bold',
        color: '#1b1b1b',
        backgroundColor: '#ffd54a',
        padding: { x: px(14), y: px(10) },
      })
      .setOrigin(1, 1)
      .setInteractive({ useHandCursor: true })
      .on(Phaser.Input.Events.POINTER_UP, onTap);
  }

  /** After the person confirms against the AI, until the turn plays out. */
  private onAiThinking(ai: PlayerId): void {
    const turn = this.phase === null ? '' : `Turn ${this.phase.turn} · `;
    this.turnText.setText(`${turn}${OWNER_STYLE[ai].label} is thinking…`).setColor(PLAYER_TEXT[ai]);
    this.confirmButton.setVisible(false);
    this.clearButton.setVisible(false);
  }

  private onPhase(phase: PhaseStatus): void {
    if (this.phase?.phase === 'deploy' && phase.phase !== 'deploy') {
      this.info.setColor(UI.mutedText).setText('Tap a unit or a hex');
    }
    this.phase = phase;
    const name = phase.player === null ? '' : OWNER_STYLE[phase.player].label;
    const turn = `Turn ${phase.turn}`;
    if (phase.phase === 'deploy') {
      this.turnText.setText(`${name} deploys`).setColor(PLAYER_TEXT[phase.player!]);
    } else if (phase.phase === 'planning') {
      this.turnText.setText(`${turn} · ${name} plans`).setColor(PLAYER_TEXT[phase.player!]);
    } else if (phase.phase === 'handover') {
      this.turnText
        .setText(`${phase.deploying ? 'Deployment' : turn} · pass to ${name}`)
        .setColor(PLAYER_TEXT[phase.player!]);
      this.handoverText.setText(`Pass the device to ${name}`);
      this.handoverButton.setText(`I'm ${name}: show my board`);
    } else if (phase.phase === 'ended') {
      this.turnText.setText('Battle over').setColor(UI.text);
    } else {
      this.turnText.setText(`${turn} · moves playing out`).setColor(UI.text);
    }
    // A timer can end the planning with the "incomplete orders?" check still open.
    if (phase.phase !== 'planning' && this.dialogCover.visible) this.setDialog(false);
    const ended = phase.phase === 'ended';
    this.restartButton.setVisible(!ended);
    this.pauseButton.setVisible(!ended);
    if (ended) this.pauseButton.disableInteractive();
    else this.pauseButton.setInteractive({ useHandCursor: true });
    this.refreshClocks();
    const covered = phase.phase === 'handover';
    this.info.setVisible(phase.phase === 'planning' || phase.phase === 'deploy');
    this.handoverCover.setVisible(covered);
    this.handoverText.setVisible(covered);
    this.handoverButton.setVisible(covered);
    if (covered) this.handoverCover.setInteractive();
    else this.handoverCover.disableInteractive();
    this.handoverButton.setInteractive({ useHandCursor: true });
    if (!covered) this.handoverButton.disableInteractive();
    this.refreshOrderButtons();
    this.layout();
  }

  private onClock(clock: Clock): void {
    const before = this.clock;
    this.clock = clock;
    if ((before?.paused ?? false) !== clock.paused) this.showPaused(clock.paused);
    this.refreshClocks();
  }

  private togglePause(): void {
    if (this.clock === null || this.phase?.phase === 'ended') return;
    this.game.events.emit(SET_PAUSED, !this.clock.paused);
  }

  private showPaused(paused: boolean): void {
    for (const o of [this.pauseCover, this.pauseText, this.resumeButton]) o.setVisible(paused);
    if (paused) {
      this.pauseCover.setInteractive(); // swallows taps so nothing reaches the board
      this.resumeButton.setInteractive({ useHandCursor: true });
      if (this.dialogCover.visible) this.setDialog(false);
    } else {
      this.pauseCover.disableInteractive();
      this.resumeButton.disableInteractive();
    }
    this.layout();
  }

  /** Two bars to pause; a triangle to resume. */
  private drawPauseIcon(): void {
    const g = this.pauseIcon.clear();
    if (!this.pauseButton.visible) return;
    const cx = this.pauseButton.x - this.pauseButton.width / 2;
    const cy = HEADER_HEIGHT / 2;
    const h = px(14);
    g.fillStyle(0xe8e6d9, 1);
    if (this.clock?.paused) {
      g.fillTriangle(cx - px(5), cy - h / 2, cx - px(5), cy + h / 2, cx + px(7), cy);
    } else {
      g.fillRect(cx - px(6), cy - h / 2, px(4), h);
      g.fillRect(cx + px(2), cy - h / 2, px(4), h);
    }
  }

  /** Turn and player time show while someone plans; the match time always. */
  private refreshClocks(): void {
    const clock = this.clock;
    const phase = this.phase;
    const on = clock !== null && clock.enabled && phase !== null && phase.phase !== 'ended';
    const planner = on && phase.phase === 'planning' ? phase.player : null;
    const shown = () =>
      [this.turnClock, this.playerClock, this.matchClock]
        .map((t) => `${t.visible}${t.text}`)
        .join();
    const before = shown();
    const setClock = (
      t: Phaser.GameObjects.Text,
      text: string | null,
      ms: number,
      color: string,
    ) => {
      t.setVisible(text !== null);
      if (text === null) return;
      if (t.text !== text) t.setText(text);
      t.setColor(ms < LOW_TIME_MS ? '#ff7a66' : color);
    };
    setClock(
      this.turnClock,
      planner !== null ? `Orders ${formatTime(clock!.turn)}` : null,
      clock?.turn ?? Infinity,
      UI.text,
    );
    setClock(
      this.playerClock,
      planner !== null
        ? `${OWNER_STYLE[planner].label} ${formatTime(clock!.player[planner])}`
        : null,
      planner !== null ? clock!.player[planner] : Infinity,
      planner !== null ? PLAYER_TEXT[planner] : UI.text,
    );
    setClock(
      this.matchClock,
      on ? (clock!.match > 0 ? `Match ${formatTime(clock!.match)}` : 'Last turn') : null,
      on ? clock!.match : Infinity,
      UI.mutedText,
    );
    if (before !== shown()) this.layout();
    else this.drawPauseIcon();
  }

  /** The end-of-match screen: who won, why, and what each side has left. */
  private drawEndPanel(): void {
    this.endPanel.removeAll(true);
    const phase = this.phase;
    if (phase?.phase !== 'ended' || phase.result === null || phase.final === null) return;
    const { width, height } = this.scale;
    const e = endSummary(phase.result, phase.final);
    const cover = this.add
      .rectangle(0, HEADER_HEIGHT, width, height - HEADER_HEIGHT, 0x000000, 0.4)
      .setOrigin(0, 0)
      .setInteractive(); // swallows taps; the final board shows through
    this.endPanel.add(cover);
    const wrap = Math.min(width * 0.86, px(560));
    const text = (content: string, size: number, color: string, bold = false) => {
      const t = this.add
        .text(width / 2, 0, content, {
          fontFamily: UI.fontFamily,
          fontSize: `${px(size)}px`,
          fontStyle: bold ? 'bold' : 'normal',
          color,
          align: 'center',
          wordWrap: { width: wrap },
        })
        .setOrigin(0.5, 0)
        .setResolution(1);
      this.endPanel.add(t);
      return t;
    };
    const items: { t: Phaser.GameObjects.Text; after: number }[] = [
      {
        t: text(e.headline, 30, e.winner === null ? UI.text : PLAYER_TEXT[e.winner], true),
        after: px(6),
      },
      { t: text(e.reason, 15, UI.text), after: px(14) },
      ...e.sides.map((side) => ({
        t: text(`${side.name}: ${side.strength} · ${side.units}`, 14, PLAYER_TEXT[side.player]),
        after: px(4),
      })),
      { t: text(e.turns, 13, UI.mutedText), after: px(16) },
    ];
    const home = this.button('Home', () => this.game.events.emit(GO_HOME))
      .setOrigin(1, 0)
      .setBackgroundColor(RESTART_BACKGROUND)
      .setColor(UI.text);
    const again = this.button('Play again', () => this.game.events.emit(RESTART)).setOrigin(0, 0);
    this.endPanel.add([home, again]);
    const total = items.reduce((sum, i) => sum + i.t.height + i.after, 0) + home.height;
    const pad = px(14);
    const top = HEADER_HEIGHT + Math.max(pad + px(4), (height - HEADER_HEIGHT - total) / 2);
    const card = this.add
      .rectangle(
        width / 2,
        top - pad,
        Math.min(width * 0.94, px(600)),
        total + 2 * pad,
        UI.headerBackground,
        0.96,
      )
      .setOrigin(0.5, 0)
      .setStrokeStyle(px(1), 0x3a4136);
    this.endPanel.addAt(card, 1);
    let y = top;
    for (const i of items) {
      i.t.setY(y);
      y += i.t.height + i.after;
    }
    home.setPosition(width / 2 - px(6), y);
    again.setPosition(width / 2 + px(6), y);
  }

  private onDeploy(status: DeployStatus): void {
    this.deployStatus = status;
    // The hint sits in the header bar, so it never covers the deployment zone.
    this.info.setColor(UI.mutedText).setText(deployHint(status));
    this.layout();
  }

  /**
   * While a player deploys: their unplaced units down the left side (tap one,
   * then a hex in the lit zone), and the deployment buttons at the bottom right.
   */
  private drawDeployPanel(): void {
    this.deployPanel.removeAll(true);
    const status = this.deployStatus;
    if (this.phase?.phase !== 'deploy' || status === null) return;
    const { width, height } = this.scale;
    const gap = px(10);
    const emit = (action: DeployAction) => () => this.game.events.emit(DEPLOY_ACTION, action);
    const make = (label: string, onTap: () => void, on = false, enabled = true) => {
      const b = this.add.text(0, 0, label, {
        fontFamily: UI.fontFamily,
        fontSize: `${px(13)}px`,
        fontStyle: on ? 'bold' : 'normal',
        color: !enabled ? '#6b7065' : on ? '#1b1b1b' : UI.text,
        backgroundColor: !enabled ? '#2a2f29' : on ? '#ffd54a' : RESTART_BACKGROUND,
        padding: { x: px(10), y: px(5) },
      });
      if (enabled)
        b.setInteractive({ useHandCursor: true }).on(Phaser.Input.Events.POINTER_UP, onTap);
      this.deployPanel.add(b);
      return b;
    };

    // Roster, top left, in the column the board leaves free. Units of the same
    // kind share one entry ("Medium Infantry ×4"); tapping it picks the next one.
    let y = HEADER_HEIGHT + gap;
    if (status.roster.length > 0) {
      const title = this.add.text(gap, y, 'To place', {
        fontFamily: UI.fontFamily,
        fontSize: `${px(12)}px`,
        color: UI.mutedText,
      });
      this.deployPanel.add(title);
      y += title.height + px(4);
    }
    const groups = rosterGroups(status.roster);
    const bottom = height - gap - this.restartButton.height - gap;
    const room = bottom - y;
    const step = Math.min(px(31), room / Math.max(1, groups.length));
    for (const g of groups) {
      const b = make(
        g.count > 1 ? `${g.label} ×${g.count}` : g.label,
        emit({ kind: 'pick', index: g.first }),
        status.selected !== null && g.indexes.includes(status.selected),
      );
      b.setFixedSize(DEPLOY_ROSTER_WIDTH - 2 * gap, Math.min(b.height, step - px(3)));
      b.setPosition(gap, y);
      y += step;
    }

    // Buttons, bottom right, right to left.
    let x = width - gap;
    const row = (b: Phaser.GameObjects.Text) => {
      b.setOrigin(1, 1).setPosition(x, height - gap);
      x -= b.width + px(6);
    };
    row(make('Confirm deployment', emit({ kind: 'confirm' }), status.complete, status.complete));
    row(make('Undo', emit({ kind: 'undo' }), false, status.canUndo));
    row(make('Auto-deploy', emit({ kind: 'auto' })));
    if (status.selectedPlaced) {
      row(make('To roster', emit({ kind: 'roster' })));
      row(make('⟳', emit({ kind: 'rotate', by: 1 })));
      row(make('⟲', emit({ kind: 'rotate', by: -1 })));
    }
  }

  private onRestart(): void {
    if (!this.restartArmed) {
      this.restartArmed = true;
      this.restartButton
        .setText(
          this.phase?.phase === 'deploy'
            ? 'Tap again: both players redeploy'
            : 'Tap again to restart',
        )
        .setBackgroundColor('#a23a2c');
      this.layout();
      this.time.delayedCall(RESTART_CONFIRM_MS, () => this.disarmRestart());
      return;
    }
    this.disarmRestart();
    this.game.events.emit(RESTART);
  }

  private disarmRestart(): void {
    this.restartArmed = false;
    this.restartButton.setText('Restart').setBackgroundColor(RESTART_BACKGROUND);
    this.layout();
  }

  private onPlan(status: PlanStatus): void {
    this.status = status;
    this.refreshOrderButtons();
    this.layout();
  }

  /** The order buttons show only while someone is planning. */
  private refreshOrderButtons(): void {
    const status = this.status;
    const planning = this.phase?.phase === 'planning';
    this.confirmButton.setVisible(planning && status !== null);
    this.clearButton.setVisible(
      planning && status !== null && status.selectedHasOrder && !status.confirmed,
    );
    this.backButton.setVisible(planning && status !== null && status.mode !== null);
    const hint = status?.friendlyFire
      ? 'Careful: one of your units will be in that hex'
      : status?.mode
        ? MODE_HINTS[status.mode]
        : null;
    this.warning.setVisible(planning && hint !== null);
    if (hint !== null) this.warning.setText(hint);
    if (status === null || !planning) return;
    this.confirmButton.setInteractive({ useHandCursor: true });
    this.confirmButton.setBackgroundColor('#ffd54a').setColor('#1b1b1b');
    if (status.confirmed) {
      this.confirmButton
        .setText(`Orders confirmed (${status.ordered}/${status.units})`)
        .disableInteractive()
        .setBackgroundColor('#5d6b52')
        .setColor('#e8e6d9');
    } else {
      this.confirmButton.setText(`Confirm orders (${status.ordered}/${status.units})`);
    }
  }

  /** The order menu beside the selected unit, kept on screen and clear of the buttons. */
  private layoutMenu(): void {
    const status = this.status;
    const planning = this.phase?.phase === 'planning';
    const actions = planning && status !== null && status.unitAt !== null ? status.actions : [];
    for (const [action, item] of this.menu) item.setVisible(actions.includes(action));
    if (actions.length === 0 || status?.unitAt == null) return;
    const { width, height } = this.scale;
    const gap = px(4);
    const items = MENU_ORDER.filter((a) => actions.includes(a)).map((a) => this.menu.get(a)!);
    const itemWidth = items[0]!.width;
    const itemHeight = items[0]!.height;
    const total = items.length * itemHeight + (items.length - 1) * gap;
    const offset = px(24); // clear of the unit's token
    let x = status.unitAt.x + offset;
    if (x + itemWidth > width - px(8)) x = status.unitAt.x - offset - itemWidth;
    x = Phaser.Math.Clamp(x, px(8), width - px(8) - itemWidth);
    const top = HEADER_HEIGHT + px(8);
    const bottom = height - px(10) - this.confirmButton.height - px(8);
    const y = Phaser.Math.Clamp(status.unitAt.y - total / 2, top, Math.max(top, bottom - total));
    items.forEach((item, i) => item.setPosition(x, y + i * (itemHeight + gap)));
  }

  private onConfirm(): void {
    const status = this.status;
    if (status === null || status.confirmed) return;
    if (status.unordered === 0) {
      this.game.events.emit(CONFIRM_ORDERS);
      return;
    }
    const n = status.unordered;
    this.dialogText.setText(
      `${n} ${n === 1 ? 'unit has' : 'units have'} no new order.\n` +
        `${n === 1 ? 'It' : 'They'} will repeat last turn's order, or hold.`,
    );
    this.setDialog(true);
  }

  private closeDialog(): void {
    this.setDialog(false);
  }

  private setDialog(open: boolean): void {
    for (const o of [this.dialogCover, this.dialogText, this.dialogSubmit, this.dialogBack])
      o.setVisible(open);
    if (open) {
      this.dialogCover.setInteractive();
      this.dialogSubmit.setInteractive({ useHandCursor: true });
      this.dialogBack.setInteractive({ useHandCursor: true });
    } else {
      this.dialogCover.disableInteractive();
      this.dialogSubmit.disableInteractive();
      this.dialogBack.disableInteractive();
    }
    this.layout();
  }

  private show(selection: Selection | null): void {
    if (selection === null) {
      this.info.setColor(UI.mutedText).setText('Tap a unit or a hex');
      this.layout();
      return;
    }
    this.info
      .setColor(UI.text)
      .setText(
        selection.unit
          ? describeUnit(selection.unit, selection.foggy === true)
          : describeCell(selection.cell),
      );
    this.layout();
  }
}

/** One line describing a hex, e.g. "Woods · Elevation 1 · Move 2 MP (cavalry 3)". */
export function describeCell(cell: Cell): string {
  const t = terrain[cell.terrain as TerrainType];
  const parts: string[] = [t.name, `Elevation ${cell.elevation}`];
  if (!t.passable || !('moveCost' in t)) {
    parts.push('Impassable');
  } else {
    const costs: Record<string, number> = t.moveCost;
    const others = Object.entries(costs)
      .filter(([who]) => who !== 'default')
      .map(([who, mp]) => `${who} ${mp}`);
    parts.push(`Move ${costs.default} MP${others.length > 0 ? ` (${others.join(', ')})` : ''}`);
    if (cell.elevation > 0) parts.push(`+${rules.elevation.uphillMoveCost} uphill`);
  }
  return parts.join(' · ');
}

const FACING_NAMES = ['SE', 'S', 'SW', 'NW', 'N', 'NE'] as const;

/** One line describing a unit, e.g. "Blue · Medium Infantry · HP 100 · End 100 · 3 MP". */
export function describeUnit(unit: Unit, foggy = false): string {
  const owner = unit.owner === 'A' ? 'Blue' : 'Red';
  if (foggy) {
    // Fog of war (GDD): type, size, facing, routing, and endurance as a band only.
    return [
      unit.status === 'routing' ? `${owner} (routing)` : owner,
      `${sizes[unit.size].name} ${units[unit.type].name}`,
      enduranceBand(unit.endurance),
      `Facing ${FACING_NAMES[unit.facing]}`,
    ].join(' · ');
  }
  const parts = [
    unit.status === 'routing' ? `${owner} (routing)` : owner,
    `${sizes[unit.size].name} ${units[unit.type].name}`,
    `HP ${statText(unit.hp)}`,
    `End ${statText(unit.endurance)}`,
    `${mpOf(unit)} MP`,
    `Facing ${FACING_NAMES[unit.facing]}`,
  ];
  if (units[unit.type].volley !== null) parts.push(`Ammo ${unit.ammo}`);
  return parts.join(' · ');
}

/** What to do next while deploying, shown in the header bar. */
function deployHint(status: DeployStatus): string {
  if (status.complete) return 'All placed: adjust or confirm';
  if (status.selected !== null && !status.selectedPlaced) return 'Tap a lit hex to place';
  return 'Tap a unit in the list or on the board';
}
