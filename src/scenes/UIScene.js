import Phaser from 'phaser';
import { CONFIG } from '../config.js';
import { MATCH_PHASE } from '../game/constants.js';
import { getSafeArea, isTouchDevice, storageSet } from '../net/bridge.js';

const FONT = 'Trebuchet MS, Segoe UI, system-ui, sans-serif';

function formatClock(sec) {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

const BUFF_DEFS = [
  { key: 'speedTimer', icon: 'power_speed', max: CONFIG.POWERUPS.SPEED_DURATION, color: 0x29b6f6 },
  { key: 'magnetTimer', icon: 'power_magnet', max: CONFIG.POWERUPS.MAGNET_DURATION, color: 0xab47bc },
  { key: 'giantPanTimer', icon: 'power_giant_pan', max: CONFIG.POWERUPS.GIANT_PAN_DURATION, color: 0xffa726 },
  { key: 'fireTimer', icon: 'power_fire', max: CONFIG.POWERUPS.FIRE_DURATION, color: 0xef5350 },
  { key: 'freezeTimer', icon: 'power_freeze', max: CONFIG.POWERUPS.FREEZE_DURATION, color: 0x5c6bc0 },
];

export class UIScene extends Phaser.Scene {
  constructor() {
    super({ key: 'UIScene' });
    this.localId = 'player_local';
    this.gameScene = null;
    this.audio = null;
    this.touchEnabled = false;
    this.hudThrottle = 0;

    // Multi-touch joystick state
    this.joyPointerId = null;
    this.joyOrigin = { x: 0, y: 0 };
    this.swingPointerId = null;
    this.onboardingDismissed = false;
  }

  init(data) {
    this.localId = data?.localId || 'player_local';
  }

  create() {
    this.gameScene = this.scene.get('GameScene');
    this.audio = this.registry.get('audio') || null;
    this.touchEnabled = isTouchDevice();
    this.onboardingDismissed = false;
    this.joyPointerId = null;
    this.swingPointerId = null;

    if (this.touchEnabled) {
      this.input.addPointer(2); // allow simultaneous joystick + swing thumbs
    }

    this.buildHud();
    this.buildMinimap();
    this.buildCrownArrow();
    this.buildBanners();
    this.buildRoundOverModal();
    if (this.touchEnabled) {
      this.buildTouchControls();
    }
    this.layoutAll();

    // Subscribe to clean GameScene events
    this.gameScene.events.on('hud:countdown', this.showCountdown, this);
    this.gameScene.events.on('hud:rush', this.showRushBanner, this);
    this.gameScene.events.on('hud:streak', this.showStreakBanner, this);
    this.gameScene.events.on('hud:round_over', this.showRoundOver, this);
    this.gameScene.events.on('hud:reset', this.handleRoundReset, this);

    this.scale.on('resize', this.layoutAll, this);
    this.events.once('shutdown', () => {
      this.scale.off('resize', this.layoutAll, this);
      if (this.gameScene?.events) {
        this.gameScene.events.off('hud:countdown', this.showCountdown, this);
        this.gameScene.events.off('hud:rush', this.showRushBanner, this);
        this.gameScene.events.off('hud:streak', this.showStreakBanner, this);
        this.gameScene.events.off('hud:round_over', this.showRoundOver, this);
        this.gameScene.events.off('hud:reset', this.handleRoundReset, this);
      }
    });

    // Show starting countdown beat if active
    const st = this.gameScene.session?.state;
    if (st && st.phase === MATCH_PHASE.COUNTDOWN) {
      this.showCountdown(st.countdownBeat);
    }
  }

  buildHud() {
    const label = {
      fontFamily: FONT,
      fontSize: '18px',
      fontStyle: 'bold',
      color: '#fff8ec',
      stroke: '#3a2430',
      strokeThickness: 5,
    };

    this.panelBg = this.add.graphics();
    this.hpBack = this.add.image(0, 0, 'ui_bar_back').setOrigin(0, 0.5);
    this.hpFill = this.add.image(0, 0, 'ui_bar_fill').setOrigin(0, 0.5);
    this.hpText = this.add.text(0, 0, '100', { ...label, fontSize: '14px' }).setOrigin(0.5);
    this.scoreText = this.add.text(0, 0, 'Score: 0', { ...label, fontSize: '21px', color: '#ffe066' });
    this.metaText = this.add.text(0, 0, 'Pan: 100%  •  KO: 0', { ...label, fontSize: '14px', color: '#ffd9b3' });

    this.clockBg = this.add.graphics();
    this.clockText = this.add.text(0, 0, '3:00', { ...label, fontSize: '26px', color: '#ffffff' }).setOrigin(0.5);

    this.lbBg = this.add.graphics();
    this.lbCrown = this.add.image(0, 0, 'ui_crown').setDisplaySize(18, 18);
    this.lbText = this.add.text(0, 0, '', { ...label, fontSize: '14px', lineSpacing: 5 }).setOrigin(1, 0);

    // Top-right toggle pills (zero emoji)
    this.musicBtn = this.createPill('BGM', 52, () => {
      if (!this.audio) return;
      this.audio.unlock();
      this.audio.setMusicEnabled(!this.audio.isMusicEnabled());
      this.audio.play('button');
      this.refreshPills();
    });
    this.sfxBtn = this.createPill('SFX', 52, () => {
      if (!this.audio) return;
      this.audio.unlock();
      const next = !this.audio.isSfxEnabled();
      this.audio.setSfxEnabled(next);
      if (next) this.audio.play('button');
      this.refreshPills();
    });
    this.menuBtn = this.createPill('MENU', 60, () => {
      if (this.audio) {
        this.audio.unlock();
        this.audio.play('button');
      }
      this.gameScene.returnToMenu();
    });
    this.refreshPills();

    // Active buff icon chips (below top-left HUD panel)
    this.buffContainer = this.add.container(0, 0);
    this.buffChips = [];
    const shieldChip = this.add.container(0, 0).setVisible(false);
    const sRing = this.add.graphics();
    sRing.fillStyle(0x2a1822, 0.85).fillCircle(0, 0, 20);
    sRing.lineStyle(3, CONFIG.SHIELD_RING_COLOR, 1).strokeCircle(0, 0, 20);
    const sIcon = this.add.image(0, 0, 'power_shield').setDisplaySize(28, 28);
    shieldChip.add([sRing, sIcon]);
    this.buffContainer.add(shieldChip);
    this.buffChips.push({ key: 'hasShield', isBool: true, container: shieldChip, arc: null });

    for (const def of BUFF_DEFS) {
      const c = this.add.container(0, 0).setVisible(false);
      const bg = this.add.graphics();
      bg.fillStyle(0x2a1822, 0.85).fillCircle(0, 0, 20);
      const icon = this.add.image(0, 0, def.icon).setDisplaySize(28, 28);
      const arc = this.add.graphics();
      c.add([bg, icon, arc]);
      this.buffContainer.add(c);
      this.buffChips.push({ key: def.key, isBool: false, max: def.max, color: def.color, container: c, arc });
    }

    // Brief non-text-wall onboarding hint (Playgama 3.1.3 & 1.4.7)
    const hintCopy = this.touchEnabled
      ? 'Drag left thumb  •  Tap SWING'
      : 'Move mouse / WASD  •  Click or Space';
    this.onboardingText = this.add
      .text(0, 0, hintCopy, { ...label, fontSize: '15px', color: '#ffe066' })
      .setOrigin(0.5);

    this.respawnText = this.add
      .text(0, 0, '', { ...label, fontSize: '34px', color: '#ffe066', align: 'center' })
      .setOrigin(0.5)
      .setVisible(false);
  }

  createPill(tag, w, onClick) {
    const container = this.add.container(0, 0);
    const bg = this.add.graphics();
    const label = this.add
      .text(0, 0, tag, {
        fontFamily: FONT,
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#fff8ec',
        stroke: '#3a2430',
        strokeThickness: 3,
      })
      .setOrigin(0.5);
    const hit = this.add.rectangle(0, 0, w, 28, 0x000000, 0).setInteractive({ useHandCursor: true });
    hit.on('pointerdown', (p, lx, ly, ev) => {
      ev.stopPropagation();
      this.gameScene.pendingSwingClick = false;
      onClick();
    });
    container.add([bg, label, hit]);
    return { container, bg, label, w };
  }

  refreshPills() {
    const paint = (pill, active, neutral = false) => {
      pill.bg.clear();
      const fill = neutral ? 0x8d5a3b : active ? 0x2e8b57 : 0x6f4b56;
      pill.bg.fillStyle(fill, 0.94);
      pill.bg.lineStyle(2.5, 0x3a2430, 1);
      pill.bg.fillRoundedRect(-pill.w * 0.5, -14, pill.w, 28, 11);
      pill.bg.strokeRoundedRect(-pill.w * 0.5, -14, pill.w, 28, 11);
      if (!neutral && !active) {
        pill.bg.lineStyle(2.5, 0xffc08a, 0.95);
        pill.bg.lineBetween(-pill.w * 0.36, 9, pill.w * 0.36, -9);
      }
      pill.label.setAlpha(active || neutral ? 1 : 0.72);
    };
    paint(this.musicBtn, this.audio ? this.audio.isMusicEnabled() : true);
    paint(this.sfxBtn, this.audio ? this.audio.isSfxEnabled() : true);
    paint(this.menuBtn, true, true);
  }

  buildMinimap() {
    this.minimapG = this.add.graphics();
  }

  buildCrownArrow() {
    this.crownArrow = this.add.container(0, 0).setVisible(false);
    const tri = this.add.graphics();
    tri.fillStyle(0xffe066, 0.95);
    tri.lineStyle(3, 0x3a2430, 1);
    tri.beginPath();
    tri.moveTo(22, 0);
    tri.lineTo(4, -10);
    tri.lineTo(4, 10);
    tri.closePath();
    tri.fillPath();
    tri.strokePath();
    const ic = this.add.image(-6, 0, 'ui_crown').setDisplaySize(22, 22);
    this.crownArrow.add([tri, ic]);
  }

  buildBanners() {
    this.countdownText = this.add
      .text(0, 0, '', {
        fontFamily: FONT,
        fontSize: '86px',
        fontStyle: 'bold',
        color: '#ffe066',
        stroke: '#3a2430',
        strokeThickness: 12,
      })
      .setOrigin(0.5)
      .setVisible(false);

    this.bannerText = this.add
      .text(0, 0, '', {
        fontFamily: FONT,
        fontSize: '36px',
        fontStyle: 'bold',
        color: '#ff8a34',
        stroke: '#3a2430',
        strokeThickness: 8,
      })
      .setOrigin(0.5)
      .setVisible(false);
  }

  buildRoundOverModal() {
    this.modalDim = this.add.rectangle(0, 0, 100, 100, 0x24141d, 0.74).setVisible(false);
    this.modal = this.add.container(0, 0).setVisible(false);
    this.modalCard = this.add.graphics();
    this.modalCard.fillStyle(0xf3dfc0, 1);
    this.modalCard.lineStyle(6, 0x3a2430, 1);
    this.modalCard.fillRoundedRect(-210, -180, 420, 368, 26);
    this.modalCard.strokeRoundedRect(-210, -180, 420, 368, 26);
    const crown = this.add.image(0, -158, 'ui_crown').setScale(0.32);
    this.modalTitle = this.add
      .text(0, -104, 'Round Over!', {
        fontFamily: FONT,
        fontSize: '36px',
        fontStyle: 'bold',
        color: '#ffe066',
        stroke: '#3a2430',
        strokeThickness: 7,
      })
      .setOrigin(0.5);
    this.modalBest = this.add
      .text(0, -64, '', {
        fontFamily: FONT,
        fontSize: '18px',
        fontStyle: 'bold',
        color: '#2e8b57',
      })
      .setOrigin(0.5);
    this.modalSub = this.add
      .text(0, -32, '', {
        fontFamily: FONT,
        fontSize: '17px',
        fontStyle: 'bold',
        color: '#fff8ec',
        stroke: '#3a2430',
        strokeThickness: 4,
        align: 'center',
        lineSpacing: 7,
      })
      .setOrigin(0.5, 0);

    const playAgain = this.add.image(-92, 140, 'ui_button').setScale(0.46).setInteractive({ useHandCursor: true });
    const playTxt = this.add
      .text(-92, 137, 'Play Again', {
        fontFamily: FONT,
        fontSize: '20px',
        fontStyle: 'bold',
        color: '#fff8ec',
        stroke: '#3a2430',
        strokeThickness: 5,
      })
      .setOrigin(0.5);

    const menuBtn = this.add.image(96, 140, 'ui_button').setScale(0.42).setTint(0xc28a5c).setInteractive({ useHandCursor: true });
    const menuTxt = this.add
      .text(96, 137, 'Menu', {
        fontFamily: FONT,
        fontSize: '20px',
        fontStyle: 'bold',
        color: '#fff8ec',
        stroke: '#3a2430',
        strokeThickness: 5,
      })
      .setOrigin(0.5);

    playAgain.on('pointerdown', (p, lx, ly, ev) => {
      ev.stopPropagation();
      if (this.audio) {
        this.audio.unlock();
        this.audio.play('button');
      }
      this.modalDim.setVisible(false);
      this.modal.setVisible(false);
      this.gameScene.restartRound();
    });
    menuBtn.on('pointerdown', (p, lx, ly, ev) => {
      ev.stopPropagation();
      if (this.audio) {
        this.audio.unlock();
        this.audio.play('button');
      }
      this.gameScene.returnToMenu();
    });

    this.modal.add([
      this.modalCard,
      crown,
      this.modalTitle,
      this.modalBest,
      this.modalSub,
      playAgain,
      playTxt,
      menuBtn,
      menuTxt,
    ]);
  }

  buildTouchControls() {
    this.joyBase = this.add
      .image(0, 0, 'ui_joystick_base')
      .setDisplaySize(CONFIG.TOUCH_JOYSTICK_RADIUS * 2, CONFIG.TOUCH_JOYSTICK_RADIUS * 2)
      .setAlpha(0.75);
    this.joyKnob = this.add
      .image(0, 0, 'ui_joystick_knob')
      .setDisplaySize(64, 64)
      .setAlpha(0.92);

    this.swingBtnContainer = this.add.container(0, 0);
    const sb = this.add.graphics();
    sb.fillStyle(0xff8a34, 0.88).fillCircle(0, 0, CONFIG.TOUCH_SWING_RADIUS);
    sb.lineStyle(5, 0x3a2430, 1).strokeCircle(0, 0, CONFIG.TOUCH_SWING_RADIUS);
    const sp = this.add.image(0, 0, 'pan').setScale(0.2).setRotation(-0.5);
    this.swingCdArc = this.add.graphics();
    this.swingBtnContainer.add([sb, sp, this.swingCdArc]);

    this.input.on('pointerdown', (pointer) => {
      if (this.audio) this.audio.unlock();
      if (this.modal.visible) return;
      const { width, height } = this.scale;
      const sx = this.swingBtnContainer.x;
      const sy = this.swingBtnContainer.y;

      if (Math.hypot(pointer.x - sx, pointer.y - sy) <= CONFIG.TOUCH_SWING_RADIUS + 26) {
        this.swingPointerId = pointer.id;
        this.swingBtnContainer.setScale(0.92);
        this.gameScene.setTouchSwing(true);
      } else if (pointer.x < width * 0.62 && pointer.y > height * 0.25 && this.joyPointerId === null) {
        this.joyPointerId = pointer.id;
        this.joyOrigin = { x: pointer.x, y: pointer.y };
        this.joyBase.setPosition(pointer.x, pointer.y);
        this.joyKnob.setPosition(pointer.x, pointer.y);
      }
    });

    this.input.on('pointermove', (pointer) => {
      if (pointer.id !== this.joyPointerId) return;
      const dx = pointer.x - this.joyOrigin.x;
      const dy = pointer.y - this.joyOrigin.y;
      const dist = Math.hypot(dx, dy);
      const maxD = CONFIG.TOUCH_KNOB_MAX_DIST;
      const clamped = Math.min(dist, maxD);
      const nx = dist > 0.01 ? dx / dist : 0;
      const ny = dist > 0.01 ? dy / dist : 0;
      this.joyKnob.setPosition(this.joyOrigin.x + nx * clamped, this.joyOrigin.y + ny * clamped);
      this.gameScene.setTouchMove(nx * (clamped / maxD), ny * (clamped / maxD));
    });

    const onUp = (pointer) => {
      if (pointer.id === this.joyPointerId) {
        this.joyPointerId = null;
        this.joyBase.setPosition(this.defaultJoyX, this.defaultJoyY);
        this.joyKnob.setPosition(this.defaultJoyX, this.defaultJoyY);
        this.gameScene.setTouchMove(0, 0);
      }
      if (pointer.id === this.swingPointerId) {
        this.swingPointerId = null;
        this.swingBtnContainer.setScale(1);
        this.gameScene.setTouchSwing(false);
      }
    };
    this.input.on('pointerup', onUp);
    this.input.on('pointercancel', onUp);
  }

  layoutAll() {
    const { width, height } = this.scale;
    const safe = getSafeArea();
    const pad = 12;
    const compact = width < 600;

    // Max 2:1 desktop framing so ultrawide monitors keep tight HUD symmetry
    const maxPlayW = Math.min(width, height * CONFIG.MAX_DESKTOP_ASPECT);
    const left = (width - maxPlayW) * 0.5 + safe.left + pad;
    const right = (width + maxPlayW) * 0.5 - safe.right - pad;
    const top = safe.top + pad;
    const bottom = height - safe.bottom - pad;

    const barScale = compact ? 0.48 : Math.min(0.68, Math.max(0.52, maxPlayW / 1850));
    const panelW = Math.max(compact ? 174 : 206, 320 * barScale + 22);
    const panelH = compact ? 84 : 92;

    this.panelBg.clear();
    this.panelBg.fillStyle(0x2a1822, 0.78);
    this.panelBg.lineStyle(3, 0x3a2430, 1);
    this.panelBg.fillRoundedRect(left, top, panelW, panelH, 14);
    this.panelBg.strokeRoundedRect(left, top, panelW, panelH, 14);

    this.hpBack.setPosition(left + 11, top + 22).setScale(barScale);
    this.hpFill.setPosition(left + 11 + 12 * barScale, top + 22).setScale(barScale);
    this.hpText.setPosition(left + 11 + 160 * barScale, top + 22);
    this.scoreText.setFontSize(compact ? '17px' : '21px').setPosition(left + 12, top + 38);
    this.metaText.setFontSize(compact ? '12px' : '14px').setPosition(left + 12, top + (compact ? 62 : 66));

    this.buffContainer.setPosition(left + 22, top + panelH + 28);

    // Clock top-center
    this.clockBg.clear();
    this.clockBg.fillStyle(0x2a1822, 0.78);
    this.clockBg.lineStyle(3, 0x3a2430, 1);
    this.clockBg.fillRoundedRect(width * 0.5 - 52, top, 104, 42, 14);
    this.clockBg.strokeRoundedRect(width * 0.5 - 52, top, 104, 42, 14);
    this.clockText.setPosition(width * 0.5, top + 21);

    // Leaderboard top-right
    const lbW = compact ? 156 : 196;
    const lbH = compact ? 116 : 132;
    this.lbBg.clear();
    this.lbBg.fillStyle(0x2a1822, 0.78);
    this.lbBg.lineStyle(3, 0x3a2430, 1);
    this.lbBg.fillRoundedRect(right - lbW, top, lbW, lbH, 14);
    this.lbBg.strokeRoundedRect(right - lbW, top, lbW, lbH, 14);
    this.lbCrown.setPosition(right - lbW + 16, top + 16);
    this.lbText.setFontSize(compact ? '12px' : '14px').setPosition(right - 10, top + 8);

    this.menuBtn.container.setPosition(right - 30, top + lbH + 20);
    this.sfxBtn.container.setPosition(right - 92, top + lbH + 20);
    this.musicBtn.container.setPosition(right - 150, top + lbH + 20);

    // Banners
    this.countdownText.setPosition(width * 0.5, height * 0.42);
    this.bannerText.setPosition(width * 0.5, top + 74);
    this.respawnText.setPosition(width * 0.5, height * 0.5);
    this.onboardingText.setPosition(width * 0.5, this.touchEnabled ? bottom - 150 : bottom - 18);

    // Modal (uniformly scales entire card + text + buttons to fit even 320px phones)
    const modalScale = Math.min(1, (width - 28) / 420, (height - 28) / 380);
    this.modalDim.setPosition(width * 0.5, height * 0.5).setSize(width, height);
    this.modal.setPosition(width * 0.5, height * 0.5).setScale(modalScale);

    // Minimap layout
    this.minimapSize = compact || this.touchEnabled ? CONFIG.MINIMAP_SIZE_MOBILE : CONFIG.MINIMAP_SIZE_DESKTOP;
    this.minimapX = this.touchEnabled ? left : right - this.minimapSize;
    this.minimapY = this.touchEnabled ? top + panelH + 62 : bottom - this.minimapSize;

    // Touch controls layout
    if (this.touchEnabled && this.joyBase) {
      this.defaultJoyX = left + CONFIG.TOUCH_JOYSTICK_RADIUS + 20;
      this.defaultJoyY = bottom - CONFIG.TOUCH_JOYSTICK_RADIUS - 20;
      if (this.joyPointerId === null) {
        this.joyBase.setPosition(this.defaultJoyX, this.defaultJoyY);
        this.joyKnob.setPosition(this.defaultJoyX, this.defaultJoyY);
      }
      this.swingBtnContainer.setPosition(
        right - CONFIG.TOUCH_SWING_RADIUS - 20,
        bottom - CONFIG.TOUCH_SWING_RADIUS - 20
      );
    }
  }

  showCountdown(beat) {
    this.countdownText.setVisible(true);
    this.countdownText.setText(beat > 0 ? String(beat) : 'GO!');
    this.countdownText.setColor(beat > 0 ? '#ffe066' : '#5fd36b');
    this.countdownText.setScale(1.35).setAlpha(1);
    this.tweens.killTweensOf(this.countdownText);
    this.tweens.add({
      targets: this.countdownText,
      scale: 0.95,
      alpha: 0,
      duration: beat > 0 ? 640 : 750,
      ease: 'Quad.easeOut',
      onComplete: () => this.countdownText.setVisible(false),
    });
  }

  showRushBanner() {
    this.flashBanner('FINAL RUSH! x2 GOLD', '#ffd54f');
  }

  showStreakBanner(count) {
    const label =
      count === 2 ? 'DOUBLE SPLAT!' : count === 3 ? 'TRIPLE SPLAT!' : `${count}x UNSTOPPABLE!`;
    this.flashBanner(label, '#ff8a34');
  }

  flashBanner(text, color) {
    this.bannerText.setText(text).setColor(color).setVisible(true).setAlpha(1).setScale(0.8);
    this.tweens.killTweensOf(this.bannerText);
    this.tweens.add({
      targets: this.bannerText,
      scale: 1.05,
      duration: 200,
      ease: 'Back.easeOut',
      onComplete: () => {
        this.tweens.add({
          targets: this.bannerText,
          alpha: 0,
          delay: 1100,
          duration: 420,
          onComplete: () => this.bannerText.setVisible(false),
        });
      },
    });
  }

  handleRoundReset() {
    this.modalDim.setVisible(false);
    this.modal.setVisible(false);
    this.onboardingDismissed = false;
    this.onboardingText.setVisible(true).setAlpha(1);
  }

  showRoundOver({ winnerId, ranking, localScore }) {
    const winner = ranking[0];
    const won = winnerId === this.localId;
    const stats = this.registry.get('stats') || { bestScore: 0, totalWins: 0, matchesPlayed: 0 };
    const isNewBest = localScore > stats.bestScore;
    stats.bestScore = Math.max(stats.bestScore, localScore);
    if (won) stats.totalWins += 1;
    stats.matchesPlayed += 1;
    this.registry.set('stats', stats);

    // Single batched Playgama Bridge Storage write on round completion
    storageSet(
      [
        CONFIG.STORAGE_KEYS.BEST_SCORE,
        CONFIG.STORAGE_KEYS.TOTAL_WINS,
        CONFIG.STORAGE_KEYS.MATCHES_PLAYED,
      ],
      [stats.bestScore, stats.totalWins, stats.matchesPlayed]
    );

    this.modalTitle.setText(won ? 'You Won!' : `${winner ? winner.name : 'Chef'} Wins!`);
    this.modalBest.setText(
      isNewBest
        ? `NEW BEST: ${stats.bestScore}!`
        : `Best: ${stats.bestScore}   •   Wins: ${stats.totalWins}`
    );
    const lines = ranking.slice(0, 5).map((r, i) => {
      const tag = r.isBot ? ' [BOT]' : ' (YOU)';
      return `${i + 1}. ${r.name}${tag} — ${r.score} pts (${r.kills} KO)`;
    });
    this.modalSub.setText(lines.join('\n'));
    this.modalDim.setVisible(true);
    this.modal.setVisible(true);
  }

  drawMinimap(state) {
    const g = this.minimapG;
    const s = this.minimapSize;
    const mx = this.minimapX;
    const my = this.minimapY;
    const scaleX = s / CONFIG.ARENA_WIDTH;
    const scaleY = s / CONFIG.ARENA_HEIGHT;

    g.clear();
    g.fillStyle(0x2a1822, 0.72);
    g.lineStyle(2.5, 0x3a2430, 1);
    g.fillRoundedRect(mx, my, s, s, 10);
    g.strokeRoundedRect(mx, my, s, s, 10);

    for (const ob of state.obstacles) {
      g.fillStyle(ob.hazard ? 0xff7043 : ob.slowZone ? 0xe8622c : 0xc99255, ob.slowZone ? 0.55 : 0.75);
      if (ob.shape === 'circle') {
        g.fillCircle(mx + ob.x * scaleX, my + ob.y * scaleY, Math.max(2, ob.radius * scaleX));
      } else {
        g.fillRect(
          mx + (ob.x - ob.hw) * scaleX,
          my + (ob.y - ob.hh) * scaleY,
          Math.max(2, ob.hw * 2 * scaleX),
          Math.max(2, ob.hh * 2 * scaleY)
        );
      }
    }

    for (const pu of state.powerups) {
      g.fillStyle(0x7ad3f0, 0.9);
      g.fillCircle(mx + pu.x * scaleX, my + pu.y * scaleY, 2.2);
    }

    const ranking = this.gameScene.session.getLeaderboard();
    const leaderId = ranking[0]?.score > 0 ? ranking[0].id : null;
    for (const c of state.chefs) {
      if (!c.alive) continue;
      const isMe = c.id === this.localId;
      const isLeader = c.id === leaderId;
      g.fillStyle(isMe ? 0xffe066 : isLeader ? 0xff8a34 : 0xfff8ec, 1);
      g.fillCircle(mx + c.x * scaleX, my + c.y * scaleY, isMe ? 4 : isLeader ? 3.4 : 2.5);
    }
  }

  updateCrownArrow() {
    const cam = this.gameScene.cameras.main;
    const ranking = this.gameScene.session.getLeaderboard();
    const leader = ranking.find((c) => c.alive && c.score > 0 && c.id !== this.localId);
    if (!leader) {
      this.crownArrow.setVisible(false);
      return;
    }

    const wv = cam.worldView;
    if (wv.contains(leader.x, leader.y)) {
      this.crownArrow.setVisible(false);
      return;
    }

    const { width, height } = this.scale;
    const localChef = this.gameScene.session.getChefById(this.localId);
    const refX = localChef ? localChef.x : wv.centerX;
    const refY = localChef ? localChef.y : wv.centerY;
    const ang = Math.atan2(leader.y - refY, leader.x - refX);
    const rx = width * 0.5 - 64;
    const ry = height * 0.5 - 64;
    const edgeX = width * 0.5 + Math.cos(ang) * Math.min(rx, Math.abs(ry / (Math.sin(ang) || 0.001)));
    const edgeY = height * 0.5 + Math.sin(ang) * Math.min(ry, Math.abs(rx / (Math.cos(ang) || 0.001)));

    this.crownArrow
      .setVisible(true)
      .setPosition(
        Phaser.Math.Clamp(edgeX, 46, width - 46),
        Phaser.Math.Clamp(edgeY, 86, height - 60)
      )
      .setRotation(ang);
  }

  updateHud() {
    const session = this.gameScene?.session;
    if (!session) return;
    const state = session.state;
    const localChef = session.getChefById(this.localId);

    if (localChef) {
      const ratio = Phaser.Math.Clamp(localChef.hp / localChef.maxHp, 0, 1);
      this.hpFill.setCrop(0, 0, Math.max(0, 296 * ratio), 24);
      this.hpText.setText(`${Math.ceil(localChef.hp)} / ${localChef.maxHp}`);
      this.scoreText.setText(`Score: ${localChef.score}`);
      this.metaText.setText(`Pan: ${Math.round(localChef.panScale * 100)}%  •  KO: ${localChef.kills}`);

      if (!localChef.alive && state.phase === MATCH_PHASE.PLAYING) {
        this.respawnText.setText(`Respawning in ${Math.max(1, Math.ceil(localChef.respawnTimer))}...`);
        this.respawnText.setVisible(true);
      } else {
        this.respawnText.setVisible(false);
      }

      // Active buff icon chips
      let idx = 0;
      for (const chip of this.buffChips) {
        const active = chip.isBool ? localChef[chip.key] : localChef[chip.key] > 0;
        chip.container.setVisible(active);
        if (active) {
          chip.container.setPosition(idx * 46, 0);
          idx += 1;
          if (!chip.isBool && chip.arc) {
            const pct = Phaser.Math.Clamp(localChef[chip.key] / chip.max, 0, 1);
            chip.arc.clear();
            chip.arc.lineStyle(4, chip.color, 1);
            chip.arc.beginPath();
            chip.arc.arc(0, 0, 20, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * pct, false);
            chip.arc.strokePath();
          }
        }
      }

      // Touch swing cooldown arc
      if (this.touchEnabled && this.swingCdArc) {
        this.swingCdArc.clear();
        if (localChef.swingCooldown > 0) {
          const pct = localChef.swingCooldown / CONFIG.SWING_COOLDOWN;
          this.swingCdArc.lineStyle(6, 0xffffff, 0.85);
          this.swingCdArc.beginPath();
          this.swingCdArc.arc(
            0,
            0,
            CONFIG.TOUCH_SWING_RADIUS + 4,
            -Math.PI * 0.5,
            -Math.PI * 0.5 + Math.PI * 2 * pct,
            false
          );
          this.swingCdArc.strokePath();
        }
      }
    }

    // Match clock urgency tint
    this.clockText.setText(formatClock(state.timeRemaining));
    if (state.timeRemaining <= 10 && state.phase === MATCH_PHASE.PLAYING) {
      this.clockText.setColor('#ff5252');
    } else if (state.rushActive) {
      this.clockText.setColor('#ffd54f');
    } else {
      this.clockText.setColor('#ffffff');
    }

    // Leaderboard
    const ranking = session.getLeaderboard();
    const lines = ranking.slice(0, 5).map((c, i) => {
      const prefix = c.id === this.localId ? '▸ ' : `${i + 1}. `;
      const nm = c.name.length > 10 ? c.name.slice(0, 9) + '…' : c.name;
      return `${prefix}${nm}: ${c.score}`;
    });
    const myRank = ranking.findIndex((c) => c.id === this.localId);
    if (myRank >= 5 && localChef) {
      lines.push(`▸ #${myRank + 1} You: ${localChef.score}`);
    }
    this.lbText.setText(lines.join('\n'));

    // Auto-hide onboarding once player moves & swings
    if (!this.onboardingDismissed && this.gameScene.hasMovedOnce && this.gameScene.hasSwungOnce) {
      this.onboardingDismissed = true;
      this.tweens.add({
        targets: this.onboardingText,
        alpha: 0,
        duration: 500,
        onComplete: () => this.onboardingText.setVisible(false),
      });
    }

    this.drawMinimap(state);
    this.updateCrownArrow();
  }

  update(_time, delta) {
    this.hudThrottle += delta / 1000;
    if (this.hudThrottle >= 0.08) {
      this.hudThrottle = 0;
      this.updateHud();
    }
  }
}
