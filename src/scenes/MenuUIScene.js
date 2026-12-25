import Phaser from 'phaser';
import { CONFIG } from '../config.js';
import { CUISINES, makeChef } from '../game/chef.js';
import { COSMETICS, getCosmeticById } from '../game/cosmetics.js';
import {
  ACHIEVEMENT_DEFS,
  DAILY_REWARD_DEFS,
  getCuisineMastery,
} from '../game/progression.js';
import {
  getLeaderboardEntries,
  getLeaderboardsType,
  getSafeArea,
  isTouchDevice,
  showNativeLeaderboardPopup,
  storageSet,
} from '../net/bridge.js';
import { loadSvgDataUrlTexture } from './BootScene.js';
import { computeMenuLayout } from './layout.js';

const FONT = 'Trebuchet MS, Segoe UI, system-ui, sans-serif';

/**
 * Dedicated zoom=1, scroll=(0,0) Menu overlay with full progression hub:
 * - Chef Level / XP Bar / Coins / Weekly Special
 * - Zeigarnik closest-quest progress strip
 * - GIFTS (Welcome Gift + 7-Day Daily Streak w/ Streak Shield)
 * - QUESTS (Daily / Weekly / Permanent + Achievements)
 * - STYLE (Cosmetics: Pan Finish / Ring / Splat + Cuisine Mastery)
 * - RANKS (Playgama SaaS Leaderboards w/ period tabs OR Local Bests & History)
 * Zero emoji icons (Playgama 4.3.2); every modal has an explicit close X button (1.6.5).
 */
export class MenuUIScene extends Phaser.Scene {
  constructor() {
    super({ key: 'MenuUIScene' });
    this.audio = null;
    this.profileService = null;
    this.cuisineButtons = [];
    this.starting = false;
    this.activeModalTab = null; // null | 'gifts' | 'quests' | 'style' | 'ranks'
    this.activeStyleSlot = 'pan';
    this.activeRankPeriod = 'permanent';
    this.rankEntriesCache = null;
  }

  create() {
    this.starting = false;
    this.cuisineButtons = [];
    this.activeModalTab = null;
    this.audio = this.registry.get('audio') || null;
    this.profileService = this.registry.get('profileService') || null;

    if (this.audio) {
      this.audio.attachScene(this);
      this.audio.music(true);
    }

    this.input.on('pointerdown', () => {
      if (this.audio) this.audio.unlock();
    });
    this.input.keyboard.on('keydown', () => {
      if (this.audio) this.audio.unlock();
    });

    this.buildOverlay();
    this.buildHubModal();
    this.layoutOverlay();
    this.refreshDynamicLabels();

    this.scale.on('resize', this.layoutOverlay, this);
    this.events.once('shutdown', () => {
      this.scale.off('resize', this.layoutOverlay, this);
      this.cuisineButtons = [];
    });
  }

