import Phaser from 'phaser';
import { CONFIG } from '../config.js';
import { INGREDIENT_TYPES, POWERUP_TYPES, OBSTACLE_TYPES } from '../game/constants.js';
import { makeChef, CUISINES } from '../game/chef.js';
import {
  getLaunchRoomId,
  getLocalPlayerDisplayName,
  isMultiplayerSupported,
  setLoadingProgress,
} from '../net/bridge.js';
import { joinMatchOnline, formatMultiplayerError } from '../net/onlineSession.js';

export function loadSvgDataUrlTexture(scene, key, dataUrl, replace = false) {
  return new Promise((resolve, reject) => {
    if (!replace && scene.textures.exists(key)) {
      resolve();
      return;
    }
    const img = new Image();
    img.onload = () => {
      // Remove/replace synchronously in the same tick as addImage so no live
      // sprite ever renders with frame.source === null in Phaser 4 WebGL.
      if (scene.textures.exists(key)) {
        if (!replace) {
          resolve();
          return;
        }
        scene.textures.remove(key);
      }
      scene.textures.addImage(key, img);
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
      .text(cx, cy - 44, CONFIG.GAME_TITLE, {
        fontFamily: 'Trebuchet MS, Segoe UI, system-ui, sans-serif',
        fontSize: '42px',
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

    // World & combat
    this.load.svg('floor_arena', './assets/floor_arena.svg', {
      width: CONFIG.FLOOR_TILE_SIZE,
      height: CONFIG.FLOOR_TILE_SIZE,
    });
    this.load.svg('floor_tile', './assets/floor_tile.svg', { width: 256, height: 256 });
    this.load.svg('wall_edge', './assets/wall_edge.svg', {
      width: CONFIG.WALL_TILE_WIDTH,
      height: CONFIG.WALL_TILE_HEIGHT,
    });
    this.load.svg('pan', './assets/pan.svg', {
      width: CONFIG.PAN_SVG.WIDTH,
      height: CONFIG.PAN_SVG.HEIGHT,
    });

    // FX & decals
    this.load.svg('fx_hit', './assets/fx_hit.svg', { width: 256, height: 256 });
    this.load.svg('splat_tomato', './assets/splat_tomato.svg', { width: 256, height: 256 });
    this.load.svg('splat_sauce', './assets/splat_sauce.svg', { width: 256, height: 256 });

    // UI
    this.load.svg('ui_crown', './assets/ui_crown.svg', { width: 256, height: 256 });
    this.load.svg('ui_button', './assets/ui_button.svg', { width: 400, height: 144 });
    this.load.svg('ui_bar_back', './assets/ui_bar_back.svg', { width: 320, height: 48 });
    this.load.svg('ui_bar_fill', './assets/ui_bar_fill.svg', { width: 296, height: 24 });
    this.load.svg('ui_joystick_base', './assets/ui_joystick_base.svg', { width: 256, height: 256 });
    this.load.svg('ui_joystick_knob', './assets/ui_joystick_knob.svg', { width: 128, height: 128 });

    // Static cuisine icons for MenuScene picker
    for (const cuisine of Object.keys(CUISINES)) {
      this.load.svg(`chef_icon_${cuisine}`, `./assets/chef_${cuisine}.svg`, {
        width: 128,
        height: 128,
      });
    }

    // Ingredients
    for (const type of INGREDIENT_TYPES) {
      this.load.svg(`ing_${type}`, `./assets/ingredient_${type}.svg`, {
        width: 128,
        height: 128,
      });
    }

    // Power-ups
    for (const type of POWERUP_TYPES) {
      this.load.svg(`power_${type}`, `./assets/power_${type}.svg`, {
        width: 128,
        height: 128,
      });
    }

    // Obstacles
    for (const type of Object.values(OBSTACLE_TYPES)) {
      this.load.svg(`obs_${type}`, `./assets/obstacle_${type}.svg`, {
        width: 256,
        height: 256,
      });
    }

    // All 22 audio keys as [ogg, mp3] per AUDIO.md
    for (const key of CONFIG.AUDIO.KEYS) {
      this.load.audio(key, [
        `./assets/audio/${key}.ogg`,
        `./assets/audio/${key}.mp3`,
      ]);
    }
  }

  async create() {
    const preferredCuisine = this.registry.get('preferredCuisine') || null;
    const jobs = [];

    // Pre-cache immutable local chef textures for auto + every cuisine so menu
    // preview switching and match launch never remove an active WebGL texture.
    const localArt = makeChef('player_local', preferredCuisine || undefined);
    jobs.push(loadSvgDataUrlTexture(this, 'chef_player_local', localArt.url));
    jobs.push(loadSvgDataUrlTexture(this, 'chef_player_local_auto', makeChef('player_local').url));
    for (const cuisine of Object.keys(CUISINES)) {
      jobs.push(
        loadSvgDataUrlTexture(this, `chef_player_local_${cuisine}`, makeChef('player_local', cuisine).url)
      );
    }

    // Match bots + MenuScene live demo bots
    for (let i = 1; i <= CONFIG.MAX_CHEFS; i++) {
      const botId = `bot_${i}`;
      jobs.push(loadSvgDataUrlTexture(this, `chef_${botId}`, makeChef(botId).url));
      const demoId = `demo_${i}`;
      jobs.push(loadSvgDataUrlTexture(this, `chef_${demoId}`, makeChef(demoId).url));
    }

    try {
      await Promise.all(jobs);
    } catch (err) {
      console.error('[BootScene] Failed to rasterize chef SVG texture:', err);
    }

    setLoadingProgress(100);

    // Honor invite deep link (`launchRoomId` / `?multiplayer_room=...`) directly without menu
    const launchRoomId = getLaunchRoomId();
    if (launchRoomId && isMultiplayerSupported()) {
      const profileService = this.registry.get('profileService') || null;
      try {
        const onlineSession = await joinMatchOnline({
          mode: 'join',
          roomCode: launchRoomId,
          localName: getLocalPlayerDisplayName(),
          preferredCuisine,
          botSkillFactor: profileService ? profileService.getBotSkillFactor() : 1.0,
        });
        this.scene.start('GameScene', {
          localId: onlineSession.localId,
          preferredCuisine,
          onlineSession,
        });
        return;
      } catch (err) {
        const mapped = formatMultiplayerError(err);
        console.warn('[BootScene] Failed to join launchRoomId, opening menu:', mapped.code);
        this.scene.start('MenuScene', { launchErrorKey: mapped.messageKey });
        return;
      }
    }

    // Do NOT send game_ready here: MenuScene fires it on its first interactive frame.
    this.scene.start('MenuScene');
  }
}
