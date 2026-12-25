import Phaser from 'phaser';
import { CONFIG } from '../config.js';
import { INGREDIENT_TYPES } from '../game/constants.js';
import { makeChef } from '../game/chef.js';
import { setLoadingProgress } from '../net/bridge.js';

function loadSvgDataUrlTexture(scene, key, dataUrl) {
  return new Promise((resolve, reject) => {
    if (scene.textures.exists(key)) {
      resolve();
      return;
    }
    const img = new Image();
    img.onload = () => {
      if (!scene.textures.exists(key)) {
        scene.textures.addImage(key, img);
      }
      resolve();
    };
    img.onerror = (err) => reject(err);
    img.src = dataUrl;
  });
}

export class BootScene extends Phaser.Scene {
  constructor() {
    super({ key: 'BootScene' });
  }

  preload() {
    const { width, height } = this.scale;
    const barW = Math.min(360, width * 0.65);
    const barH = 20;
    const cx = width * 0.5;
    const cy = height * 0.5;

    this.add
      .text(cx, cy - 42, CONFIG.GAME_TITLE, {
        fontFamily: 'Trebuchet MS, Segoe UI, system-ui, sans-serif',
        fontSize: '40px',
        fontStyle: 'bold',
        color: '#ffe066',
        stroke: '#3a2430',
        strokeThickness: 8,
      })
      .setOrigin(0.5);

    const bg = this.add.graphics();
    bg.fillStyle(0x2a1822, 1);
    bg.fillRoundedRect(cx - barW / 2, cy, barW, barH, 10);
    const fill = this.add.graphics();

    this.load.on('progress', (val) => {
      fill.clear();
      fill.fillStyle(0xff8a34, 1);
      fill.fillRoundedRect(cx - barW / 2 + 3, cy + 3, Math.max(8, (barW - 6) * val), barH - 6, 7);
      setLoadingProgress(val * 85);
    });

    // Core M1 assets
    this.load.svg('floor_arena', './assets/floor_arena.svg', {
      width: CONFIG.FLOOR_TILE_SIZE,
      height: CONFIG.FLOOR_TILE_SIZE,
    });
    this.load.svg('wall_edge', './assets/wall_edge.svg', {
      width: CONFIG.WALL_TILE_WIDTH,
      height: CONFIG.WALL_TILE_HEIGHT,
    });
    this.load.svg('pan', './assets/pan.svg', {
      width: CONFIG.PAN_SVG.WIDTH,
      height: CONFIG.PAN_SVG.HEIGHT,
    });
    this.load.svg('fx_hit', './assets/fx_hit.svg', {
      width: 256,
      height: 256,
    });
    this.load.svg('ui_crown', './assets/ui_crown.svg', {
      width: 256,
      height: 256,
    });
    this.load.svg('ui_button', './assets/ui_button.svg', {
      width: 400,
      height: 144,
    });
    this.load.svg('ui_bar_back', './assets/ui_bar_back.svg', {
      width: 320,
      height: 48,
    });
    this.load.svg('ui_bar_fill', './assets/ui_bar_fill.svg', {
      width: 296,
      height: 24,
    });

    for (const type of INGREDIENT_TYPES) {
      this.load.svg(`ing_${type}`, `./assets/ingredient_${type}.svg`, {
        width: 128,
        height: 128,
      });
    }

    // Load all 22 audio keys as [ogg, mp3] per AUDIO.md
    for (const key of CONFIG.AUDIO.KEYS) {
      this.load.audio(key, [
        `./assets/audio/${key}.ogg`,
        `./assets/audio/${key}.mp3`,
      ]);
    }
  }

  async create() {
    // Deterministic roster IDs for M1 offline match
    const rosterIds = ['player_local'];
    for (let i = 0; i < CONFIG.MAX_CHEFS - 1; i++) {
      rosterIds.push(`bot_${i + 1}`);
    }

    try {
      await Promise.all(
        rosterIds.map((id) => {
          const chefArt = makeChef(id);
          return loadSvgDataUrlTexture(this, `chef_${id}`, chefArt.url);
        })
      );
    } catch (err) {
      console.error('[BootScene] Failed to rasterize chef SVG texture:', err);
    }

    setLoadingProgress(100);
    this.scene.start('GameScene', { localId: 'player_local' });
  }
}