  buildOverlay() {
    this.dimRect = this.add.rectangle(0, 0, 100, 100, 0x26141e, 0.36);

    // Unified center menu card container so mobile portrait & short landscape scale cleanly
    this.menuCard = this.add.container(0, 0);
    this.cardBg = this.add.graphics();
    this.cardBg.fillStyle(0x2a1822, 0.56).lineStyle(4, 0xffe066, 0.3);
    this.cardBg.fillRoundedRect(-236, -171, 472, 342, 28).strokeRoundedRect(-236, -171, 472, 342, 28);
    this.menuCard.add(this.cardBg);

    // Top-left Profile / Level / XP / Coins chip
    this.profileChip = this.add.container(0, 0);
    this.profileChipBg = this.add.graphics();
    this.lvBadge = this.add.graphics();
    this.lvText = this.add
      .text(-84, -8, 'LV 1', { fontFamily: FONT, fontSize: '13px', fontStyle: 'bold', color: '#3a2430' })
      .setOrigin(0.5);
    this.titleRoleText = this.add
      .text(-46, -18, 'Commis', {
        fontFamily: FONT,
        fontSize: '14px',
        fontStyle: 'bold',
        color: '#fff8ec',
        stroke: '#3a2430',
        strokeThickness: 4,
      })
      .setOrigin(0, 0.5);
    this.xpBarBg = this.add.graphics();
    this.xpBarFill = this.add.graphics();
    this.coinsText = this.add
      .text(-46, 12, '0 COINS', {
        fontFamily: FONT,
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#ffe066',
        stroke: '#3a2430',
        strokeThickness: 3,
      })
      .setOrigin(0, 0.5);
    this.specialText = this.add
      .text(102, 12, '', {
        fontFamily: FONT,
        fontSize: '11px',
        fontStyle: 'bold',
        color: '#ffd54f',
        stroke: '#3a2430',
        strokeThickness: 3,
      })
      .setOrigin(1, 0.5);
    const pHit = this.add.rectangle(0, 0, 224, 54, 0x000000, 0).setInteractive({ useHandCursor: true });
    pHit.on('pointerdown', (p, lx, ly, ev) => {
      ev.stopPropagation();
      this.clickSfx();
      this.openHub('quests');
    });
    this.profileChip.add([this.profileChipBg, this.lvBadge, this.lvText, this.titleRoleText, this.xpBarBg, this.xpBarFill, this.coinsText, this.specialText, pHit]);

    // Center title card (inside unified scalable menuCard container)
    this.titleText = this.add
      .text(0, -118, CONFIG.GAME_TITLE.toUpperCase(), {
        fontFamily: FONT,
        fontSize: '56px',
        fontStyle: 'bold',
        color: '#ff8a34',
        stroke: '#3a2430',
        strokeThickness: 11,
      })
      .setOrigin(0.5);

    this.tweens.add({
      targets: this.titleText,
      scale: { from: 0.98, to: 1.03 },
      duration: 1400,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.easeInOut',
    });

    this.statsText = this.add
      .text(0, -70, '', {
        fontFamily: FONT,
        fontSize: '17px',
        fontStyle: 'bold',
        color: '#ffe066',
        stroke: '#3a2430',
        strokeThickness: 5,
      })
      .setOrigin(0.5);

    this.cuisineLabel = this.add
      .text(0, -34, 'CHEF STYLE', {
        fontFamily: FONT,
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#f3dfc0',
        stroke: '#3a2430',
        strokeThickness: 4,
      })
      .setOrigin(0.5);

    this.cuisineRow = this.add.container(0, 6);
    const options = ['auto', ...Object.keys(CUISINES)];
    options.forEach((opt, i) => {
      const btn = this.add.container((i - (options.length - 1) / 2) * 56, 0);
      const bg = this.add.graphics();
      const hit = this.add.circle(0, 0, 26, 0x000000, 0).setInteractive({ useHandCursor: true });

      let visual;
      if (opt === 'auto') {
        visual = this.add
          .text(0, 0, 'AUTO', {
            fontFamily: FONT,
            fontSize: '10px',
            fontStyle: 'bold',
            color: '#fff8ec',
            stroke: '#3a2430',
            strokeThickness: 3,
          })
          .setOrigin(0.5);
      } else {
        visual = this.add
          .image(0, 0, `chef_icon_${opt}`)
          .setDisplaySize(38, 38)
          .setRotation(-Math.PI * 0.5);
      }

      hit.on('pointerdown', (p, lx, ly, ev) => {
        ev.stopPropagation();
        this.clickSfx();
        const nextCuisine = opt === 'auto' ? null : opt;
        this.registry.set('preferredCuisine', nextCuisine);
        storageSet([CONFIG.STORAGE_KEYS.PREFERRED_CUISINE], [nextCuisine || '']);
        this.refreshCuisineSelection();
        this.refreshDynamicLabels();
        this.refreshChefPreview();
      });

      btn.add([bg, visual, hit]);
      this.cuisineRow.add(btn);
      this.cuisineButtons.push({ opt, bg, btn });
    });
    this.refreshCuisineSelection();

    // Live customized chef preview stage (equipped cuisine + ring + pan finish + splat dot)
    this.previewStage = this.add.container(-164, 78);
    const stageBg = this.add.graphics();
    stageBg.fillStyle(0xf3dfc0, 0.94).lineStyle(3.5, 0x3a2430, 1);
    stageBg.fillCircle(0, 0, 42).strokeCircle(0, 0, 42);
    this.previewRing = this.add.graphics();
    this.previewSplatDot = this.add.circle(28, -26, 9, 0xd8574a).setStrokeStyle(2.5, 0x3a2430);
    this.previewChef = this.add.image(-2, 0, 'chef_player_local').setDisplaySize(54, 54).setRotation(-0.2);
    this.previewPan = this.add
      .image(8, 16, 'pan')
      .setOrigin(CONFIG.PAN_SVG.PIVOT_X / CONFIG.PAN_SVG.WIDTH, CONFIG.PAN_SVG.PIVOT_Y / CONFIG.PAN_SVG.HEIGHT)
      .setScale(0.16)
      .setRotation(0.2);
    this.previewStage.add([stageBg, this.previewRing, this.previewChef, this.previewPan, this.previewSplatDot]);
    this.tweens.add({
      targets: this.previewPan,
      rotation: { from: 0.35, to: -0.65 },
      duration: 900,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.easeInOut',
    });
    this.refreshChefPreview();

    // Main PLAY button (balanced neatly beside the live chef preview!)
    this.playBtn = this.add.container(36, 78);
    const pImg = this.add.image(0, 0, 'ui_button').setScale(0.62).setInteractive({ useHandCursor: true });
    const pTxt = this.add
      .text(0, -4, 'PLAY', {
        fontFamily: FONT,
        fontSize: '32px',
        fontStyle: 'bold',
        color: '#fff8ec',
        stroke: '#3a2430',
        strokeThickness: 7,
      })
      .setOrigin(0.5);
    pImg.on('pointerover', () => pImg.setScale(0.66));
    pImg.on('pointerout', () => pImg.setScale(0.62));
    pImg.on('pointerdown', (p, lx, ly, ev) => {
      ev.stopPropagation();
      this.clickSfx();
      this.startGame();
    });
    this.playBtn.add([pImg, pTxt]);

    // Zeigarnik closest-quest progress teaser strip inside card
    this.questTeaser = this.add.container(0, 140);
    this.qtBg = this.add.graphics();
    this.qtFill = this.add.graphics();
    this.qtText = this.add
      .text(0, 0, '', {
        fontFamily: FONT,
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#fff8ec',
        stroke: '#3a2430',
        strokeThickness: 3,
      })
      .setOrigin(0.5);
    const qtHit = this.add.rectangle(0, 0, 324, 30, 0x000000, 0).setInteractive({ useHandCursor: true });
    qtHit.on('pointerdown', (p, lx, ly, ev) => {
      ev.stopPropagation();
      this.clickSfx();
      this.openHub('quests');
    });
    this.questTeaser.add([this.qtBg, this.qtFill, this.qtText, qtHit]);

    this.menuCard.add([
      this.titleText,
      this.statsText,
      this.cuisineLabel,
      this.cuisineRow,
      this.previewStage,
      this.playBtn,
      this.questTeaser,
    ]);

    // Bottom navigation hub pills (GIFTS, QUESTS, STYLE, RANKS)
    this.navRow = this.add.container(0, 0);
    this.navPills = {};
    const navDefs = [
      { id: 'gifts', label: 'GIFTS', color: 0xd8574a },
      { id: 'quests', label: 'QUESTS', color: 0x2e8b57 },
      { id: 'style', label: 'STYLE', color: 0x8d5a3b },
      { id: 'ranks', label: 'RANKS', color: 0x3b6ea5 },
    ];
    navDefs.forEach((def, idx) => {
      const c = this.add.container((idx - 1.5) * 98, 0);
      const bg = this.add.graphics();
      bg.fillStyle(def.color, 0.96).lineStyle(3, 0x3a2430, 1);
      bg.fillRoundedRect(-44, -18, 88, 36, 14).strokeRoundedRect(-44, -18, 88, 36, 14);
      const txt = this.add
        .text(0, 0, def.label, {
          fontFamily: FONT,
          fontSize: '13px',
          fontStyle: 'bold',
          color: '#fff8ec',
          stroke: '#3a2430',
          strokeThickness: 3,
        })
        .setOrigin(0.5);
      const dot = this.add.circle(34, -12, 7, 0xffe066).setStrokeStyle(2.5, 0x3a2430).setVisible(false);
      const hit = this.add.rectangle(0, 0, 88, 36, 0x000000, 0).setInteractive({ useHandCursor: true });
      hit.on('pointerdown', (p, lx, ly, ev) => {
        ev.stopPropagation();
        this.clickSfx();
        if (def.id === 'ranks' && getLeaderboardsType() === 'native_popup') {
          showNativeLeaderboardPopup('best_round_score');
        } else {
          this.openHub(def.id);
        }
      });
      c.add([bg, txt, dot, hit]);
      this.navRow.add(c);
      this.navPills[def.id] = { container: c, dot };
    });

    // Top-right BGM / SFX toggle pills
    this.musicPill = this.createTogglePill('BGM', () => {
      if (!this.audio) return;
      this.audio.unlock();
      this.audio.setMusicEnabled(!this.audio.isMusicEnabled());
      this.audio.play('button');
      this.refreshAudioPills();
    });
    this.sfxPill = this.createTogglePill('SFX', () => {
      if (!this.audio) return;
      this.audio.unlock();
      const next = !this.audio.isSfxEnabled();
      this.audio.setSfxEnabled(next);
      if (next) this.audio.play('button');
      this.refreshAudioPills();
    });
    this.refreshAudioPills();

    const touch = isTouchDevice();
    const copy = touch
      ? 'Left thumb moves  •  Right buttons: SWING & DASH'
      : 'Mouse/WASD: move  •  Click/Space: swing  •  Shift/Right-Click: dash';
    this.hintText = this.add
      .text(0, 0, copy, {
        fontFamily: FONT,
        fontSize: '14px',
        fontStyle: 'bold',
        color: '#f3dfc0',
        stroke: '#3a2430',
        strokeThickness: 4,
      })
      .setOrigin(0.5);
  }

