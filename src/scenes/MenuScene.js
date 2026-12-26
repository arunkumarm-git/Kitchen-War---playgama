import Phaser from 'phaser';
import { CONFIG } from '../config.js';
import { getPanWorldPose } from '../game/collision.js';
import { createOfflineSession } from '../net/session.js';
import { sendGameReady } from '../net/bridge.js';

/**
 * Background live 8-bot arena behind MenuUIScene.
 * Separating MenuUIScene keeps UI hit-testing at zoom=1, scroll=(0,0) so
 * camera zoom/scroll in the background never offsets interactive button bounds.
 */
export class MenuScene extends Phaser.Scene {
  constructor() {
    super({ key: 'MenuScene' });
    this.demoSession = null;
    this.demoChefs = new Map();
    this.demoIngs = new Map();
    this.demoPowerups = new Map();
    this.demoFires = new Map();
    this.camFocusAngle = 0;
    this.launchErrorKey = null;
  }

  init(data) {
    this.launchErrorKey = data?.launchErrorKey || null;
  }

  create() {
    this.demoSession = createOfflineSession({
      allBots: true,
      skipCountdown: true,
      seed: Math.floor(Math.random() * 100000),
    });

    this.cameras.main.setBackgroundColor(CONFIG.HUD_BG_COLOR);
    this.buildDemoWorld();
    this.applyCameraLayout();
    this.syncDemoViews();

    // Launch crisp zoom=1 UI overlay scene on top of live arena
    this.scene.launch('MenuUIScene', { launchErrorKey: this.launchErrorKey });
    this.launchErrorKey = null;

    this.scale.on('resize', this.applyCameraLayout, this);
    this.events.once('shutdown', () => {
      this.scale.off('resize', this.applyCameraLayout, this);
      this.scene.stop('MenuUIScene');
      this.demoChefs.clear();
      this.demoIngs.clear();
      this.demoPowerups.clear();
      this.demoFires.clear();
    });

    if (import.meta.env?.DEV) {
      window.__KITCHEN_WAR_MENU__ = {
        startGame: () => {
          const ui = this.scene.get('MenuUIScene');
          if (ui && typeof ui.startGame === 'function') ui.startGame();
        },
      };
    }

    // First interactive playable screen: notify Playgama Bridge now.
    sendGameReady();
  }

  buildDemoWorld() {
    const w = CONFIG.ARENA_WIDTH;
    const h = CONFIG.ARENA_HEIGHT;
    const wt = CONFIG.WALL_THICKNESS;

    // Outer border rendered as 4 margin strips so covered arena pixels are never shaded twice.
    const m = 800;
    this.add.tileSprite(w * 0.5, -m * 0.5, w + m * 2, m, 'floor_tile').setDepth(-10).setTint(0x9b8075);
    this.add.tileSprite(w * 0.5, h + m * 0.5, w + m * 2, m, 'floor_tile').setDepth(-10).setTint(0x9b8075);
    this.add.tileSprite(-m * 0.5, h * 0.5, m, h, 'floor_tile').setDepth(-10).setTint(0x9b8075);
    this.add.tileSprite(w + m * 0.5, h * 0.5, m, h, 'floor_tile').setDepth(-10).setTint(0x9b8075);
    this.add.tileSprite(w * 0.5, h * 0.5, w, h, 'floor_arena').setDepth(0);

    this.add.tileSprite(w * 0.5, wt * 0.5, w, wt, 'wall_edge').setTileScale(0.5, 0.5).setDepth(10);
    this.add.tileSprite(w * 0.5, h - wt * 0.5, w, wt, 'wall_edge').setTileScale(0.5, 0.5).setDepth(10);
    this.add.tileSprite(wt * 0.5, h * 0.5, h, wt, 'wall_edge').setTileScale(0.5, 0.5).setAngle(90).setDepth(10);
    this.add.tileSprite(w - wt * 0.5, h * 0.5, h, wt, 'wall_edge').setTileScale(0.5, 0.5).setAngle(90).setDepth(10);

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

  applyCameraLayout() {
    const { width, height } = this.scale;
    const effectiveW = Math.min(width, height * CONFIG.MAX_DESKTOP_ASPECT);
    const zoom = Phaser.Math.Clamp(
      Math.min(effectiveW / CONFIG.BASE_VIEW_WIDTH, height / CONFIG.BASE_VIEW_HEIGHT),
      0.55,
      1.0
    );
    this.cameras.main.setZoom(zoom);
  }

  syncDemoViews() {
    const state = this.demoSession.state;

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

    // Smoothly track the live leader so battling chefs stay visible behind the menu
    const ranking = this.demoSession.getLeaderboard();
    const focus = ranking.find((c) => c.alive);
    if (focus) {
      const cam = this.cameras.main;
      const targetX = focus.x - cam.width * 0.5;
      const targetY = focus.y - cam.height * 0.5;
      cam.scrollX += (targetX - cam.scrollX) * 0.04;
      cam.scrollY += (targetY - cam.scrollY) * 0.04;
    } else {
      this.camFocusAngle += dt * 0.14;
      const cx = CONFIG.ARENA_WIDTH * 0.5 + Math.cos(this.camFocusAngle) * 200;
      const cy = CONFIG.ARENA_HEIGHT * 0.5 + Math.sin(this.camFocusAngle * 0.8) * 140;
      this.cameras.main.centerOn(cx, cy);
    }
  }
}
