import Phaser from 'phaser';
import { BoardScene } from './render/BoardScene';
import { HomeScene } from './render/HomeScene';
import { HudScene } from './render/HudScene';
import { PrepScene } from './render/PrepScene';
import { DPR } from './render/screen';

const parent = document.getElementById('game')!;

// The canvas is drawn at device resolution and scaled down to CSS size by
// `zoom`, so the board stays sharp on phones (see src/render/screen.ts).
const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent,
  backgroundColor: '#1f2421',
  scale: {
    mode: Phaser.Scale.NONE,
    width: parent.clientWidth * DPR,
    height: parent.clientHeight * DPR,
    zoom: 1 / DPR,
  },
  // The first scene in the list opens first: the home screen.
  scene: [HomeScene, PrepScene, BoardScene, HudScene],
});

// Follow window resizes and phone rotation.
new ResizeObserver(() => {
  game.scale.resize(parent.clientWidth * DPR, parent.clientHeight * DPR);
}).observe(parent);

// In development only (npm run dev), expose the game so test scripts can drive it.
if (import.meta.env.DEV) (window as unknown as { game: Phaser.Game }).game = game;