  buildHubModal() {
    this.hubDim = this.add.rectangle(0, 0, 100, 100, 0x24141d, 0.78).setInteractive().setVisible(false);
    this.hubModal = this.add.container(0, 0).setVisible(false);

    const card = this.add.graphics();
    card.fillStyle(0xf3dfc0, 1).lineStyle(6, 0x3a2430, 1);
    card.fillRoundedRect(-250, -210, 500, 420, 26).strokeRoundedRect(-250, -210, 500, 420, 26);

    this.hubTitle = this.add
      .text(-220, -178, 'HUB', {
        fontFamily: FONT,
        fontSize: '26px',
        fontStyle: 'bold',
        color: '#3a2430',
      })
      .setOrigin(0, 0.5);

    this.hubCoins = this.add
      .text(165, -178, '0 COINS', {
        fontFamily: FONT,
        fontSize: '15px',
        fontStyle: 'bold',
        color: '#c2571f',
      })
      .setOrigin(1, 0.5);

    // Explicit X close button (Playgama 1.6.5)
    const closeG = this.add.graphics();
    closeG.fillStyle(0xd8574a, 1).lineStyle(3, 0x3a2430, 1);
    closeG.fillCircle(214, -178, 18).strokeCircle(214, -178, 18);
    const closeT = this.add
      .text(214, -179, 'X', {
        fontFamily: FONT,
        fontSize: '16px',
        fontStyle: 'bold',
        color: '#fff8ec',
      })
      .setOrigin(0.5);
    const closeHit = this.add.circle(214, -178, 28, 0x000000, 0).setInteractive({ useHandCursor: true });
    closeHit.on('pointerdown', (p, lx, ly, ev) => {
      ev.stopPropagation();
      this.clickSfx();
      this.closeHub();
    });

    this.hubBody = this.add.container(0, 0);
    this.hubModal.add([card, this.hubTitle, this.hubCoins, closeG, closeT, closeHit, this.hubBody]);
  }

  clickSfx() {
    if (this.audio) {
      this.audio.unlock();
      this.audio.play('button');
    }
  }

  openHub(tab) {
    this.activeModalTab = tab;
    this.hubDim.setVisible(true);
    this.hubModal.setVisible(true);
    this.renderHubContent();
    if (tab === 'ranks' && getLeaderboardsType() === 'in_game') {
      this.fetchLeaderboardEntries();
    }
  }

  closeHub() {
    this.activeModalTab = null;
    this.hubDim.setVisible(false);
    this.hubModal.setVisible(false);
    this.refreshDynamicLabels();
  }

