import Phaser from 'phaser';
import { CONFIG } from '../config.js';
import { CUISINES, makeChef } from '../game/chef.js';
import { storageSet, isTouchDevice, getSafeArea } from '../net/bridge.js';
import { loadSvgDataUrlTexture } from './BootScene.js';

const FONT = 'Trebuchet MS, Segoe UI, system-ui, sans-serif';

/**
 * Dedicated zoom=1, scroll=(0,0) overlay scene for the main menu.
 * Guarantees 1:1 exact pointer hit-testing for PLAY, chef style chips, and BGM/SFX toggles
 * at every screen size and aspect ratio.
 */
export class MenuUIScene extends Phaser.Scene {
  constructor() {
    super({ key: 'MenuUIScene' });
    this.audio = null;
    this.cuisineButtons = [];
    this.starting = false;
  }

  create() {
    this.starting = false;
    this.cuisineButtons = [];
    this.audio = this.registry.get('audio') || null;
    if (this.audio) {
      this.audio.attachScene(this);
      this.audio.music(true);
    }

    // Unlock audio on the very first tap/click/key anywhere in the menu
    this.input.on('pointerdown', () => {
      if (this.audio) this.audio.unlock();
    });
    this.input.keyboard.on('keydown', () => {
      if (this.audio) this.audio.unlock();
    });

    this.buildOverlay();
    this.layoutOverlay();

    this.scale.on('resize', this.layoutOverlay, this);
    this.events.once('shutdown', () => {
      this.scale.off('resize', this.layoutOverlay, this);
      this.cuisineButtons = [];
    });
  }

  buildOverlay() {
    this.dimRect = this.add.rectangle(0, 0, 100, 100, 0x26141e, 0.36);
    this.cardBg = this.add.graphics();

    this.titleText = this.add
      .text(0, 0, CONFIG.GAME_TITLE.toUpperCase(), {
        fontFamily: FONT,
        fontSize: '64px',
        fontStyle: 'bold',
        color: '#ff8a34',
        stroke: '#3a2430',
        strokeThickness: 12,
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

    const stats = this.registry.get('stats') || { bestScore: 0, totalWins: 0, matchesPlayed: 0 };
    this.statsText = this.add
      .text(0, 0, `Best: ${stats.bestScore}   •   Wins: ${stats.totalWins}`, {
        fontFamily: FONT,
        fontSize: '20px',
        fontStyle: 'bold',
        color: '#ffe066',
        stroke: '#3a2430',
        strokeThickness: 5,
      })
      .setOrigin(0.5);

    this.cuisineLabel = this.add
      .text(0, 0, 'CHEF STYLE', {
        fontFamily: FONT,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#f3dfc0',
        stroke: '#3a2430',
        strokeThickness: 4,
      })
      .setOrigin(0.5);

    this.cuisineRow = this.add.container(0, 0);
    const options = ['auto', ...Object.keys(CUISINES)];
    options.forEach((opt, i) => {
      const btn = this.add.container((i - (options.length - 1) / 2) * 58, 0);
      const bg = this.add.graphics();
      const hit = this.add.circle(0, 0, 25, 0x000000, 0).setInteractive({ useHandCursor: true });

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
          .setDisplaySize(40, 40)
          .setRotation(-Math.PI * 0.5);
      }

      hit.on('pointerdown', (p, lx, ly, ev) => {
        ev.stopPropagation();
        if (this.audio) {
          this.audio.unlock();
          this.audio.play('button');
        }
        const nextCuisine = opt === 'auto' ? null : opt;
        this.registry.set('preferredCuisine', nextCuisine);
        storageSet([CONFIG.STORAGE_KEYS.PREFERRED_CUISINE], [nextCuisine || '']);
        this.refreshCuisineSelection();
      });

      btn.add([bg, visual, hit]);
      this.cuisineRow.add(btn);
      this.cuisineButtons.push({ opt, bg, btn });
    });
    this.refreshCuisineSelection();

    // Main PLAY button using ui_button.svg
    this.playBtn = this.add.container(0, 0);
    const pImg = this.add.image(0, 0, 'ui_button').setScale(0.68).setInteractive({ useHandCursor: true });
    const pTxt = this.add
      .text(0, -4, 'PLAY', {
        fontFamily: FONT,
        fontSize: '34px',
        fontStyle: 'bold',
        color: '#fff8ec',
        stroke: '#3a2430',
        strokeThickness: 7,
      })
      .setOrigin(0.5);

    pImg.on('pointerover', () => pImg.setScale(0.72));
    pImg.on('pointerout', () => pImg.setScale(0.68));
    pImg.on('pointerdown', (p, lx, ly, ev) => {
      ev.stopPropagation();
      if (this.audio) {
        this.audio.unlock();
        this.audio.play('button');
      }
      this.startGame();
    });
    this.playBtn.add([pImg, pTxt]);

    // Separate BGM / SFX toggle pills (top-right, zero emoji)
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

    // Device-appropriate hint (NO keyboard hints on mobile per Playgama 1.4.7)
    const touch = isTouchDevice();
    const copy = touch
      ? 'Left thumb moves  •  Right button swings (auto-aim)'
      : 'Mouse (or WASD) to move  •  Click / Space to swing';
    this.hintText = this.add
      .text(0, 0, copy, {
        fontFamily: FONT,
        fontSize: '15px',
        fontStyle: 'bold',
        color: '#f3dfc0',
        stroke: '#3a2430',
        strokeThickness: 4,
      })
      .setOrigin(0.5);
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
      item.bg.fillCircle(0, 0, 24);
      item.bg.strokeCircle(0, 0, 24);
      item.btn.setScale(selected ? 1.1 : 1.0);
    }
  }

  layoutOverlay() {
    const { width, height } = this.scale;
    const safe = getSafeArea();
    const maxPlayW = Math.min(width, height * CONFIG.MAX_DESKTOP_ASPECT);
    const rightEdge = (width + maxPlayW) * 0.5 - safe.right;
    const cx = width * 0.5;
    const cy = height * 0.5;
    const compact = width < 520 || height < 520;

    this.dimRect.setPosition(cx, cy).setSize(width, height);

    const cardW = Math.min(480, width - 36);
    const cardH = compact ? 340 : 370;
    this.cardBg.clear();
    this.cardBg.fillStyle(0x2a1822, 0.5);
    this.cardBg.lineStyle(4, 0xffe066, 0.28);
    this.cardBg.fillRoundedRect(cx - cardW * 0.5, cy - cardH * 0.5, cardW, cardH, 30);
    this.cardBg.strokeRoundedRect(cx - cardW * 0.5, cy - cardH * 0.5, cardW, cardH, 30);

    const titleSize = Math.round(Phaser.Math.Clamp(width * 0.085, 38, 66));
    this.titleText.setFontSize(`${titleSize}px`).setPosition(cx, cy - (compact ? 112 : 122));
    this.statsText.setPosition(cx, cy - (compact ? 64 : 68));
    this.cuisineLabel.setPosition(cx, cy - 26);

    const rowScale = Math.min(1, (cardW - 36) / 412);
    this.cuisineRow.setPosition(cx, cy + 16).setScale(rowScale);
    this.playBtn.setPosition(cx, cy + (compact ? 98 : 106)).setScale(compact ? 0.9 : 1);

    this.sfxPill.container.setPosition(rightEdge - 46, safe.top + 30);
    this.musicPill.container.setPosition(rightEdge - 112, safe.top + 30);

    this.hintText
      .setFontSize(compact ? '12px' : '15px')
      .setPosition(cx, height - safe.bottom - 20);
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
