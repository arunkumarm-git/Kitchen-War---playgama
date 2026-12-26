import { CONFIG } from '../config.js';
import { storageSet } from '../net/bridge.js';

/**
 * Centralized audio manager implementing AUDIO.md:
 * - Public API: play(key, x, y), music(on), mute(reason, on)
 * - Nearby falloff: full volume <= 300 px from local chef, fading to silent at 900 px
 * - Limit: max 3 concurrent instances per key, min 50 ms gap per key
 * - Pitch jitter: 0.95..1.05 for swing, hit_1/2/3, collect
 * - Separate Music and Effects toggles saved through Playgama Bridge storage
 * - Independent mute reasons (platform, hidden, ad, etc.) so ending an ad never unmutes a muted game
 * - Starts audio only after the first user tap/click/key gesture
 */
export function createAudioManager({
  musicEnabled = true,
  sfxEnabled = true,
  platformAudioEnabled = true,
} = {}) {
  let soundManager = null;
  let cache = null;
  let musicSound = null;
  let musicWanted = false;
  let unlocked = false;
  let listenerX = CONFIG.ARENA_WIDTH * 0.5;
  let listenerY = CONFIG.ARENA_HEIGHT * 0.5;

  let userMusicEnabled = !!musicEnabled;
  let userSfxEnabled = !!sfxEnabled;
  const muteReasons = new Set();
  if (!platformAudioEnabled) {
    muteReasons.add('platform');
  }

  let lastPlayedMs = new Map();
  let activeCounts = new Map();
  let observedCtx = null;
  let gestureListenersAttached = false;

  const GESTURE_EVENTS = ['pointerdown', 'touchstart', 'mousedown', 'keydown', 'click'];

  function detachGestureListeners() {
    if (!gestureListenersAttached || typeof window === 'undefined') return;
    gestureListenersAttached = false;
    for (const ev of GESTURE_EVENTS) {
      window.removeEventListener(ev, onGlobalGesture, true);
    }
  }

  function onGlobalGesture() {
    unlock();
    if (unlocked && isContextRunning()) {
      detachGestureListeners();
    }
  }

  function attachGestureListeners() {
    if (gestureListenersAttached || typeof window === 'undefined') return;
    gestureListenersAttached = true;
    for (const ev of GESTURE_EVENTS) {
      window.addEventListener(ev, onGlobalGesture, { capture: true, passive: true });
    }
  }

  function bindContext(ctx) {
    if (!ctx || ctx === observedCtx) return;
    observedCtx = ctx;
    if (typeof ctx.addEventListener === 'function') {
      ctx.addEventListener('statechange', () => {
        if (ctx.state === 'running') {
          unlocked = true;
          detachGestureListeners();
        }
        applyMuteState();
      });
    }
  }

  function isGloballyMuted() {
    return muteReasons.size > 0;
  }

  function isContextRunning() {
    const ctx = soundManager?.context;
    return !ctx || ctx.state === 'running';
  }

  function applyMuteState() {
    if (!soundManager) return;
    soundManager.mute = isGloballyMuted();

    if (musicSound) {
      const shouldPlay =
        musicWanted && userMusicEnabled && !isGloballyMuted() && unlocked && isContextRunning();
      const musicVol = CONFIG.AUDIO.SOUNDS[CONFIG.AUDIO.MUSIC_KEY].volume;
      musicSound.setVolume(userMusicEnabled && !isGloballyMuted() ? musicVol : 0);

      if (shouldPlay && !musicSound.isPlaying) {
        try {
          if (musicSound.isPaused) {
            musicSound.resume();
          } else {
            musicSound.play();
          }
        } catch {
          // Ignore browser autoplay rejection; next gesture retries cleanly
        }
      } else if (!shouldPlay && musicSound.isPlaying) {
        musicSound.pause();
      }
    }
  }

  function attachScene(scene) {
    soundManager = scene.sound;
    cache = scene.cache?.audio || null;
    if (!soundManager) return;

    if (!musicSound && (!cache || cache.exists(CONFIG.AUDIO.MUSIC_KEY))) {
      musicSound = soundManager.add(CONFIG.AUDIO.MUSIC_KEY, {
        loop: true,
        volume: CONFIG.AUDIO.SOUNDS[CONFIG.AUDIO.MUSIC_KEY].volume,
      });
    }

    const ctx = soundManager.context;
    bindContext(ctx);

    // Start immediately whenever the browser already allows audio (autoplay granted,
    // returning user, WebView, or prior user activation on the portal page).
    if (ctx?.state === 'running') {
      unlocked = true;
      detachGestureListeners();
      applyMuteState();
      return;
    }

    // If the page already has user activation (e.g., player clicked Play to launch iframe),
    // attempt resume immediately with zero autoplay warnings.
    if (typeof navigator !== 'undefined' && navigator.userActivation?.hasBeenActive) {
      unlock();
    } else {
      attachGestureListeners();
      applyMuteState();
    }
  }

  function unlock() {
    unlocked = true;
    if (!soundManager) return;
    if (soundManager.locked && typeof soundManager.unlock === 'function') {
      soundManager.unlock();
    }
    const ctx = soundManager.context;
    bindContext(ctx);
    if (ctx && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try {
        ctx.resume().then(() => {
          if (ctx.state === 'running') detachGestureListeners();
          applyMuteState();
        }).catch(() => {});
      } catch {
        // Retry on next gesture
      }
      return;
    }
    if (isContextRunning()) detachGestureListeners();
    applyMuteState();
  }

  function setListener(x, y) {
    if (Number.isFinite(x)) listenerX = x;
    if (Number.isFinite(y)) listenerY = y;
  }

  function computeSpatialFactor(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 1;
    const dist = Math.hypot(x - listenerX, y - listenerY);
    if (dist <= CONFIG.AUDIO.NEARBY_FULL_DIST) return 1;
    if (dist >= CONFIG.AUDIO.NEARBY_MAX_DIST) return 0;
    return (
      1 -
      (dist - CONFIG.AUDIO.NEARBY_FULL_DIST) /
        (CONFIG.AUDIO.NEARBY_MAX_DIST - CONFIG.AUDIO.NEARBY_FULL_DIST)
    );
  }

  function resolveKey(key) {
    if (key === 'hit') {
      const list = CONFIG.AUDIO.HIT_VARIANTS;
      return list[Math.floor(Math.random() * list.length)];
    }
    return key;
  }

  function play(rawKey, x, y) {
    if (!soundManager || !unlocked || !isContextRunning() || !userSfxEnabled || isGloballyMuted()) {
      return false;
    }

    const key = resolveKey(rawKey);
    const meta = CONFIG.AUDIO.SOUNDS[key];
    if (!meta || key === CONFIG.AUDIO.MUSIC_KEY) return false;
    if (cache && !cache.exists(key)) return false;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (lastPlayedMs.has(key) && now - lastPlayedMs.get(key) < CONFIG.AUDIO.MIN_INTERVAL_MS) {
      return false;
    }

    const active = activeCounts.get(key) || 0;
    if (active >= CONFIG.AUDIO.MAX_CONCURRENT_PER_KEY) return false;

    let spatial = 1;
    if (meta.nearby) {
      spatial = computeSpatialFactor(x, y);
      if (spatial <= 0.01) return false;
    }

    const volume = meta.volume * spatial;
    const rate = meta.jitter
      ? CONFIG.AUDIO.PITCH_MIN +
        Math.random() * (CONFIG.AUDIO.PITCH_MAX - CONFIG.AUDIO.PITCH_MIN)
      : 1;

    lastPlayedMs.set(key, now);
    activeCounts.set(key, active + 1);

    let decremented = false;
    const release = () => {
      if (decremented) return;
      decremented = true;
      const count = activeCounts.get(key) || 1;
      activeCounts.set(key, Math.max(0, count - 1));
    };

    try {
      const instance = soundManager.add(key, { volume, rate, loop: false });
      instance.once('complete', () => {
        release();
        instance.destroy();
      });
      instance.once('stop', () => {
        release();
        instance.destroy();
      });
      instance.once('destroy', release);
      instance.play();
      return true;
    } catch {
      release();
      return false;
    }
  }

  function playPowerup(powerupType, x, y) {
    // Guarantees magnet plays `magnet` only, never `powerup` as well
    const mapped = CONFIG.AUDIO.POWERUP_SOUNDS[powerupType] || 'powerup';
    return play(mapped, x, y);
  }

  function music(on) {
    musicWanted = !!on;
    applyMuteState();
  }

  function mute(reason, on) {
    if (!reason) return;
    if (on) {
      muteReasons.add(reason);
    } else {
      muteReasons.delete(reason);
    }
    applyMuteState();
  }

  function setMusicEnabled(on, persist = true) {
    userMusicEnabled = !!on;
    applyMuteState();
    if (persist) {
      storageSet([CONFIG.STORAGE_KEYS.MUSIC_ENABLED], [userMusicEnabled]);
    }
  }

  function setSfxEnabled(on, persist = true) {
    userSfxEnabled = !!on;
    applyMuteState();
    if (persist) {
      storageSet([CONFIG.STORAGE_KEYS.SFX_ENABLED], [userSfxEnabled]);
    }
  }

  return {
    attachScene,
    unlock,
    setListener,
    play,
    playPowerup,
    music,
    mute,
    setMusicEnabled,
    setSfxEnabled,
    isMusicEnabled: () => userMusicEnabled,
    isSfxEnabled: () => userSfxEnabled,
    isMuted: isGloballyMuted,
    getMuteReasons: () => Array.from(muteReasons),
  };
}