  async fetchLeaderboardEntries() {
    this.rankEntriesCache = 'loading';
    this.renderHubContent();
    const entries = await getLeaderboardEntries('best_round_score', this.activeRankPeriod);
    this.rankEntriesCache = entries || [];
    if (this.activeModalTab === 'ranks') this.renderHubContent();
  }

  renderHubContent() {
    this.hubBody.removeAll(true);
    const ps = this.profileService;
    if (!ps) return;
    const p = ps.profile;
    this.hubCoins.setText(`${p.coins} COINS`);

    if (this.activeModalTab === 'gifts') {
      this.hubTitle.setText('GIFTS & STREAK');
      this.renderGiftsTab(ps, p);
    } else if (this.activeModalTab === 'quests') {
      this.hubTitle.setText('QUESTS & BADGES');
      this.renderQuestsTab(ps, p);
    } else if (this.activeModalTab === 'style') {
      this.hubTitle.setText('CHEF STYLE');
      this.renderStyleTab(ps, p);
    } else if (this.activeModalTab === 'ranks') {
      this.hubTitle.setText('RANKINGS');
      this.renderRanksTab(ps, p);
    }
  }

  makeModalButton(x, y, w, h, label, color, onClick, textColor = '#fff8ec') {
    const c = this.add.container(x, y);
    const g = this.add.graphics();
    g.fillStyle(color, 1).lineStyle(2.5, 0x3a2430, 1);
    g.fillRoundedRect(-w * 0.5, -h * 0.5, w, h, 11).strokeRoundedRect(-w * 0.5, -h * 0.5, w, h, 11);
    const t = this.add
      .text(0, 0, label, {
        fontFamily: FONT,
        fontSize: '13px',
        fontStyle: 'bold',
        color: textColor,
        stroke: textColor === '#3a2430' ? undefined : '#3a2430',
        strokeThickness: textColor === '#3a2430' ? 0 : 2,
      })
      .setOrigin(0.5);
    const hit = this.add.rectangle(0, 0, w, h, 0x000000, 0).setInteractive({ useHandCursor: true });
    hit.on('pointerdown', (pt, lx, ly, ev) => {
      ev.stopPropagation();
      this.clickSfx();
      onClick();
    });
    c.add([g, t, hit]);
    return c;
  }

  renderGiftsTab(ps, p) {
    // Welcome Gift card (Reciprocity)
    const wg = this.add.graphics();
    wg.fillStyle(p.welcomeClaimed ? 0xd9bb91 : 0xffe066, 0.92).lineStyle(3, 0x3a2430, 1);
    wg.fillRoundedRect(-222, -138, 444, 72, 16).strokeRoundedRect(-222, -138, 444, 72, 16);
    this.hubBody.add(wg);
    this.hubBody.add(
      this.add.text(-204, -112, 'WELCOME CHEF GIFT', {
        fontFamily: FONT,
        fontSize: '15px',
        fontStyle: 'bold',
        color: '#3a2430',
      })
    );
    this.hubBody.add(
      this.add.text(-204, -90, '150 Coins + 2x XP for your first 3 matches', {
        fontFamily: FONT,
        fontSize: '13px',
        color: '#5d4037',
      })
    );
    if (!p.welcomeClaimed) {
      this.hubBody.add(
        this.makeModalButton(148, -102, 112, 38, 'CLAIM FREE', 0x2e8b57, () => {
          ps.claimWelcome();
          if (this.audio) this.audio.play('powerup');
          this.refreshDynamicLabels();
          this.renderHubContent();
        })
      );
    } else {
      this.hubBody.add(
        this.add
          .text(152, -102, p.welcomeBoostMatchesLeft > 0 ? `2x XP (${p.welcomeBoostMatchesLeft})` : 'CLAIMED', {
            fontFamily: FONT,
            fontSize: '13px',
            fontStyle: 'bold',
            color: '#2e8b57',
          })
          .setOrigin(0.5)
      );
    }

    // 7-Day Daily Streak grid (Loss Aversion + gentle Streak Shield!)
    this.hubBody.add(
      this.add
        .text(-220, -40, `7-DAY STREAK  (Day ${p.dailyStreakDay}/7  •  Shields: ${p.streakShields})`, {
          fontFamily: FONT,
          fontSize: '14px',
          fontStyle: 'bold',
          color: '#3a2430',
        })
        .setOrigin(0, 0.5)
    );

    const canClaim = ps.canClaimDaily();
    DAILY_REWARD_DEFS.forEach((def, idx) => {
      const col = idx < 4 ? idx : idx - 4;
      const row = idx < 4 ? 0 : 1;
      const x = row === 0 ? -168 + col * 112 : -112 + col * 112;
      const y = row === 0 ? 18 : 98;
      const done = def.day <= p.dailyStreakDay && !(canClaim && p.dailyStreakDay === 7 && def.day === 1);
      const isNext = canClaim && ((p.dailyStreakDay % 7) + 1 === def.day);
      const box = this.add.graphics();
      box.fillStyle(done ? 0xb6e36b : isNext ? 0xffe066 : 0xe8cda6, 1);
      box.lineStyle(isNext ? 4 : 2.5, 0x3a2430, 1);
      box.fillRoundedRect(x - 48, y - 32, 96, 64, 12).strokeRoundedRect(x - 48, y - 32, 96, 64, 12);
      this.hubBody.add(box);
      this.hubBody.add(
        this.add
          .text(x, y - 12, `DAY ${def.day}`, {
            fontFamily: FONT,
            fontSize: '11px',
            fontStyle: 'bold',
            color: '#3a2430',
          })
          .setOrigin(0.5)
      );
      this.hubBody.add(
        this.add
          .text(x, y + 10, done ? 'DONE' : def.label, {
            fontFamily: FONT,
            fontSize: '12px',
            fontStyle: 'bold',
            color: done ? '#2e8b57' : '#5d4037',
          })
          .setOrigin(0.5)
      );
    });

    if (canClaim) {
      this.hubBody.add(
        this.makeModalButton(0, 166, 200, 42, 'CLAIM TODAY', 0xff8a34, () => {
          ps.claimDaily();
          if (this.audio) this.audio.play('powerup');
          this.refreshDynamicLabels();
          this.renderHubContent();
        })
      );
    } else {
      this.hubBody.add(
        this.add
          .text(0, 166, 'Come back tomorrow to keep your streak!', {
            fontFamily: FONT,
            fontSize: '13px',
            fontStyle: 'bold',
            color: '#6f4b56',
          })
          .setOrigin(0.5)
      );
    }
  }

