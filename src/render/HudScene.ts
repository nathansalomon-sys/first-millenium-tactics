/**
 * The HUD bar across the top of the screen: the map name, the turn and whose
 * turn it is to plan, and what the selected hex is (terrain, elevation,
 * movement cost). Also the order buttons, the Restart button and the
 * pass-and-play hand-over screen. It sits in its own scene so the board
 * camera's zoom and pan never move it.
 */
import Phaser from 'phaser';
import { type TerrainType, rules, sizes, terrain, units } from '../data';
import type { Cell, PlayerId } from '../engine/map';
import { type Unit, mpOf } from '../engine/unit';
import {
  CLEAR_ORDER,
  CONFIRM_ORDERS,
  HANDOVER_DONE,
  HEADER_HEIGHT,
  HEX_SELECTED,
  PHASE_CHANGED,
  PLAN_CHANGED,
  type PhaseStatus,
  type PlanStatus,
  RESTART,
  TOGGLE_AIM,
} from './BoardScene';
import { px } from './screen';
import { UI } from './theme';
import { OWNER_STYLE } from './tokens';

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
}

export class HudScene extends Phaser.Scene {
  private bar!: Phaser.GameObjects.Rectangle;
  private title!: Phaser.GameObjects.Text;
  private info!: Phaser.GameObjects.Text;
  private mapName = '';
  private confirmButton!: Phaser.GameObjects.Text;
  private clearButton!: Phaser.GameObjects.Text;
  private aimButton!: Phaser.GameObjects.Text;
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

  constructor() {
    super('hud');
  }

  init(data: { mapName?: string }): void {
    this.mapName = data.mapName ?? '';
  }

  create(): void {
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

    // Order buttons, floating at the bottom right over the board.
    this.confirmButton = this.button('Confirm orders', () => this.game.events.emit(CONFIRM_ORDERS));
    this.clearButton = this.button('Clear order', () => this.game.events.emit(CLEAR_ORDER));
    this.aimButton = this.button('Shoot', () => this.game.events.emit(TOGGLE_AIM));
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

    this.layout();
    this.scale.on(Phaser.Scale.Events.RESIZE, this.layout, this);
    this.game.events.on(HEX_SELECTED, this.show, this);
    this.game.events.on(PLAN_CHANGED, this.onPlan, this);
    this.game.events.on(PHASE_CHANGED, this.onPhase, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.layout, this);
      this.game.events.off(HEX_SELECTED, this.show, this);
      this.game.events.off(PLAN_CHANGED, this.onPlan, this);
      this.game.events.off(PHASE_CHANGED, this.onPhase, this);
    });
  }

  private layout(): void {
    const { width, height } = this.scale;
    this.bar.setSize(width, HEADER_HEIGHT);
    // On narrow phones, drop the map name before the bar's text runs off the edge.
    const roomy = this.title.width + this.turnText.width + this.info.width + px(38) < width;
    this.title.setVisible(roomy);
    this.turnText.setX(roomy ? this.title.x + this.title.width + px(14) : this.title.x);
    this.info.setX(this.turnText.x + this.turnText.width + px(14));

    const gap = px(10);
    this.restartButton.setPosition(gap, height - gap);
    this.confirmButton.setPosition(width - gap, height - gap);
    this.clearButton.setPosition(width - gap - this.confirmButton.width - gap, height - gap);
    const clearWidth = this.clearButton.visible ? this.clearButton.width + gap : 0;
    this.aimButton.setPosition(
      width - gap - this.confirmButton.width - gap - clearWidth,
      height - gap,
    );
    this.warning.setPosition(width - gap, height - gap - this.confirmButton.height - gap);

    // The hand-over screen covers everything below the top bar.
    this.handoverCover.setSize(width, height - HEADER_HEIGHT).setPosition(0, HEADER_HEIGHT);
    this.handoverCover.input?.hitArea.setSize(width, height - HEADER_HEIGHT);
    this.handoverText.setPosition(width / 2, (height + HEADER_HEIGHT) / 2 - px(8));
    this.handoverButton.setPosition(width / 2, (height + HEADER_HEIGHT) / 2 + px(8));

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

  private onPhase(phase: PhaseStatus): void {
    this.phase = phase;
    const name = phase.player === null ? '' : OWNER_STYLE[phase.player].label;
    const turn = `Turn ${phase.turn}`;
    if (phase.phase === 'planning') {
      this.turnText.setText(`${turn} · ${name} plans`).setColor(PLAYER_TEXT[phase.player!]);
    } else if (phase.phase === 'handover') {
      this.turnText.setText(`${turn} · pass to ${name}`).setColor(PLAYER_TEXT[phase.player!]);
      this.handoverText.setText(`Pass the device to ${name}`);
      this.handoverButton.setText(`I'm ${name}: show my board`);
    } else {
      this.turnText.setText(`${turn} · moves playing out`).setColor(UI.text);
    }
    const covered = phase.phase === 'handover';
    this.info.setVisible(phase.phase === 'planning');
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

  private onRestart(): void {
    if (!this.restartArmed) {
      this.restartArmed = true;
      this.restartButton.setText('Tap again to restart').setBackgroundColor('#a23a2c');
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
    this.aimButton
      .setVisible(planning && status !== null && (status.canAim || status.aiming))
      .setText(status?.aiming ? 'Cancel shot' : 'Shoot');
    const hint = status?.friendlyFire
      ? 'Careful: one of your units will be in that hex'
      : status?.canDisengage
        ? `Engaged: tap a ringed hex to disengage (${rules.morale.events.disengaging} morale)`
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

  private show(selection: Selection | null): void {
    if (selection === null) {
      this.info.setColor(UI.mutedText).setText('Tap a unit or a hex');
      this.layout();
      return;
    }
    this.info
      .setColor(UI.text)
      .setText(selection.unit ? describeUnit(selection.unit) : describeCell(selection.cell));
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

/** One line describing a unit, e.g. "Blue · Medium Infantry · HP 100 · End 100 · Morale 70 · 3 MP". */
export function describeUnit(unit: Unit): string {
  const owner = unit.owner === 'A' ? 'Blue' : 'Red';
  const parts = [
    unit.status === 'routing' ? `${owner} (routing)` : owner,
    `${sizes[unit.size].name} ${units[unit.type].name}`,
    `HP ${unit.hp}`,
    `End ${unit.endurance}`,
    `Morale ${unit.morale}`,
    `${mpOf(unit)} MP`,
    `Facing ${FACING_NAMES[unit.facing]}`,
  ];
  if (unit.type === 'archers') parts.push(`Ammo ${unit.ammo}`);
  return parts.join(' · ');
}
