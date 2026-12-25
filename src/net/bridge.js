// Thin Playgama Bridge v2 wrapper.
// Follows the mandatory Plain JS startup order from the live Bridge SDK docs:
// 1. bridge.initialize() resolves BEFORE Phaser loads/draws anything.
// 2. bridge.setGameLoadingProgress(percent) reports 0..100 while loading assets.
// 3. bridge.platform.sendMessage('game_ready') fires on the first interactive frame.
// Full ads/multiplayer wiring happens in Milestones 3 & 4.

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

export async function storageGet(keys) {
  if (!initialized) return keys.map(() => null);
  const bridge = getRawBridge();
  if (!bridge?.storage || typeof bridge.storage.get !== 'function') {
    return keys.map(() => null);
  }
  try {
    const result = await bridge.storage.get(keys);
    return Array.isArray(result) ? result : keys.map(() => null);
  } catch (err) {
    console.warn('[Bridge] storage.get failed:', err);
    return keys.map(() => null);
  }
}

export async function storageSet(keys, values) {
  if (!initialized) return false;
  const bridge = getRawBridge();
  if (!bridge?.storage || typeof bridge.storage.set !== 'function') {
    return false;
  }
  try {
    await bridge.storage.set(keys, values);
    return true;
  } catch (err) {
    console.warn('[Bridge] storage.set failed:', err);
    return false;
  }
}

export function subscribePlatformEvents({ onPauseChange, onAudioChange, onAdStateChange } = {}) {
  if (!initialized) return;
  const bridge = getRawBridge();
  if (!bridge?.EVENT_NAME) return;

  if (bridge.platform) {
    if (onPauseChange && bridge.EVENT_NAME.PAUSE_STATE_CHANGED) {
      bridge.platform.on(bridge.EVENT_NAME.PAUSE_STATE_CHANGED, onPauseChange);
    }
    if (onAudioChange && bridge.EVENT_NAME.AUDIO_STATE_CHANGED) {
      bridge.platform.on(bridge.EVENT_NAME.AUDIO_STATE_CHANGED, onAudioChange);
    }
  }

  if (onAdStateChange && bridge.advertisement) {
    if (bridge.EVENT_NAME.INTERSTITIAL_STATE_CHANGED) {
      bridge.advertisement.on(bridge.EVENT_NAME.INTERSTITIAL_STATE_CHANGED, onAdStateChange);
    }
    if (bridge.EVENT_NAME.REWARDED_STATE_CHANGED) {
      bridge.advertisement.on(bridge.EVENT_NAME.REWARDED_STATE_CHANGED, onAdStateChange);
    }
  }
}

export function isBridgeInitialized() {
  return initialized;
}

export function getDeviceType() {
  const bridge = getRawBridge();
  if (initialized && bridge?.device?.type) {
    return bridge.device.type;
  }
  return 'desktop';
}

export function isTouchDevice() {
  const t = getDeviceType();
  return t === 'mobile' || t === 'tablet';
}

export function getSafeArea() {
  const bridge = getRawBridge();
  if (initialized && bridge?.device?.safeArea) {
    const { top = 0, bottom = 0, left = 0, right = 0 } = bridge.device.safeArea;
    return { top, bottom, left, right };
  }
  return { top: 0, bottom: 0, left: 0, right: 0 };
}

export function subscribeDeviceEvents({ onOrientationChange, onScreenSizeChange } = {}) {
  if (!initialized) return;
  const bridge = getRawBridge();
  if (!bridge?.device || !bridge.EVENT_NAME) return;
  if (onOrientationChange && bridge.EVENT_NAME.ORIENTATION_STATE_CHANGED) {
    bridge.device.on(bridge.EVENT_NAME.ORIENTATION_STATE_CHANGED, onOrientationChange);
  }
  if (onScreenSizeChange && bridge.EVENT_NAME.SCREEN_SIZE_CHANGED) {
    bridge.device.on(bridge.EVENT_NAME.SCREEN_SIZE_CHANGED, onScreenSizeChange);
  }
}
