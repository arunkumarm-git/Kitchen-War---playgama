import Phaser from 'phaser';
import { CONFIG } from './config.js';
import { initBridge, storageGet, subscribePlatformEvents } from './net/bridge.js';
import { createAudioManager } from './game/audio.js';
import { BootScene } from './scenes/BootScene.js';
import { GameScene } from './scenes/GameScene.js';

async function bootstrap() {
  // Mandatory Plain JS startup order: Bridge initializes BEFORE Phaser loads or renders.
  const bridgeInfo = await initBridge();

  // Read saved Music & Effects toggles from Playgama Bridge storage only (one batched call).
  const [savedMusic, savedSfx] = await storageGet([
    CONFIG.STORAGE_KEYS.MUSIC_ENABLED,
    CONFIG.STORAGE_KEYS.SFX_ENABLED,
  ]);

  const audio = createAudioManager({
    musicEnabled: savedMusic === null || savedMusic === undefined ? true : savedMusic === true || savedMusic === 'true',
    sfxEnabled: savedSfx === null || savedSfx === undefined ? true : savedSfx === true || savedSfx === 'true',
    platformAudioEnabled: bridgeInfo.audioEnabled !== false,
  });

  // Expose shared audio instance cleanly via Phaser registry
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

  game.registry.set('audio', audio);

  const handlePause = (isPaused) => {
    audio.mute('platform_pause', isPaused);
    const gs = game.scene.getScene('GameScene');
    if (gs && typeof gs.setPlatformPaused === 'function') {
      gs.setPlatformPaused(isPaused);
    }
  };

  subscribePlatformEvents({
    onPauseChange: handlePause,
    onAudioChange: (isEnabled) => {
      audio.mute('platform', !isEnabled);
    },
    onAdStateChange: (state) => {
      // Mute strictly during active ad playback; separate reason so ending an ad
      // never unmutes a game muted by the player, platform, or hidden tab.
      if (state === 'opened' || state === 'loading') {
        audio.mute('ad', true);
      } else if (state === 'closed' || state === 'failed' || state === 'rewarded') {
        audio.mute('ad', false);
      }
    },
  });

  // Mute & pause offline match when browser tab is hidden
  const syncVisibility = () => {
    audio.mute('hidden', document.hidden);
    const gs = game.scene.getScene('GameScene');
    if (gs && typeof gs.setPlatformPaused === 'function') {
      gs.setPlatformPaused(document.hidden);
    }
  };
  document.addEventListener('visibilitychange', syncVisibility);
  syncVisibility();

  // Prevent context menu on long-press / right-click on the canvas (Playgama 1.4.5)
  document.addEventListener('contextmenu', (e) => e.preventDefault());
}

bootstrap();
