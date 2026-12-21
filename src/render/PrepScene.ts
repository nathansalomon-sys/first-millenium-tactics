/**
 * The prep screen (issue #7): map selection, then each player builds an army
 * and picks a general, with a hand-over in between. All the rules live in
 * src/render/prep.ts and src/engine/army.ts; this scene only draws them.
 *
 * Everything is rebuilt on every change. The screen is small, so this keeps
 * the drawing code simple.
 */
import Phaser from 'phaser';
import {
  GENERAL_IDS,
  type GeneralId,
  UNIT_SIZES,
  UNIT_TYPES,
  generals,
  rules,
  sizes,
  unitCost,
  units,
} from '../data';
import { derivedStats } from '../engine/army';
import type { PlayerId } from '../engine/map';
import { MAPS } from './maps';
import {
  type Prep,
  addUnit,
  canAdd,
  chooseMap,
  confirmArmy,
  confirmProblems,
  generalSummary,
  handOverDone,
  newPrep,
  pickGeneral,
  pickSize,
  pickType,
  pointsLeft,
  removeSelected,
  selectUnit,
  useDefaultArmy,
} from './prep';
import { px } from './screen';
import { UI } from './theme';
import { OWNER_STYLE } from './tokens';

const PLAYER_TEXT: Record<PlayerId, string> = { A: '#8fb8f0', B: '#f08f80' };
const BUTTON = '#3a4136';
const BUTTON_ON = '#ffd54a';
const DISABLED = '#2a2f29';

/** What the board needs to start the match. */
export interface MatchSetup {
  readonly mapId: string;
  readonly armies: Prep['armies'];
  /** The side the AI plays, or null (or missing) in pass-and-play. */
  readonly ai?: PlayerId | null;
}

/** How the home screen opens the prep screen. */
export interface PrepOptions {
  /** True for a match against the AI (issue #51): the AI plays Red. */
  readonly vsAi?: boolean;
}

export class PrepScene extends Phaser.Scene {
  private prep: Prep = newPrep();
  private view!: Phaser.GameObjects.Container;

  constructor() {
    super('prep');
  }

