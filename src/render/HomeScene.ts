/**
 * The title screen (issue #6): the game's name, the copyright line, the
 * version in a corner, and two ways to start: against the AI (issue #51) or
 * pass-and-play on one device. Both open the prep screen (map, armies and
 * generals; issue #7).
 */
import Phaser from 'phaser';
import { COPYRIGHT, TITLE, VERSION } from './home';
import type { PrepOptions } from './PrepScene';
import { px } from './screen';
import { UI } from './theme';

export class HomeScene extends Phaser.Scene {
  private title!: Phaser.GameObjects.Text;
  private copyright!: Phaser.GameObjects.Text;
  private version!: Phaser.GameObjects.Text;
  private vsAi!: Phaser.GameObjects.Text;
  private twoPlayers!: Phaser.GameObjects.Text;

  constructor() {
    super('home');
  }

  create(): void {
    this.title = this.add
      .text(0, 0, TITLE, {
        fontFamily: UI.fontFamily,
        fontStyle: 'bold',
        color: UI.text,
        align: 'center',
      })
      .setOrigin(0.5);
    this.copyright = this.add
      .text(0, 0, COPYRIGHT, { fontFamily: UI.fontFamily, color: UI.mutedText })
      .setOrigin(0.5, 1);
    this.version = this.add
      .text(0, 0, VERSION, { fontFamily: UI.fontFamily, color: UI.mutedText })
      .setOrigin(1, 1);
    const start = (label: string, options: PrepOptions, primary: boolean) =>
      this.add
        .text(0, 0, label, {
          fontFamily: UI.fontFamily,
          fontStyle: 'bold',
          color: primary ? '#1b1b1b' : UI.text,
          backgroundColor: primary ? '#ffd54a' : '#3a4136',
          align: 'center',
        })
        .setOrigin(0.5)
        .setInteractive({ useHandCursor: true })
        .on(Phaser.Input.Events.POINTER_UP, () => this.scene.start('prep', options));
    this.vsAi = start('Play vs AI', { vsAi: true }, true);
    this.twoPlayers = start('Pass and play', { vsAi: false }, false);

    this.layout();
    this.scale.on(Phaser.Scale.Events.RESIZE, this.layout, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.layout, this);
    });
  }

  /** Centers everything; the title shrinks to fit narrow screens. */
  private layout(): void {
    const { width, height } = this.scale;
    const margin = px(12);
    const titleSize = Math.min(px(40), (width * 0.9) / (TITLE.length * 0.55));
    this.title.setFontSize(titleSize).setPosition(width / 2, height * 0.36);
    // Same width for both buttons, stacked.
    const w = px(220);
    for (const [button, y] of [
      [this.vsAi, 0.58],
      [this.twoPlayers, 0.76],
    ] as const) {
      button.setFontSize(px(19)).setPadding(0, px(12), 0, px(12)).setFixedSize(w, 0);
      button.setPosition(width / 2, height * y);
    }
    this.copyright.setFontSize(px(13)).setPosition(width / 2, height - margin);
    this.version.setFontSize(px(12)).setPosition(width - margin, height - margin);
  }
}
