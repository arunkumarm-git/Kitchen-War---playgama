import Phaser from 'phaser';
import { CONFIG } from './config.js';
import { initBridge, subscribePlatformEvents } from './net/bridge.js';
import { BootScene } from './scenes/BootScene.js';
import { GameScene } from './scenes/GameScene.js';

async function bootstrap() {
  // Mandatory Plain JS startup order: Bridge initializes BEFORE Phaser loads or renders.
  await initBridge();

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game-container',
    backgroundColor: CONFIG.HUD_BG_COLOR,
    scale: {
      mode: Phaser.Scale.RESIZE,
      width: '100%',
      height: '100%',
    },
    render: {
      antialias: true,
      pixelArt: false,
      roundPixels: false,
    },
    scene: [BootScene, GameScene],
  });

  // Pause offline match when platform/tab requests pause
  const handlePause = (isPaused) => {
    const gs = game.scene.getScene('GameScene');
    if (gs && typeof gs.setPlatformPaused === 'function') {
      gs.setPlatformPaused(isPaused);
    }
  };

  subscribePlatformEvents({
    onPauseChange: handlePause,
    onAudioChange: () => {
      // Wired to real audio manager in Milestone 2
    },
  });

  // Also pause cleanly on hidden browser tab during offline Milestone 1 testing
  document.addEventListener('visibilitychange', () => {
    handlePause(document.hidden);
  });

  // Prevent context menu on long-press / right-click on the canvas (Playgama 1.4.5)
  document.addEventListener('contextmenu', (e) => e.preventDefault());
}

bootstrap();
