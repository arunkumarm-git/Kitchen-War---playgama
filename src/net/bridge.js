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
  // Dev-only preview hook (?touch=1) for inspecting mobile controls in desktop DevTools.
  // Production builds strictly follow bridge.device.type per Playgama requirement 1.5.4.
  if (import.meta.env?.DEV && typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    if (params.get('touch') === '1') return true;
  }
  const t = getDeviceType();
  return t === 'mobile' || t === 'tablet';
}

function readCssSafeArea() {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return { top: 0, bottom: 0, left: 0, right: 0 };
  }
  const probe = document.getElementById('safe-area-probe');
  if (!probe) return { top: 0, bottom: 0, left: 0, right: 0 };
  const r = probe.getBoundingClientRect();
  return {
    top: Math.max(0, Math.round(r.top)),
    left: Math.max(0, Math.round(r.left)),
    right: Math.max(0, Math.round(window.innerWidth - r.right)),
    bottom: Math.max(0, Math.round(window.innerHeight - r.bottom)),
  };
}

export function getSafeArea() {
  const css = readCssSafeArea();
  const bridge = getRawBridge();
  if (initialized && bridge?.device?.safeArea) {
    const { top = 0, bottom = 0, left = 0, right = 0 } = bridge.device.safeArea;
    return {
      top: Math.max(top, css.top),
      bottom: Math.max(bottom, css.bottom),
      left: Math.max(left, css.left),
      right: Math.max(right, css.right),
    };
  }
  return css;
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

// --- Server Time (UTC fallback when external calls are blocked or offline) ---
export async function getServerTimeUtc() {
  const bridge = getRawBridge();
  if (
    initialized &&
    bridge?.platform?.isExternalCallsSupported &&
    typeof bridge.platform.getServerTime === 'function'
  ) {
    try {
      const t = await bridge.platform.getServerTime();
      if (Number.isFinite(t) && t > 0) return t;
    } catch {
      // Safe fallback to device clock
    }
  }
  return Date.now();
}

// --- Leaderboards (verified live Bridge v2.5.3 docs) ---
export function getLeaderboardsType() {
  const bridge = getRawBridge();
  if (!initialized || !bridge?.leaderboards?.type) return 'not_available';
  return bridge.leaderboards.type;
}

export async function submitLeaderboardScore(leaderboardId, score) {
  const bridge = getRawBridge();
  if (!initialized || !bridge?.leaderboards || getLeaderboardsType() === 'not_available') {
    return false;
  }
  try {
    await bridge.leaderboards.setScore(leaderboardId, score);
    return true;
  } catch (err) {
    console.warn('[Bridge] leaderboards.setScore failed:', err);
    return false;
  }
}

export async function getLeaderboardEntries(leaderboardId, period = 'permanent') {
  const bridge = getRawBridge();
  if (!initialized || !bridge?.leaderboards || getLeaderboardsType() !== 'in_game') {
    return null;
  }
  try {
    const opts = period && period !== 'permanent' ? { period } : undefined;
    const entries = await bridge.leaderboards.getEntries(leaderboardId, opts);
    return Array.isArray(entries) ? entries : null;
  } catch (err) {
    console.warn('[Bridge] leaderboards.getEntries failed:', err);
    return null;
  }
}

export async function showNativeLeaderboardPopup(leaderboardId) {
  const bridge = getRawBridge();
  if (!initialized || !bridge?.leaderboards || getLeaderboardsType() !== 'native_popup') {
    return false;
  }
  try {
    await bridge.leaderboards.showNativePopup(leaderboardId);
    return true;
  } catch (err) {
    console.warn('[Bridge] leaderboards.showNativePopup failed:', err);
    return false;
  }
}

// --- Daily Rewards, Tasks & Achievements (best-effort Bridge sync) ---
export async function bridgeClaimDailyReward() {
  const bridge = getRawBridge();
  if (!initialized || !bridge?.dailyRewards?.claimCurrentReward) return false;
  try {
    return Boolean(await bridge.dailyRewards.claimCurrentReward());
  } catch {
    return false;
  }
}

export async function bridgeAddTaskProgress(metric, amount = 1) {
  const bridge = getRawBridge();
  if (!initialized || !bridge?.tasks?.addProgress || amount <= 0) return;
  try {
    await bridge.tasks.addProgress(metric, amount);
  } catch {
    // Non-fatal; local profile mirrors quest progress in Bridge storage
  }
}

export async function bridgeClaimTaskReward(taskId) {
  const bridge = getRawBridge();
  if (!initialized || !bridge?.tasks?.claimReward) return false;
  try {
    return Boolean(await bridge.tasks.claimReward(taskId));
  } catch {
    return false;
  }
}

export async function bridgeUnlockAchievement(id) {
  const bridge = getRawBridge();
  if (!initialized || !bridge?.achievements?.unlock) return false;
  try {
    await bridge.achievements.unlock(id);
    return true;
  } catch {
    return false;
  }
}

// Guarded mobile haptic feedback (safe no-op on desktop & unsupported browsers)
export function vibrate(ms = 25) {
  if (!isTouchDevice()) return;
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(ms);
    } catch {
      // Ignore if blocked by browser policy
    }
  }
}