  renderQuestsTab(ps, p) {
    const quests = ps.getQuests().slice(0, 5); // 3 daily + 2 weekly
    quests.forEach((q, idx) => {
      const y = -120 + idx * 54;
      const g = this.add.graphics();
      g.fillStyle(q.completed && !q.claimed ? 0xffe066 : 0xe8cda6, 1).lineStyle(2.5, 0x3a2430, 1);
      g.fillRoundedRect(-224, y - 22, 448, 44, 12).strokeRoundedRect(-224, y - 22, 448, 44, 12);
      g.fillStyle(0x3a2430, 0.25).fillRoundedRect(-208, y + 7, 250, 8, 4);
      g.fillStyle(q.completed ? 0x2e8b57 : 0xff8a34, 1).fillRoundedRect(-208, y + 7, Math.max(4, 250 * q.ratio), 8, 4);
      this.hubBody.add(g);

      const tag = q.type === 'daily' ? 'D' : 'W';
      this.hubBody.add(
        this.add.text(-208, y - 7, `[${tag}] ${q.label}  (${q.progress}/${q.target})`, {
          fontFamily: FONT,
          fontSize: '13px',
          fontStyle: 'bold',
          color: '#3a2430',
        }).setOrigin(0, 0.5)
      );

      if (q.claimed) {
        this.hubBody.add(
          this.add.text(154, y, 'DONE', { fontFamily: FONT, fontSize: '12px', fontStyle: 'bold', color: '#2e8b57' }).setOrigin(0.5)
        );
      } else if (q.completed) {
        this.hubBody.add(
          this.makeModalButton(156, y, 108, 30, `+${q.coins} CLAIM`, 0x2e8b57, () => {
            ps.claimQuest(q.id);
            if (this.audio) this.audio.play('powerup');
            this.refreshDynamicLabels();
            this.renderHubContent();
          })
        );
      } else {
        this.hubBody.add(
          this.add
            .text(156, y, `+${q.coins}C +${q.xp}XP`, {
              fontFamily: FONT,
              fontSize: '11px',
              fontStyle: 'bold',
              color: '#5d4037',
            })
            .setOrigin(0.5)
        );
      }
    });

    // Achievement showcase pills
    this.hubBody.add(
      this.add
        .text(-222, 134, `ACHIEVEMENTS (${p.unlockedAchievements.length}/${ACHIEVEMENT_DEFS.length})`, {
          fontFamily: FONT,
          fontSize: '12px',
          fontStyle: 'bold',
          color: '#3a2430',
        })
        .setOrigin(0, 0.5)
    );
    const achPreview = ACHIEVEMENT_DEFS.slice(0, 4);
    achPreview.forEach((a, i) => {
      const ok = p.unlockedAchievements.includes(a.id);
      const x = -168 + i * 112;
      const bg = this.add.graphics();
      bg.fillStyle(ok ? 0xffe066 : 0xd9bb91, 1).lineStyle(2, 0x3a2430, 1);
      bg.fillRoundedRect(x - 50, 152, 100, 34, 9).strokeRoundedRect(x - 50, 152, 100, 34, 9);
      this.hubBody.add(bg);
      this.hubBody.add(
        this.add
          .text(x, 169, a.name, {
            fontFamily: FONT,
            fontSize: '10px',
            fontStyle: 'bold',
            color: ok ? '#3a2430' : '#6f4b56',
          })
          .setOrigin(0.5)
      );
    });
  }

