import Phaser from 'phaser';
import { CONFIG } from '../config.js';
import { MATCH_PHASE, SIM_EVENT } from '../game/constants.js';
import { getPanWorldPose } from '../game/collision.js';
import { createOfflineSession } from '../net/session.js';
import { sendGameReady } from '../net/bridge.js';

function formatClock(sec) {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export class GameScene extends Phaser.Scene {
  constructor() {
    super({ key: 'GameScene' });
    this.session = null;
    this.localId = 'player_local';
    this.pausedByPlatform = false;
    this.chefViews = new Map();
    this.ingredientViews = new Map();
    this.keys = null;
    this.mouseWorld = new Phaser.Math.Vector2(CONFIG.ARENA_WIDTH * 0.5, CONFIG.ARENA_HEIGHT * 0.5);
    this.pointerActive = false;
    this.pointerDown = false;
    this.pendingSwingClick = false;
    this.hudRefs = null;
    this.roundOverGroup = null;
    this.hudThrottle = 0;
    this.audio = null;
    this.audioUnlockedOnce = false;
  }

  init(data) {
    this.localId = data?.localId || 'player_local';
  }

  create() {
    this.session = createOfflineSession({ localId: this.localId, localName: 'You' });
    this.cameras.main.setBackgroundColor(CONFIG.HUD_BG_COLOR);

    this.audio = this.registry.get('audio') || null;
    if (this.audio) {
      this.audio.attachScene(this);
      this.audio.music(true);
    }

    this.buildArenaWorld();
    this.buildInputs();
    this.buildHud();
    this.syncViews(true);
    this.applyCameraLayout();

    const localChef = this.session.getChefById(this.localId);
    if (localChef) {
      this.cameras.main.centerOn(localChef.x, localChef.y);
      this.mouseWorld.set(localChef.x + 120, localChef.y);
      if (this.audio) this.audio.setListener(localChef.x, localChef.y);
    }

    this.scale.on('resize', this.handleResize, this);
    this.events.once('shutdown', () => {
      this.scale.off('resize', this.handleResize, this);
    });

    // Expose read-only test handle in dev builds only (never mutates rules)
    if (import.meta.env?.DEV) {
      window.__KITCHEN_WAR__ = {
        getState: () => this.session.state,
        getLocalChef: () => this.session.getChefById(this.localId),
        getLeaderboard: () => this.session.getLeaderboard(),
        forceTimeRemaining: (t) => {
          this.session.state.timeRemaining = t;
        },
      };
    }

    // First interactive playable frame is ready: notify Playgama Bridge.
    sendGameReady();
  }

  setPlatformPaused(isPaused) {
    this.pausedByPlatform = !!isPaused;
  }

  buildArenaWorld() {
    const w = CONFIG.ARENA_WIDTH;
    const h = CONFIG.ARENA_HEIGHT;
    const wt = CONFIG.WALL_THICKNESS;

    // Outer background tile subtly extends beyond walls for ultrawide screens (no bare bars)
    this.add
      .tileSprite(w * 0.5, h * 0.5, w + 1600, h + 1600, 'floor_arena')
      .setDepth(-10)
      .setTint(0x9b8075);

    // Inner playable kitchen floor
    this.add.tileSprite(w * 0.5, h * 0.5, w, h, 'floor_arena').setDepth(0);

    // Perimeter brick walls (wall_edge.svg is 256x128 with 2 brick rows; scale 0.5 fits 64px border)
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

    // Crisp wall inner frame line so bounds read immediately
    const border = this.add.graphics().setDepth(11);
    border.lineStyle(5, 0x3a2430, 1);
    border.strokeRect(wt, wt, w - wt * 2, h - wt * 2);

    // Subtle center arena ring for spatial orientation
    const center = this.add.graphics().setDepth(1);
    center.lineStyle(6, 0xd9bb91, 0.55);
    center.strokeCircle(w * 0.5, h * 0.5, 220);
    center.strokeCircle(w * 0.5, h * 0.5, 520);
    center.lineStyle(3, 0xd9bb91, 0.3);
    center.strokeCircle(w * 0.5, h * 0.5, 8);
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
    });

    this.input.on('pointermove', (pointer) => {
      this.pointerActive = true;
      this.cameras.main.getWorldPoint(pointer.x, pointer.y, this.mouseWorld);
    });

    this.input.on('pointerdown', (pointer) => {
      if (this.audio && !this.audioUnlockedOnce) {
        this.audioUnlockedOnce = true;
        this.audio.unlock();
      }
      if (pointer.leftButtonDown()) {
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

  buildHud() {
    const labelStyle = {
      fontFamily: 'Trebuchet MS, Segoe UI, system-ui, sans-serif',
      fontSize: '18px',
      fontStyle: 'bold',
      color: '#fff8ec',
      stroke: '#3a2430',
      strokeThickness: 5,
    };

    const panelBg = this.add.graphics().setScrollFactor(0).setDepth(100);
    const hpBack = this.add.image(0, 0, 'ui_bar_back').setOrigin(0, 0.5).setScrollFactor(0).setDepth(101);
    const hpFill = this.add.image(0, 0, 'ui_bar_fill').setOrigin(0, 0.5).setScrollFactor(0).setDepth(102);

    const hpText = this.add.text(0, 0, '100', { ...labelStyle, fontSize: '15px' }).setOrigin(0.5).setScrollFactor(0).setDepth(103);
    const scoreText = this.add.text(0, 0, 'Score: 0', { ...labelStyle, fontSize: '22px', color: '#ffe066' }).setScrollFactor(0).setDepth(101);
    const panText = this.add.text(0, 0, 'Pan: 100%', { ...labelStyle, fontSize: '16px', color: '#ffd9b3' }).setScrollFactor(0).setDepth(101);
    const clockText = this.add.text(0, 0, '3:00', { ...labelStyle, fontSize: '28px', color: '#ffffff' }).setOrigin(0.5, 0).setScrollFactor(0).setDepth(101);

    const lbBg = this.add.graphics().setScrollFactor(0).setDepth(100);
    const lbText = this.add.text(0, 0, '', { ...labelStyle, fontSize: '15px', lineSpacing: 5 }).setOrigin(1, 0).setScrollFactor(0).setDepth(101);

    const respawnText = this.add
      .text(0, 0, '', { ...labelStyle, fontSize: '34px', color: '#ffe066', align: 'center' })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(120)
      .setVisible(false);

    const hintText = this.add
      .text(0, 0, 'Mouse (or WASD) to move  •  Click / Space to swing', {
        ...labelStyle,
        fontSize: '15px',
        color: '#f3dfc0',
      })
      .setOrigin(0.5, 1)
      .setScrollFactor(0)
      .setDepth(101);

    // Round-over modal container (hidden until match ends)
    const modal = this.add.container(0, 0).setScrollFactor(0).setDepth(200).setVisible(false);
    const dim = this.add.rectangle(0, 0, 100, 100, 0x24141d, 0.72);
    const card = this.add.graphics();
    const crown = this.add.image(0, -145, 'ui_crown').setScale(0.32);
    const modalTitle = this.add
      .text(0, -90, 'Round Over!', { ...labelStyle, fontSize: '36px', color: '#ffe066' })
      .setOrigin(0.5);
    const modalSub = this.add
      .text(0, -35, '', { ...labelStyle, fontSize: '19px', align: 'center', lineSpacing: 6 })
      .setOrigin(0.5, 0);
    const btnBg = this.add.image(0, 145, 'ui_button').setScale(0.58).setInteractive({ useHandCursor: true });
    const btnText = this.add
      .text(0, 141, 'Play Again', { ...labelStyle, fontSize: '24px', color: '#fff8ec' })
      .setOrigin(0.5);

    btnBg.on('pointerdown', (pointer, lx, ly, event) => {
      event.stopPropagation();
      this.pendingSwingClick = false;
      if (this.audio) {
        this.audio.unlock();
        this.audio.play('button');
      }
      this.restartRound();
    });
    btnBg.on('pointerover', () => btnBg.setScale(0.61));
    btnBg.on('pointerout', () => btnBg.setScale(0.58));

    modal.add([dim, card, crown, modalTitle, modalSub, btnBg, btnText]);

    // Separate Music & Effects toggle pills (vector drawn — no emoji per Playgama 4.3.2)
    const musicBtn = this.createAudioTogglePill('BGM', () => {
      if (!this.audio) return;
      this.audio.unlock();
      this.audio.setMusicEnabled(!this.audio.isMusicEnabled());
      this.audio.play('button');
      this.updateAudioToggles();
    });
    const sfxBtn = this.createAudioTogglePill('SFX', () => {
      if (!this.audio) return;
      this.audio.unlock();
      const next = !this.audio.isSfxEnabled();
      this.audio.setSfxEnabled(next);
      if (next) this.audio.play('button');
      this.updateAudioToggles();
    });

    this.hudRefs = {
      panelBg,
      hpBack,
      hpFill,
      hpText,
      scoreText,
      panText,
      clockText,
      lbBg,
      lbText,
      respawnText,
      hintText,
      modal,
      dim,
      card,
      modalTitle,
      modalSub,
      musicBtn,
      sfxBtn,
    };

    this.updateAudioToggles();
    this.layoutHud();
  }

  createAudioTogglePill(tag, onToggle) {
    const container = this.add.container(0, 0).setScrollFactor(0).setDepth(105);
    const bg = this.add.graphics();
    const label = this.add
      .text(0, 0, tag, {
        fontFamily: 'Trebuchet MS, Segoe UI, system-ui, sans-serif',
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#fff8ec',
        stroke: '#3a2430',
        strokeThickness: 3,
      })
      .setOrigin(0.5);
    const hit = this.add.rectangle(0, 0, 58, 30, 0x000000, 0).setInteractive({ useHandCursor: true });
    hit.on('pointerdown', (pointer, lx, ly, event) => {
      event.stopPropagation();
      this.pendingSwingClick = false;
      onToggle();
    });
    container.add([bg, label, hit]);
    return { container, bg, label, tag };
  }

  updateAudioToggles() {
    if (!this.hudRefs) return;
    const paint = (pill, enabled) => {
      pill.bg.clear();
      pill.bg.fillStyle(enabled ? 0x2e8b57 : 0x6f4b56, 0.92);
      pill.bg.lineStyle(2.5, 0x3a2430, 1);
      pill.bg.fillRoundedRect(-29, -15, 58, 30, 12);
      pill.bg.strokeRoundedRect(-29, -15, 58, 30, 12);
      if (!enabled) {
        pill.bg.lineStyle(2.5, 0xffc08a, 0.95);
        pill.bg.lineBetween(-22, 10, 22, -10);
      }
      pill.label.setAlpha(enabled ? 1 : 0.72);
    };
    paint(this.hudRefs.musicBtn, this.audio ? this.audio.isMusicEnabled() : true);
    paint(this.hudRefs.sfxBtn, this.audio ? this.audio.isSfxEnabled() : true);
  }

  layoutHud() {
    if (!this.hudRefs) return;
    const { width, height } = this.scale;
    const pad = 16;

    // Enforce max 2:1 HUD horizontal play-area framing on ultrawide desktops
    const maxPlayW = Math.min(width, height * CONFIG.MAX_DESKTOP_ASPECT);
    const leftEdge = (width - maxPlayW) * 0.5;
    const rightEdge = leftEdge + maxPlayW;

    const {
      panelBg,
      hpBack,
      hpFill,
      hpText,
      scoreText,
      panText,
      clockText,
      lbBg,
      lbText,
      respawnText,
      hintText,
      modal,
      dim,
      card,
    } = this.hudRefs;

    const barScale = Math.min(0.72, Math.max(0.48, maxPlayW / 1800));
    const barW = 320 * barScale;

    panelBg.clear();
    panelBg.fillStyle(0x2a1822, 0.72);
    panelBg.lineStyle(3, 0x3a2430, 1);
    panelBg.fillRoundedRect(leftEdge + pad, pad, Math.max(200, barW + 24), 98, 16);
    panelBg.strokeRoundedRect(leftEdge + pad, pad, Math.max(200, barW + 24), 98, 16);

    hpBack.setPosition(leftEdge + pad + 12, pad + 26).setScale(barScale);
    hpFill.setPosition(leftEdge + pad + 12 + 12 * barScale, pad + 26).setScale(barScale);
    hpText.setPosition(leftEdge + pad + 12 + barW * 0.5, pad + 26);
    scoreText.setPosition(leftEdge + pad + 14, pad + 46);
    panText.setPosition(leftEdge + pad + 14, pad + 73);

    clockText.setPosition(width * 0.5, pad + 6);

    lbBg.clear();
    lbBg.fillStyle(0x2a1822, 0.72);
    lbBg.lineStyle(3, 0x3a2430, 1);
    lbBg.fillRoundedRect(rightEdge - pad - 208, pad, 208, 146, 16);
    lbBg.strokeRoundedRect(rightEdge - pad - 208, pad, 208, 146, 16);
    lbText.setPosition(rightEdge - pad - 12, pad + 10);

    // Music & Effects toggles neatly tucked below leaderboard panel
    this.hudRefs.sfxBtn.container.setPosition(rightEdge - pad - 29, pad + 168);
    this.hudRefs.musicBtn.container.setPosition(rightEdge - pad - 95, pad + 168);

    respawnText.setPosition(width * 0.5, height * 0.5);
    hintText.setPosition(width * 0.5, height - 14);

    modal.setPosition(width * 0.5, height * 0.5);
    dim.setSize(width, height);
    card.clear();
    card.fillStyle(0xf3dfc0, 1);
    card.lineStyle(6, 0x3a2430, 1);
    card.fillRoundedRect(-210, -170, 420, 360, 26);
    card.strokeRoundedRect(-210, -170, 420, 360, 26);
  }

  applyCameraLayout() {
    const { width, height } = this.scale;
    const effectiveW = Math.min(width, height * CONFIG.MAX_DESKTOP_ASPECT);
    const zoomX = effectiveW / CONFIG.BASE_VIEW_WIDTH;
    const zoomY = height / CONFIG.BASE_VIEW_HEIGHT;
    const zoom = Phaser.Math.Clamp(Math.min(zoomX, zoomY), CONFIG.CAMERA_ZOOM_MIN, CONFIG.CAMERA_ZOOM_MAX);
    this.cameras.main.setZoom(zoom);
  }

  handleResize() {
    this.applyCameraLayout();
    this.layoutHud();
  }

  readLocalInput() {
    const localChef = this.session.getChefById(this.localId);
    if (!localChef || !localChef.alive || this.session.state.phase !== MATCH_PHASE.PLAYING) {
      this.pendingSwingClick = false;
      return { mx: 0, my: 0, angle: localChef ? localChef.angle : 0, swing: false };
    }

    // Aim using current pointer in world space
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
      if (dist > 4) {
        angle = Math.atan2(dy, dx);
      }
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

    return { mx, my, angle, swing };
  }

  restartRound() {
    this.session.startNewRound();
    if (this.hudRefs?.modal) {
      this.hudRefs.modal.setVisible(false);
    }
    if (this.audio) {
      this.audio.play('start');
    }
    this.syncViews(true);
    this.updateHud();
  }

  createChefView(chef) {
    const isLocal = chef.id === this.localId;

    const ring = this.add.graphics().setDepth(CONFIG.CHEF_DEPTH - 2);
    if (isLocal) {
      ring.lineStyle(5, CONFIG.RING_COLOR, 0.95);
      ring.strokeCircle(0, 0, CONFIG.CHEF_RADIUS + 14);
    } else {
      ring.setVisible(false);
    }

    const shieldRing = this.add.graphics().setDepth(CONFIG.CHEF_DEPTH - 1);
    shieldRing.lineStyle(4, CONFIG.SHIELD_RING_COLOR, 0.9);
    shieldRing.strokeCircle(0, 0, CONFIG.CHEF_RADIUS + 20);
    shieldRing.setVisible(false);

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

    const labelStr = chef.isBot ? `${chef.name} [BOT]` : chef.name;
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

    return { ring, shieldRing, sprite, pan, label, hpBar };
  }

  spawnHitFx(x, y, scale = 0.28) {
    const fx = this.add
      .image(x, y, 'fx_hit')
      .setScale(scale * 0.5)
      .setRotation(Math.random() * Math.PI * 2)
      .setDepth(CONFIG.PAN_DEPTH + 6);

    this.tweens.add({
      targets: fx,
      scale: scale * 1.15,
      alpha: 0,
      duration: 210,
      ease: 'Quad.easeOut',
      onComplete: () => fx.destroy(),
    });
  }

  handleSimEvents(events) {
    for (const ev of events) {
      if (ev.type === SIM_EVENT.SWING_STARTED) {
        if (this.audio) this.audio.play('swing', ev.x, ev.y);
      } else if (ev.type === SIM_EVENT.INGREDIENT_COLLECTED) {
        if (this.audio && ev.chefId === this.localId) {
          this.audio.play('collect');
        }
      } else if (ev.type === SIM_EVENT.HIT) {
        this.spawnHitFx(ev.x, ev.y, 0.28);
        if (this.audio) this.audio.play('hit', ev.x, ev.y);
      } else if (ev.type === SIM_EVENT.DEFEAT) {
        this.spawnHitFx(ev.x, ev.y, 0.52);
        if (this.audio) this.audio.play('defeat', ev.x, ev.y);
      } else if (ev.type === SIM_EVENT.RESPAWN) {
        if (this.audio && ev.chefId === this.localId) {
          this.audio.play('respawn');
        }
      } else if (ev.type === SIM_EVENT.ROUND_OVER) {
        if (this.audio) {
          const youWon = ev.winnerId === this.localId;
          this.audio.play(youWon ? 'win' : 'lose');
        }
        this.showRoundOver(ev.ranking);
      }
    }
  }

  showRoundOver(ranking) {
    if (!this.hudRefs) return;
    const winner = ranking[0];
    const youWon = winner && winner.id === this.localId;
    this.hudRefs.modalTitle.setText(youWon ? 'You Won!' : `${winner ? winner.name : 'Chef'} Wins!`);

    const lines = ranking.slice(0, 5).map((r, i) => {
      const tag = r.isBot ? ' [BOT]' : ' (YOU)';
      return `${i + 1}. ${r.name}${tag}  —  ${r.score} pts`;
    });
    this.hudRefs.modalSub.setText(lines.join('\n'));
    this.hudRefs.modal.setVisible(true);
  }

  syncViews(snapCamera = false) {
    const state = this.session.state;

    // Ingredients
    const activeIngIds = new Set();
    for (const ing of state.ingredients) {
      activeIngIds.add(ing.id);
      let view = this.ingredientViews.get(ing.id);
      if (!view) {
        view = this.add
          .image(ing.x, ing.y, `ing_${ing.type}`)
          .setDisplaySize(CONFIG.INGREDIENT_DISPLAY_SIZE, CONFIG.INGREDIENT_DISPLAY_SIZE)
          .setDepth(5);
        this.ingredientViews.set(ing.id, view);
      }
      const bob = Math.sin(state.elapsed * 3.5 + ing.bobOffset) * 3.5;
      view.setPosition(ing.x, ing.y + bob);
      view.setAlpha(ing.pickupDelay > 0 ? 0.65 : 1);
    }
    for (const [id, view] of this.ingredientViews) {
      if (!activeIngIds.has(id)) {
        view.destroy();
        this.ingredientViews.delete(id);
      }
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
      view.shieldRing.setVisible(visible && chef.spawnProtect > 0);

      if (!visible) continue;

      const bob = chef.moving ? Math.sin(chef.walkPhase) * CONFIG.WALK_BOB_AMP : 0;
      view.sprite
        .setPosition(chef.x, chef.y)
        .setRotation(chef.angle)
        .setScale(baseChefScale * (1 + bob), baseChefScale * (1 - bob * 0.6));

      // Phaser 4 TintModes API (setTintFill is deprecated no-op in Phaser 4)
      if (chef.hitFlash > 0) {
        view.sprite.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL);
      } else {
        view.sprite.clearTint().setTintMode(Phaser.TintModes.MULTIPLY);
      }

      view.sprite.setAlpha(
        chef.spawnProtect > 0 ? 0.72 + Math.sin(state.elapsed * 20) * 0.2 : 1
      );

      // Exact pan pose matching pure simulation hitbox
      const pose = getPanWorldPose(chef);
      view.pan
        .setPosition(pose.pivotX, pose.pivotY)
        .setRotation(pose.panAngle)
        .setScale(pose.scale);

      view.ring.setPosition(chef.x, chef.y);
      if (chef.spawnProtect > 0) {
        const pulse = 0.96 + Math.sin(state.elapsed * 14) * 0.08;
        view.shieldRing.setPosition(chef.x, chef.y).setScale(pulse);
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

    // Smooth camera follow on local player & keep spatial audio listener synced
    const localChef = this.session.getChefById(this.localId);
    if (localChef) {
      if (this.audio) {
        this.audio.setListener(localChef.x, localChef.y);
      }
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

  updateHud() {
    if (!this.hudRefs) return;
    const localChef = this.session.getChefById(this.localId);
    const state = this.session.state;

    if (localChef) {
      const ratio = Phaser.Math.Clamp(localChef.hp / localChef.maxHp, 0, 1);
      const cropW = Math.max(0, 296 * ratio);
      this.hudRefs.hpFill.setCrop(0, 0, cropW, 24);
      this.hudRefs.hpText.setText(`${Math.ceil(localChef.hp)} / ${localChef.maxHp}`);
      this.hudRefs.scoreText.setText(`Score: ${localChef.score}`);
      this.hudRefs.panText.setText(`Pan: ${Math.round(localChef.panScale * 100)}%`);

      if (!localChef.alive && state.phase === MATCH_PHASE.PLAYING) {
        this.hudRefs.respawnText.setText(`Respawning in ${Math.max(1, Math.ceil(localChef.respawnTimer))}...`);
        this.hudRefs.respawnText.setVisible(true);
      } else {
        this.hudRefs.respawnText.setVisible(false);
      }
    }

    this.hudRefs.clockText.setText(formatClock(state.timeRemaining));

    const ranking = this.session.getLeaderboard();
    const lines = ranking.slice(0, 5).map((c, i) => {
      const mark = c.id === this.localId ? '▸ ' : `${i + 1}. `;
      const name = c.name.length > 11 ? c.name.slice(0, 10) + '…' : c.name;
      return `${mark}${name}: ${c.score}`;
    });
    const myRank = ranking.findIndex((c) => c.id === this.localId);
    if (myRank >= 5 && localChef) {
      lines.push(`▸ #${myRank + 1} You: ${localChef.score}`);
    }
    this.hudRefs.lbText.setText(lines.join('\n'));
  }

  update(_time, delta) {
    if (this.pausedByPlatform) return;

    const frameDt = Math.min(delta / 1000, CONFIG.MAX_FRAME_DT);
    const input = this.readLocalInput();
    const events = this.session.step(frameDt, input);
    if (events.length > 0) {
      this.handleSimEvents(events);
    }

    this.syncViews(false);

    this.hudThrottle += frameDt;
    if (this.hudThrottle >= 0.08) {
      this.hudThrottle = 0;
      this.updateHud();
    }
  }
}
