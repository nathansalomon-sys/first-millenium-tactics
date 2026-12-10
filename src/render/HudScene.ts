/**
 * The HUD bar across the top of the screen: the map name, and what the
 * selected hex is (terrain, elevation, movement cost). It sits in its own
 * scene so the board camera's zoom and pan never move it.
 */
import Phaser from 'phaser';
import { type TerrainType, rules, sizes, terrain, units } from '../data';
import type { Cell } from '../engine/map';
import { type Unit, mpOf } from '../engine/unit';
import { HEADER_HEIGHT, HEX_SELECTED } from './BoardScene';
import { px } from './screen';
import { UI } from './theme';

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
    this.info = this.add
      .text(0, HEADER_HEIGHT / 2, '', { ...style, color: UI.mutedText })
      .setOrigin(0, 0.5)
      .setResolution(1);
    this.show(null);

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
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.layout, this);
      this.game.events.off(HEX_SELECTED, this.show, this);
    });
  }

  private layout(): void {
    const { width, height } = this.scale;
    this.bar.setSize(width, HEADER_HEIGHT);
    this.info.setX(this.title.x + this.title.width + px(16));

    const portrait = height > width;
    this.rotateCover.setVisible(portrait).setSize(width, height);
    this.rotateText
      .setVisible(portrait)
      .setPosition(width / 2, height / 2)
      .setWordWrapWidth(width * 0.8);
  }

  private show(selection: Selection | null): void {
    if (selection === null) {
      this.info.setColor(UI.mutedText).setText('Tap a unit or a hex');
      return;
    }
    this.info
      .setColor(UI.text)
      .setText(selection.unit ? describeUnit(selection.unit) : describeCell(selection.cell));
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
    owner,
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
