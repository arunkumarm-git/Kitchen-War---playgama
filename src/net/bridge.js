// Thin Playgama Bridge v2 wrapper.
// Follows the mandatory Plain JS startup order from the live Bridge SDK docs:
// 1. bridge.initialize() resolves BEFORE Phaser loads/draws anything.
// 2. bridge.setGameLoadingProgress(percent) reports 0..100 while loading assets.
// 3. bridge.platform.sendMessage('game_ready') fires on the first interactive frame.
// Full ads/storage/i18n/multiplayer wiring happens in Milestones 3 & 4.

let initialized = false;
let readySent = false;

function getRawBridge() {
  return typeof window !== 'undefined' && window.bridge ? window.bridge : null;
}

export async function initBridge() {
  const bridge = getRawBridge();
  if (!bridge || typeof bridge.initialize !== 'function') {
    initialized = false;
    return { available: false, language: 'en', audioEnabled: true, deviceType: 'desktop' };
  }

  try {
    await bridge.initialize();
    initialized = true;
    return {
      available: true,
      language: bridge.platform?.language || 'en',
      audioEnabled: bridge.platform?.isAudioEnabled !== false,
      deviceType: bridge.device?.type || 'desktop',
    };
  } catch (err) {
    console.warn('[Bridge] initialize failed, continuing offline:', err);
    initialized = false;
    return { available: false, language: 'en', audioEnabled: true, deviceType: 'desktop' };
  }
}

export function setLoadingProgress(percent) {
  if (!initialized) return;
  const bridge = getRawBridge();
  if (bridge && typeof bridge.setGameLoadingProgress === 'function') {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    bridge.setGameLoadingProgress(clamped);
  }
}

export function sendGameReady() {
  if (!initialized || readySent) return;
  const bridge = getRawBridge();
  if (bridge?.platform && typeof bridge.platform.sendMessage === 'function') {
    readySent = true;
    bridge.platform.sendMessage('game_ready');
  }
}

export function subscribePlatformEvents({ onPauseChange, onAudioChange } = {}) {
  if (!initialized) return;
  const bridge = getRawBridge();
  if (!bridge?.platform || !bridge.EVENT_NAME) return;

  if (onPauseChange && bridge.EVENT_NAME.PAUSE_STATE_CHANGED) {
    bridge.platform.on(bridge.EVENT_NAME.PAUSE_STATE_CHANGED, onPauseChange);
  }
  if (onAudioChange && bridge.EVENT_NAME.AUDIO_STATE_CHANGED) {
    bridge.platform.on(bridge.EVENT_NAME.AUDIO_STATE_CHANGED, onAudioChange);
  }
}

export function isBridgeInitialized() {
  return initialized;
}