  renderStyleTab(ps, p) {
    // Sub-tabs: PAN / RING / SPLAT / MASTERY
    const slots = [
      { id: 'pan', label: 'PAN' },
      { id: 'ring', label: 'RING' },
      { id: 'splat', label: 'SPLAT' },
      { id: 'mastery', label: 'MASTERY' },
    ];
    slots.forEach((sl, idx) => {
      const active = this.activeStyleSlot === sl.id;
      this.hubBody.add(
        this.makeModalButton(
          -150 + idx * 100,
          -126,
          88,
          30,
          sl.label,
          active ? 0xff8a34 : 0xd9bb91,
          () => {
            this.activeStyleSlot = sl.id;
            this.renderHubContent();
          },
          active ? '#fff8ec' : '#3a2430'
        )
      );
    });

    if (this.activeStyleSlot === 'mastery') {
      Object.keys(CUISINES).forEach((cName, idx) => {
        const col = idx % 3;
        const row = Math.floor(idx / 3);
        const x = -148 + col * 148;
        const y = -28 + row * 124;
        const m = getCuisineMastery(p, cName);
        const bg = this.add.graphics();
        bg.fillStyle(0xe8cda6, 1).lineStyle(2.5, 0x3a2430, 1);
        bg.fillRoundedRect(x - 64, y - 50, 128, 104, 14).strokeRoundedRect(x - 64, y - 50, 128, 104, 14);
        this.hubBody.add(bg);
        this.hubBody.add(this.add.image(x, y - 14, `chef_icon_${cName}`).setDisplaySize(52, 52).setRotation(-Math.PI * 0.5));
        this.hubBody.add(
          this.add
            .text(x, y + 24, `${cName.toUpperCase()} • ${m.label}`, {
              fontFamily: FONT,
              fontSize: '10px',
              fontStyle: 'bold',
              color: '#3a2430',
            })
            .setOrigin(0.5)
        );
        this.hubBody.add(
          this.add
            .text(x, y + 40, m.next ? `${m.wins}/${m.next} wins` : `${m.wins} wins`, {
              fontFamily: FONT,
              fontSize: '10px',
              color: '#5d4037',
            })
            .setOrigin(0.5)
        );
      });
      return;
    }

    const items = COSMETICS[this.activeStyleSlot] || [];
    items.forEach((item, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const x = -148 + col * 148;
      const y = -26 + row * 126;
      const owned = p.owned[this.activeStyleSlot]?.includes(item.id);
      const equipped = p.equipped[this.activeStyleSlot] === item.id;

      const bg = this.add.graphics();
      bg.fillStyle(equipped ? 0xffe066 : 0xe8cda6, 1).lineStyle(equipped ? 4 : 2.5, 0x3a2430, 1);
      bg.fillRoundedRect(x - 64, y - 50, 128, 106, 14).strokeRoundedRect(x - 64, y - 50, 128, 106, 14);
      this.hubBody.add(bg);

      if (this.activeStyleSlot === 'pan') {
        const icon = this.add.image(x, y - 16, 'pan').setScale(0.2);
        if (item.tint) icon.setTint(item.tint).setTintMode(Phaser.TintModes.MULTIPLY);
        this.hubBody.add(icon);
      } else if (this.activeStyleSlot === 'ring') {
        const rg = this.add.graphics();
        rg.lineStyle(7, item.color, 1).strokeCircle(x, y - 16, 20);
        this.hubBody.add(rg);
      } else {
        const sp = this.add.image(x, y - 16, 'splat_tomato').setDisplaySize(50, 50);
        if (item.tint) sp.setTint(item.tint).setTintMode(Phaser.TintModes.MULTIPLY);
        this.hubBody.add(sp);
      }

      this.hubBody.add(
        this.add
          .text(x, y + 18, item.name, {
            fontFamily: FONT,
            fontSize: '12px',
            fontStyle: 'bold',
            color: '#3a2430',
          })
          .setOrigin(0.5)
      );

      const label = equipped ? 'USING' : owned ? 'EQUIP' : item.unlockText;
      const colBtn = equipped ? 0x2e8b57 : owned ? 0x3b6ea5 : p.coins >= item.cost ? 0xff8a34 : 0x9b8075;
      this.hubBody.add(
        this.makeModalButton(x, y + 38, 102, 24, label, colBtn, () => {
          const res = ps.selectCosmetic(this.activeStyleSlot, item.id);
          if (res.ok && this.audio) this.audio.play('powerup');
          this.refreshDynamicLabels();
          this.refreshChefPreview();
          this.renderHubContent();
        })
      );
    });
  }

