import Phaser from 'phaser';
import { CONFIG } from './config.js';
import { getServerTimeUtc, initBridge, storageGet, subscribeDeviceEvents, subscribePlatformEvents } from './net/bridge.js';
import { createProfileService } from './net/profileService.js';
import { createTelemetry } from './net/telemetry.js';
import { setLanguage } from './i18n.js';
import { createAudioManager } from './game/audio.js';
import { BootScene } from './scenes/BootScene.js';
import { MenuScene } from './scenes/MenuScene.js';
import { MenuUIScene } from './scenes/MenuUIScene.js';
import { GameScene } from './scenes/GameScene.js';
import { UIScene } from './scenes/UIScene.js';

function parseBool(val, fallback) {
  if (val === null || val === undefined) return fallback;
  return val === true || val === 'true';
}

function parseIntSafe(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

async function bootstrap() {
  // Mandatory Plain JS startup order: Bridge initializes BEFORE Phaser loads or renders.
  const bridgeInfo = await initBridge();
  setLanguage(bridgeInfo.language);
  const telemetry = createTelemetry();

  // Read ALL persisted keys in ONE batched Bridge Storage call (never localStorage).
  const [savedMusic, savedSfx, savedBest, savedWins, savedMatches, savedCuisine, savedProfile] =
    await storageGet([
      CONFIG.STORAGE_KEYS.MUSIC_ENABLED,
      CONFIG.STORAGE_KEYS.SFX_ENABLED,
      CONFIG.STORAGE_KEYS.BEST_SCORE,
      CONFIG.STORAGE_KEYS.TOTAL_WINS,
      CONFIG.STORAGE_KEYS.MATCHES_PLAYED,
      CONFIG.STORAGE_KEYS.PREFERRED_CUISINE,
      CONFIG.STORAGE_KEYS.PROFILE,
    ]);

  const utcNowMs = await getServerTimeUtc();

  const audio = createAudioManager({
    musicEnabled: parseBool(savedMusic, true),
    sfxEnabled: parseBool(savedSfx, true),
    platformAudioEnabled: bridgeInfo.audioEnabled !== false,
  });

  const fallbackStats = {
    bestScore: parseIntSafe(savedBest, 0),
    totalWins: parseIntSafe(savedWins, 0),
    matchesPlayed: parseIntSafe(savedMatches, 0),
  };

  const profileService = createProfileService({
    rawProfile: savedProfile,
    fallbackStats,
    utcNowMs,
  });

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
    scene: [BootScene, MenuScene, MenuUIScene, GameScene, UIScene],
  });

  game.registry.set('audio', audio);
  game.registry.set('profileService', profileService);
  game.registry.set('telemetry', telemetry);
  game.registry.set('stats', fallbackStats);
  game.registry.set('preferredCuisine', savedCuisine || null);

  if (game.canvas) {
    game.canvas.addEventListener('webglcontextlost', () => telemetry.onWebGLContextLost());
  }

  const handlePause = (isPaused) => {
    audio.mute('platform_pause', isPaused);
    const gs = game.scene.getScene('GameScene');
    if (gs && gs.scene.isActive() && typeof gs.setPlatformPaused === 'function') {
      gs.setPlatformPaused(isPaused, 'platform');
    }
  };

  subscribePlatformEvents({
    onPauseChange: handlePause,
    onAudioChange: (isEnabled) => {
      audio.mute('platform', !isEnabled);
    },
    onAdStateChange: (state) => {
      if (state === 'opened' || state === 'loading') {
        audio.mute('ad', true);
      } else if (state === 'closed' || state === 'failed' || state === 'rewarded') {
        audio.mute('ad', false);
      }
    },
  });

  const syncVisibility = () => {
    audio.mute('hidden', document.hidden);
    const gs = game.scene.getScene('GameScene');
    if (gs && gs.scene.isActive() && typeof gs.setPlatformPaused === 'function') {
      gs.setPlatformPaused(document.hidden, 'hidden');
    }
  };
  document.addEventListener('visibilitychange', syncVisibility);
  syncVisibility();

  const refreshScale = () => {
    setTimeout(() => {
      if (game?.scale) game.scale.refresh();
    }, 60);
  };
  window.addEventListener('orientationchange', refreshScale);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', refreshScale);
  }
  subscribeDeviceEvents({
    onOrientationChange: refreshScale,
    onScreenSizeChange: refreshScale,
  });

  document.addEventListener('contextmenu', (e) => e.preventDefault());
}

bootstrap();
