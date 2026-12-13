/**
 * The title screen (issue #6): the game's name, the copyright line, the
 * version in a corner and a Start button that begins a new hot-seat match.
 * Start opens the prep screen (map, armies and generals; issue #7).
 */
import Phaser from 'phaser';
import { COPYRIGHT, TITLE, VERSION } from './home';
import { px } from './screen';
import { UI } from './theme';

export class HomeScene extends Phaser.Scene {
  private title!: Phaser.GameObjects.Text;
  private copyright!: Phaser.GameObjects.Text;
  private version!: Phaser.GameObjects.Text;
  private start!: Phaser.GameObjects.Text;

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
    this.start = this.add
      .text(0, 0, 'Start', {
        fontFamily: UI.fontFamily,
        fontStyle: 'bold',
        color: '#1b1b1b',
        backgroundColor: '#ffd54a',
      })
      .setOrigin(0.5)
      .setInteractive({ useHandCursor: true })
      .on(Phaser.Input.Events.POINTER_UP, () => this.scene.start('prep'));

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
    this.start
      .setFontSize(px(20))
      .setPadding(px(36), px(14), px(36), px(14))
      .setPosition(width / 2, height * 0.62);
    this.copyright.setFontSize(px(13)).setPosition(width / 2, height - margin);
    this.version.setFontSize(px(12)).setPosition(width - margin, height - margin);
  }
}