// --- Advertisement (verified live Bridge v2.5.3 docs) ---
export function isInterstitialSupported() {
  const bridge = getRawBridge();
  return !!(initialized && bridge?.advertisement?.isInterstitialSupported);
}

export function showInterstitial(placement = 'round_end') {
  const bridge = getRawBridge();
  if (!initialized || !bridge?.advertisement?.showInterstitial) return;
  try {
    // Do NOT add any custom game timer — Bridge manages minimumDelayBetweenInterstitial.
    bridge.advertisement.showInterstitial(placement);
  } catch (err) {
    console.warn('[Bridge] showInterstitial failed:', err);
  }
}

export function isRewardedSupported() {
  const bridge = getRawBridge();
  return !!(initialized && bridge?.advertisement?.isRewardedSupported);
}

export function showRewarded(placement = 'double_chest') {
  return new Promise((resolve) => {
    const bridge = getRawBridge();
    if (!initialized || !bridge?.advertisement?.showRewarded || !isRewardedSupported()) {
      resolve(false);
      return;
    }

    let settled = false;
    let earned = false;
    const evName = bridge.EVENT_NAME?.REWARDED_STATE_CHANGED;

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };

    const handler = (state) => {
      // Grant reward STRICTLY on `rewarded` state (Playgama rule 2.2.5)
      if (state === 'rewarded') {
        earned = true;
      } else if (state === 'closed') {
        if (evName && typeof bridge.advertisement.off === 'function') {
          try { bridge.advertisement.off(evName, handler); } catch {}
        }
        finish(earned);
      } else if (state === 'failed') {
        if (evName && typeof bridge.advertisement.off === 'function') {
          try { bridge.advertisement.off(evName, handler); } catch {}
        }
        finish(false);
      }
    };

    if (evName && typeof bridge.advertisement.on === 'function') {
      bridge.advertisement.on(evName, handler);
    }

    try {
      bridge.advertisement.showRewarded(placement);
    } catch {
      finish(false);
    }
  });
}

// --- Clipboard (Plain JS Bridge API) ---
export async function copyToClipboard(text) {
  const bridge = getRawBridge();
  if (initialized && bridge?.clipboard?.isSupported && typeof bridge.clipboard.write === 'function') {
    try {
      await bridge.clipboard.write(text);
      return true;
    } catch {}
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
  }
  return false;
}

// --- Multiplayer helper getters (verified live Bridge v2.5.3 docs) ---
export function getMultiplayer() {
  const bridge = getRawBridge();
  if (!initialized || !bridge?.multiplayer) return null;
  return bridge.multiplayer;
}

export function isMultiplayerSupported() {
  const mp = getMultiplayer();
  return !!(mp && mp.isSupported);
}

export function getLaunchRoomId() {
  const mp = getMultiplayer();
  return mp?.launchRoomId || '';
}

export function isInviteSupported() {
  const mp = getMultiplayer();
  return !!(mp && mp.isInviteSupported);
}

export function getMultiplayerTargetHost() {
  const bridge = getRawBridge();
  return bridge?.MULTIPLAYER_TARGET?.HOST || 'host';
}

export function getBridgeEventNames() {
  const bridge = getRawBridge();
  return bridge?.EVENT_NAME || {};
}

export function getLocalPlayerDisplayName() {
  const bridge = getRawBridge();
  return (initialized && bridge?.player?.name) ? bridge.player.name : 'You';
}
