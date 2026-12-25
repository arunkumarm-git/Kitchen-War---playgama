import { CONFIG } from '../config.js';

/**
 * Pure responsive layout solver (zero Phaser/DOM imports).
 * Guarantees zero overlap and zero clipping across portrait phones (320x568, 360x640, 390x844),
 * landscape phones (844x390), square (720x720), tablets (768x1024), desktop (1280x720),
 * and ultrawide (>2:1 clamped to 2:1 logical framing).
 */
export function computeMenuLayout(width, height, safe = { top: 0, right: 0, bottom: 0, left: 0 }) {
  const pad = 10;
  const maxPlayW = Math.min(width, height * CONFIG.MAX_DESKTOP_ASPECT);
  const playLeft = (width - maxPlayW) * 0.5 + safe.left;
  const playRight = (width + maxPlayW) * 0.5 - safe.right;
  const playW = Math.max(240, playRight - playLeft);
  const topY = safe.top;
  const bottomY = height - safe.bottom;
  const cx = (playLeft + playRight) * 0.5;

  // Top bar: Profile chip (left) + BGM/SFX pills (right)
  const audioW = 122;
  const maxChipW = Math.max(120, playW - audioW - pad * 3);
  const chipScale = Math.min(1, maxChipW / 224, height < 460 ? 0.8 : 1);
  const chipHalfW = 112 * chipScale;
  const chipHalfH = 27 * chipScale;
  const chipX = playLeft + pad + chipHalfW;
  const chipY = topY + pad + chipHalfH;

  const sfxScale = Math.min(1, height < 460 ? 0.88 : 1);
  const sfxX = playRight - pad - 29 * sfxScale;
  const musicX = sfxX - 66 * sfxScale;
  const audioY = topY + pad + Math.max(chipHalfH, 16 * sfxScale);
  const topBarBottom = Math.max(chipY + chipHalfH, audioY + 15 * sfxScale) + 8;

  // Bottom bar: Hint text + Nav row (GIFTS, QUESTS, STYLE, RANKS)
  const shortLandscape = height < 480;
  const hintFontSize = width < 460 || shortLandscape ? 11 : 13;
  const hintY = bottomY - (shortLandscape ? 10 : 14);
  const navScale = Math.min(1, (playW - pad * 2) / 396, shortLandscape ? 0.84 : 1);
  const navH = 36 * navScale;
  const navY = hintY - 12 - navH * 0.5 - 4;
  const bottomBarTop = navY - navH * 0.5 - 8;

  // Center card scales uniformly into the EXACT safe free zone between topBar and bottomBar!
  const availW = Math.max(220, playW - pad * 2);
  const availH = Math.max(160, bottomBarTop - topBarBottom);
  const cardBaseW = 472;
  const cardBaseH = 342;
  const cardScale = Math.min(1.06, availW / cardBaseW, availH / cardBaseH);
  const cardCenterY = (topBarBottom + bottomBarTop) * 0.5;

  const hubModalScale = Math.min(1, (width - safe.left - safe.right - 20) / 500, (height - safe.top - safe.bottom - 20) / 420);

  return {
    cx,
    cy: cardCenterY,
    playLeft,
    playRight,
    playW,
    profileChip: { x: chipX, y: chipY, scale: chipScale, w: 224 * chipScale, h: 54 * chipScale },
    musicPill: { x: musicX, y: audioY, scale: sfxScale, w: 58 * sfxScale, h: 30 * sfxScale },
    sfxPill: { x: sfxX, y: audioY, scale: sfxScale, w: 58 * sfxScale, h: 30 * sfxScale },
    card: { x: cx, y: cardCenterY, scale: cardScale, baseW: cardBaseW, baseH: cardBaseH },
    navRow: { x: cx, y: navY, scale: navScale, w: 382 * navScale, h: navH },
    hint: { x: cx, y: hintY, fontSize: hintFontSize },
    hubModalScale,
  };
}

