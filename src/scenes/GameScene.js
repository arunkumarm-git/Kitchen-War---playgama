import Phaser from 'phaser';
import { CONFIG } from '../config.js';
import { MATCH_PHASE, OBSTACLE_TYPES, SIM_EVENT } from '../game/constants.js';
import { distSq, getPanReach, getPanWorldPose } from '../game/collision.js';
import { getCosmeticById } from '../game/cosmetics.js';
import { createOfflineSession } from '../net/session.js';
import { isTouchDevice, sendGameReady, vibrate } from '../net/bridge.js';
import { makeChef } from '../game/chef.js';
import { loadSvgDataUrlTexture } from './BootScene.js';
import { t } from '../i18n.js';

const POWERUP_COLORS = {
  speed: 0x29b6f6,
  shield: 0x66bb6a,
  magnet: 0xab47bc,
  giant_pan: 0xffa726,
  fire: 0xef5350,
  freeze: 0x5c6bc0,
  health: 0xec407a,
};

export class GameScene extends Phaser.Scene {
  constructor() {
    super({ key: 'GameScene' });
    this.session = null;
    this.localId = 'player_local';
    this.preferredCuisine = null;
    this.pausedByPlatform = false;
    this.pauseFlags = { platform: false, hidden: false };
    this.audio = null;
    this.audioUnlockedOnce = false;
    this.hitstopTimer = 0;

    this.chefViews = new Map();
    this.ingredientViews = new Map();
    this.powerupViews = new Map();
    this.fireViews = new Map();
    this.stoveGlows = [];
    this.potBubbles = [];
    this.splats = [];

    this.keys = null;
    this.mouseWorld = new Phaser.Math.Vector2(CONFIG.ARENA_WIDTH * 0.5, CONFIG.ARENA_HEIGHT * 0.5);
    this.pointerActive = false;
    this.pointerDown = false;
    this.pendingSwingClick = false;
    this.pendingDashClick = false;
    this.touchEnabled = false;
    this.touchInput = { active: false, mx: 0, my: 0, swing: false, swingPending: false, dashPending: false };

    this.crownSprite = null;
    this.rushOverlay = null;
    this.hasMovedOnce = false;
    this.hasSwungOnce = false;
    this.speedEchoTimer = 0;
    this.pendingOnlineSession = null;
    this.startWithShield = false;
    this.pendingChefTextures = new Set();
    this.telemetry = null;
    this.debugText = null;
    this.debugVisible = false;
  }

  init(data) {
    this.localId = data?.localId || 'player_local';
    this.preferredCuisine = data?.preferredCuisine ?? this.registry.get('preferredCuisine') ?? null;
    this.pendingOnlineSession = data?.onlineSession || null;
    this.startWithShield = !!data?.startWithShield;
  }

  create() {
    this.profileService = this.registry.get('profileService') || null;
    this.telemetry = this.registry.get('telemetry') || null;
    this.touchEnabled = isTouchDevice();
    this.touchInput = { active: this.touchEnabled, mx: 0, my: 0, swing: false, swingPending: false, dashPending: false };
    const profile = this.profileService?.profile || null;
    this.localCosmetics = {
      pan: getCosmeticById('pan', profile?.equipped?.pan || 'iron'),
      ring: getCosmeticById('ring', profile?.equipped?.ring || 'sunbeam'),
      splat: getCosmeticById('splat', profile?.equipped?.splat || 'classic'),
    };
    this.localLevel = this.profileService ? this.profileService.getLevelInfo().level : 1;
    const candidateTex = this.preferredCuisine
      ? `chef_player_local_${this.preferredCuisine}`
      : 'chef_player_local_auto';
    this.localTexKey = this.textures.exists(candidateTex) ? candidateTex : 'chef_player_local';

    if (this.pendingOnlineSession) {
      this.session = this.pendingOnlineSession;
      this.pendingOnlineSession = null;
      this.localId = this.session.localId;
      this.session.setStatusHandler?.((status) => {
        if (status === 'offline_fallback') {
          this.events.emit('hud:banner', { text: t('online_lost'), color: '#ffb02e' });
          this.syncPauseState();
        } else if (status === 'host_migrated') {
          this.events.emit('hud:banner', { text: 'Host migrated — game on!', color: '#80deea' });
        } else if (status === 'reconnecting') {
          this.events.emit('hud:banner', { text: t('online_reconnecting'), color: '#ffb02e' });
        } else if (status === 'connected') {
          this.events.emit('hud:banner', { text: t('online_reconnected'), color: '#86efac' });
        }
      });
      // Launched directly via launchRoomId (bypassing MenuScene): fire game_ready now.
      sendGameReady();
    } else {
      this.session = createOfflineSession({
        localId: this.localId,
        localName: 'You',
        preferredCuisine: this.preferredCuisine,
        botSkillFactor: this.profileService ? this.profileService.getBotSkillFactor() : 1.0,
      });
    }

    if (this.startWithShield) {
      const me = this.session.getChefById(this.localId);
      if (me) me.hasShield = true;
      this.startWithShield = false;
    }

    this.telemetry?.trackMatchStart(this.session.mode);
    this.cameras.main.setBackgroundColor(CONFIG.HUD_BG_COLOR);

    this.audio = this.registry.get('audio') || null;
    if (this.audio) {
      this.audio.attachScene(this);
      this.audio.music(true);
    }

    this.hitstopTimer = 0;
    this.hasMovedOnce = false;
    this.hasSwungOnce = false;
    this.chefViews.clear();
    this.ingredientViews.clear();
    this.powerupViews.clear();
    this.fireViews.clear();
    this.stoveGlows = [];
    this.potBubbles = [];
    this.splats = [];

    this.buildArenaWorld();
    this.buildObstacles();
    this.buildInputs();

    this.crownSprite = this.add
      .image(0, 0, 'ui_crown')
      .setDisplaySize(32, 32)
      .setDepth(CONFIG.CHEF_DEPTH + 14)
      .setVisible(false);

    // Subtle warm overlay edge pulse during Final 60s Rush
    this.rushOverlay = this.add
      .graphics()
      .setScrollFactor(0)
      .setDepth(50)
      .setAlpha(0);

    this.syncViews(true);
    this.applyCameraLayout();

    const localChef = this.session.getChefById(this.localId);
    if (localChef) {
      this.cameras.main.centerOn(localChef.x, localChef.y);
      this.mouseWorld.set(localChef.x + 120, localChef.y);
      if (this.audio) this.audio.setListener(localChef.x, localChef.y);
    }

    // Play opening countdown beat 3 immediately
    if (this.session.state.phase === MATCH_PHASE.COUNTDOWN && this.audio) {
      this.audio.play('countdown');
    }

    this.pendingChefTextures.clear();

    // Dev-only F3 network/session diagnostic overlay (never binds Esc)
    this.debugVisible = false;
    if (import.meta.env?.DEV) {
      this.debugText = this.add
        .text(14, 14, '', {
          fontFamily: 'monospace',
          fontSize: '12px',
          color: '#ffe066',
          backgroundColor: '#1a0f14cc',
          padding: { x: 8, y: 6 },
        })
        .setScrollFactor(0)
        .setDepth(500)
        .setVisible(false);
      this.input.keyboard.on('keydown-F3', (ev) => {
        ev.preventDefault?.();
        this.debugVisible = !this.debugVisible;
        if (this.debugText) this.debugText.setVisible(this.debugVisible);
      });
    }

    // Launch dedicated crisp HUD overlay scene
    this.scene.launch('UIScene', { localId: this.localId });

    this.scale.on('resize', this.handleResize, this);
    this.events.once('shutdown', () => {
      this.scale.off('resize', this.handleResize, this);
      this.scene.stop('UIScene');
      this.session?.destroy?.();
      this.session = null;
      this.pendingChefTextures.clear();
    });

    if (import.meta.env?.DEV) {
      window.__KITCHEN_WAR__ = {
        getState: () => this.session.state,
        getLocalChef: () => this.session.getChefById(this.localId),
        getLeaderboard: () => this.session.getLeaderboard(),
        forceTimeRemaining: (t) => {
          this.session.state.timeRemaining = t;
        },
        spawnPowerupAt: (type, x, y) => this.session.spawnPowerupAt(type, x, y),
        triggerStoveFlare: () => {
          this.session.state.stoveFlareState = 'idle';
          this.session.state.stoveFlareTimer = 0.01;
        },
        returnToMenu: () => this.returnToMenu(),
      };
    }
  }