  create(data?: PrepOptions): void {
    // Against the AI, Red brings the map's default army and a general drawn at
    // random; the person never sees which until the match is over.
    const general = GENERAL_IDS[Math.floor(Math.random() * GENERAL_IDS.length)]!;
    this.prep = newPrep(data?.vsAi === true ? { player: 'B', general } : null);
    this.view = this.add.container(0, 0);
    this.draw();
    this.scale.on(Phaser.Scale.Events.RESIZE, this.draw, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.draw, this);
    });
  }

  private update_(next: Prep): void {
    this.prep = next;
    if (next.step.kind === 'done') {
      const setup: MatchSetup = {
        mapId: next.map!.id,
        armies: next.armies,
        ai: next.ai?.player ?? null,
      };
      this.scene.start('board', setup);
      return;
    }
    this.draw();
  }

  private draw(): void {
    this.view.removeAll(true);
    const { width, height } = this.scale;
    if (height > width) {
      // Landscape only (decided 2026-12-10), as on the board.
      this.heading('Turn your phone sideways to play', UI.text, width / 2, height / 2, 0.5);
      return;
    }
    const step = this.prep.step;
    if (step.kind === 'map') this.drawMaps();
    else if (step.kind === 'build') this.drawBuilder(step.player);
    else if (step.kind === 'handover') this.drawHandover(step.to);
  }

  // ---------------------------------------------------------------------------

  private drawMaps(): void {
    const { width, height } = this.scale;
    this.heading('Choose a map', UI.text, width / 2, height * 0.2, 0.5);
    MAPS.forEach((map, i) => {
      const label = `${map.name}   ${map.width} × ${map.height} · ${map.budget} points`;
      this.button(label, width / 2, height * 0.4 + i * px(52), () =>
        this.update_(chooseMap(this.prep, map)),
      )
        .setOrigin(0.5)
        .setFontSize(px(17));
    });
  }

  private drawHandover(to: PlayerId): void {
    const { width, height } = this.scale;
    const name = OWNER_STYLE[to].label;
    this.heading(`Hand the device to ${name}`, PLAYER_TEXT[to], width / 2, height * 0.42, 0.5);
    this.button(`${name} is ready`, width / 2, height * 0.58, () =>
      this.update_(handOverDone(this.prep)),
    ).setOrigin(0.5, 0);
  }

  private drawBuilder(player: PlayerId): void {
    const { width, height } = this.scale;
    const p = this.prep;
    const m = px(12);
    const row = px(30);
    const name = OWNER_STYLE[player].label;

    // Header: who builds, and the budget.
    this.heading(`${name} builds an army`, PLAYER_TEXT[player], m, m, 0);
    const left = pointsLeft(p);
    const budget = p.map!.budget;
    const barW = Math.min(px(260), width * 0.3);
    const barX = width - m - barW;
    const bar = this.add.graphics();
    bar.fillStyle(0x111111, 1).fillRect(barX, m, barW, px(10));
    const spent = Math.min(1, (budget - left) / budget);
    bar.fillStyle(left < 0 ? 0xe53935 : 0xffd54a, 1).fillRect(barX, m, barW * spent, px(10));
    this.view.add(bar);
    this.text(
      left < 0 ? `${-left} points over budget` : `${left} of ${budget} points left`,
      barX + barW,
      m + px(14),
      left < 0 ? '#ff8a80' : UI.mutedText,
      13,
    ).setOrigin(1, 0);
    this.text(
      `${p.draft.units.length} / ${rules.army.maxUnits} units`,
      barX - px(10),
      m,
      UI.mutedText,
      13,
    ).setOrigin(1, 0);

    // Left column: the roster.
    const top = m + px(40);
    const colW = Math.min(px(260), width * 0.28);
    if (p.draft.units.length === 0) {
      this.text('No units yet', m, top, UI.mutedText, 14);
    }
    p.draft.units.forEach((u, i) => {
      const label = `${sizes[u.size].name} ${units[u.type].name} · ${unitCost(u.type, u.size)}`;
      this.button(label, m, top + i * row, () => this.update_(selectUnit(p, i)), i === p.selected)
        .setFontSize(px(13))
        .setFixedSize(colW, 0);
    });

    // Middle column: type and size pickers, the picked unit's stats, add / remove.
    const x = m + colW + px(12);
    const editing = p.selected !== null;
    this.text(editing ? 'Change the selected unit' : 'New unit', x, top, UI.mutedText, 13);
    let bx = x;
    for (const type of UNIT_TYPES) {
      const b = this.button(
        units[type].name,
        bx,
        top + px(22),
        () => this.update_(pickType(p, type)),
        p.pickType === type,
      );
      bx += b.width + px(6);
    }
    bx = x;
    for (const size of UNIT_SIZES) {
      const b = this.button(
        `${sizes[size].name} · ${unitCost(p.pickType, size)}`,
        bx,
        top + px(22) + row + px(6),
        () => this.update_(pickSize(p, size)),
        p.pickSize === size,
      );
      bx += b.width + px(6);
    }
    const s = derivedStats(p.pickType, p.pickSize, p.draft.general);
    const stats = [
      `HP ${s.hp}`,
      `End ${s.endurance}`,
      `${s.mp} MP`,
      `Melee ${s.melee}`,
      ...(s.shock > 0 ? [`Shock ${Math.round(s.shock)}`] : []),
      ...(s.range > 0 ? [`Range ${s.range}`, `Ammo ${s.ammo}`] : []),
    ].join(' · ');
    const statsY = top + px(22) + 2 * (row + px(6));
    this.text(stats, x, statsY, UI.text, 13);
    const actionsY = statsY + px(24);
    if (editing) {
      this.button('Done', x, actionsY, () => this.update_(selectUnit(p, p.selected!)));
      this.button('Remove', x + px(70), actionsY, () => this.update_(removeSelected(p)));
    } else {
      this.button('Add unit', x, actionsY, () => this.update_(addUnit(p)), false, !canAdd(p));
    }
    const def = this.button("Use the map's default army", x, actionsY + row + px(8), () =>
      this.update_(useDefaultArmy(p)),
    );

    // The generals, in a row under the pickers: three buttons that wrap their
    // buff text, so they fit a small phone (QA B1 on PR 47).
    const gy = def.y + def.height + px(10);
    const gap = px(6);
    const genW = (width - m - x - 2 * gap) / 3;
    GENERAL_IDS.forEach((id: GeneralId, i) => {
      this.button(
        `${generals[id].name}\n${generalSummary(id)}`,
        x + i * (genW + gap),
        gy,
        () => this.update_(pickGeneral(p, id)),
        p.draft.general === id,
      )
        .setFontSize(px(12))
        .setFixedSize(genW, 0)
        .setWordWrapWidth(genW - px(20));
    });

    // Confirm, with the reason it is disabled.
    const problems = confirmProblems(p);
    const confirm = this.button(
      'Confirm army',
      width - m,
      height - m,
      () => this.update_(confirmArmy(p)),
      problems.length === 0,
      problems.length > 0,
    ).setOrigin(1, 1);
    if (problems.length > 0) {
      // Beside Confirm, on the bottom row, clear of the generals above.
      this.text(problems.join('\n'), width - m - confirm.width - px(10), height - m, '#ffb74d', 12)
        .setOrigin(1, 1)
        .setAlign('right');
    }
  }

  // ---------------------------------------------------------------------------

  private heading(text: string, color: string, x: number, y: number, originX: number) {
    const t = this.add
      .text(x, y, text, {
        fontFamily: UI.fontFamily,
        fontStyle: 'bold',
        color,
        fontSize: `${px(20)}px`,
      })
      .setOrigin(originX, 0);
    this.view.add(t);
    return t;
  }

  private text(text: string, x: number, y: number, color: string, size: number) {
    const t = this.add.text(x, y, text, {
      fontFamily: UI.fontFamily,
      color,
      fontSize: `${px(size)}px`,
    });
    this.view.add(t);
    return t;
  }

  private button(
    label: string,
    x: number,
    y: number,
    onTap: () => void,
    on = false,
    disabled = false,
  ): Phaser.GameObjects.Text {
    const b = this.add.text(x, y, label, {
      fontFamily: UI.fontFamily,
      fontSize: `${px(14)}px`,
      fontStyle: on ? 'bold' : 'normal',
      color: disabled ? '#6b7065' : on ? '#1b1b1b' : UI.text,
      backgroundColor: disabled ? DISABLED : on ? BUTTON_ON : BUTTON,
      padding: { x: px(10), y: px(7) },
    });
    if (!disabled)
      b.setInteractive({ useHandCursor: true }).on(Phaser.Input.Events.POINTER_UP, onTap);
    this.view.add(b);
    return b;
  }
}