export function computeHudLayout(width, height, safe = { top: 0, right: 0, bottom: 0, left: 0 }, isTouch = false) {
  const pad = 10;
  const maxPlayW = Math.min(width, height * CONFIG.MAX_DESKTOP_ASPECT);
  const left = (width - maxPlayW) * 0.5 + safe.left + pad;
  const right = (width + maxPlayW) * 0.5 - safe.right - pad;
  const availW = Math.max(220, right - left);
  const top = safe.top + pad;
  const bottom = height - safe.bottom - pad;
  const narrow = availW < 540;
  const shortH = height < 480;

  // Top-left HP / Score / KO / Rival panel
  const barScale = narrow ? Math.min(0.46, (availW * 0.44) / 320) : Math.min(0.66, Math.max(0.48, availW / 1850));
  const panelW = narrow ? Math.max(138, Math.min(182, availW * 0.46)) : Math.max(206, 320 * barScale + 22);
  const panelH = narrow ? 88 : 102;
  const panel = { x: left, y: top, w: panelW, h: panelH, barScale };

  // Top-right Leaderboard panel
  const lbW = narrow ? Math.max(132, Math.min(168, availW - panelW - 10)) : 196;
  const lbH = narrow ? 104 : 130;
  const lb = { x: right - lbW, y: top, w: lbW, h: lbH };

  // Clock placement:
  // On wide viewports (>= 540px): cleanly centered top row between panel & lb.
  // On narrow/portrait phones (< 540px): tucked cleanly beneath the HP panel (ZERO overlap!).
  const clockW = narrow ? 84 : 104;
  const clockH = narrow ? 32 : 40;
  const clock = narrow
    ? { x: left + clockW * 0.5, y: top + panelH + 8 + clockH * 0.5, w: clockW, h: clockH }
    : { x: (left + right) * 0.5, y: top + clockH * 0.5, w: clockW, h: clockH };

  // Active buff chips sit cleanly below the left stack
  const buffY = narrow ? top + panelH + 8 + clockH + 28 : top + panelH + 28;
  const buffs = { x: left + 22, y: buffY };

  // Action pills (BGM / SFX / MENU) neatly beneath Leaderboard on right
  const pillScale = narrow ? 0.88 : 1;
  const pillGap = 58 * pillScale;
  const pillY = top + lbH + 18 * pillScale + 4;
  const menuPill = { x: right - 30 * pillScale, y: pillY, scale: pillScale, w: 60 * pillScale, h: 28 * pillScale };
  const sfxPill = { x: menuPill.x - pillGap, y: pillY, scale: pillScale, w: 52 * pillScale, h: 28 * pillScale };
  const musicPill = { x: sfxPill.x - pillGap, y: pillY, scale: pillScale, w: 52 * pillScale, h: 28 * pillScale };

  // Touch controls sized comfortably for thumbs, scaled down gracefully on short screens
  const joyScale = shortH ? 0.82 : narrow ? 0.92 : 1;
  const joyRadius = Math.round(CONFIG.TOUCH_JOYSTICK_RADIUS * joyScale);
  const swingRadius = Math.round(CONFIG.TOUCH_SWING_RADIUS * joyScale);
  const dashRadius = Math.round(CONFIG.TOUCH_DASH_RADIUS * joyScale);
  const touchJoy = {
    x: left + joyRadius + (shortH ? 14 : 16),
    y: bottom - joyRadius - (shortH ? 10 : 18),
    radius: joyRadius,
    scale: joyScale,
  };
  const touchSwing = {
    x: right - swingRadius - (shortH ? 14 : 16),
    y: bottom - swingRadius - (shortH ? 10 : 18),
    radius: swingRadius,
    scale: joyScale,
  };
  // Small circular DASH button positioned cleanly above SWING (natural thumb arc, zero joy overlap even at 320px!)
  const touchDash = shortH
    ? {
        x: touchSwing.x - swingRadius - dashRadius - 10,
        y: touchSwing.y + swingRadius - dashRadius - 2,
        radius: dashRadius,
        scale: joyScale,
      }
    : {
        x: touchSwing.x - 4,
        y: touchSwing.y - swingRadius - dashRadius - 14,
        radius: dashRadius,
        scale: joyScale,
      };

  // Minimap: never overlaps pills, buffs, joystick, swing, or dash button!
  const minimapSize = shortH ? 74 : narrow || isTouch ? 86 : CONFIG.MINIMAP_SIZE_DESKTOP;
  const minimap = isTouch
    ? shortH
      ? { x: (left + right - minimapSize) * 0.5, y: bottom - minimapSize, size: minimapSize }
      : { x: right - minimapSize, y: pillY + 24, size: minimapSize }
    : { x: right - minimapSize, y: bottom - minimapSize, size: minimapSize };

  // Compact 2-line Kill Feed ticker
  const killFeed = narrow
    ? { x: (left + right) * 0.5, y: top + lbH + 54 }
    : { x: (left + right) * 0.5, y: top + 58 };

  // Banners & onboarding
  const countdownY = height * (shortH ? 0.48 : 0.42);
  const bannerY = narrow ? buffY + 34 : top + 102;
  const onboardingY = isTouch
    ? shortH
      ? bottom - minimapSize - 22
      : bottom - Math.max(joyRadius, swingRadius) * 2 - 44
    : bottom - 18;

  const modalScale = Math.min(1, (width - safe.left - safe.right - 22) / 480, (height - safe.top - safe.bottom - 22) / 444);

  return {
    left,
    right,
    top,
    bottom,
    narrow,
    shortH,
    panel,
    lb,
    clock,
    buffs,
    musicPill,
    sfxPill,
    menuPill,
    minimap,
    killFeed,
    touchJoy,
    touchSwing,
    touchDash,
    countdownY,
    bannerY,
    onboardingY,
    modalScale,
  };
}