  syncPauseState() {
    this.pausedByPlatform =
      this.pauseFlags.platform || (this.pauseFlags.hidden && this.session?.mode !== 'online');
  }

  setPlatformPaused(isPaused, source = 'platform') {
    this.pauseFlags[source] = !!isPaused;
    this.syncPauseState();
  }

  setTouchMove(mx, my) {
    this.touchInput.active = true;
    this.touchInput.mx = mx;
    this.touchInput.my = my;
  }

  setTouchSwing(down) {
    if (down && !this.touchInput.swing) {
      this.touchInput.swingPending = true;
    }
    this.touchInput.swing = !!down;
  }

  setTouchDash() {
    this.touchInput.dashPending = true;
  }

  resetTouchInput() {
    this.touchInput.mx = 0;
    this.touchInput.my = 0;
    this.touchInput.swing = false;
    this.touchInput.swingPending = false;
    this.touchInput.dashPending = false;
  }

  buildArenaWorld() {
    const w = CONFIG.ARENA_WIDTH;
    const h = CONFIG.ARENA_HEIGHT;
    const wt = CONFIG.WALL_THICKNESS;

    // Outer seamless tile border (no bare black bars on ultrawide >2:1 or 1:1)
    this.add
      .tileSprite(w * 0.5, h * 0.5, w + 1600, h + 1600, 'floor_tile')
      .setDepth(-10)
      .setTint(0x9b8075);

    this.add.tileSprite(w * 0.5, h * 0.5, w, h, 'floor_arena').setDepth(0);

    // Brick walls scaled 0.5 to fit both staggered brick rows in 64px border
    this.add.tileSprite(w * 0.5, wt * 0.5, w, wt, 'wall_edge').setTileScale(0.5, 0.5).setDepth(10);
    this.add.tileSprite(w * 0.5, h - wt * 0.5, w, wt, 'wall_edge').setTileScale(0.5, 0.5).setDepth(10);
    this.add
      .tileSprite(wt * 0.5, h * 0.5, h, wt, 'wall_edge')
      .setTileScale(0.5, 0.5)
      .setAngle(90)
      .setDepth(10);
    this.add
      .tileSprite(w - wt * 0.5, h * 0.5, h, wt, 'wall_edge')
      .setTileScale(0.5, 0.5)
      .setAngle(90)
      .setDepth(10);

    const border = this.add.graphics().setDepth(11);
    border.lineStyle(5, 0x3a2430, 1);
    border.strokeRect(wt, wt, w - wt * 2, h - wt * 2);

    const center = this.add.graphics().setDepth(1);
    center.lineStyle(6, 0xd9bb91, 0.55);
    center.strokeCircle(w * 0.5, h * 0.5, 220);
    center.strokeCircle(w * 0.5, h * 0.5, 520);
    center.lineStyle(3, 0xd9bb91, 0.3);
    center.strokeCircle(w * 0.5, h * 0.5, 8);
  }

  buildObstacles() {
    for (const ob of this.session.state.obstacles) {
      if (ob.solid) {
        const shadow = this.add.graphics().setDepth(ob.slowZone ? 2 : 9);
        shadow.fillStyle(0x24141d, 0.18);
        shadow.fillRoundedRect(
          ob.x - ob.hw - 4,
          ob.y - ob.hh + 6,
          ob.hw * 2 + 8,
          ob.hh * 2 + 6,
          16
        );
      }

      const sprite = this.add
        .image(ob.x, ob.y, `obs_${ob.type}`)
        .setDisplaySize(ob.size, ob.size)
        .setAngle(ob.rotated ? 90 : 0)
        .setDepth(ob.type === OBSTACLE_TYPES.POT ? 3 : 12);

      if (ob.type === OBSTACLE_TYPES.STOVE) {
        const glow = this.add.graphics().setDepth(13);
        const flareAura = this.add.graphics().setDepth(4);
        this.stoveGlows.push({
          glow,
          flareAura,
          x: ob.x,
          y: ob.y,
          hw: ob.hw,
          hh: ob.hh,
          phase: Math.random() * Math.PI * 2,
        });
      } else if (ob.type === OBSTACLE_TYPES.POT) {
        sprite.setAlpha(0.96);
        const bubble = this.add.graphics().setDepth(4);
        this.potBubbles.push({
          bubble,
          x: ob.x,
          y: ob.y,
          radius: ob.radius * 0.65,
          phase: Math.random() * Math.PI * 2,
        });
      }
    }
  }

  buildInputs() {
    this.keys = this.input.keyboard.addKeys({
      up: Phaser.Input.Keyboard.KeyCodes.W,
      down: Phaser.Input.Keyboard.KeyCodes.S,
      left: Phaser.Input.Keyboard.KeyCodes.A,
      right: Phaser.Input.Keyboard.KeyCodes.D,
      arrowUp: Phaser.Input.Keyboard.KeyCodes.UP,
      arrowDown: Phaser.Input.Keyboard.KeyCodes.DOWN,
      arrowLeft: Phaser.Input.Keyboard.KeyCodes.LEFT,
      arrowRight: Phaser.Input.Keyboard.KeyCodes.RIGHT,
      swing: Phaser.Input.Keyboard.KeyCodes.SPACE,
      dash: Phaser.Input.Keyboard.KeyCodes.SHIFT,
    });

    this.input.on('pointermove', (pointer) => {
      if (this.touchEnabled || this.touchInput.active) return;
      this.pointerActive = true;
      this.cameras.main.getWorldPoint(pointer.x, pointer.y, this.mouseWorld);
    });

    this.input.on('pointerdown', (pointer) => {
      if (this.audio && !this.audioUnlockedOnce) {
        this.audioUnlockedOnce = true;
        this.audio.unlock();
      }
      if (this.touchEnabled || this.touchInput.active) return;
      if (pointer.rightButtonDown()) {
        this.pendingDashClick = true;
      } else if (pointer.leftButtonDown()) {
        this.pointerActive = true;
        this.pointerDown = true;
        this.pendingSwingClick = true;
        this.cameras.main.getWorldPoint(pointer.x, pointer.y, this.mouseWorld);
      }
    });

    this.input.keyboard.on('keydown', () => {
      if (this.audio && !this.audioUnlockedOnce) {
        this.audioUnlockedOnce = true;
        this.audio.unlock();
      }
    });

    this.input.on('pointerup', () => {
      this.pointerDown = false;
    });
  }

