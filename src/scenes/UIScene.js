import Phaser from 'phaser';
import { CONFIG } from '../config.js';
import { MATCH_PHASE } from '../game/constants.js';
import {
  copyToClipboard,
  getMultiplayer,
  getSafeArea,
  isInviteSupported,
  isRewardedSupported,
  isTouchDevice,
  showInterstitial,
  showRewarded,
} from '../net/bridge.js';
import { t } from '../i18n.js';
import { computeHudLayout } from './layout.js';

const FONT = 'Trebuchet MS, Segoe UI, system-ui, sans-serif';

function setTextIfChanged(textObj, next) {
  if (!textObj || textObj._lastText === next) return;
  textObj._lastText = next;
  textObj.setText(next);
}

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
    this.profileService = null;
    this.touchEnabled = false;
    this.hudThrottle = 0;

    this.joyPointerId = null;
    this.joyOrigin = { x: 0, y: 0 };
    this.swingPointerId = null;
    this.dashPointerId = null;
    this.damageFlashAlpha = 0;
    this.killFeedItems = [];
    this.onboardingDismissed = false;
    this.pendingChest = null;
    this.chestOpened = false;
    this.chestDoubled = false;
    this.nextRoundShield = false;
    this.rewardedBusy = false;
    this._lastClockColor = '';
    this._onlineBadgeKey = '';
    this._onlineCopiedFlash = false;
  }

  init(data) {
    this.localId = data?.localId || 'player_local';
  }

  create() {
    this.gameScene = this.scene.get('GameScene');
    this.audio = this.registry.get('audio') || null;
    this.profileService = this.registry.get('profileService') || null;
    this.touchEnabled = isTouchDevice();
    this.onboardingDismissed = false;
    this.joyPointerId = null;
    this.swingPointerId = null;

    if (this.touchEnabled) {
      this.input.addPointer(2);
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

    this.gameScene.events.on('hud:countdown', this.showCountdown, this);
    this.gameScene.events.on('hud:rush', this.showRushBanner, this);
    this.gameScene.events.on('hud:banner', this.showCustomBanner, this);
    this.gameScene.events.on('hud:streak', this.showStreakBanner, this);
    this.gameScene.events.on('hud:kill_feed', this.pushKillFeed, this);
    this.gameScene.events.on('hud:local_damage', this.triggerDamageFlash, this);
    this.gameScene.events.on('hud:achievement', this.showAchievementToast, this);
    this.gameScene.events.on('hud:round_over', this.showRoundOver, this);
    this.gameScene.events.on('hud:reset', this.handleRoundReset, this);

    this.scale.on('resize', this.layoutAll, this);
    this.events.once('shutdown', () => {
      this.scale.off('resize', this.layoutAll, this);
      if (this.gameScene?.events) {
        this.gameScene.events.off('hud:countdown', this.showCountdown, this);
        this.gameScene.events.off('hud:rush', this.showRushBanner, this);
        this.gameScene.events.off('hud:banner', this.showCustomBanner, this);
        this.gameScene.events.off('hud:streak', this.showStreakBanner, this);
        this.gameScene.events.off('hud:kill_feed', this.pushKillFeed, this);
        this.gameScene.events.off('hud:local_damage', this.triggerDamageFlash, this);
        this.gameScene.events.off('hud:achievement', this.showAchievementToast, this);
        this.gameScene.events.off('hud:round_over', this.showRoundOver, this);
        this.gameScene.events.off('hud:reset', this.handleRoundReset, this);
      }
    });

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
    this.rivalText = this.add.text(0, 0, '', { ...label, fontSize: '12px', color: '#80deea' });

    this.clockBg = this.add.graphics();
    this.clockText = this.add.text(0, 0, '3:00', { ...label, fontSize: '26px', color: '#ffffff' }).setOrigin(0.5);

    this.lbBg = this.add.graphics();
    this.lbCrown = this.add.image(0, 0, 'ui_crown').setDisplaySize(16, 16);
    this.lbNameText = this.add.text(0, 0, '', { ...label, fontSize: '12px', strokeThickness: 3, lineSpacing: 3 }).setOrigin(0, 0);
    this.lbScoreText = this.add.text(0, 0, '', { ...label, fontSize: '12px', color: '#ffe066', strokeThickness: 3, lineSpacing: 3, align: 'right' }).setOrigin(1, 0);
    this.isNarrowHud = false;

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
    this.menuBtn = this.createPill(t('menu'), 60, () => {
      if (this.audio) {
        this.audio.unlock();
        this.audio.play('button');
      }
      this.gameScene.returnToMenu();
    });
    this.refreshPills();

    // Compact live multiplayer status badge (only visible when session.mode === 'online')
    this.onlineBadge = this.add.container(0, 0).setVisible(false);
    this.onlineBadgeBg = this.add.graphics();
    this.onlineSeatText = this.add
      .text(0, -8, '', { fontFamily: FONT, fontSize: '11px', fontStyle: 'bold', color: '#86efac', stroke: '#3a2430', strokeThickness: 3 })
      .setOrigin(0.5);
    this.onlineRoomBtn = this.add.container(0, 10);
    this.onlineRoomBg = this.add.graphics();
    this.onlineRoomText = this.add
      .text(0, 0, '', { fontFamily: FONT, fontSize: '10px', fontStyle: 'bold', color: '#fff8ec' })
      .setOrigin(0.5);
    const onlineHit = this.add.rectangle(0, 0, 152, 22, 0x000000, 0).setInteractive({ useHandCursor: true });
    onlineHit.on('pointerdown', async (p, lx, ly, ev) => {
      ev.stopPropagation();
      const s = this.gameScene?.session;
      if (!s || s.mode !== 'online' || !s.roomId) return;
      if (isInviteSupported()) {
        try {
          await getMultiplayer()?.inviteToRoom?.({ text: `Join my Kitchen War match! Code: ${s.roomId}` });
        } catch {}
      } else {
        const ok = await copyToClipboard(s.roomId);
        if (ok) {
          this._onlineCopiedFlash = true;
          this.refreshOnlineBadge();
          this.time.delayedCall(1200, () => {
            this._onlineCopiedFlash = false;
            this.refreshOnlineBadge();
          });
        }
      }
    });
    this.onlineRoomBtn.add([this.onlineRoomBg, this.onlineRoomText, onlineHit]);
    this.onlineBadge.add([this.onlineBadgeBg, this.onlineSeatText, this.onlineRoomBtn]);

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
      this.buffChips.push({ key: def.key, isBool: false, max: def.max, color: def.color, container: c, arc, lastArcStep: -1 });
    }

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
    this.minimapStaticG = this.add.graphics();
    this.minimapG = this.add.graphics();
  }

  drawMinimapStatic() {
    const g = this.minimapStaticG;
    if (!g) return;
    const s = this.minimapSize;
    const mx = this.minimapX;
    const my = this.minimapY;
    g.clear();
    g.fillStyle(0x2a1822, 0.72).lineStyle(2.5, 0x3a2430, 1);
    g.fillRoundedRect(mx, my, s, s, 10).strokeRoundedRect(mx, my, s, s, 10);

    const obstacles = this.gameScene?.session?.state?.obstacles;
    if (!obstacles) return;
    const scaleX = s / CONFIG.ARENA_WIDTH;
    const scaleY = s / CONFIG.ARENA_HEIGHT;
    for (const ob of obstacles) {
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
  }

  buildCrownArrow() {
    this.crownArrow = this.add.container(0, 0).setVisible(false);
    const tri = this.add.graphics();
    tri.fillStyle(0xffe066, 0.95).lineStyle(3, 0x3a2430, 1);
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

    // Full-screen non-interactive damage flash & low-HP vignette (drawn once in layoutAll)
    this.vignetteG = this.add.graphics().setDepth(-5).setVisible(false);

    // Sleek compact Kill Feed ticker (subtle pill background so text stays legible over crates/walls)
    this.killFeedTexts = [
      this.add.text(0, 0, '', { fontFamily: FONT, fontSize: '12px', fontStyle: 'bold', color: '#fff8ec', backgroundColor: '#2a1822b8', padding: { x: 8, y: 2 } }).setOrigin(0.5, 0).setVisible(false),
      this.add.text(0, 0, '', { fontFamily: FONT, fontSize: '12px', fontStyle: 'bold', color: '#fff8ec', backgroundColor: '#2a1822b8', padding: { x: 8, y: 2 } }).setOrigin(0.5, 0).setVisible(false),
    ];

    // Live in-match Achievement slide-in toast
    this.achToast = this.add.container(0, -70).setDepth(180).setVisible(false);
    const aBg = this.add.graphics();
    aBg.fillStyle(0x2a1822, 0.94).lineStyle(3, 0xffe066, 1);
    aBg.fillRoundedRect(-155, -24, 310, 48, 14).strokeRoundedRect(-155, -24, 310, 48, 14);
    const aIcon = this.add.image(-124, 0, 'ui_crown').setDisplaySize(26, 26);
    this.achToastText = this.add
      .text(-100, 0, '', {
        fontFamily: FONT,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#ffe066',
      })
      .setOrigin(0, 0.5);
    this.achToast.add([aBg, aIcon, this.achToastText]);
  }

  buildRoundOverModal() {
    this.modalDim = this.add.rectangle(0, 0, 100, 100, 0x24141d, 0.78).setInteractive().setVisible(false);
    this.modal = this.add.container(0, 0).setVisible(false);

    const card = this.add.graphics();
    card.fillStyle(0xf3dfc0, 1).lineStyle(6, 0x3a2430, 1);
    card.fillRoundedRect(-240, -214, 480, 444, 26).strokeRoundedRect(-240, -214, 480, 444, 26);

    const crown = this.add.image(0, -186, 'ui_crown').setScale(0.28);
    this.modalTitle = this.add
      .text(0, -142, 'Round Over!', {
        fontFamily: FONT,
        fontSize: '32px',
        fontStyle: 'bold',
        color: '#ff8a34',
        stroke: '#3a2430',
        strokeThickness: 7,
      })
      .setOrigin(0.5);

    this.modalBest = this.add
      .text(0, -108, '', {
        fontFamily: FONT,
        fontSize: '15px',
        fontStyle: 'bold',
        color: '#2e8b57',
      })
      .setOrigin(0.5);

    // Compact Top 5 table
    this.modalSub = this.add
      .text(0, -90, '', {
        fontFamily: FONT,
        fontSize: '14px',
        fontStyle: 'bold',
        color: '#3a2430',
        align: 'center',
        lineSpacing: 4,
      })
      .setOrigin(0.5, 0);

    // Post-match XP bar + breakdown
    this.modalXpText = this.add
      .text(0, 26, '', {
        fontFamily: FONT,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#3a2430',
      })
      .setOrigin(0.5);
    this.modalXpBg = this.add.graphics();
    this.modalXpFill = this.add.graphics();

    // Free Tap-to-Open Bonus Chest (variable-ratio, non-gambling)
    this.chestBtn = this.add.container(0, 78);
    this.chestBg = this.add.graphics();
    this.chestLabel = this.add
      .text(0, 0, t('tap_open_chest'), {
        fontFamily: FONT,
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#fff8ec',
        stroke: '#3a2430',
        strokeThickness: 3,
      })
      .setOrigin(0.5);
    const chestHit = this.add.rectangle(0, 0, 340, 34, 0x000000, 0).setInteractive({ useHandCursor: true });
    chestHit.on('pointerdown', (p, lx, ly, ev) => {
      ev.stopPropagation();
      this.openBonusChest();
    });
    this.chestBtn.add([this.chestBg, this.chestLabel, chestHit]);

    // Zeigarnik next-quest teaser + achievements
    this.modalQuestText = this.add
      .text(0, 112, '', {
        fontFamily: FONT,
        fontSize: '11px',
        fontStyle: 'bold',
        color: '#5d4037',
        align: 'center',
      })
      .setOrigin(0.5);

    // Optional Rewarded Ad row (hidden automatically when !isRewardedSupported per Playgama 2.2.4)
    this.adRow = this.add.container(0, 144).setVisible(false);
    this.doubleChestBtn = this.makeModalChip(-106, 0, 200, 26, t('watch_ad_double_chest'), 0x3b6ea5, () => {
      this.tryDoubleChestAd();
    });
    this.shieldAdBtn = this.makeModalChip(106, 0, 200, 26, t('watch_ad_shield'), 0x2e8b57, () => {
      this.tryShieldAd();
    });
    this.adRow.add([this.doubleChestBtn.container, this.shieldAdBtn.container]);

    const playAgain = this.add.image(-96, 184, 'ui_button').setScale(0.44).setInteractive({ useHandCursor: true });
    this.playBtnTxt = this.add
      .text(-96, 181, t('play_again'), {
        fontFamily: FONT,
        fontSize: '19px',
        fontStyle: 'bold',
        color: '#fff8ec',
        stroke: '#3a2430',
        strokeThickness: 5,
      })
      .setOrigin(0.5);
    const playTxt = this.playBtnTxt;

    const menuBtn = this.add.image(98, 184, 'ui_button').setScale(0.4).setTint(0xc28a5c).setInteractive({ useHandCursor: true });
    const menuTxt = this.add
      .text(98, 181, t('menu'), {
        fontFamily: FONT,
        fontSize: '19px',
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
      if (this.gameScene.session?.mode === 'online' && !this.gameScene.session.isHost) {
        this.flashBanner(t('waiting_for_host'), '#80deea');
        return;
      }
      // Natural round-end pause interstitial — NO custom timer (Bridge owns minimum delay)
      showInterstitial('round_end');
      const giveShield = this.nextRoundShield;
      this.nextRoundShield = false;
      this.modalDim.setVisible(false);
      this.modal.setVisible(false);
      this.gameScene.restartRound(giveShield);
    });
    menuBtn.on('pointerdown', (p, lx, ly, ev) => {
      ev.stopPropagation();
      if (this.audio) {
        this.audio.unlock();
        this.audio.play('button');
      }
      showInterstitial('round_end');
      this.gameScene.returnToMenu();
    });

    this.modal.add([
      card,
      crown,
      this.modalTitle,
      this.modalBest,
      this.modalSub,
      this.modalXpText,
      this.modalXpBg,
      this.modalXpFill,
      this.chestBtn,
      this.modalQuestText,
      this.adRow,
      playAgain,
      playTxt,
      menuBtn,
      menuTxt,
    ]);
  }

  makeModalChip(x, y, w, h, text, color, onClick) {
    const container = this.add.container(x, y);
    const bg = this.add.graphics();
    bg.fillStyle(color, 1).lineStyle(2, 0x3a2430, 1);
    bg.fillRoundedRect(-w * 0.5, -h * 0.5, w, h, 8).strokeRoundedRect(-w * 0.5, -h * 0.5, w, h, 8);
    const label = this.add
      .text(0, 0, text, {
        fontFamily: FONT,
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#fff8ec',
      })
      .setOrigin(0.5);
    const hit = this.add.rectangle(0, 0, w, h, 0x000000, 0).setInteractive({ useHandCursor: true });
    hit.on('pointerdown', (p, lx, ly, ev) => {
      ev.stopPropagation();
      onClick();
    });
    container.add([bg, label, hit]);
    return { container, bg, label, w, h };
  }

  async tryDoubleChestAd() {
    if (this.rewardedBusy || !this.chestOpened || this.chestDoubled || !this.pendingChest) return;
    this.rewardedBusy = true;
    const earned = await showRewarded('double_chest');
    this.rewardedBusy = false;
    if (!earned) return; // strictly only grant on 'rewarded' state
    this.chestDoubled = true;
    const c = this.pendingChest;
    this.profileService?.addRewardedBonus?.(c.coins, c.xp);
    this.gameScene?.telemetry?.trackRewardedClaimed('double_chest');
    if (this.audio) this.audio.play('powerup');
    this.doubleChestBtn.label.setText(t('chest_doubled', { coins: c.coins, xp: c.xp }));
    this.doubleChestBtn.bg.clear().fillStyle(0x5d4037, 0.85).lineStyle(2, 0x3a2430, 1);
    this.doubleChestBtn.bg.fillRoundedRect(-100, -13, 200, 26, 8).strokeRoundedRect(-100, -13, 200, 26, 8);
  }

  async tryShieldAd() {
    if (this.rewardedBusy || this.nextRoundShield) return;
    this.rewardedBusy = true;
    const earned = await showRewarded('spawn_shield');
    this.rewardedBusy = false;
    if (!earned) return; // strictly only grant on 'rewarded' state
    this.nextRoundShield = true;
    this.gameScene?.telemetry?.trackRewardedClaimed('spawn_shield');
    if (this.audio) this.audio.play('shield');
    this.shieldAdBtn.label.setText(t('shield_ready'));
    this.shieldAdBtn.bg.clear().fillStyle(0x5d4037, 0.85).lineStyle(2, 0x3a2430, 1);
    this.shieldAdBtn.bg.fillRoundedRect(-100, -13, 200, 26, 8).strokeRoundedRect(-100, -13, 200, 26, 8);
  }

  openBonusChest() {
    if (this.chestOpened || !this.pendingChest) return;
    this.chestOpened = true;
    if (this.audio) {
      this.audio.unlock();
      this.audio.play('powerup');
    }
    const c = this.pendingChest;
    this.chestBg.clear().fillStyle(0x2e8b57, 1).lineStyle(3, 0x3a2430, 1);
    this.chestBg.fillRoundedRect(-186, -17, 372, 34, 11).strokeRoundedRect(-186, -17, 372, 34, 11);
    const bonusStr = c.cosmetic
      ? `CHEST: +${c.coins}C, +${c.xp}XP + ${c.cosmetic.name.toUpperCase()}!`
      : `CHEST: +${c.coins} COINS  •  +${c.xp} XP!`;
    this.chestLabel.setText(bonusStr);
    this.chestBtn.setScale(1.12);
    this.tweens.add({ targets: this.chestBtn, scale: 1, duration: 240, ease: 'Back.easeOut' });
    this.doubleChestBtn.container.setVisible(isRewardedSupported() && !this.chestDoubled);
  }

  buildTouchControls() {
    this.joyRim = this.add.graphics().setDepth(39);
    this.joyBase = this.add
      .image(0, 0, 'ui_joystick_base')
      .setDisplaySize(CONFIG.TOUCH_JOYSTICK_RADIUS * 2, CONFIG.TOUCH_JOYSTICK_RADIUS * 2)
      .setAlpha(0.92)
      .setDepth(40);
    this.joyActiveRing = this.add.graphics().setDepth(41).setVisible(false);
    this.joyKnob = this.add
      .image(0, 0, 'ui_joystick_knob')
      .setDisplaySize(64, 64)
      .setAlpha(0.98)
      .setDepth(42);

    this.swingBtnContainer = this.add.container(0, 0).setDepth(42);
    const sb = this.add.graphics();
    sb.fillStyle(0xff8a34, 0.9).fillCircle(0, 0, CONFIG.TOUCH_SWING_RADIUS);
    sb.lineStyle(5, 0x3a2430, 1).strokeCircle(0, 0, CONFIG.TOUCH_SWING_RADIUS);
    const sp = this.add.image(0, -6, 'pan').setScale(0.19).setRotation(-0.5);
    const sTxt = this.add
      .text(0, 26, 'SWING', {
        fontFamily: FONT,
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#fff8ec',
        stroke: '#3a2430',
        strokeThickness: 4,
      })
      .setOrigin(0.5);
    this.swingCdArc = this.add.graphics();
    this.swingBtnContainer.add([sb, sp, sTxt, this.swingCdArc]);

    // Small circular DASH button above/beside SWING
    this.dashBtnContainer = this.add.container(0, 0).setDepth(42);
    const db = this.add.graphics();
    db.fillStyle(0x29b6f6, 0.9).fillCircle(0, 0, CONFIG.TOUCH_DASH_RADIUS);
    db.lineStyle(4, 0x3a2430, 1).strokeCircle(0, 0, CONFIG.TOUCH_DASH_RADIUS);
    const dTxt = this.add
      .text(0, 0, 'DASH', {
        fontFamily: FONT,
        fontSize: '11px',
        fontStyle: 'bold',
        color: '#fff8ec',
        stroke: '#3a2430',
        strokeThickness: 3,
      })
      .setOrigin(0.5);
    this.dashCdArc = this.add.graphics();
    this.dashBtnContainer.add([db, dTxt, this.dashCdArc]);

    // Use native DOM PointerEvents + setPointerCapture directly on the canvas so
    // mouse testing (?touch=1), DevTools touch emulation, Android & iOS multi-touch
    // all work reliably — never dropping moves or getting stuck outside the canvas.
    const canvas = this.game.canvas;
    const toScenePoint = (ev) => {
      const rect = canvas.getBoundingClientRect();
      const rw = rect.width || 1;
      const rh = rect.height || 1;
      return {
        x: ((ev.clientX - rect.left) / rw) * this.scale.width,
        y: ((ev.clientY - rect.top) / rh) * this.scale.height,
      };
    };

    const isInsidePill = (x, y, pill) => {
      if (!pill?.container) return false;
      const hw = (pill.w * (pill.container.scaleX || 1)) * 0.5 + 8;
      const hh = 14 * (pill.container.scaleY || 1) + 8;
      return (
        Math.abs(x - pill.container.x) <= hw &&
        Math.abs(y - pill.container.y) <= hh
      );
    };

    const updateStickFromPoint = (x, y) => {
      const dx = x - this.joyOrigin.x;
      const dy = y - this.joyOrigin.y;
      const dist = Math.hypot(dx, dy);
      const maxD = CONFIG.TOUCH_KNOB_MAX_DIST * (this.joyScale || 1);
      const clamped = Math.min(dist, maxD);
      const nx = dist > 0.01 ? dx / dist : 0;
      const ny = dist > 0.01 ? dy / dist : 0;
      const mag = maxD > 0 ? clamped / maxD : 0;

      this.joyKnob.setPosition(this.joyOrigin.x + nx * clamped, this.joyOrigin.y + ny * clamped);
      if (this.joyRim) {
        this.joyRim.setPosition(this.joyOrigin.x, this.joyOrigin.y);
      }
      this.joyActiveRing
        .clear()
        .lineStyle(4, 0xffe066, 0.95)
        .strokeCircle(this.joyOrigin.x, this.joyOrigin.y, (this.joyRadius || CONFIG.TOUCH_JOYSTICK_RADIUS) + 2)
        .setVisible(true);

      this.gameScene.setTouchMove(nx * mag, ny * mag);
    };

    const onPointerDown = (ev) => {
      if (this.audio) this.audio.unlock();
      if (this.modal?.visible) return;

      const { x, y } = toScenePoint(ev);
      if (isInsidePill(x, y, this.musicBtn) || isInsidePill(x, y, this.sfxBtn) || isInsidePill(x, y, this.menuBtn)) {
        return;
      }

      const sx = this.swingBtnContainer.x;
      const sy = this.swingBtnContainer.y;
      const swingHitR = (this.swingRadius || CONFIG.TOUCH_SWING_RADIUS) + 28;

      if (this.dashBtnContainer) {
        const dxB = this.dashBtnContainer.x;
        const dyB = this.dashBtnContainer.y;
        const dashHitR = (this.dashRadius || CONFIG.TOUCH_DASH_RADIUS) + 18;
        if (Math.hypot(x - dxB, y - dyB) <= dashHitR && this.dashPointerId === null) {
          this.dashPointerId = ev.pointerId;
          this.dashBtnContainer.setScale((this.joyScale || 1) * 0.88);
          this.gameScene.setTouchDash();
          try { canvas.setPointerCapture(ev.pointerId); } catch {}
          return;
        }
      }

      if (Math.hypot(x - sx, y - sy) <= swingHitR && this.swingPointerId === null) {
        this.swingPointerId = ev.pointerId;
        this.swingBtnContainer.setScale((this.joyScale || 1) * 0.9);
        this.gameScene.setTouchSwing(true);
        try { canvas.setPointerCapture(ev.pointerId); } catch {}
        return;
      }

      if (this.joyPointerId !== null) return;

      const joyR = this.joyRadius || CONFIG.TOUCH_JOYSTICK_RADIUS;
      const distFromHome = Math.hypot(x - this.defaultJoyX, y - this.defaultJoyY);

      if (distFromHome <= joyR * 1.65) {
        // Anchored to visible stick center + instant direction response (works on tap OR drag!)
        this.joyPointerId = ev.pointerId;
        this.joyOrigin = { x: this.defaultJoyX, y: this.defaultJoyY };
        this.joyBase.setPosition(this.defaultJoyX, this.defaultJoyY).setAlpha(0.95);
        updateStickFromPoint(x, y);
        try { canvas.setPointerCapture(ev.pointerId); } catch {}
      } else if (x < this.scale.width * 0.58 && y > this.scale.height * 0.22) {
        // Floating joystick anywhere else on the lower-left play area
        this.joyPointerId = ev.pointerId;
        this.joyOrigin = { x, y };
        this.joyBase.setPosition(x, y).setAlpha(0.95);
        this.joyKnob.setPosition(x, y);
        updateStickFromPoint(x, y);
        try { canvas.setPointerCapture(ev.pointerId); } catch {}
      }
    };

    const onPointerMove = (ev) => {
      if (ev.pointerId !== this.joyPointerId) return;
      const { x, y } = toScenePoint(ev);
      updateStickFromPoint(x, y);
    };

    const onPointerEnd = (ev) => {
      if (ev.pointerId === this.joyPointerId) {
        this.joyPointerId = null;
        this.joyActiveRing.setVisible(false);
        this.joyBase.setPosition(this.defaultJoyX, this.defaultJoyY).setAlpha(0.92);
        this.joyKnob.setPosition(this.defaultJoyX, this.defaultJoyY);
        if (this.joyRim) this.joyRim.setPosition(this.defaultJoyX, this.defaultJoyY);
        this.gameScene.setTouchMove(0, 0);
        try { canvas.releasePointerCapture(ev.pointerId); } catch {}
      }
      if (ev.pointerId === this.swingPointerId) {
        this.swingPointerId = null;
        this.swingBtnContainer.setScale(this.joyScale || 1);
        this.gameScene.setTouchSwing(false);
        try { canvas.releasePointerCapture(ev.pointerId); } catch {}
      }
      if (ev.pointerId === this.dashPointerId) {
        this.dashPointerId = null;
        if (this.dashBtnContainer) this.dashBtnContainer.setScale(this.joyScale || 1);
        try { canvas.releasePointerCapture(ev.pointerId); } catch {}
      }
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);

    // Prevent stuck touch inputs on blur / tab switch / rotation
    this._resetTouchBound = () => this.resetTouchState();
    window.addEventListener('blur', this._resetTouchBound);
    document.addEventListener('visibilitychange', this._resetTouchBound);

    this.events.once('shutdown', () => {
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
      window.removeEventListener('blur', this._resetTouchBound);
      document.removeEventListener('visibilitychange', this._resetTouchBound);
    });
  }

  resetTouchState() {
    this.joyPointerId = null;
    this.swingPointerId = null;
    this.dashPointerId = null;
    if (this.joyActiveRing) {
      this.joyActiveRing.setVisible(false);
    }
    if (this.joyBase && Number.isFinite(this.defaultJoyX)) {
      this.joyBase.setPosition(this.defaultJoyX, this.defaultJoyY).setAlpha(0.92);
      this.joyKnob.setPosition(this.defaultJoyX, this.defaultJoyY);
      if (this.joyRim) this.joyRim.setPosition(this.defaultJoyX, this.defaultJoyY);
    }
    if (this.swingBtnContainer) {
      this.swingBtnContainer.setScale(this.joyScale || 1);
    }
    if (this.dashBtnContainer) {
      this.dashBtnContainer.setScale(this.joyScale || 1);
    }
    if (this.gameScene?.resetTouchInput) {
      this.gameScene.resetTouchInput();
    }
  }

  layoutAll() {
    const { width, height } = this.scale;
    const safe = getSafeArea();
    const L = computeHudLayout(width, height, safe, this.touchEnabled);

    this.panelBg.clear();
    this.panelBg.fillStyle(0x2a1822, 0.78).lineStyle(3, 0x3a2430, 1);
    this.panelBg.fillRoundedRect(L.panel.x, L.panel.y, L.panel.w, L.panel.h, 14).strokeRoundedRect(L.panel.x, L.panel.y, L.panel.w, L.panel.h, 14);

    this.isNarrowHud = L.narrow;
    this.hpBack.setPosition(L.panel.x + 10, L.panel.y + 19).setScale(L.panel.barScale);
    this.hpFill.setPosition(L.panel.x + 10 + 12 * L.panel.barScale, L.panel.y + 19).setScale(L.panel.barScale);
    this.hpText.setFontSize(L.narrow ? '11px' : '13px').setPosition(L.panel.x + 10 + 160 * L.panel.barScale, L.panel.y + 19);
    this.scoreText.setFontSize(L.narrow ? '15px' : '20px').setPosition(L.panel.x + 10, L.panel.y + 32);
    this.metaText.setFontSize(L.narrow ? '10px' : '13px').setPosition(L.panel.x + 10, L.panel.y + (L.narrow ? 52 : 59));
    this.rivalText.setFontSize(L.narrow ? '10px' : '12px').setPosition(L.panel.x + 10, L.panel.y + (L.narrow ? 68 : 79));

    this.buffContainer.setPosition(L.buffs.x, L.buffs.y).setScale(L.narrow ? 0.84 : 1);

    this.clockBg.clear();
    this.clockBg.fillStyle(0x2a1822, 0.82).lineStyle(3, 0x3a2430, 1);
    this.clockBg.fillRoundedRect(L.clock.x - L.clock.w * 0.5, L.clock.y - L.clock.h * 0.5, L.clock.w, L.clock.h, 12);
    this.clockBg.strokeRoundedRect(L.clock.x - L.clock.w * 0.5, L.clock.y - L.clock.h * 0.5, L.clock.w, L.clock.h, 12);
    this.clockText.setFontSize(L.narrow ? '18px' : '25px').setPosition(L.clock.x, L.clock.y);

    this.lbBg.clear();
    this.lbBg.fillStyle(0x2a1822, 0.82).lineStyle(3, 0x3a2430, 1);
    this.lbBg.fillRoundedRect(L.lb.x, L.lb.y, L.lb.w, L.lb.h, 14).strokeRoundedRect(L.lb.x, L.lb.y, L.lb.w, L.lb.h, 14);
    this.lbCrown.setDisplaySize(L.narrow ? 14 : 16, L.narrow ? 14 : 16).setPosition(L.lb.x + 14, L.lb.y + (L.narrow ? 15 : 17));
    this.lbNameText
      .setFontSize(L.narrow ? '11px' : '12px')
      .setLineSpacing(L.narrow ? 3 : 5)
      .setPosition(L.lb.x + 25, L.lb.y + (L.narrow ? 8 : 9));
    this.lbScoreText
      .setFontSize(L.narrow ? '11px' : '12px')
      .setLineSpacing(L.narrow ? 3 : 5)
      .setPosition(L.lb.x + L.lb.w - 9, L.lb.y + (L.narrow ? 8 : 9));

    this.menuBtn.container.setPosition(L.menuPill.x, L.menuPill.y).setScale(L.menuPill.scale);
    this.sfxBtn.container.setPosition(L.sfxPill.x, L.sfxPill.y).setScale(L.sfxPill.scale);
    this.musicBtn.container.setPosition(L.musicPill.x, L.musicPill.y).setScale(L.musicPill.scale);

    const isOnline = this.gameScene?.session?.mode === 'online';
    if (this.onlineBadge) {
      this.onlineBadge.setPosition(
        L.narrow ? width * 0.5 : L.clock.x,
        L.narrow ? L.bottom - (this.touchEnabled ? 18 : 22) : L.clock.y + 46
      );
    }

    this.countdownText.setPosition(width * 0.5, L.countdownY);
    this.bannerText.setFontSize(L.narrow ? '24px' : '36px').setPosition(width * 0.5, L.bannerY);
    this.respawnText.setFontSize(L.narrow ? '26px' : '34px').setPosition(width * 0.5, height * 0.5);
    this.onboardingText.setFontSize(L.narrow ? '12px' : '15px').setPosition(width * 0.5, L.onboardingY);

    this.modalDim.setPosition(width * 0.5, height * 0.5).setSize(width, height);
    this.modal.setPosition(width * 0.5, height * 0.5).setScale(L.modalScale);

    this.minimapSize = L.minimap.size;
    this.minimapX = L.minimap.x;
    this.minimapY = L.minimap.y;
    this.drawMinimapStatic();

    if (this.vignetteG) {
      this.vignetteG.clear();
      this.vignetteG.lineStyle(26, 0xe53935, 1);
      this.vignetteG.strokeRect(0, 0, width, height);
    }

    this.killFeedPos = L.killFeed;
    const feedOffsetY = isOnline && !L.narrow ? 34 : 0;
    this.killFeedTexts.forEach((t, i) => {
      t.setFontSize(L.narrow ? '10px' : '12px').setPosition(L.killFeed.x, L.killFeed.y + feedOffsetY + i * (L.narrow ? 19 : 21));
    });
    this.achToast.setPosition(width * 0.5, this.achToast.visible ? Math.max(76, safe.top + 66) : -70);

    if (this.touchEnabled && this.joyBase) {
      this.joyScale = L.touchJoy.scale;
      this.joyRadius = L.touchJoy.radius;
      this.swingRadius = L.touchSwing.radius;
      this.dashRadius = L.touchDash.radius;
      this.defaultJoyX = L.touchJoy.x;
      this.defaultJoyY = L.touchJoy.y;
      if (this.joyRim) {
        this.joyRim.clear();
        this.joyRim.fillStyle(0x2a1822, 0.28).fillCircle(0, 0, L.touchJoy.radius + 3);
        this.joyRim.lineStyle(5, 0x3a2430, 0.65).strokeCircle(0, 0, L.touchJoy.radius + 2);
        if (this.joyPointerId === null) {
          this.joyRim.setPosition(this.defaultJoyX, this.defaultJoyY);
        }
      }
      this.joyBase.setDisplaySize(L.touchJoy.radius * 2, L.touchJoy.radius * 2);
      this.joyKnob.setDisplaySize(Math.round(62 * this.joyScale), Math.round(62 * this.joyScale));
      if (this.joyPointerId === null) {
        this.joyBase.setPosition(this.defaultJoyX, this.defaultJoyY);
        this.joyKnob.setPosition(this.defaultJoyX, this.defaultJoyY);
      }
      this.swingBtnContainer.setPosition(L.touchSwing.x, L.touchSwing.y).setScale(this.joyScale);
      if (this.dashBtnContainer) {
        this.dashBtnContainer.setPosition(L.touchDash.x, L.touchDash.y).setScale(this.joyScale);
      }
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
    this.flashBanner(t('final_rush'), '#ffd54f');
  }

  showCustomBanner({ text, color }) {
    this.flashBanner(text, color || '#ffe066');
  }

  triggerDamageFlash() {
    this.damageFlashAlpha = 0.45;
  }

  pushKillFeed({ attackerName, victimName, cause, isLocalAttacker, isLocalVictim }) {
    const clean = (n) => (this.isNarrowHud ? String(n || '').replace(/^Chef\s+/i, '') : n);
    const atk = clean(attackerName);
    const vic = clean(victimName);
    let text;
    if (cause === 'stove') {
      text = `${vic} got toasted!`;
    } else if (cause === 'fire') {
      text = `${atk || 'Fire'} seared ${vic}`;
    } else {
      text = `${atk || 'Chef'} KO'd ${vic}`;
    }
    const color = isLocalAttacker ? '#ffe066' : isLocalVictim ? '#ff8a80' : '#fff8ec';
    this.killFeedItems.unshift({ text, color, life: 4.2 });
    this.killFeedItems = this.killFeedItems.slice(0, 2);
  }

  showAchievementToast(ach) {
    if (!ach) return;
    this.achToastText.setText(`${ach.name}  +${ach.coins}C`);
    this.achToast.setVisible(true).setPosition(this.scale.width * 0.5, -60);
    this.tweens.killTweensOf(this.achToast);
    const targetY = Math.max(76, getSafeArea().top + 68);
    this.tweens.add({
      targets: this.achToast,
      y: targetY,
      duration: 280,
      ease: 'Back.easeOut',
      onComplete: () => {
        this.tweens.add({
          targets: this.achToast,
          y: -64,
          delay: 2800,
          duration: 300,
          ease: 'Quad.easeIn',
          onComplete: () => this.achToast.setVisible(false),
        });
      },
    });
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
    if (this.playBtnTxt) this.playBtnTxt.setText(t('play_again'));
    this.onboardingDismissed = false;
    this.onboardingText.setVisible(true).setAlpha(1);
  }

  showRoundOver({ winnerId, ranking, localScore, matchResult }) {
    const winner = ranking[0];
    const won = winnerId === this.localId;

    let summary = null;
    if (this.profileService) {
      summary = this.profileService.recordMatch(
        matchResult || {
          score: localScore,
          kills: 0,
          rank: ranking.findIndex((r) => r.id === this.localId) + 1 || 8,
        }
      );
      const stats = {
        bestScore: this.profileService.profile.bestScore,
        totalWins: this.profileService.profile.totalWins,
        matchesPlayed: this.profileService.profile.matchesPlayed,
      };
      this.registry.set('stats', stats);
    }

    this.modalTitle.setText(won ? t('you_won') : t('wins', { name: winner ? winner.name : 'Chef' }));
    this.modalBest.setText(
      summary?.isNewBest
        ? `NEW BEST: ${this.profileService.profile.bestScore}!   •   +${summary.coinsEarned} COINS`
        : summary
        ? `Best: ${this.profileService.profile.bestScore}   •   +${summary.coinsEarned} COINS`
        : `Score: ${localScore}`
    );

    const lines = ranking.slice(0, 5).map((r, i) => {
      const tag = r.id === this.localId ? ' (YOU)' : r.isBot ? ' [BOT]' : '';
      return `${i + 1}. ${r.name}${tag} — ${r.score} pts (${r.kills} KO)`;
    });
    this.modalSub.setText(lines.join('\n'));

    // Animated XP cascade
    if (summary) {
      const lv = summary.newLevelInfo;
      const bonusNote = summary.xpBreakdown.welcomeBonusXp > 0
        ? ' (2x Welcome!)'
        : summary.specialActive
        ? ` (+20% ${summary.specialName})`
        : '';
      this.modalXpText.setText(
        `${summary.leveledUp ? 'LEVEL UP! ' : ''}LV ${lv.level} ${lv.title}  •  +${summary.xpBreakdown.totalXpEarned} XP${bonusNote}`
      );
      this.modalXpBg.clear().fillStyle(0x3a2430, 0.25).fillRoundedRect(-186, 42, 372, 14, 7);
      const startW = Math.max(8, 372 * (summary.leveledUp ? 0 : summary.prevLevelInfo.progress));
      const endW = Math.max(10, 372 * lv.progress);
      const anim = { w: startW };
      this.tweens.add({
        targets: anim,
        w: endW,
        duration: 750,
        ease: 'Quad.easeOut',
        onUpdate: () => {
          this.modalXpFill.clear().fillStyle(summary.leveledUp ? 0xffd54f : 0x5fd36b, 1).fillRoundedRect(-186, 42, anim.w, 14, 7);
        },
      });

      this.pendingChest = summary.chest;
      this.chestOpened = false;
      this.chestDoubled = false;
      this.nextRoundShield = false;
      this.rewardedBusy = false;
      this.chestBg.clear().fillStyle(0xff8a34, 1).lineStyle(3, 0x3a2430, 1);
      this.chestBg.fillRoundedRect(-186, -17, 372, 34, 11).strokeRoundedRect(-186, -17, 372, 34, 11);
      this.chestLabel.setText(t('tap_open_chest'));

      const adOk = isRewardedSupported();
      this.adRow.setVisible(adOk);
      if (adOk) {
        this.doubleChestBtn.container.setVisible(false); // unlocks after free chest is opened
        this.doubleChestBtn.label.setText(t('watch_ad_double_chest'));
        this.doubleChestBtn.bg.clear().fillStyle(0x3b6ea5, 1).lineStyle(2, 0x3a2430, 1);
        this.doubleChestBtn.bg.fillRoundedRect(-100, -13, 200, 26, 8).strokeRoundedRect(-100, -13, 200, 26, 8);
        this.shieldAdBtn.container.setVisible(true);
        this.shieldAdBtn.label.setText(t('watch_ad_shield'));
        this.shieldAdBtn.bg.clear().fillStyle(0x2e8b57, 1).lineStyle(2, 0x3a2430, 1);
        this.shieldAdBtn.bg.fillRoundedRect(-100, -13, 200, 26, 8).strokeRoundedRect(-100, -13, 200, 26, 8);
      }

      const q = summary.closestQuest;
      const achNote = summary.newAchievements.length > 0
        ? `UNLOCKED: ${summary.newAchievements.map((a) => a.name).join(', ')}`
        : '';
      const qNote = q
        ? q.completed
          ? `Quest READY in Menu: ${q.label}!`
          : `Next Quest: ${q.label} (${q.progress}/${q.target})`
        : '';
      this.modalQuestText.setText([achNote, qNote].filter(Boolean).join('\n'));
    }

    if (this.playBtnTxt) {
      const waitHost = this.gameScene.session?.mode === 'online' && !this.gameScene.session.isHost;
      this.playBtnTxt.setText(waitHost ? 'HOST NEXT' : t('play_again'));
    }

    this.modalDim.setVisible(true);
    this.modal.setVisible(true);
    this.resetTouchState();
  }

  drawMinimap(state) {
    if (this.modal?.visible) return;
    const g = this.minimapG;
    const s = this.minimapSize;
    const mx = this.minimapX;
    const my = this.minimapY;
    const scaleX = s / CONFIG.ARENA_WIDTH;
    const scaleY = s / CONFIG.ARENA_HEIGHT;

    g.clear();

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
    const ranking = session.getLeaderboard();
    const myRank = ranking.findIndex((c) => c.id === this.localId);

    if (localChef) {
      const ratio = Phaser.Math.Clamp(localChef.hp / localChef.maxHp, 0, 1);
      this.hpFill.setCrop(0, 0, Math.max(0, 296 * ratio), 24);
      setTextIfChanged(this.hpText, `${Math.ceil(localChef.hp)} / ${localChef.maxHp}`);
      setTextIfChanged(this.scoreText, `Score: ${localChef.score}`);
      setTextIfChanged(this.metaText, `Pan: ${Math.round(localChef.panScale * 100)}%  •  KO: ${localChef.kills}`);

      // Relatedness Rival tracker: show exact gap to the chef directly ahead of you!
      if (myRank > 0 && ranking[myRank - 1]) {
        const ahead = ranking[myRank - 1];
        const gap = Math.max(1, ahead.score - localChef.score);
        setTextIfChanged(this.rivalText, t('rival_gap', { rank: myRank, name: ahead.name, gap }));
      } else if (myRank === 0 && localChef.score > 0) {
        setTextIfChanged(this.rivalText, t('leading'));
      } else {
        setTextIfChanged(this.rivalText, '');
      }

      if (!localChef.alive && state.phase === MATCH_PHASE.PLAYING) {
        setTextIfChanged(this.respawnText, t('respawning', { s: Math.max(1, Math.ceil(localChef.respawnTimer)) }));
        this.respawnText.setVisible(true);
      } else if (this.respawnText.visible) {
        this.respawnText.setVisible(false);
      }

      let idx = 0;
      for (const chip of this.buffChips) {
        const active = chip.isBool ? localChef[chip.key] : localChef[chip.key] > 0;
        if (chip.container.visible !== active) {
          chip.container.setVisible(active);
          if (!active) chip.lastArcStep = -1;
        }
        if (active) {
          chip.container.setPosition(idx * 46, 0);
          idx += 1;
          if (!chip.isBool && chip.arc) {
            const pct = Phaser.Math.Clamp(localChef[chip.key] / chip.max, 0, 1);
            const step = Math.round(pct * 40);
            if (chip.lastArcStep !== step) {
              chip.lastArcStep = step;
              chip.arc.clear();
              chip.arc.lineStyle(4, chip.color, 1);
              chip.arc.beginPath();
              chip.arc.arc(0, 0, 20, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * (step / 40), false);
              chip.arc.strokePath();
            }
          }
        }
      }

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

      if (this.touchEnabled && this.dashCdArc) {
        this.dashCdArc.clear();
        if (localChef.dashCooldown > 0) {
          const pct = localChef.dashCooldown / CONFIG.DASH_COOLDOWN;
          this.dashCdArc.lineStyle(5, 0xffffff, 0.85);
          this.dashCdArc.beginPath();
          this.dashCdArc.arc(
            0,
            0,
            CONFIG.TOUCH_DASH_RADIUS + 3,
            -Math.PI * 0.5,
            -Math.PI * 0.5 + Math.PI * 2 * pct,
            false
          );
          this.dashCdArc.strokePath();
        }
      }
    }

    setTextIfChanged(this.clockText, formatClock(state.timeRemaining));
    const clockColor =
      state.timeRemaining <= 10 && state.phase === MATCH_PHASE.PLAYING
        ? '#ff5252'
        : state.rushActive
        ? '#ffd54f'
        : '#ffffff';
    if (this._lastClockColor !== clockColor) {
      this._lastClockColor = clockColor;
      this.clockText.setColor(clockColor);
    }

    const maxRows = this.isNarrowHud ? 3 : 5;
    const maxNameLen = this.isNarrowHud ? 9 : 11;
    const nameLines = [];
    const scoreLines = [];
    const slice = ranking.slice(0, maxRows);
    slice.forEach((c, i) => {
      const prefix = c.id === this.localId ? '▸ ' : `${i + 1}. `;
      const nm = c.name.length > maxNameLen ? c.name.slice(0, maxNameLen - 1) + '…' : c.name;
      nameLines.push(`${prefix}${nm}`);
      scoreLines.push(`${c.score}`);
    });
    if (myRank >= maxRows && localChef) {
      nameLines.push(`▸ #${myRank + 1} You`);
      scoreLines.push(`${localChef.score}`);
    }
    setTextIfChanged(this.lbNameText, nameLines.join('\n'));
    setTextIfChanged(this.lbScoreText, scoreLines.join('\n'));

    if (!this.onboardingDismissed && this.gameScene.hasMovedOnce && this.gameScene.hasSwungOnce) {
      this.onboardingDismissed = true;
      this.tweens.add({
        targets: this.onboardingText,
        alpha: 0,
        duration: 500,
        onComplete: () => this.onboardingText.setVisible(false),
      });
    }

    if (this.modal?.visible && this.playBtnTxt) {
      const waitHost = session.mode === 'online' && !session.isHost;
      setTextIfChanged(this.playBtnTxt, waitHost ? 'HOST NEXT' : t('play_again'));
    }

    this.drawMinimap(state);
    this.updateCrownArrow();
    this.refreshOnlineBadge();
  }

  refreshOnlineBadge() {
    if (!this.onlineBadge) return;
    const s = this.gameScene?.session;
    if (!s || s.mode !== 'online') {
      if (this.onlineBadge.visible) this.onlineBadge.setVisible(false);
      this._onlineBadgeKey = '';
      return;
    }
    if (!this.onlineBadge.visible) this.onlineBadge.setVisible(true);
    const seats = s.getSeatCounts();
    const inv = isInviteSupported();
    const key = `${seats.live}|${seats.bots}|${s.roomId || ''}|${inv ? 1 : 0}|${this._onlineCopiedFlash ? 1 : 0}`;
    if (this._onlineBadgeKey === key) return;
    this._onlineBadgeKey = key;
    this.onlineBadgeBg.clear().fillStyle(0x2a1822, 0.78).lineStyle(2, 0x3a2430, 1);
    this.onlineBadgeBg.fillRoundedRect(-80, -19, 160, 42, 10).strokeRoundedRect(-80, -19, 160, 42, 10);
    setTextIfChanged(this.onlineSeatText, t('live_badge', { live: seats.live, bots: seats.bots }));
    this.onlineRoomBg.clear().fillStyle(0x3b6ea5, 0.92).fillRoundedRect(-72, -10, 144, 19, 6);
    if (this._onlineCopiedFlash) {
      setTextIfChanged(this.onlineRoomText, t('copied'));
    } else {
      const actionLabel = inv ? t('invite') : t('copy_code');
      setTextIfChanged(this.onlineRoomText, `${t('room_label')}: ${s.roomId || '---'} • ${actionLabel}`);
    }
  }

  update(time, delta) {
    const dt = delta / 1000;

    // Update smooth damage flash + low-HP pulsing vignette (zero .clear() per frame!)
    const localChef = this.gameScene?.session?.getChefById(this.localId);
    const lowHp =
      localChef && localChef.alive && localChef.hp <= CONFIG.LOW_HP_THRESHOLD;
    if (this.damageFlashAlpha > 0) {
      this.damageFlashAlpha = Math.max(0, this.damageFlashAlpha - dt * 2.0);
    }
    const lowPulse = lowHp ? 0.16 + Math.sin(time * 0.008) * 0.12 : 0;
    const edgeAlpha = Math.max(this.damageFlashAlpha, lowPulse);
    if (edgeAlpha > 0.01) {
      if (!this.vignetteG.visible) this.vignetteG.setVisible(true);
      this.vignetteG.setAlpha(edgeAlpha);
    } else if (this.vignetteG.visible) {
      this.vignetteG.setVisible(false);
    }

    // Update 2-line Kill Feed ticker fade
    for (let i = this.killFeedItems.length - 1; i >= 0; i--) {
      this.killFeedItems[i].life -= dt;
      if (this.killFeedItems[i].life <= 0) this.killFeedItems.splice(i, 1);
    }
    const maxFeed = this.isNarrowHud ? 1 : 2;
    for (let i = 0; i < 2; i++) {
      const item = i < maxFeed ? this.killFeedItems[i] : null;
      const txt = this.killFeedTexts[i];
      if (!item) {
        if (txt.visible) txt.setVisible(false);
      } else {
        if (!txt.visible) txt.setVisible(true);
        setTextIfChanged(txt, item.text);
        if (txt._lastColor !== item.color) {
          txt._lastColor = item.color;
          txt.setColor(item.color);
        }
        const a = Math.min(1, item.life);
        if (Math.abs(txt.alpha - a) > 0.01) txt.setAlpha(a);
      }
    }

    this.hudThrottle += dt;
    if (this.hudThrottle >= 0.08) {
      this.hudThrottle = 0;
      this.updateHud();
    }
  }
}
