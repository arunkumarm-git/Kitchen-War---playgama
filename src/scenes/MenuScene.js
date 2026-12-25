import Phaser from 'phaser';
import { CONFIG } from '../config.js';
import { CUISINES, makeChef } from '../game/chef.js';
import { getPanWorldPose } from '../game/collision.js';
import { createOfflineSession } from '../net/session.js';
import { sendGameReady, storageSet, isTouchDevice, getSafeArea } from '../net/bridge.js';
import { loadSvgDataUrlTexture } from './BootScene.js';

const FONT = 'Trebuchet MS, Segoe UI, system-ui, sans-serif';

export class MenuScene extends Phaser.Scene {
  constructor() {
    super({ key: 'MenuScene' });
    this.demoSession = null;
    this.demoChefs = new Map();
    this.demoIngs = new Map();
    this.demoPowerups = new Map();
    this.demoFires = new Map();
    this.uiGroup = null;
    this.audio = null;
    this.cuisineButtons = [];
    this.playBtn = null;
    this.musicPill = null;
    this.sfxPill = null;
    this.titleText = null;
    this.statsText = null;
    this.hintText = null;
    this.dimRect = null;
    this.cardBg = null;
    this.cuisineLabel = null;
    this.cuisineRow = null;
    this.camFocusAngle = 0;
  }

  create() {
    this.audio = this.registry.get('audio') || null;
    if (this.audio) {
      this.audio.attachScene(this);
      this.audio.music(true);
    }

    this.demoSession = createOfflineSession({
      allBots: true,
      skipCountdown: true,
      seed: Math.floor(Math.random() * 100000),
    });

    this.cameras.main.setBackgroundColor(CONFIG.HUD_BG_COLOR);
    this.buildDemoWorld();
    this.buildMenuOverlay();
    this.applyCameraLayout();
    this.layoutOverlay();

    this.input.once('pointerdown', () => {
      if (this.audio) this.audio.unlock();
    });

    this.scale.on('resize', this.handleResize, this);
    this.events.once('shutdown', () => {
      this.scale.off('resize', this.handleResize, this);
      this.demoChefs.clear();
      this.demoIngs.clear();
      this.demoPowerups.clear();
      this.demoFires.clear();
      this.cuisineButtons = [];
    });

    if (import.meta.env?.DEV) {
      window.__KITCHEN_WAR_MENU__ = {
        startGame: () => this.startGame(),
      };
    }

    // First interactive playable screen: notify Playgama Bridge now.
    sendGameReady();
  }

  buildDemoWorld() {
    const w = CONFIG.ARENA_WIDTH;
    const h = CONFIG.ARENA_HEIGHT;
    const wt = CONFIG.WALL_THICKNESS;

    this.add
      .tileSprite(w * 0.5, h * 0.5, w + 1600, h + 1600, 'floor_tile')
      .setDepth(-10)
      .setTint(0x9b8075);
    this.add.tileSprite(w * 0.5, h * 0.5, w, h, 'floor_arena').setDepth(0);

    this.add.tileSprite(w * 0.5, wt * 0.5, w, wt, 'wall_edge').setTileScale(0.5, 0.5).setDepth(10);
    this.add.tileSprite(w * 0.5, h - wt * 0.5, w, wt, 'wall_edge').setTileScale(0.5, 0.5).setDepth(10);
    this.add.tileSprite(wt * 0.5, h * 0.5, h, wt, 'wall_edge').setTileScale(0.5, 0.5).setAngle(90).setDepth(10);
    this.add.tileSprite(w - wt * 0.5, h * 0.5, h, wt, 'wall_edge').setTileScale(0.5, 0.5).setAngle(90).setDepth(10);

    // Static obstacles in demo arena
    for (const ob of this.demoSession.state.obstacles) {
      const sprite = this.add
        .image(ob.x, ob.y, `obs_${ob.type}`)
        .setDisplaySize(ob.size, ob.size)
        .setAngle(ob.rotated ? 90 : 0)
        .setDepth(ob.slowZone ? 3 : 12);
      if (ob.slowZone) sprite.setAlpha(0.95);
    }

    this.cameras.main.centerOn(w * 0.5, h * 0.5);
  }