  applyCameraLayout() {
    const { width, height } = this.scale;
    const effectiveW = Math.min(width, height * CONFIG.MAX_DESKTOP_ASPECT);
    const isPortrait = height > width;
    const zoom = isPortrait
      ? Phaser.Math.Clamp(
          Math.min(effectiveW / 920, height / 1380),
          CONFIG.CAMERA_ZOOM_MIN_PORTRAIT,
          CONFIG.CAMERA_ZOOM_MAX
        )
      : Phaser.Math.Clamp(
          Math.min(effectiveW / CONFIG.BASE_VIEW_WIDTH, height / CONFIG.BASE_VIEW_HEIGHT),
          CONFIG.CAMERA_ZOOM_MIN,
          CONFIG.CAMERA_ZOOM_MAX
        );
    this.cameras.main.setZoom(zoom);

    if (this.rushOverlay) {
      this.rushOverlay.clear();
      this.rushOverlay.lineStyle(18, 0xff7043, 0.42);
      this.rushOverlay.strokeRect(0, 0, width, height);
    }
  }

  handleResize() {
    this.applyCameraLayout();
  }

  findTouchAutoAimAngle(localChef) {
    const maxDist = getPanReach(localChef) + CONFIG.TOUCH_AUTOAIM_EXTRA_RANGE;
    let best = null;
    let bestDSq = maxDist * maxDist;
    for (const c of this.session.state.chefs) {
      if (!c.alive || c.id === localChef.id) continue;
      const d = distSq(localChef.x, localChef.y, c.x, c.y);
      if (d < bestDSq) {
        bestDSq = d;
        best = c;
      }
    }
    if (best) {
      return Math.atan2(best.y - localChef.y, best.x - localChef.x);
    }
    if (Math.hypot(this.touchInput.mx, this.touchInput.my) > 0.1) {
      return Math.atan2(this.touchInput.my, this.touchInput.mx);
    }
    return localChef.angle;
  }

  readLocalInput() {
    const localChef = this.session.getChefById(this.localId);
    if (!localChef || !localChef.alive || this.session.state.phase === MATCH_PHASE.ROUND_OVER) {
      this.pendingSwingClick = false;
      this.pendingDashClick = false;
      this.touchInput.swingPending = false;
      this.touchInput.dashPending = false;
      return { mx: 0, my: 0, angle: localChef ? localChef.angle : 0, swing: false, dash: false };
    }

    // Touch input path (with auto-aim at nearest chef)
    if (this.touchInput.active) {
      const mx = this.touchInput.mx;
      const my = this.touchInput.my;
      const angle = this.findTouchAutoAimAngle(localChef);
      const swing = this.touchInput.swingPending || this.touchInput.swing;
      const dash = this.touchInput.dashPending;
      this.touchInput.swingPending = false;
      this.touchInput.dashPending = false;
      if (Math.hypot(mx, my) > 0.15) this.hasMovedOnce = true;
      if (swing) this.hasSwungOnce = true;
      return { mx, my, angle, swing, dash };
    }

    const pointer = this.input.activePointer;
    if (this.pointerActive && pointer) {
      this.cameras.main.getWorldPoint(pointer.x, pointer.y, this.mouseWorld);
    }

    let kx = 0;
    let ky = 0;
    if (this.keys.left.isDown || this.keys.arrowLeft.isDown) kx -= 1;
    if (this.keys.right.isDown || this.keys.arrowRight.isDown) kx += 1;
    if (this.keys.up.isDown || this.keys.arrowUp.isDown) ky -= 1;
    if (this.keys.down.isDown || this.keys.arrowDown.isDown) ky += 1;

    let mx = 0;
    let my = 0;
    let angle = localChef.angle;

    if (kx !== 0 || ky !== 0) {
      const kLen = Math.hypot(kx, ky);
      mx = kx / kLen;
      my = ky / kLen;
      angle = this.pointerActive
        ? Math.atan2(this.mouseWorld.y - localChef.y, this.mouseWorld.x - localChef.x)
        : Math.atan2(my, mx);
    } else if (this.pointerActive) {
      const dx = this.mouseWorld.x - localChef.x;
      const dy = this.mouseWorld.y - localChef.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 4) angle = Math.atan2(dy, dx);
      if (dist > CONFIG.MOUSE_DEADZONE) {
        const speedFactor = Phaser.Math.Clamp(
          (dist - CONFIG.MOUSE_DEADZONE) / (CONFIG.MOUSE_FULL_SPEED_DIST - CONFIG.MOUSE_DEADZONE),
          0,
          1
        );
        mx = (dx / dist) * speedFactor;
        my = (dy / dist) * speedFactor;
      }
    }

    const swing =
      this.pendingSwingClick ||
      this.pointerDown ||
      Phaser.Input.Keyboard.JustDown(this.keys.swing) ||
      this.keys.swing.isDown;
    this.pendingSwingClick = false;

    const dash = this.pendingDashClick || Phaser.Input.Keyboard.JustDown(this.keys.dash);
    this.pendingDashClick = false;

    if (Math.hypot(mx, my) > 0.15) this.hasMovedOnce = true;
    if (swing) this.hasSwungOnce = true;