  renderRanksTab(ps, p) {
    const lbType = getLeaderboardsType();
    if (lbType === 'in_game') {
      const periods = [
        { id: 'permanent', label: 'ALL' },
        { id: 'daily', label: 'TODAY' },
        { id: 'weekly', label: 'WEEK' },
        { id: 'monthly', label: 'MONTH' },
      ];
      periods.forEach((pd, i) => {
        const active = this.activeRankPeriod === pd.id;
        this.hubBody.add(
          this.makeModalButton(
            -144 + i * 96,
            -128,
            84,
            28,
            pd.label,
            active ? 0x3b6ea5 : 0xd9bb91,
            () => {
              this.activeRankPeriod = pd.id;
              this.fetchLeaderboardEntries();
            },
            active ? '#fff8ec' : '#3a2430'
          )
        );
      });

      if (this.rankEntriesCache === 'loading') {
        this.hubBody.add(
          this.add.text(0, 10, 'Loading rankings...', { fontFamily: FONT, fontSize: '18px', color: '#3a2430' }).setOrigin(0.5)
        );
        return;
      }

      const entries = Array.isArray(this.rankEntriesCache) ? this.rankEntriesCache.slice(0, 7) : [];
      if (entries.length === 0) {
        this.hubBody.add(
          this.add.text(0, 10, 'No scores yet for this period.\nPlay a match to claim #1!', {
            fontFamily: FONT,
            fontSize: '16px',
            align: 'center',
            color: '#5d4037',
          }).setOrigin(0.5)
        );
        return;
      }

      entries.forEach((e, idx) => {
        const y = -82 + idx * 38;
        const g = this.add.graphics();
        g.fillStyle(idx === 0 ? 0xffe066 : 0xe8cda6, 1).lineStyle(2, 0x3a2430, 1);
        g.fillRoundedRect(-218, y - 15, 436, 30, 9).strokeRoundedRect(-218, y - 15, 436, 30, 9);
        this.hubBody.add(g);
        this.hubBody.add(
          this.add.text(-204, y, `#${e.rank || idx + 1}  ${String(e.name || 'Chef').slice(0, 18)}`, {
            fontFamily: FONT,
            fontSize: '14px',
            fontStyle: 'bold',
            color: '#3a2430',
          }).setOrigin(0, 0.5)
        );
        this.hubBody.add(
          this.add.text(204, y, `${e.score}`, {
            fontFamily: FONT,
            fontSize: '15px',
            fontStyle: 'bold',
            color: '#c2571f',
          }).setOrigin(1, 0.5)
        );
      });
      return;
    }

    // Honest offline / local fallback: Personal Bests & Recent Matches
    const spec = ps.getWeeklySpecial();
    this.hubBody.add(
      this.add.text(0, -124, `PERSONAL BESTS  •  Weekly Cup resets in ${spec.resetsIn}`, {
        fontFamily: FONT,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#5d4037',
      }).setOrigin(0.5)
    );

    const summary = this.add.graphics();
    summary.fillStyle(0xe8cda6, 1).lineStyle(2.5, 0x3a2430, 1);
    summary.fillRoundedRect(-218, -98, 436, 56, 12).strokeRoundedRect(-218, -98, 436, 56, 12);
    this.hubBody.add(summary);
    this.hubBody.add(
      this.add
        .text(0, -70, `Best: ${p.bestScore}   •   Wins: ${p.totalWins}   •   Total KO: ${p.totalKills}   •   Lv.${p.level}`, {
          fontFamily: FONT,
          fontSize: '15px',
          fontStyle: 'bold',
          color: '#3a2430',
        })
        .setOrigin(0.5)
    );

    this.hubBody.add(
      this.add
        .text(-216, -22, 'RECENT MATCHES', {
          fontFamily: FONT,
          fontSize: '12px',
          fontStyle: 'bold',
          color: '#3a2430',
        })
        .setOrigin(0, 0.5)
    );

    const recent = p.recentMatches || [];
    if (recent.length === 0) {
      this.hubBody.add(
        this.add.text(0, 50, 'Play your first match to start climbing!', {
          fontFamily: FONT,
          fontSize: '15px',
          color: '#6f4b56',
        }).setOrigin(0.5)
      );
    } else {
      recent.slice(0, 5).forEach((m, idx) => {
        const y = 8 + idx * 32;
        const g = this.add.graphics();
        g.fillStyle(m.rank === 1 ? 0xffe066 : 0xe8cda6, 1).lineStyle(2, 0x3a2430, 1);
        g.fillRoundedRect(-218, y - 13, 436, 26, 8).strokeRoundedRect(-218, y - 13, 436, 26, 8);
        this.hubBody.add(g);
        this.hubBody.add(
          this.add.text(-204, y, `#${m.rank}  •  ${m.score} pts  •  ${m.kills} KO`, {
            fontFamily: FONT,
            fontSize: '13px',
            fontStyle: 'bold',
            color: '#3a2430',
          }).setOrigin(0, 0.5)
        );
        this.hubBody.add(
          this.add.text(204, y, String(m.cuisine || 'auto').toUpperCase(), {
            fontFamily: FONT,
            fontSize: '11px',
            fontStyle: 'bold',
            color: '#5d4037',
          }).setOrigin(1, 0.5)
        );
      });
    }

    this.hubBody.add(
      this.add
        .text(0, 178, 'Global Playgama leaderboard turns on automatically when live token is configured.', {
          fontFamily: FONT,
          fontSize: '11px',
          color: '#6f4b56',
        })
        .setOrigin(0.5)
    );
  }

  createTogglePill(tag, onToggle) {
    const container = this.add.container(0, 0);
    const bg = this.add.graphics();
    const label = this.add
      .text(0, 0, tag, {
        fontFamily: FONT,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#fff8ec',
        stroke: '#3a2430',
        strokeThickness: 3,
      })
      .setOrigin(0.5);
    const hit = this.add.rectangle(0, 0, 58, 30, 0x000000, 0).setInteractive({ useHandCursor: true });
    hit.on('pointerdown', (p, lx, ly, ev) => {
      ev.stopPropagation();
      onToggle();
    });
    container.add([bg, label, hit]);
    return { container, bg, label };
  }

  refreshAudioPills() {
    const paint = (pill, enabled) => {
      pill.bg.clear();
      pill.bg.fillStyle(enabled ? 0x2e8b57 : 0x6f4b56, 0.94);
      pill.bg.lineStyle(2.5, 0x3a2430, 1);
      pill.bg.fillRoundedRect(-29, -15, 58, 30, 12);
      pill.bg.strokeRoundedRect(-29, -15, 58, 30, 12);
      if (!enabled) {
        pill.bg.lineStyle(2.5, 0xffc08a, 0.95);
        pill.bg.lineBetween(-22, 10, 22, -10);
      }
      pill.label.setAlpha(enabled ? 1 : 0.72);
    };
    paint(this.musicPill, this.audio ? this.audio.isMusicEnabled() : true);
    paint(this.sfxPill, this.audio ? this.audio.isSfxEnabled() : true);
  }

  refreshCuisineSelection() {
    const current = this.registry.get('preferredCuisine') || null;
    for (const item of this.cuisineButtons) {
      const selected = (item.opt === 'auto' && !current) || item.opt === current;
      item.bg.clear();
      item.bg.fillStyle(selected ? 0xffe066 : 0x4b303f, selected ? 0.98 : 0.85);
      item.bg.lineStyle(selected ? 4 : 2.5, selected ? 0x3a2430 : 0x26141e, 1);
      item.bg.fillCircle(0, 0, 23);
      item.bg.strokeCircle(0, 0, 23);
      item.btn.setScale(selected ? 1.1 : 1.0);
    }
  }

