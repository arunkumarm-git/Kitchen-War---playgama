import { CONFIG } from '../config.js';

// Playgama telemetry adapter matching get_game_telemetry_guide v1.2.0:
// - Measures active visible gameplay frames locally
// - Emits aggregated `performance_sample` roughly every 30s (never per-frame)
// - Excludes menus, pause, loading, and hidden-tab gaps
// - Zero PII, bounded event names and dimensions
const SAMPLE_WINDOW_MS = 30000;
const TARGET_FPS = 60;

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return Number(sorted[idx].toFixed(2));
}

function sendAnalyticsEvent(name, data = {}) {
  const bridge = typeof window !== 'undefined' ? window.bridge : null;
  if (bridge?.analytics && typeof bridge.analytics.send === 'function') {
    try {
      bridge.analytics.send(name, data);
    } catch {
      // Non-fatal
    }
  }
}

export function sendPlatformMessage(msg, data) {
  const bridge = typeof window !== 'undefined' ? window.bridge : null;
  if (bridge?.platform && typeof bridge.platform.sendMessage === 'function') {
    try {
      if (data) bridge.platform.sendMessage(msg, data);
      else bridge.platform.sendMessage(msg);
    } catch {
      // Non-fatal
    }
  }
}

export function createTelemetry() {
  let windowStartMs = 0;
  let activeMs = 0;
  let frameTimes = [];
  let jsErrors = 0;
  let rejections = 0;
  let webglLosses = 0;

  if (typeof window !== 'undefined') {
    window.addEventListener('error', () => {
      jsErrors += 1;
    });
    window.addEventListener('unhandledrejection', () => {
      rejections += 1;
    });
  }

  function resetWindow(nowMs = performance.now()) {
    windowStartMs = nowMs;
    activeMs = 0;
    frameTimes = [];
    jsErrors = 0;
    rejections = 0;
    webglLosses = 0;
  }

  function recordFrame(frameMs, isGameplayActive) {
    if (!isGameplayActive || (typeof document !== 'undefined' && document.hidden)) return;
    // Ignore huge background gaps so they never corrupt stutter percentiles
    if (!Number.isFinite(frameMs) || frameMs <= 0 || frameMs > 2000) return;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (windowStartMs === 0) windowStartMs = now;

    frameTimes.push(frameMs);
    activeMs += frameMs;

    if (activeMs >= SAMPLE_WINDOW_MS && frameTimes.length > 0) {
      flushPerformanceSample(now);
    }
  }

  function flushPerformanceSample(nowMs = performance.now()) {
    if (frameTimes.length === 0) return;
    const sorted = [...frameTimes].sort((a, b) => a - b);
    const fpsArr = sorted.map((ms) => (ms > 0 ? Math.min(240, 1000 / ms) : 0)).sort((a, b) => a - b);
    const avgMs = activeMs / frameTimes.length;
    const payload = {
      target_fps: TARGET_FPS,
      window_ms: Math.round(nowMs - windowStartMs),
      active_ms: Math.round(activeMs),
      frame_count: frameTimes.length,
      fps_avg: Number((avgMs > 0 ? 1000 / avgMs : 0).toFixed(1)),
      fps_p10: percentile(fpsArr, 0.1),
      frame_time_p50_ms: percentile(sorted, 0.5),
      frame_time_p95_ms: percentile(sorted, 0.95),
      frame_time_p99_ms: percentile(sorted, 0.99),
      frame_time_max_ms: Number(sorted[sorted.length - 1].toFixed(2)),
      frames_over_50ms: sorted.filter((m) => m > 50).length,
      frames_over_100ms: sorted.filter((m) => m > 100).length,
      frames_over_250ms: sorted.filter((m) => m > 250).length,
      frames_over_500ms: sorted.filter((m) => m > 500).length,
      frames_over_1000ms: sorted.filter((m) => m > 1000).length,
      game_version: CONFIG.GAME_VERSION,
      js_error_count: jsErrors,
      unhandled_rejection_count: rejections,
      webgl_context_loss_count: webglLosses,
    };

    const mem = typeof performance !== 'undefined' && performance.memory ? performance.memory : null;
    if (mem && Number.isFinite(mem.usedJSHeapSize)) {
      payload.memory_used_mb = Number((mem.usedJSHeapSize / (1024 * 1024)).toFixed(1));
      payload.memory_measurement_supported = true;
      payload.memory_measurement_type = 'js_heap';
    }

    sendAnalyticsEvent('performance_sample', payload);
    resetWindow(nowMs);
  }

  return {
    recordFrame,
    onWebGLContextLost: () => {
      webglLosses += 1;
    },
    trackMatchStart: (mode) => {
      resetWindow();
      sendPlatformMessage('level_started', { world: 'kitchen', level: '1' });
      sendAnalyticsEvent('progression_started', { step_id: 'match', mode: mode === 'online' ? 'online' : 'offline' });
    },
    trackMatchEnd: ({ mode, rank, score, durationSec }) => {
      flushPerformanceSample();
      sendPlatformMessage(rank === 1 ? 'level_completed' : 'level_failed', { world: 'kitchen', level: '1' });
      sendAnalyticsEvent('progression_completed', {
        step_id: 'match',
        mode: mode === 'online' ? 'online' : 'offline',
        rank: Number(rank) || 8,
        score: Number(score) || 0,
        duration_sec: Math.round(durationSec || 0),
      });
    },
    trackRewardedClaimed: (placement) => {
      sendAnalyticsEvent('rewarded_claimed', { placement: String(placement || 'unknown') });
    },
  };
}