    return { mx, my, angle, swing, dash };
  }

  restartRound(startWithShield = false) {
    if (this.session.mode === 'online' && !this.session.isHost) {
      this.events.emit('hud:banner', { text: 'Waiting for host...', color: '#80deea' });
      return;
    }
    this.hitstopTimer = 0;
    this.session.startNewRound();
    if (startWithShield) {
      const me = this.session.getChefById(this.localId);
      if (me) me.hasShield = true;
    }
    for (const s of this.splats) s.sprite.destroy();
    this.splats = [];
    this.telemetry?.trackMatchStart(this.session.mode);
    this.syncViews(true);
    this.events.emit('hud:reset');
    if (this.session.state.phase === MATCH_PHASE.COUNTDOWN) {
      this.events.emit('hud:countdown', this.session.state.countdownBeat);
      if (this.audio) this.audio.play('countdown');
    } else if (this.audio) {
      this.audio.play('start');
    }
  }

  returnToMenu() {
    this.scene.stop('UIScene');
    this.scene.start('MenuScene');
  }

  createChefView(chef) {
    const isLocal = chef.id === this.localId;

    const ring = this.add.graphics().setDepth(CONFIG.CHEF_DEPTH - 3);
    if (isLocal) {
      ring.lineStyle(5, this.localCosmetics?.ring?.color || CONFIG.RING_COLOR, 0.95);
      ring.strokeCircle(0, 0, CONFIG.CHEF_RADIUS + 14);
    } else {
      ring.setVisible(false);
    }

    const aura = this.add.graphics().setDepth(CONFIG.CHEF_DEPTH - 2);
    const shieldRing = this.add.graphics().setDepth(CONFIG.CHEF_DEPTH + 4);
    shieldRing.lineStyle(5, CONFIG.SHIELD_RING_COLOR, 0.95);
    shieldRing.fillStyle(CONFIG.SHIELD_RING_COLOR, 0.16);
    shieldRing.fillCircle(0, 0, CONFIG.CHEF_RADIUS + 20);
    shieldRing.strokeCircle(0, 0, CONFIG.CHEF_RADIUS + 20);
    shieldRing.setVisible(false);

    const protectRing = this.add.graphics().setDepth(CONFIG.CHEF_DEPTH - 1);
    protectRing.lineStyle(4, 0xffffff, 0.85);
    protectRing.strokeCircle(0, 0, CONFIG.CHEF_RADIUS + 24);
    protectRing.setVisible(false);

    const swingArc = this.add.graphics().setDepth(CONFIG.PAN_DEPTH - 1);

    const texKey = this.ensureChefTexture(chef);
    const sprite = this.add
      .image(chef.x, chef.y, texKey)
      .setDisplaySize(CONFIG.CHEF_DISPLAY_SIZE, CONFIG.CHEF_DISPLAY_SIZE)
      .setDepth(CONFIG.CHEF_DEPTH);

    const pan = this.add
      .image(chef.x, chef.y, 'pan')
      .setOrigin(
        CONFIG.PAN_SVG.PIVOT_X / CONFIG.PAN_SVG.WIDTH,
        CONFIG.PAN_SVG.PIVOT_Y / CONFIG.PAN_SVG.HEIGHT
      )
      .setDepth(CONFIG.PAN_DEPTH);

    const labelStr = this.formatChefLabel(chef, isLocal);
    const label = this.add
      .text(chef.x, chef.y - 54, labelStr, {
        fontFamily: 'Trebuchet MS, Segoe UI, system-ui, sans-serif',
        fontSize: '14px',
        fontStyle: 'bold',
        color: isLocal ? '#ffe066' : '#fff8ec',
        stroke: '#3a2430',
        strokeThickness: 4,
      })
      .setOrigin(0.5, 1)
      .setDepth(CONFIG.CHEF_DEPTH + 10);

    const hpBar = this.add.graphics().setDepth(CONFIG.CHEF_DEPTH + 9);

    return {
      ring,
      aura,
      shieldRing,
      protectRing,
      swingArc,
      sprite,
      pan,
      label,
      hpBar,
      lastLabelText: labelStr,
      appliedTexKey: texKey,
    };
  }

  formatChefLabel(chef, isLocal) {
    if (isLocal) return `Lv.${this.localLevel || 1} ${chef.name}`;
    return chef.isBot ? `${chef.name} [BOT]` : chef.name;
  }

  ensureChefTexture(chef) {
    const desired = chef.id === this.localId ? this.localTexKey : `chef_${chef.id}`;
    if (this.textures.exists(desired)) return desired;
    if (!this.pendingChefTextures.has(desired)) {
      this.pendingChefTextures.add(desired);
      const art = makeChef(chef.id, chef.cuisine || undefined);
      loadSvgDataUrlTexture(this, desired, art.url, false)
        .then(() => {
          this.pendingChefTextures.delete(desired);
          const v = this.chefViews.get(chef.id);
          if (v && v.sprite?.active && this.textures.exists(desired)) {
            v.sprite.setTexture(desired);
            v.appliedTexKey = desired;
          }
        })
        .catch(() => {
          this.pendingChefTextures.delete(desired);
        });
    }
    return this.textures.exists('chef_bot_1') ? 'chef_bot_1' : this.localTexKey;
  }

  spawnHitFx(x, y, scale = 0.28, tint = null) {
    const fx = this.add
      .image(x, y, 'fx_hit')
      .setScale(scale * 0.5)
      .setRotation(Math.random() * Math.PI * 2)
      .setDepth(CONFIG.PAN_DEPTH + 6);
    if (tint !== null) {
      fx.setTint(tint).setTintMode(Phaser.TintModes.FILL);
    }

    this.tweens.add({
      targets: fx,
      scale: scale * 1.18,
      alpha: 0,
      duration: 210,
      ease: 'Quad.easeOut',
      onComplete: () => fx.destroy(),
    });
  }

  spawnSplat(x, y, big = false, fromLocal = false) {
    const key = Math.random() < 0.55 ? 'splat_tomato' : 'splat_sauce';
    const sprite = this.add
      .image(x, y, key)
      .setScale(big ? 0.44 : 0.28)
      .setRotation(Math.random() * Math.PI * 2)
      .setAlpha(0.88)
      .setDepth(2);
    if (fromLocal && this.localCosmetics?.splat?.tint) {
      sprite.setTint(this.localCosmetics.splat.tint).setTintMode(Phaser.TintModes.MULTIPLY);
    }

    this.splats.push({ sprite, age: 0 });
    while (this.splats.length > CONFIG.MAX_SPLATS) {
      const oldest = this.splats.shift();
      oldest.sprite.destroy();
    }

    if (this.audio) {
      this.audio.play('splat', x, y);
    }
  }

  spawnPopup(x, y, text, color = '#ffe066', size = 20) {
    const t = this.add
      .text(x, y, text, {
        fontFamily: 'Trebuchet MS, Segoe UI, system-ui, sans-serif',
        fontSize: `${size}px`,
        fontStyle: 'bold',
        color,
        stroke: '#3a2430',
        strokeThickness: 5,
      })
      .setOrigin(0.5)
      .setDepth(CONFIG.CHEF_DEPTH + 20);

    this.tweens.add({
      targets: t,
      y: y - 44,
      alpha: 0,
      duration: 720,
      ease: 'Quad.easeOut',
      onComplete: () => t.destroy(),
    });
  }

  spawnFreezeWave(x, y, radius) {
    const ring = this.add.graphics().setDepth(15);
    ring.lineStyle(10, 0x7ad3f0, 0.9);
    ring.fillStyle(0x7ad3f0, 0.2);
    ring.fillCircle(0, 0, radius);
    ring.strokeCircle(0, 0, radius);
    ring.setPosition(x, y).setScale(0.15);

    this.tweens.add({
      targets: ring,
      scale: 1.05,
      alpha: 0,
      duration: 420,
      ease: 'Quad.easeOut',
      onComplete: () => ring.destroy(),
    });
  }

  handleSimEvents(events) {
    const localChef = this.session.getChefById(this.localId);

    for (const ev of events) {
      switch (ev.type) {
        case SIM_EVENT.COUNTDOWN:
          this.events.emit('hud:countdown', ev.beat);
          if (this.audio) this.audio.play('countdown');
          break;
        case SIM_EVENT.MATCH_STARTED:
          this.events.emit('hud:countdown', 0);
          if (this.audio) this.audio.play('start');
          break;
        case SIM_EVENT.RUSH_START:
          this.events.emit('hud:rush');
          break;
        case SIM_EVENT.SWING_STARTED:
          if (this.audio) this.audio.play('swing', ev.x, ev.y);
          break;
        case SIM_EVENT.PAN_CLASH: {
          this.spawnHitFx(ev.x, ev.y, 0.48, 0xffe066);
          const ring = this.add.graphics().setPosition(ev.x, ev.y).setDepth(CONFIG.PAN_DEPTH + 7);
          ring.lineStyle(6, 0xfff8e1, 0.95).strokeCircle(0, 0, 26);
          this.tweens.add({ targets: ring, scale: 1.9, alpha: 0, duration: 260, onComplete: () => ring.destroy() });
          this.spawnPopup(ev.x, ev.y - 26, 'CLANK!', '#ffe066', 25);
          if (this.audio) this.audio.play('shield', ev.x, ev.y);
          if (ev.aId === this.localId || ev.bId === this.localId) {
            this.hitstopTimer = Math.max(this.hitstopTimer, 0.04);
            this.cameras.main.shake(130, 0.006);
            vibrate(35);
          }
          break;
        }
        case SIM_EVENT.DASH_STARTED: {
          const dRing = this.add.graphics().setPosition(ev.x, ev.y).setDepth(CONFIG.CHEF_DEPTH - 2);
          dRing.lineStyle(5, 0xffe066, 0.85).strokeCircle(0, 0, CONFIG.CHEF_RADIUS + 8);
          this.tweens.add({ targets: dRing, scale: 1.7, alpha: 0, duration: 240, onComplete: () => dRing.destroy() });
          if (this.audio && ev.chefId === this.localId) {
            this.audio.play('speed');
            vibrate(15);
          }
          break;
        }
        case SIM_EVENT.SNACK_COMBO:
          if (ev.chefId === this.localId) {
            this.spawnPopup(ev.x, ev.y - 34, `${ev.count}x SNACK! +15% SPD`, '#86efac', 21);
            if (this.audio) this.audio.play('speed');
            vibrate(20);
          }
          break;
        case SIM_EVENT.STOVE_FLARE_WARN:
          this.events.emit('hud:banner', { text: 'STOVES HEATING UP!', color: '#ffb02e' });
          if (this.audio) this.audio.play('countdown');
          break;
        case SIM_EVENT.STOVE_FLARE_START:
          this.events.emit('hud:banner', { text: 'STOVE FLARE!', color: '#ff5252' });
          if (this.audio) this.audio.play('fire');
          break;
        case SIM_EVENT.INGREDIENT_COLLECTED:
          if (ev.chefId === this.localId) {
            if (this.audio) this.audio.play(ev.isLucky ? 'powerup' : 'collect');
            const healTag = ev.healed > 0 ? `  +${ev.healed} HP` : '';
            const msg = ev.isLucky
              ? `+${ev.points} LUCKY!${healTag}`
              : `+${ev.points}${healTag}`;
            const col = ev.isLucky
              ? '#80deea'
              : ev.isGolden
              ? '#ffd54f'
              : ev.healed > 0
              ? '#86efac'
              : '#ffffff';
            this.spawnPopup(ev.x, ev.y - 16, msg, col, ev.isLucky ? 25 : ev.isGolden ? 23 : 18);
          }
          break;
        case SIM_EVENT.POWERUP_COLLECTED: {
          if (this.audio) this.audio.playPowerup(ev.powerupType, ev.x, ev.y);
          if (ev.chefId === this.localId) {
            const label =
              ev.powerupType === 'health'
                ? `+${CONFIG.POWERUPS.HEALTH_AMOUNT} HP`
                : ev.powerupType.replace('_', ' ').toUpperCase() + '!';
            this.spawnPopup(ev.x, ev.y - 24, label, '#ffe066', 22);
          }
          break;
        }
        case SIM_EVENT.FREEZE_WAVE:
          this.spawnFreezeWave(ev.x, ev.y, ev.radius);
          if (Array.isArray(ev.targets)) {
            for (const t of ev.targets) {
              this.spawnPopup(t.x, t.y - 46, 'FROZEN!', '#80deea', 21);
              this.spawnHitFx(t.x, t.y, 0.34, 0x80deea);
            }
          }
          break;
        case SIM_EVENT.SHIELD_BLOCKED:
          this.spawnHitFx(ev.x, ev.y, 0.34, CONFIG.SHIELD_RING_COLOR);
          if (this.audio) this.audio.play('shield', ev.x, ev.y);
          if (ev.victimId === this.localId || ev.attackerId === this.localId) {
            this.spawnPopup(ev.x, ev.y - 20, 'BLOCKED!', '#7ad3f0', 22);
            this.cameras.main.shake(90, 0.003);
          }
          break;
        case SIM_EVENT.HIT: {
          const isCrit = !!ev.crit;
          this.spawnHitFx(ev.x, ev.y, isCrit ? 0.44 : 0.3, isCrit ? 0xffd54f : null);
          this.spawnSplat(ev.x, ev.y, isCrit, ev.attackerId === this.localId);
          if (this.audio) this.audio.play('hit', ev.x, ev.y);
          if (ev.attackerId === this.localId || ev.victimId === this.localId) {
            this.hitstopTimer = Math.max(this.hitstopTimer, isCrit ? 0.04 : CONFIG.HITSTOP_HIT_SEC);
            this.cameras.main.shake(
              isCrit ? 155 : CONFIG.SHAKE_HIT_MS,
              isCrit ? 0.007 : CONFIG.SHAKE_HIT_INTENSITY
            );
            this.spawnPopup(
              ev.x,
              ev.y - 22,
              isCrit ? `CRIT -${ev.damage}!` : `-${ev.damage}`,
              ev.victimId === this.localId ? '#ff5252' : isCrit ? '#ffd54f' : '#ffe066',
              isCrit ? 26 : 21
            );
            if (ev.victimId === this.localId) {
              this.events.emit('hud:local_damage');
              vibrate(isCrit ? 40 : 25);
            } else {
              vibrate(isCrit ? 35 : 20);
            }
          }
          break;
        }
        case SIM_EVENT.STOVE_HIT:
          this.spawnHitFx(ev.x, ev.y, 0.24, 0xff7043);
          if (this.audio) this.audio.play('fire', ev.x, ev.y);
          if (ev.chefId === this.localId) {
            this.spawnPopup(ev.x, ev.y - 22, ev.flare ? `FLARE -${ev.damage}` : `-${ev.damage}`, '#ff7043', 19);
            this.cameras.main.shake(80, 0.0035);
            this.events.emit('hud:local_damage');
            vibrate(25);
          }
          break;
        case SIM_EVENT.FIRE_TICK:
          if (ev.chefId === this.localId) {
            this.spawnPopup(ev.x, ev.y - 22, `-${ev.damage}`, '#ff8a34', 18);
            this.events.emit('hud:local_damage');
          }
          break;
        case SIM_EVENT.DEFEAT:
          this.spawnHitFx(ev.x, ev.y, 0.56);
          this.spawnSplat(ev.x, ev.y, true, ev.attackerId === this.localId);
          if (this.audio) this.audio.play('defeat', ev.x, ev.y);
          this.events.emit('hud:kill_feed', {
            attackerName: ev.attackerName,
            victimName: ev.victimName,
            cause: ev.cause || 'pan',
            isLocalAttacker: ev.attackerId === this.localId,
            isLocalVictim: ev.victimId === this.localId,
          });
          if (ev.attackerId === this.localId) {
            this.hitstopTimer = Math.max(this.hitstopTimer, CONFIG.HITSTOP_DEFEAT_SEC);
            this.cameras.main.shake(CONFIG.SHAKE_DEFEAT_MS, CONFIG.SHAKE_DEFEAT_INTENSITY);
            this.spawnPopup(ev.x, ev.y - 28, `+${CONFIG.KILL_SCORE} KO!`, '#ffe066', 28);
            vibrate(50);
          } else if (ev.victimId === this.localId) {
            this.cameras.main.shake(CONFIG.SHAKE_DEFEAT_MS, CONFIG.SHAKE_DEFEAT_INTENSITY);
            this.events.emit('hud:local_damage');
            vibrate(60);
          }
          break;
        case SIM_EVENT.STREAK:
          if (ev.chefId === this.localId) {
            this.events.emit('hud:streak', ev.count);
          }
          break;
        case SIM_EVENT.RESPAWN:
          if (ev.chefId === this.localId && this.audio) {
            this.audio.play('respawn');
          }
          break;
        case SIM_EVENT.ROUND_OVER: {
          if (this.audio) {
            this.audio.play(ev.winnerId === this.localId ? 'win' : 'lose');
          }
          const myRank = ev.ranking.findIndex((r) => r.id === this.localId) + 1;
          this.telemetry?.trackMatchEnd({
            mode: this.session.mode,
            rank: myRank > 0 ? myRank : 8,
            score: localChef ? localChef.score : 0,
            durationSec: this.session.state.elapsed,
          });
          this.events.emit('hud:round_over', {
            winnerId: ev.winnerId,
            ranking: ev.ranking,
            localScore: localChef ? localChef.score : 0,
            matchResult: {
              score: localChef ? localChef.score : 0,
              kills: localChef ? localChef.kills : 0,
              rank: myRank > 0 ? myRank : 8,
              ingredients: localChef ? localChef.totalIngredientsPicked : 0,
              powerups: localChef ? localChef.powerupsPicked : 0,
              rushScore: localChef ? localChef.rushScore : 0,
              maxPanScale: localChef ? localChef.maxPanScale : 1,
              luckyCount: localChef ? localChef.luckyPicked : 0,
              cuisine: this.preferredCuisine || null,
            },
          });
          break;
        }
        case 'round_started':
          for (const s of this.splats) s.sprite.destroy();
          this.splats = [];
          this.events.emit('hud:reset');
          this.telemetry?.trackMatchStart(this.session.mode);
          break;
        default:
          break;
      }
    }
  }

  syncViews(snapCamera = false, frameDt = 1 / 60) {
    const state = this.session.state;
    const elapsed = state.elapsed;
    const localChef = this.session.getChefById(this.localId);

    // Check live in-match achievement unlocks (idempotent — never double-grants!)
    if (this.profileService && localChef) {
      const checkAch = (id, cond) => {
        if (!cond) return;
        const unlocked = this.profileService.unlockLiveAchievement(id);
        if (unlocked) {
          this.events.emit('hud:achievement', unlocked);
          if (this.audio) this.audio.play('powerup');
        }
      };
      checkAch('first_ko', localChef.kills >= 1);
      checkAch('giant_chef', localChef.maxPanScale >= 2.0);
      checkAch('rush_hero', localChef.rushScore >= 60);
      checkAch(
        'master_collect',
        this.profileService.profile.totalIngredients + localChef.totalIngredientsPicked >= 250
      );
    }

    // Obstacle ambient animation + Flaring Stove telegraph & heat aura
    const flare = state.stoveFlareState || 'idle';
    for (const st of this.stoveGlows) {
      st.glow.clear();
      st.flareAura.clear();
      if (flare === 'warn') {
        const pulse = 0.55 + Math.sin(elapsed * 22 + st.phase) * 0.4;
        st.glow.fillStyle(0xffb02e, 0.36 * pulse);
        st.glow.fillRoundedRect(st.x - st.hw - 8, st.y - st.hh - 8, st.hw * 2 + 16, st.hh * 2 + 16, 18);
        const pad = CONFIG.STOVE_FLARE_EXTRA_RADIUS + 14;
        st.flareAura.lineStyle(5, 0xffb02e, 0.85 * pulse);
        st.flareAura.strokeRoundedRect(
          st.x - st.hw - pad,
          st.y - st.hh - pad,
          (st.hw + pad) * 2,
          (st.hh + pad) * 2,
          28
        );
      } else if (flare === 'active') {
        const pulse = 0.72 + Math.sin(elapsed * 18 + st.phase) * 0.25;
        st.glow.fillStyle(0xff3d00, 0.45 * pulse);
        st.glow.fillRoundedRect(st.x - st.hw - 10, st.y - st.hh - 10, st.hw * 2 + 20, st.hh * 2 + 20, 18);
        const pad = CONFIG.STOVE_FLARE_EXTRA_RADIUS + 12;
        st.flareAura.fillStyle(0xff5722, 0.3 * pulse);
        st.flareAura.fillRoundedRect(
          st.x - st.hw - pad,
          st.y - st.hh - pad,
          (st.hw + pad) * 2,
          (st.hh + pad) * 2,
          28
        );
        st.flareAura.lineStyle(4, 0xffd54f, 0.9 * pulse);
        st.flareAura.strokeRoundedRect(
          st.x - st.hw - pad,
          st.y - st.hh - pad,
          (st.hw + pad) * 2,
          (st.hh + pad) * 2,
          28
        );
      } else {
        const alpha = 0.45 + Math.sin(elapsed * 5 + st.phase) * 0.35;
        st.glow.fillStyle(0xff5722, 0.22 * alpha);
        st.glow.fillRoundedRect(st.x - st.hw - 6, st.y - st.hh - 6, st.hw * 2 + 12, st.hh * 2 + 12, 18);
      }
    }
    for (const pb of this.potBubbles) {
      const b = pb.bubble;
      b.clear();
      for (let i = 0; i < 3; i++) {
        const t = ((elapsed * 0.9 + pb.phase + i * 0.33) % 1);
        const a = pb.phase + i * 2.1;
        const bx = pb.x + Math.cos(a) * pb.radius * 0.48;
        const by = pb.y + Math.sin(a) * pb.radius * 0.48;
        b.lineStyle(2.5, 0xfff3d1, (1 - t) * 0.65);
        b.strokeCircle(bx, by, 5 + t * 14);
      }
    }

    // Splats fade-out (real-time across 60/120/144 Hz displays)
    for (let i = this.splats.length - 1; i >= 0; i--) {
      const sp = this.splats[i];
      sp.age += frameDt * 1000;
      const ratio = 1 - sp.age / CONFIG.SPLAT_LIFETIME_MS;
      if (ratio <= 0) {
        sp.sprite.destroy();
        this.splats.splice(i, 1);
      } else {
        sp.sprite.setAlpha(Math.min(0.88, ratio * 1.4));
      }
    }

    // Fire patches
    const fIds = new Set();
    for (const fp of state.firePatches) {
      fIds.add(fp.id);
      let v = this.fireViews.get(fp.id);
      if (!v) {
        v = this.add.graphics().setDepth(4);
        v.fillStyle(0xff5722, 0.55);
        v.fillCircle(0, 0, fp.radius);
        v.fillStyle(0xffc107, 0.58);
        v.fillCircle(0, 0, fp.radius * 0.6);
        v.lineStyle(3, 0xff9800, 0.7);
        v.strokeCircle(0, 0, fp.radius);
        this.fireViews.set(fp.id, v);
      }
      const pulse = 0.92 + Math.sin(elapsed * 16 + fp.id) * 0.08;
      v.setPosition(fp.x, fp.y).setScale(pulse).setAlpha(Math.min(1, fp.life / 0.8));
    }
    for (const [id, v] of this.fireViews) {
      if (!fIds.has(id)) {
        v.destroy();
        this.fireViews.delete(id);
      }
    }

    // Ingredients (+ golden rush sparkle halo)
    const activeIngIds = new Set();
    for (const ing of state.ingredients) {
      activeIngIds.add(ing.id);
      let obj = this.ingredientViews.get(ing.id);
      if (!obj) {
        const sprite = this.add
          .image(ing.x, ing.y, `ing_${ing.type}`)
          .setDisplaySize(CONFIG.INGREDIENT_DISPLAY_SIZE, CONFIG.INGREDIENT_DISPLAY_SIZE)
          .setDepth(5);
        let halo = null;
        if (ing.isLucky) {
          halo = this.add.graphics().setDepth(4);
          halo.fillStyle(0x80deea, 0.42);
          halo.fillCircle(0, 0, 32);
          halo.lineStyle(3.5, 0xffd54f, 1);
          halo.strokeCircle(0, 0, 32);
        } else if (ing.isGolden) {
          halo = this.add.graphics().setDepth(4);
          halo.fillStyle(CONFIG.RUSH_GOLD_COLOR, 0.35);
          halo.fillCircle(0, 0, 29);
          halo.lineStyle(3, 0xfff8e1, 0.9);
          halo.strokeCircle(0, 0, 29);
        }
        obj = { sprite, halo };
        this.ingredientViews.set(ing.id, obj);
      }
      const bob = Math.sin(elapsed * 3.5 + ing.bobOffset) * 3.5;
      obj.sprite.setPosition(ing.x, ing.y + bob).setAlpha(ing.pickupDelay > 0 ? 0.65 : 1);
      if (obj.halo) {
        const s = 0.95 + Math.sin(elapsed * 8 + ing.bobOffset) * 0.14;
        obj.halo.setPosition(ing.x, ing.y + bob).setScale(s);
      }
    }
    for (const [id, obj] of this.ingredientViews) {
      if (!activeIngIds.has(id)) {
        obj.sprite.destroy();
        if (obj.halo) obj.halo.destroy();
        this.ingredientViews.delete(id);
      }
    }

    // Power-ups
    const activePuIds = new Set();
    for (const pu of state.powerups) {
      activePuIds.add(pu.id);
      let obj = this.powerupViews.get(pu.id);
      if (!obj) {
        const col = POWERUP_COLORS[pu.type] || 0xffffff;
        const aura = this.add.graphics().setDepth(5);
        aura.fillStyle(col, 0.25);
        aura.fillCircle(0, 0, 34);
        aura.lineStyle(3, col, 0.85);
        aura.strokeCircle(0, 0, 34);
        const sprite = this.add
          .image(pu.x, pu.y, `power_${pu.type}`)
          .setDisplaySize(CONFIG.POWERUPS.DISPLAY_SIZE, CONFIG.POWERUPS.DISPLAY_SIZE)
          .setDepth(6);
        obj = { sprite, aura };
        this.powerupViews.set(pu.id, obj);
      }
      const bob = Math.sin(elapsed * 4.2 + pu.bobOffset) * 4.5;
      const pulse = 0.94 + Math.sin(elapsed * 6 + pu.bobOffset) * 0.1;
      obj.sprite.setPosition(pu.x, pu.y + bob);
      obj.aura.setPosition(pu.x, pu.y + bob).setScale(pulse);
    }
    for (const [id, obj] of this.powerupViews) {
      if (!activePuIds.has(id)) {
        obj.sprite.destroy();
        obj.aura.destroy();
        this.powerupViews.delete(id);
      }
    }

    // Leader crown tracking
    const ranking = this.session.getLeaderboard();
    const leader = ranking.find((c) => c.alive && c.score > 0) || null;
    if (leader) {
      this.crownSprite
        .setVisible(true)
        .setPosition(leader.x, leader.y - 84 + Math.sin(elapsed * 5) * 4);
    } else {
      this.crownSprite.setVisible(false);
    }

    // Chefs
    const baseChefScale = CONFIG.CHEF_DISPLAY_SIZE / CONFIG.CHEF_SVG_SIZE;
    for (const chef of state.chefs) {
      let view = this.chefViews.get(chef.id);
      if (!view) {
        view = this.createChefView(chef);
        this.chefViews.set(chef.id, view);
      }

      const visible = chef.alive;
      view.sprite.setVisible(visible);
      view.pan.setVisible(visible);
      view.label.setVisible(visible);
      view.hpBar.setVisible(visible);
      view.ring.setVisible(visible && chef.id === this.localId);
      view.shieldRing.setVisible(visible && chef.hasShield);
      view.protectRing.setVisible(visible && chef.spawnProtect > 0);
      view.aura.setVisible(visible);
      view.swingArc.clear();

      if (!visible) continue;

      const bob = chef.moving ? Math.sin(chef.walkPhase) * CONFIG.WALK_BOB_AMP : 0;
      view.sprite
        .setPosition(chef.x, chef.y)
        .setRotation(chef.angle)
        .setScale(baseChefScale * (1 + bob), baseChefScale * (1 - bob * 0.6));

      // Phaser 4 TintModes API (hit flash > freeze tint > normal)
      if (chef.hitFlash > 0) {
        view.sprite.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL);
      } else if (chef.freezeTimer > 0) {
        view.sprite.setTint(CONFIG.FREEZE_TINT_COLOR).setTintMode(Phaser.TintModes.MULTIPLY);
      } else {
        view.sprite.clearTint().setTintMode(Phaser.TintModes.MULTIPLY);
      }

      view.sprite.setAlpha(
        chef.spawnProtect > 0 ? 0.72 + Math.sin(elapsed * 20) * 0.2 : 1
      );

      // Magnet / Fire / Freeze ambient rings
      view.aura.clear();
      if (chef.magnetTimer > 0) {
        view.aura.lineStyle(3, CONFIG.MAGNET_RING_COLOR, 0.45 + Math.sin(elapsed * 8) * 0.15);
        view.aura.strokeCircle(chef.x, chef.y, CONFIG.POWERUPS.MAGNET_RADIUS * (0.85 + Math.sin(elapsed * 6) * 0.04));
      }
      if (chef.fireTimer > 0) {
        view.aura.lineStyle(4, 0xff7043, 0.6);
        view.aura.strokeCircle(chef.x, chef.y, CONFIG.CHEF_RADIUS + 18 + Math.sin(elapsed * 14) * 3);
      }
      if (chef.freezeTimer > 0) {
        // Crisp icy block halo so frozen enemies read unmistakably on any chef color
        view.aura.fillStyle(0x7ad3f0, 0.28);
        view.aura.fillCircle(chef.x, chef.y, CONFIG.CHEF_RADIUS + 18);
        view.aura.lineStyle(4, 0xe0f7fa, 0.92);
        view.aura.strokeCircle(chef.x, chef.y, CONFIG.CHEF_RADIUS + 18);
      }

      // Pan pose + Giant Pan / equipped cosmetic pan finish tint
      const pose = getPanWorldPose(chef);
      view.pan
        .setPosition(pose.pivotX, pose.pivotY)
        .setRotation(pose.panAngle)
        .setScale(pose.scale);
      if (chef.giantPanTimer > 0) {
        view.pan.setTint(0xffe082).setTintMode(Phaser.TintModes.MULTIPLY);
      } else if (chef.id === this.localId && this.localCosmetics?.pan?.tint) {
        view.pan.setTint(this.localCosmetics.pan.tint).setTintMode(Phaser.TintModes.MULTIPLY);
      } else {
        view.pan.clearTint().setTintMode(Phaser.TintModes.MULTIPLY);
      }

      // Swing arc smear crescent matching exact pan head radius
      if (chef.swingActive) {
        const t = chef.swingTimer / CONFIG.SWING_DURATION;
        if (t >= CONFIG.SWING_ACTIVE_START && t <= CONFIG.SWING_ACTIVE_END) {
          view.swingArc.lineStyle(Math.max(10, pose.headRadius * 0.62), 0xffffff, (1 - t) * 0.42);
          view.swingArc.beginPath();
          view.swingArc.arc(
            pose.pivotX,
            pose.pivotY,
            pose.centerDist,
            pose.panAngle,
            pose.panAngle + 0.65,
            false
          );
          view.swingArc.strokePath();
        }
      }

      view.ring.setPosition(chef.x, chef.y);
      if (chef.hasShield) {
        const sp = 0.98 + Math.sin(elapsed * 8) * 0.04;
        view.shieldRing.setPosition(chef.x, chef.y).setScale(sp);
      }
      if (chef.spawnProtect > 0) {
        const pp = 0.95 + Math.sin(elapsed * 14) * 0.08;
        view.protectRing.setPosition(chef.x, chef.y).setScale(pp);
      }

      const isLocal = chef.id === this.localId;
      const desiredLabel = this.formatChefLabel(chef, isLocal);
      if (view.lastLabelText !== desiredLabel) {
        view.label.setText(desiredLabel);
        view.lastLabelText = desiredLabel;
      }
      const desiredTex = isLocal ? this.localTexKey : `chef_${chef.id}`;
      if (view.appliedTexKey !== desiredTex) {
        const nextTex = this.ensureChefTexture(chef);
        if (nextTex !== view.appliedTexKey) {
          view.sprite.setTexture(nextTex);
          view.appliedTexKey = nextTex;
        }
      }

      view.label.setPosition(chef.x, chef.y - 54);

      const bw = 54;
      const bh = 7;
      const bx = chef.x - bw * 0.5;
      const by = chef.y - 50;
      const hpRatio = Phaser.Math.Clamp(chef.hp / chef.maxHp, 0, 1);
      view.hpBar.clear();
      view.hpBar.fillStyle(0x3a2430, 0.9);
      view.hpBar.fillRoundedRect(bx - 1, by - 1, bw + 2, bh + 2, 4);
      view.hpBar.fillStyle(hpRatio > 0.5 ? 0x5fd36b : hpRatio > 0.25 ? 0xffb02e : 0xe53935, 1);
      view.hpBar.fillRoundedRect(bx, by, bw * hpRatio, bh, 3);
    }

    // Subtle Final Rush warm border pulse
    if (this.rushOverlay) {
      this.rushOverlay.setAlpha(state.rushActive ? 0.35 + Math.sin(elapsed * 5) * 0.2 : 0);
    }

    // Camera follow & listener sync
    if (localChef) {
      if (this.audio) this.audio.setListener(localChef.x, localChef.y);
      if (snapCamera) {
        this.cameras.main.centerOn(localChef.x, localChef.y);
      } else {
        const cam = this.cameras.main;
        const targetX = localChef.x - cam.width * 0.5;
        const targetY = localChef.y - cam.height * 0.5;
        cam.scrollX += (targetX - cam.scrollX) * CONFIG.CAMERA_LERP;
        cam.scrollY += (targetY - cam.scrollY) * CONFIG.CAMERA_LERP;
      }
    }
  }

  update(_time, delta) {
    if (this.pausedByPlatform || !this.session) return;

    const frameDt = Math.min(delta / 1000, CONFIG.MAX_FRAME_DT);
    const activeGameplay = this.session.state.phase === MATCH_PHASE.PLAYING;
    this.telemetry?.recordFrame(delta, activeGameplay);

    // Brief micro-hitstop for meaty pan hits
    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - frameDt);
      return;
    }

    const input = this.readLocalInput();
    const events = this.session.step(frameDt, input);
    if (events.length > 0) {
      this.handleSimEvents(events);
    }

    // Subtle speed boost / dash afterimage ghosts
    this.speedEchoTimer += frameDt;
    if (this.speedEchoTimer >= 0.055) {
      this.speedEchoTimer = 0;
      for (const chef of this.session.state.chefs) {
        if (!chef.alive || !chef.moving || (chef.speedTimer <= 0 && chef.dashTimer <= 0 && chef.snackSpeedTimer <= 0)) continue;
        const tint = chef.dashTimer > 0 ? 0xffe066 : chef.snackSpeedTimer > 0 ? 0x86efac : 0x29b6f6;
        const ghost = this.add
          .image(chef.x, chef.y, chef.id === this.localId ? this.localTexKey : this.textures.exists(`chef_${chef.id}`) ? `chef_${chef.id}` : 'chef_bot_1')
          .setDisplaySize(CONFIG.CHEF_DISPLAY_SIZE, CONFIG.CHEF_DISPLAY_SIZE)
          .setRotation(chef.angle)
          .setTint(tint)
          .setTintMode(Phaser.TintModes.FILL)
          .setAlpha(chef.dashTimer > 0 ? 0.45 : 0.28)
          .setDepth(CONFIG.CHEF_DEPTH - 4);
        this.tweens.add({
          targets: ghost,
          alpha: 0,
          duration: 240,
          onComplete: () => ghost.destroy(),
        });
      }
    }

    this.syncViews(false, frameDt);

    if (this.debugVisible && this.debugText) {
      const seats = this.session.getSeatCounts();
      const bw = this.session.getBandwidthStats();
      this.debugText.setText(
        `mode: ${this.session.mode} | host: ${this.session.isHost}\nroom: ${this.session.roomId || '-'}\nLIVE: ${seats.live} | BOT: ${seats.bots}\ntx: ${(bw.txBps / 1024).toFixed(1)} KB/s | rx: ${(bw.rxBps / 1024).toFixed(1)} KB/s`
      );
    }
  }
}