  buildMenuOverlay() {
    this.dimRect = this.add.rectangle(0, 0, 100, 100, 0x26141e, 0.42).setScrollFactor(0).setDepth(100);
    this.cardBg = this.add.graphics().setScrollFactor(0).setDepth(101);

    this.titleText = this.add
      .text(0, 0, CONFIG.GAME_TITLE.toUpperCase(), {
        fontFamily: FONT,
        fontSize: '64px',
        fontStyle: 'bold',
        color: '#ff8a34',
        stroke: '#3a2430',
        strokeThickness: 12,
      })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(103);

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
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(103);

    // Cuisine picker row (Auto + 6 cuisines using existing chef_*.svg icons)
    this.cuisineLabel = this.add
      .text(0, 0, 'CHEF STYLE', {
        fontFamily: FONT,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#f3dfc0',
        stroke: '#3a2430',
        strokeThickness: 4,
      })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(103);

    this.cuisineRow = this.add.container(0, 0).setScrollFactor(0).setDepth(103);
    const options = ['auto', ...Object.keys(CUISINES)];
    options.forEach((opt, i) => {
      const btn = this.add.container((i - (options.length - 1) / 2) * 58, 0);
      const bg = this.add.graphics();
      const hit = this.add.circle(0, 0, 24, 0x000000, 0).setInteractive({ useHandCursor: true });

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
        visual = this.add.image(0, 0, `chef_icon_${opt}`).setDisplaySize(38, 38).setRotation(-Math.PI * 0.5);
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

    // Main Play button using ui_button.svg
    this.playBtn = this.add.container(0, 0).setScrollFactor(0).setDepth(104);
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

    // Device-appropriate control hint (NO keyboard hints on mobile per Playgama 1.4.7)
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
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(103);
  }

  createTogglePill(tag, onToggle) {
    const container = this.add.container(0, 0).setScrollFactor(0).setDepth(105);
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

  applyCameraLayout() {
    const { width, height } = this.scale;
    const effectiveW = Math.min(width, height * CONFIG.MAX_DESKTOP_ASPECT);
    const zoom = Phaser.Math.Clamp(
      Math.min(effectiveW / CONFIG.BASE_VIEW_WIDTH, height / CONFIG.BASE_VIEW_HEIGHT),
      0.5,
      1.0
    );
    this.cameras.main.setZoom(zoom);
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
    this.cardBg.fillStyle(0x2a1822, 0.48);
    this.cardBg.lineStyle(4, 0xffe066, 0.25);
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

  handleResize() {
    this.applyCameraLayout();
    this.layoutOverlay();
  }

  async startGame() {
    const preferredCuisine = this.registry.get('preferredCuisine') || null;
    try {
      const localArt = makeChef('player_local', preferredCuisine || undefined);
      await loadSvgDataUrlTexture(this, 'chef_player_local', localArt.url, true);
    } catch (err) {
      console.warn('[MenuScene] Could not rebuild player texture:', err);
    }
    this.scene.start('GameScene', { localId: 'player_local', preferredCuisine });
  }

  syncDemoViews() {
    const state = this.demoSession.state;

    // Ingredients
    const ingIds = new Set();
    for (const ing of state.ingredients) {
      ingIds.add(ing.id);
      let v = this.demoIngs.get(ing.id);
      if (!v) {
        v = this.add
          .image(ing.x, ing.y, `ing_${ing.type}`)
          .setDisplaySize(CONFIG.INGREDIENT_DISPLAY_SIZE, CONFIG.INGREDIENT_DISPLAY_SIZE)
          .setDepth(5);
        this.demoIngs.set(ing.id, v);
      }
      v.setPosition(ing.x, ing.y + Math.sin(state.elapsed * 3.5 + ing.bobOffset) * 3);
    }
    for (const [id, v] of this.demoIngs) {
      if (!ingIds.has(id)) {
        v.destroy();
        this.demoIngs.delete(id);
      }
    }

    // Power-ups
    const puIds = new Set();
    for (const pu of state.powerups) {
      puIds.add(pu.id);
      let v = this.demoPowerups.get(pu.id);
      if (!v) {
        v = this.add
          .image(pu.x, pu.y, `power_${pu.type}`)
          .setDisplaySize(CONFIG.POWERUPS.DISPLAY_SIZE, CONFIG.POWERUPS.DISPLAY_SIZE)
          .setDepth(6);
        this.demoPowerups.set(pu.id, v);
      }
      v.setPosition(pu.x, pu.y + Math.sin(state.elapsed * 4 + pu.bobOffset) * 4);
    }
    for (const [id, v] of this.demoPowerups) {
      if (!puIds.has(id)) {
        v.destroy();
        this.demoPowerups.delete(id);
      }
    }

    // Fire patches
    const fIds = new Set();
    for (const fp of state.firePatches) {
      fIds.add(fp.id);
      let v = this.demoFires.get(fp.id);
      if (!v) {
        v = this.add.graphics().setDepth(4);
        v.fillStyle(0xff5722, 0.55);
        v.fillCircle(0, 0, fp.radius);
        v.fillStyle(0xffc107, 0.5);
        v.fillCircle(0, 0, fp.radius * 0.58);
        this.demoFires.set(fp.id, v);
      }
      v.setPosition(fp.x, fp.y).setAlpha(Math.min(1, fp.life / 0.8));
    }
    for (const [id, v] of this.demoFires) {
      if (!fIds.has(id)) {
        v.destroy();
        this.demoFires.delete(id);
      }
    }

    // Chefs
    const baseChefScale = CONFIG.CHEF_DISPLAY_SIZE / CONFIG.CHEF_SVG_SIZE;
    for (const chef of state.chefs) {
      let v = this.demoChefs.get(chef.id);
      if (!v) {
        const sprite = this.add
          .image(chef.x, chef.y, `chef_${chef.id}`)
          .setDisplaySize(CONFIG.CHEF_DISPLAY_SIZE, CONFIG.CHEF_DISPLAY_SIZE)
          .setDepth(CONFIG.CHEF_DEPTH);
        const pan = this.add
          .image(chef.x, chef.y, 'pan')
          .setOrigin(
            CONFIG.PAN_SVG.PIVOT_X / CONFIG.PAN_SVG.WIDTH,
            CONFIG.PAN_SVG.PIVOT_Y / CONFIG.PAN_SVG.HEIGHT
          )
          .setDepth(CONFIG.PAN_DEPTH);
        v = { sprite, pan };
        this.demoChefs.set(chef.id, v);
      }
      v.sprite.setVisible(chef.alive);
      v.pan.setVisible(chef.alive);
      if (!chef.alive) continue;

      const bob = chef.moving ? Math.sin(chef.walkPhase) * CONFIG.WALK_BOB_AMP : 0;
      v.sprite
        .setPosition(chef.x, chef.y)
        .setRotation(chef.angle)
        .setScale(baseChefScale * (1 + bob), baseChefScale * (1 - bob * 0.6));
      if (chef.hitFlash > 0) {
        v.sprite.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL);
      } else {
        v.sprite.clearTint().setTintMode(Phaser.TintModes.MULTIPLY);
      }

      const pose = getPanWorldPose(chef);
      v.pan.setPosition(pose.pivotX, pose.pivotY).setRotation(pose.panAngle).setScale(pose.scale);
    }
  }

  update(_time, delta) {
    const dt = Math.min(delta / 1000, CONFIG.MAX_FRAME_DT);
    const evs = this.demoSession.step(dt);
    if (evs.some((e) => e.type === 'round_over')) {
      this.demoSession.startNewRound();
    }
    this.syncDemoViews();

    // Gentle drift camera over the live kitchen arena
    this.camFocusAngle += dt * 0.14;
    const cx = CONFIG.ARENA_WIDTH * 0.5 + Math.cos(this.camFocusAngle) * 280;
    const cy = CONFIG.ARENA_HEIGHT * 0.5 + Math.sin(this.camFocusAngle * 0.8) * 190;
    this.cameras.main.centerOn(cx, cy);
  }
}
