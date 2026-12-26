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

const MAX_POPUPS = 24;
const MAX_HIT_FX = 20;
const MAX_GHOSTS = 16;
const SWING_UNIT_R = 100;
const CULL_PAD_ITEM = 120;
const CULL_PAD_PROP = 260;
const CULL_PAD_CHEF = 300;
const POPUP_FONT = 'Trebuchet MS, Segoe UI, system-ui, sans-serif';

function setTextIfChanged(textObj, next) {
  if (!textObj || textObj._lastText === next) return;
  textObj._lastText = next;
  textObj.setText(next);
}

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

    // Reusable Sets & object pools (avoid per-frame GC allocations & tween churn)
    this._activeIngIds = new Set();
    this._activePuIds = new Set();
    this._activeFireIds = new Set();
    this.popupPool = [];
    this.activePopups = [];
    this.hitFxPool = [];
    this.activeHitFx = [];
    this.ghostPool = [];
    this.activeGhosts = [];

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
    this.popupPool = [];
    this.activePopups = [];
    this.hitFxPool = [];
    this.activeHitFx = [];
    this.ghostPool = [];
    this.activeGhosts = [];

    this.ensureFxTextures();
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
      this.popupPool = [];
      this.activePopups = [];
      this.hitFxPool = [];
      this.activeHitFx = [];
      this.ghostPool = [];
      this.activeGhosts = [];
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

  ensureFxTextures() {
    if (!this.textures.exists('fx_white_pixel')) {
      const g = this.make.graphics({ x: 0, y: 0, add: false });
      g.fillStyle(0xffffff, 1).fillRect(0, 0, 2, 2);
      g.generateTexture('fx_white_pixel', 2, 2);
      g.destroy();
    }
    if (!this.textures.exists('fx_bubble')) {
      const g = this.make.graphics({ x: 0, y: 0, add: false });
      g.lineStyle(3, 0xfff3d1, 1).strokeCircle(24, 24, 18);
      g.generateTexture('fx_bubble', 48, 48);
      g.destroy();
    }
  }

  buildArenaWorld() {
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
        const pad = CONFIG.STOVE_FLARE_EXTRA_RADIUS;
        const idleGlow = this.add.graphics().setDepth(13);
        idleGlow.fillStyle(0xff5722, 0.22);
        idleGlow.fillRoundedRect(ob.x - ob.hw - 6, ob.y - ob.hh - 6, ob.hw * 2 + 12, ob.hh * 2 + 12, 18);

        const warnGlow = this.add.graphics().setDepth(13).setVisible(false);
        warnGlow.fillStyle(0xffb02e, 0.36);
        warnGlow.fillRoundedRect(ob.x - ob.hw - 8, ob.y - ob.hh - 8, ob.hw * 2 + 16, ob.hh * 2 + 16, 18);

        const warnAura = this.add.graphics().setDepth(4).setVisible(false);
        warnAura.lineStyle(5, 0xffb02e, 0.85);
        warnAura.strokeRoundedRect(
          ob.x - ob.hw - pad - 14,
          ob.y - ob.hh - pad - 14,
          (ob.hw + pad + 14) * 2,
          (ob.hh + pad + 14) * 2,
          28
        );

        const activeGlow = this.add.graphics().setDepth(13).setVisible(false);
        activeGlow.fillStyle(0xff3d00, 0.45);
        activeGlow.fillRoundedRect(ob.x - ob.hw - 10, ob.y - ob.hh - 10, ob.hw * 2 + 20, ob.hh * 2 + 20, 18);

        const activeAura = this.add.graphics().setDepth(4).setVisible(false);
        activeAura.fillStyle(0xff5722, 0.3);
        activeAura.fillRoundedRect(
          ob.x - ob.hw - pad - 12,
          ob.y - ob.hh - pad - 12,
          (ob.hw + pad + 12) * 2,
          (ob.hh + pad + 12) * 2,
          28
        );
        activeAura.lineStyle(4, 0xffd54f, 0.9);
        activeAura.strokeRoundedRect(
          ob.x - ob.hw - pad - 12,
          ob.y - ob.hh - pad - 12,
          (ob.hw + pad + 12) * 2,
          (ob.hh + pad + 12) * 2,
          28
        );

        this.stoveGlows.push({
          x: ob.x,
          y: ob.y,
          idleGlow,
          warnGlow,
          warnAura,
          activeGlow,
          activeAura,
          phase: Math.random() * Math.PI * 2,
          lastState: 'idle',
          visible: true,
        });
      } else if (ob.type === OBSTACLE_TYPES.POT) {
        sprite.setAlpha(0.96);
        const phase = Math.random() * Math.PI * 2;
        const r = ob.radius * 0.65;
        const rings = [];
        for (let i = 0; i < 3; i++) {
          const a = phase + i * 2.1;
          const img = this.add
            .image(ob.x + Math.cos(a) * r * 0.48, ob.y + Math.sin(a) * r * 0.48, 'fx_bubble')
            .setDepth(4);
          rings.push(img);
        }
        this.potBubbles.push({
          x: ob.x,
          y: ob.y,
          rings,
          phase,
          visible: true,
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

    const magnetAura = this.add.graphics().setDepth(CONFIG.CHEF_DEPTH - 2).setVisible(false);
    magnetAura.lineStyle(3, CONFIG.MAGNET_RING_COLOR, 0.52);
    magnetAura.strokeCircle(0, 0, CONFIG.POWERUPS.MAGNET_RADIUS);

    const fireAura = this.add.graphics().setDepth(CONFIG.CHEF_DEPTH - 2).setVisible(false);
    fireAura.lineStyle(4, 0xff7043, 0.65);
    fireAura.strokeCircle(0, 0, CONFIG.CHEF_RADIUS + 18);

    const freezeAura = this.add.graphics().setDepth(CONFIG.CHEF_DEPTH - 2).setVisible(false);
    freezeAura.fillStyle(0x7ad3f0, 0.28);
    freezeAura.fillCircle(0, 0, CONFIG.CHEF_RADIUS + 18);
    freezeAura.lineStyle(4, 0xe0f7fa, 0.92);
    freezeAura.strokeCircle(0, 0, CONFIG.CHEF_RADIUS + 18);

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

    const swingArc = this.add.graphics().setDepth(CONFIG.PAN_DEPTH - 1).setVisible(false);
    swingArc.lineStyle(24, 0xffffff, 1);
    swingArc.beginPath();
    swingArc.arc(0, 0, SWING_UNIT_R, 0, 0.65, false);
    swingArc.strokePath();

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
        fontFamily: POPUP_FONT,
        fontSize: '14px',
        fontStyle: 'bold',
        color: isLocal ? '#ffe066' : '#fff8ec',
        stroke: '#3a2430',
        strokeThickness: 4,
      })
      .setOrigin(0.5, 1)
      .setDepth(CONFIG.CHEF_DEPTH + 10);
    label._lastText = labelStr;

    const hpBg = this.add.graphics().setDepth(CONFIG.CHEF_DEPTH + 9);
    hpBg.fillStyle(0x3a2430, 0.9);
    hpBg.fillRoundedRect(-28, -1, 56, 9, 4);

    const hpFill = this.add
      .image(chef.x - 27, chef.y - 46.5, 'fx_white_pixel')
      .setOrigin(0, 0.5)
      .setDisplaySize(54, 7)
      .setTint(0x5fd36b)
      .setDepth(CONFIG.CHEF_DEPTH + 9.1);

    return {
      ring,
      magnetAura,
      fireAura,
      freezeAura,
      shieldRing,
      protectRing,
      swingArc,
      sprite,
      pan,
      label,
      hpBg,
      hpFill,
      culled: false,
      lastLabelText: labelStr,
      appliedTexKey: texKey,
      lastChefTint: 'none',
      lastPanTint: 'none',
      lastHpRatio: -1,
      lastHpBand: 'g',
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
    let entry;
    if (this.hitFxPool.length > 0) {
      entry = this.hitFxPool.pop();
    } else if (this.activeHitFx.length >= MAX_HIT_FX) {
      entry = this.activeHitFx.shift();
    } else {
      entry = {
        sprite: this.add.image(x, y, 'fx_hit').setDepth(CONFIG.PAN_DEPTH + 6),
        age: 0,
        dur: 0.21,
        startScale: 0,
        endScale: 0,
      };
    }

    const s = entry.sprite;
    s.setPosition(x, y)
      .setScale(scale * 0.5)
      .setRotation(Math.random() * Math.PI * 2)
      .setAlpha(1)
      .setVisible(true);
    if (tint !== null) {
      s.setTint(tint).setTintMode(Phaser.TintModes.FILL);
    } else {
      s.clearTint().setTintMode(Phaser.TintModes.MULTIPLY);
    }
    entry.age = 0;
    entry.dur = 0.21;
    entry.startScale = scale * 0.5;
    entry.endScale = scale * 1.18;
    this.activeHitFx.push(entry);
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

    this.splats.push({ sprite, x, y, age: 0 });
    while (this.splats.length > CONFIG.MAX_SPLATS) {
      const oldest = this.splats.shift();
      oldest.sprite.destroy();
    }

    if (this.audio) {
      this.audio.play('splat', x, y);
    }
  }

  spawnPopup(x, y, text, color = '#ffe066', size = 20) {
    let entry;
    if (this.popupPool.length > 0) {
      entry = this.popupPool.pop();
    } else if (this.activePopups.length >= MAX_POPUPS) {
      entry = this.activePopups.shift();
    } else {
      const t = this.add
        .text(x, y, text, {
          fontFamily: POPUP_FONT,
          fontSize: `${size}px`,
          fontStyle: 'bold',
          color,
          stroke: '#3a2430',
          strokeThickness: 5,
        })
        .setOrigin(0.5)
        .setDepth(CONFIG.CHEF_DEPTH + 20);
      t._lastText = text;
      t._lastColor = color;
      t._lastSize = size;
      entry = { text: t, age: 0, dur: 0.72, startY: y };
    }

    const t = entry.text;
    if (t._lastColor !== color) {
      t.setColor(color);
      t._lastColor = color;
    }
    if (t._lastSize !== size) {
      t.setFontSize(`${size}px`);
      t._lastSize = size;
    }
    setTextIfChanged(t, text);
    t.setPosition(x, y).setAlpha(1).setVisible(true);
    entry.age = 0;
    entry.dur = 0.72;
    entry.startY = y;
    this.activePopups.push(entry);
  }

  spawnGhost(x, y, texKey, angle, tint, startAlpha) {
    let entry;
    if (this.ghostPool.length > 0) {
      entry = this.ghostPool.pop();
    } else if (this.activeGhosts.length >= MAX_GHOSTS) {
      entry = this.activeGhosts.shift();
    } else {
      entry = {
        sprite: this.add.image(x, y, texKey).setDepth(CONFIG.CHEF_DEPTH - 4),
        age: 0,
        dur: 0.24,
        startAlpha,
        texKey,
        tint,
      };
    }

    const s = entry.sprite;
    if (entry.texKey !== texKey) {
      s.setTexture(texKey);
      entry.texKey = texKey;
    }
    if (entry.tint !== tint) {
      s.setTint(tint).setTintMode(Phaser.TintModes.FILL);
      entry.tint = tint;
    }
    s.setPosition(x, y)
      .setDisplaySize(CONFIG.CHEF_DISPLAY_SIZE, CONFIG.CHEF_DISPLAY_SIZE)
      .setRotation(angle)
      .setAlpha(startAlpha)
      .setVisible(true);
    entry.age = 0;
    entry.dur = 0.24;
    entry.startAlpha = startAlpha;
    this.activeGhosts.push(entry);
  }

  updatePools(frameDt) {
    for (let i = this.activePopups.length - 1; i >= 0; i--) {
      const p = this.activePopups[i];
      p.age += frameDt;
      const t = p.age / p.dur;
      if (t >= 1) {
        p.text.setVisible(false);
        this.activePopups.splice(i, 1);
        this.popupPool.push(p);
      } else {
        const ease = 1 - (1 - t) * (1 - t);
        p.text.setY(p.startY - 44 * ease).setAlpha(1 - ease);
      }
    }

    for (let i = this.activeHitFx.length - 1; i >= 0; i--) {
      const fx = this.activeHitFx[i];
      fx.age += frameDt;
      const t = fx.age / fx.dur;
      if (t >= 1) {
        fx.sprite.setVisible(false);
        this.activeHitFx.splice(i, 1);
        this.hitFxPool.push(fx);
      } else {
        const ease = 1 - (1 - t) * (1 - t);
        fx.sprite
          .setScale(fx.startScale + (fx.endScale - fx.startScale) * ease)
          .setAlpha(1 - ease);
      }
    }

    for (let i = this.activeGhosts.length - 1; i >= 0; i--) {
      const gh = this.activeGhosts[i];
      gh.age += frameDt;
      const t = gh.age / gh.dur;
      if (t >= 1) {
        gh.sprite.setVisible(false);
        this.activeGhosts.splice(i, 1);
        this.ghostPool.push(gh);
      } else {
        gh.sprite.setAlpha(gh.startAlpha * (1 - t));
      }
    }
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

    // Compute padded camera view bounds once per frame for off-screen culling.
    // On the initial snapCamera call before first render, worldView can have width 0.
    const cam = this.cameras.main;
    const wv = cam.worldView;
    const cullActive = !snapCamera && wv && wv.width > 0 && wv.height > 0;
    const itemMinX = cullActive ? wv.x - CULL_PAD_ITEM : -Infinity;
    const itemMaxX = cullActive ? wv.right + CULL_PAD_ITEM : Infinity;
    const itemMinY = cullActive ? wv.y - CULL_PAD_ITEM : -Infinity;
    const itemMaxY = cullActive ? wv.bottom + CULL_PAD_ITEM : Infinity;
    const propMinX = cullActive ? wv.x - CULL_PAD_PROP : -Infinity;
    const propMaxX = cullActive ? wv.right + CULL_PAD_PROP : Infinity;
    const propMinY = cullActive ? wv.y - CULL_PAD_PROP : -Infinity;
    const propMaxY = cullActive ? wv.bottom + CULL_PAD_PROP : Infinity;
    const chefMinX = cullActive ? wv.x - CULL_PAD_CHEF : -Infinity;
    const chefMaxX = cullActive ? wv.right + CULL_PAD_CHEF : Infinity;
    const chefMinY = cullActive ? wv.y - CULL_PAD_CHEF : -Infinity;
    const chefMaxY = cullActive ? wv.bottom + CULL_PAD_CHEF : Infinity;

    // Obstacle ambient animation + Flaring Stove telegraph & heat aura (zero .clear()!)
    const flare = state.stoveFlareState || 'idle';
    for (const st of this.stoveGlows) {
      const inView = st.x >= propMinX && st.x <= propMaxX && st.y >= propMinY && st.y <= propMaxY;
      if (!inView) {
        if (st.visible) {
          st.visible = false;
          st.idleGlow.setVisible(false);
          st.warnGlow.setVisible(false);
          st.warnAura.setVisible(false);
          st.activeGlow.setVisible(false);
          st.activeAura.setVisible(false);
        }
        continue;
      }
      if (!st.visible || st.lastState !== flare) {
        st.visible = true;
        st.lastState = flare;
        st.idleGlow.setVisible(flare === 'idle');
        st.warnGlow.setVisible(flare === 'warn');
        st.warnAura.setVisible(flare === 'warn');
        st.activeGlow.setVisible(flare === 'active');
        st.activeAura.setVisible(flare === 'active');
      }
      if (flare === 'warn') {
        const pulse = 0.55 + Math.sin(elapsed * 22 + st.phase) * 0.4;
        st.warnGlow.setAlpha(pulse);
        st.warnAura.setAlpha(pulse);
      } else if (flare === 'active') {
        const pulse = 0.72 + Math.sin(elapsed * 18 + st.phase) * 0.25;
        st.activeGlow.setAlpha(pulse);
        st.activeAura.setAlpha(pulse);
      } else {
        st.idleGlow.setAlpha(0.45 + Math.sin(elapsed * 5 + st.phase) * 0.35);
      }
    }

    for (const pb of this.potBubbles) {
      const inView = pb.x >= propMinX && pb.x <= propMaxX && pb.y >= propMinY && pb.y <= propMaxY;
      if (!inView) {
        if (pb.visible) {
          pb.visible = false;
          for (let i = 0; i < 3; i++) pb.rings[i].setVisible(false);
        }
        continue;
      }
      if (!pb.visible) {
        pb.visible = true;
        for (let i = 0; i < 3; i++) pb.rings[i].setVisible(true);
      }
      for (let i = 0; i < 3; i++) {
        const t = (elapsed * 0.9 + pb.phase + i * 0.33) % 1;
        pb.rings[i].setScale((5 + t * 14) / 18).setAlpha((1 - t) * 0.65);
      }
    }

    // Splats fade-out (real-time across 60/120/144 Hz displays, culled when off-screen)
    for (let i = this.splats.length - 1; i >= 0; i--) {
      const sp = this.splats[i];
      sp.age += frameDt * 1000;
      const ratio = 1 - sp.age / CONFIG.SPLAT_LIFETIME_MS;
      if (ratio <= 0) {
        sp.sprite.destroy();
        this.splats.splice(i, 1);
      } else if (sp.x >= itemMinX && sp.x <= itemMaxX && sp.y >= itemMinY && sp.y <= itemMaxY) {
        if (!sp.sprite.visible) sp.sprite.setVisible(true);
        const a = Math.min(0.88, ratio * 1.4);
        if (sp.sprite.alpha !== a) sp.sprite.setAlpha(a);
      } else if (sp.sprite.visible) {
        sp.sprite.setVisible(false);
      }
    }

    // Fire patches (reusable Set + viewport culling)
    const fIds = this._activeFireIds;
    fIds.clear();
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
        v.setPosition(fp.x, fp.y);
        this.fireViews.set(fp.id, v);
      }
      if (fp.x < itemMinX || fp.x > itemMaxX || fp.y < itemMinY || fp.y > itemMaxY) {
        if (v.visible) v.setVisible(false);
        continue;
      }
      if (!v.visible) v.setVisible(true);
      const pulse = 0.92 + Math.sin(elapsed * 16 + fp.id) * 0.08;
      v.setPosition(fp.x, fp.y).setScale(pulse).setAlpha(Math.min(1, fp.life / 0.8));
    }
    for (const [id, v] of this.fireViews) {
      if (!fIds.has(id)) {
        v.destroy();
        this.fireViews.delete(id);
      }
    }

    // Ingredients (+ golden rush sparkle halo; reusable Set + viewport culling)
    const activeIngIds = this._activeIngIds;
    activeIngIds.clear();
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
      if (ing.x < itemMinX || ing.x > itemMaxX || ing.y < itemMinY || ing.y > itemMaxY) {
        if (obj.sprite.visible) obj.sprite.setVisible(false);
        if (obj.halo && obj.halo.visible) obj.halo.setVisible(false);
        continue;
      }
      if (!obj.sprite.visible) obj.sprite.setVisible(true);
      const bob = Math.sin(elapsed * 3.5 + ing.bobOffset) * 3.5;
      obj.sprite.setPosition(ing.x, ing.y + bob).setAlpha(ing.pickupDelay > 0 ? 0.65 : 1);
      if (obj.halo) {
        if (!obj.halo.visible) obj.halo.setVisible(true);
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

    // Power-ups (reusable Set + viewport culling)
    const activePuIds = this._activePuIds;
    activePuIds.clear();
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
      if (pu.x < itemMinX || pu.x > itemMaxX || pu.y < itemMinY || pu.y > itemMaxY) {
        if (obj.sprite.visible) obj.sprite.setVisible(false);
        if (obj.aura.visible) obj.aura.setVisible(false);
        continue;
      }
      if (!obj.sprite.visible) obj.sprite.setVisible(true);
      if (!obj.aura.visible) obj.aura.setVisible(true);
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
    if (leader && leader.x >= chefMinX && leader.x <= chefMaxX && leader.y >= chefMinY && leader.y <= chefMaxY) {
      this.crownSprite
        .setVisible(true)
        .setPosition(leader.x, leader.y - 84 + Math.sin(elapsed * 5) * 4);
    } else {
      this.crownSprite.setVisible(false);
    }

    // Chefs (pre-baked HP bar/auras/swingArc + tint state guard + viewport culling)
    const baseChefScale = CONFIG.CHEF_DISPLAY_SIZE / CONFIG.CHEF_SVG_SIZE;
    for (const chef of state.chefs) {
      let view = this.chefViews.get(chef.id);
      if (!view) {
        view = this.createChefView(chef);
        this.chefViews.set(chef.id, view);
      }

      const inView =
        chef.alive &&
        chef.x >= chefMinX &&
        chef.x <= chefMaxX &&
        chef.y >= chefMinY &&
        chef.y <= chefMaxY;

      if (!inView) {
        if (!view.culled) {
          view.culled = true;
          view.sprite.setVisible(false);
          view.pan.setVisible(false);
          view.label.setVisible(false);
          view.hpBg.setVisible(false);
          view.hpFill.setVisible(false);
          view.ring.setVisible(false);
          view.shieldRing.setVisible(false);
          view.protectRing.setVisible(false);
          view.magnetAura.setVisible(false);
          view.fireAura.setVisible(false);
          view.freezeAura.setVisible(false);
          view.swingArc.setVisible(false);
        }
        continue;
      }

      if (view.culled) {
        view.culled = false;
        view.sprite.setVisible(true);
        view.pan.setVisible(true);
        view.label.setVisible(true);
        view.hpBg.setVisible(true);
        view.hpFill.setVisible(true);
      }

      const isLocal = chef.id === this.localId;
      view.ring.setVisible(isLocal);
      view.shieldRing.setVisible(chef.hasShield);
      view.protectRing.setVisible(chef.spawnProtect > 0);

      const bob = chef.moving ? Math.sin(chef.walkPhase) * CONFIG.WALK_BOB_AMP : 0;
      view.sprite
        .setPosition(chef.x, chef.y)
        .setRotation(chef.angle)
        .setScale(baseChefScale * (1 + bob), baseChefScale * (1 - bob * 0.6));

      // Phaser 4 TintModes API — only update GPU tint state when it actually changes
      const desiredChefTint = chef.hitFlash > 0 ? 'hit' : chef.freezeTimer > 0 ? 'freeze' : 'none';
      if (view.lastChefTint !== desiredChefTint) {
        view.lastChefTint = desiredChefTint;
        if (desiredChefTint === 'hit') {
          view.sprite.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL);
        } else if (desiredChefTint === 'freeze') {
          view.sprite.setTint(CONFIG.FREEZE_TINT_COLOR).setTintMode(Phaser.TintModes.MULTIPLY);
        } else {
          view.sprite.clearTint().setTintMode(Phaser.TintModes.MULTIPLY);
        }
      }

      view.sprite.setAlpha(
        chef.spawnProtect > 0 ? 0.72 + Math.sin(elapsed * 20) * 0.2 : 1
      );

      // Pre-built Magnet / Fire / Freeze ambient rings
      if (chef.magnetTimer > 0) {
        view.magnetAura
          .setVisible(true)
          .setPosition(chef.x, chef.y)
          .setScale(0.85 + Math.sin(elapsed * 6) * 0.04)
          .setAlpha(0.86 + Math.sin(elapsed * 8) * 0.14);
      } else if (view.magnetAura.visible) {
        view.magnetAura.setVisible(false);
      }
      if (chef.fireTimer > 0) {
        const fr = CONFIG.CHEF_RADIUS + 18;
        view.fireAura
          .setVisible(true)
          .setPosition(chef.x, chef.y)
          .setScale((fr + Math.sin(elapsed * 14) * 3) / fr);
      } else if (view.fireAura.visible) {
        view.fireAura.setVisible(false);
      }
      if (chef.freezeTimer > 0) {
        view.freezeAura.setVisible(true).setPosition(chef.x, chef.y);
      } else if (view.freezeAura.visible) {
        view.freezeAura.setVisible(false);
      }

      // Pan pose + Giant Pan / equipped cosmetic pan finish tint (state-guarded)
      const pose = getPanWorldPose(chef);
      view.pan
        .setPosition(pose.pivotX, pose.pivotY)
        .setRotation(pose.panAngle)
        .setScale(pose.scale);
      const desiredPanTint =
        chef.giantPanTimer > 0
          ? 'giant'
          : isLocal && this.localCosmetics?.pan?.tint
          ? 'cosmetic'
          : 'none';
      if (view.lastPanTint !== desiredPanTint) {
        view.lastPanTint = desiredPanTint;
        if (desiredPanTint === 'giant') {
          view.pan.setTint(0xffe082).setTintMode(Phaser.TintModes.MULTIPLY);
        } else if (desiredPanTint === 'cosmetic') {
          view.pan.setTint(this.localCosmetics.pan.tint).setTintMode(Phaser.TintModes.MULTIPLY);
        } else {
          view.pan.clearTint().setTintMode(Phaser.TintModes.MULTIPLY);
        }
      }

      // Pre-built swing arc smear crescent scaled to match pan head radius
      if (chef.swingActive) {
        const t = chef.swingTimer / CONFIG.SWING_DURATION;
        if (t >= CONFIG.SWING_ACTIVE_START && t <= CONFIG.SWING_ACTIVE_END) {
          view.swingArc
            .setVisible(true)
            .setPosition(pose.pivotX, pose.pivotY)
            .setRotation(pose.panAngle)
            .setScale(pose.centerDist / SWING_UNIT_R)
            .setAlpha((1 - t) * 0.42);
        } else if (view.swingArc.visible) {
          view.swingArc.setVisible(false);
        }
      } else if (view.swingArc.visible) {
        view.swingArc.setVisible(false);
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

      const desiredLabel = this.formatChefLabel(chef, isLocal);
      setTextIfChanged(view.label, desiredLabel);
      view.lastLabelText = desiredLabel;
      const desiredTex = isLocal ? this.localTexKey : `chef_${chef.id}`;
      if (view.appliedTexKey !== desiredTex) {
        const nextTex = this.ensureChefTexture(chef);
        if (nextTex !== view.appliedTexKey) {
          view.sprite.setTexture(nextTex);
          view.appliedTexKey = nextTex;
        }
      }

      view.label.setPosition(chef.x, chef.y - 54);

      // Pre-built HP bar (zero .clear() per frame!)
      const hpRatio = Phaser.Math.Clamp(chef.hp / chef.maxHp, 0, 1);
      const hpBand = hpRatio > 0.5 ? 'g' : hpRatio > 0.25 ? 'y' : 'r';
      view.hpBg.setPosition(chef.x, chef.y - 50);
      view.hpFill.setPosition(chef.x - 27, chef.y - 46.5);
      if (Math.abs(hpRatio - view.lastHpRatio) > 0.004) {
        view.lastHpRatio = hpRatio;
        view.hpFill.setDisplaySize(54 * hpRatio, 7);
      }
      if (view.lastHpBand !== hpBand) {
        view.lastHpBand = hpBand;
        view.hpFill.setTint(hpBand === 'g' ? 0x5fd36b : hpBand === 'y' ? 0xffb02e : 0xe53935);
      }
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

    // Subtle speed boost / dash afterimage ghosts (pooled, zero tween churn!)
    this.speedEchoTimer += frameDt;
    if (this.speedEchoTimer >= 0.055) {
      this.speedEchoTimer = 0;
      const wv = this.cameras.main.worldView;
      const hasWv = wv && wv.width > 0 && wv.height > 0;
      for (const chef of this.session.state.chefs) {
        if (!chef.alive || !chef.moving || (chef.speedTimer <= 0 && chef.dashTimer <= 0 && chef.snackSpeedTimer <= 0)) continue;
        if (hasWv && (chef.x < wv.x - CULL_PAD_ITEM || chef.x > wv.right + CULL_PAD_ITEM || chef.y < wv.y - CULL_PAD_ITEM || chef.y > wv.bottom + CULL_PAD_ITEM)) {
          continue;
        }
        const tint = chef.dashTimer > 0 ? 0xffe066 : chef.snackSpeedTimer > 0 ? 0x86efac : 0x29b6f6;
        const texKey = chef.id === this.localId ? this.localTexKey : this.textures.exists(`chef_${chef.id}`) ? `chef_${chef.id}` : 'chef_bot_1';
        this.spawnGhost(chef.x, chef.y, texKey, chef.angle, tint, chef.dashTimer > 0 ? 0.45 : 0.28);
      }
    }

    this.updatePools(frameDt);
    this.syncViews(false, frameDt);

    if (this.debugVisible && this.debugText) {
      const seats = this.session.getSeatCounts();
      const bw = this.session.getBandwidthStats();
      setTextIfChanged(
        this.debugText,
        `mode: ${this.session.mode} | host: ${this.session.isHost}\nroom: ${this.session.roomId || '-'}\nLIVE: ${seats.live} | BOT: ${seats.bots}\ntx: ${(bw.txBps / 1024).toFixed(1)} KB/s | rx: ${(bw.rxBps / 1024).toFixed(1)} KB/s`
      );
    }
  }
}