  async refreshChefPreview() {
    if (!this.previewChef || !this.previewRing || !this.previewPan) return;
    const profile = this.profileService?.profile || null;
    const panCos = getCosmeticById('pan', profile?.equipped?.pan || 'iron');
    const ringCos = getCosmeticById('ring', profile?.equipped?.ring || 'sunbeam');
    const splatCos = getCosmeticById('splat', profile?.equipped?.splat || 'classic');

    this.previewRing.clear();
    this.previewRing.lineStyle(5, ringCos?.color || CONFIG.RING_COLOR, 1);
    this.previewRing.strokeCircle(0, 0, 32);

    if (panCos?.tint) {
      this.previewPan.setTint(panCos.tint).setTintMode(Phaser.TintModes.MULTIPLY);
    } else {
      this.previewPan.clearTint().setTintMode(Phaser.TintModes.MULTIPLY);
    }
    this.previewSplatDot.setFillStyle(splatCos?.tint || 0xd8574a, 1);

    const preferred = this.registry.get('preferredCuisine') || null;
    try {
      const art = makeChef('player_local', preferred || undefined);
      await loadSvgDataUrlTexture(this, 'chef_player_local', art.url, true);
      if (this.previewChef && this.previewChef.active) {
        this.previewChef.setTexture('chef_player_local').setDisplaySize(54, 54);
      }
    } catch {
      // Keep previous texture cleanly
    }
  }

  refreshDynamicLabels() {
    const ps = this.profileService;
    if (!ps) return;
    const p = ps.profile;
    const lv = ps.getLevelInfo();
    const spec = ps.getWeeklySpecial();
    const chosen = this.registry.get('preferredCuisine') || null;
    const bonusActive = chosen && spec.cuisines.includes(chosen);

    this.profileChipBg.clear();
    this.profileChipBg.fillStyle(0x2a1822, 0.84).lineStyle(2.5, 0x3a2430, 1);
    this.profileChipBg.fillRoundedRect(-112, -27, 224, 54, 14).strokeRoundedRect(-112, -27, 224, 54, 14);
    this.lvBadge.clear();
    this.lvBadge.fillStyle(0xffe066, 1).lineStyle(2.5, 0x3a2430, 1);
    this.lvBadge.fillRoundedRect(-104, -20, 46, 24, 8).strokeRoundedRect(-104, -20, 46, 24, 8);
    this.lvText.setText(`LV ${lv.level}`);
    this.titleRoleText.setText(lv.title);

    this.xpBarBg.clear().fillStyle(0x4b303f, 1).fillRoundedRect(-46, -4, 148, 7, 4);
    this.xpBarFill.clear().fillStyle(0x5fd36b, 1).fillRoundedRect(-46, -4, Math.max(4, 148 * lv.progress), 7, 4);
    this.coinsText.setText(`${p.coins} COINS`);
    this.specialText.setText(bonusActive ? `+20% XP!` : `${spec.name}`);

    this.statsText.setText(`Best: ${p.bestScore}   •   Wins: ${p.totalWins}   •   KO: ${p.totalKills}`);

    // Zeigarnik closest quest teaser
    const cq = ps.getClosestQuest();
    if (cq) {
      this.qtBg.clear().fillStyle(0x2a1822, 0.82).lineStyle(2, cq.completed ? 0xffe066 : 0x3a2430, 1);
      this.qtBg.fillRoundedRect(-162, -14, 324, 28, 10).strokeRoundedRect(-162, -14, 324, 28, 10);
      this.qtFill.clear().fillStyle(cq.completed ? 0x2e8b57 : 0xff8a34, 0.72);
      this.qtFill.fillRoundedRect(-159, -11, Math.max(6, 318 * cq.ratio), 22, 8);
      this.qtText.setText(
        cq.completed
          ? `READY: ${cq.label} — TAP TO CLAIM!`
          : `NEXT: ${cq.label} (${cq.progress}/${cq.target})`
      );
      this.questTeaser.setVisible(true);
    } else {
      this.questTeaser.setVisible(false);
    }

    // Notification dots on GIFTS / QUESTS
    this.navPills.gifts.dot.setVisible(!p.welcomeClaimed || ps.canClaimDaily());
    this.navPills.quests.dot.setVisible(ps.getQuests().some((q) => q.completed && !q.claimed));
  }

  layoutOverlay() {
    const { width, height } = this.scale;
    const safe = getSafeArea();
    const L = computeMenuLayout(width, height, safe);

    this.dimRect.setPosition(width * 0.5, height * 0.5).setSize(width, height);
    this.profileChip.setPosition(L.profileChip.x, L.profileChip.y).setScale(L.profileChip.scale);
    this.musicPill.container.setPosition(L.musicPill.x, L.musicPill.y).setScale(L.musicPill.scale);
    this.sfxPill.container.setPosition(L.sfxPill.x, L.sfxPill.y).setScale(L.sfxPill.scale);

    this.menuCard.setPosition(L.card.x, L.card.y).setScale(L.card.scale);
    this.navRow.setPosition(L.navRow.x, L.navRow.y).setScale(L.navRow.scale);
    this.hintText.setFontSize(`${L.hint.fontSize}px`).setPosition(L.hint.x, L.hint.y);

    this.hubDim.setPosition(width * 0.5, height * 0.5).setSize(width, height);
    this.hubModal.setPosition(width * 0.5, height * 0.5).setScale(L.hubModalScale);
  }

  async startGame() {
    if (this.starting) return;
    this.starting = true;
    const preferredCuisine = this.registry.get('preferredCuisine') || null;
    try {
      const localArt = makeChef('player_local', preferredCuisine || undefined);
      await loadSvgDataUrlTexture(this, 'chef_player_local', localArt.url, true);
    } catch (err) {
      console.warn('[MenuUIScene] Could not rebuild player texture:', err);
    }
    const menuScene = this.scene.get('MenuScene');
    if (menuScene) {
      menuScene.scene.start('GameScene', { localId: 'player_local', preferredCuisine });
    } else {
      this.scene.start('GameScene', { localId: 'player_local', preferredCuisine });
    }
  }
}
