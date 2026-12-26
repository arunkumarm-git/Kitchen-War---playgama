import { CONFIG } from '../config.js';
import {
  INGREDIENT_TYPES,
  POWERUP_TYPES,
  MATCH_PHASE,
  SIM_EVENT,
} from './constants.js';
import {
  circlesOverlap,
  clamp,
  clampToArena,
  distSq,
  getChefSpeed,
  getPanWorldPose,
  moveAngleToward,
} from './collision.js';
import {
  createArenaObstacles,
  isInPot,
  isPointBlocked,
  resolveObstacleCollisions,
} from './map.js';
import { createRng } from './rng.js';

function createChefEntity({ id, name, isBot, cuisine, x, y, angle }) {
  return {
    id,
    name,
    isBot,
    cuisine: cuisine || null,
    x,
    y,
    vx: 0,
    vy: 0,
    kbVx: 0,
    kbVy: 0,
    angle,
    alive: true,
    hp: CONFIG.MAX_HP,
    maxHp: CONFIG.MAX_HP,
    score: 0,
    kills: 0,
    deaths: 0,
    ingredientsCount: 0,
    // Match telemetry for quests & achievements
    totalIngredientsPicked: 0,
    powerupsPicked: 0,
    rushScore: 0,
    maxPanScale: CONFIG.PAN_MIN_SCALE,
    luckyPicked: 0,
    critsLanded: 0,
    panScale: CONFIG.PAN_MIN_SCALE,
    swingActive: false,
    swingTimer: 0,
    swingCooldown: 0,
    swingBuffer: 0,
    swingId: 0,
    hitIds: new Set(),
    clashIds: new Set(),
    respawnTimer: 0,
    spawnProtect: CONFIG.SPAWN_PROTECT_TIME,
    hitFlash: 0,
    stoveCooldown: 0,
    fireHitCooldown: 0,
    // Dash / Dodge roll
    dashTimer: 0,
    dashCooldown: 0,
    dashIframes: 0,
    dashDirX: 1,
    dashDirY: 0,
    // Snack combo
    comboCount: 0,
    comboTimer: 0,
    snackSpeedTimer: 0,
    // Power-up states
    hasShield: false,
    speedTimer: 0,
    magnetTimer: 0,
    giantPanTimer: 0,
    fireTimer: 0,
    fireDropTimer: 0,
    freezeTimer: 0,
    // Visual / streak metadata
    inPot: false,
    streakCount: 0,
    streakTimer: 0,
    walkPhase: 0,
    moving: false,
  };
}

/**
 * Pure game simulation: no Phaser, no DOM, no network imports.
 * Shared by offline mode, MenuScene live preview, and Milestone 3 multiplayer host.
 */
export function createSimulation({
  seed = Date.now(),
  players = [],
  skipCountdown = false,
} = {}) {
  const rng = createRng(seed >>> 0);
  const obstacles = createArenaObstacles();
  const hazardBuf = [];

  const state = {
    seed: seed >>> 0,
    phase: skipCountdown ? MATCH_PHASE.PLAYING : MATCH_PHASE.COUNTDOWN,
    round: 1,
    countdownBeat: CONFIG.COUNTDOWN_SECONDS,
    countdownTimer: CONFIG.COUNTDOWN_BEAT_DURATION,
    timeRemaining: CONFIG.MATCH_DURATION,
    rushActive: false,
    elapsed: 0,
    ingredientSpawnTimer: 0,
    powerupSpawnTimer: 0,
    nextIngredientId: 1,
    nextPowerupId: 1,
    nextFirePatchId: 1,
    obstacles,
    chefs: [],
    ingredients: [],
    powerups: [],
    firePatches: [],
    stoveFlareState: 'idle', // 'idle' | 'warn' | 'active'
    stoveFlareTimer: CONFIG.STOVE_FLARE_CYCLE,
    winnerId: null,
  };

  function findOpenPoint(radius, margin, extraPad = CONFIG.OBSTACLES.SPAWN_CLEARANCE) {
    const minX = CONFIG.WALL_THICKNESS + margin;
    const maxX = CONFIG.ARENA_WIDTH - CONFIG.WALL_THICKNESS - margin;
    const minY = CONFIG.WALL_THICKNESS + margin;
    const maxY = CONFIG.ARENA_HEIGHT - CONFIG.WALL_THICKNESS - margin;

    for (let attempt = 0; attempt < 28; attempt++) {
      const x = rng.range(minX, maxX);
      const y = rng.range(minY, maxY);
      if (isPointBlocked(x, y, radius, state.obstacles, extraPad)) continue;
      let inFire = false;
      for (const fp of state.firePatches) {
        if (circlesOverlap(x, y, radius, fp.x, fp.y, fp.radius + 14)) {
          inFire = true;
          break;
        }
      }
      if (!inFire) return { x, y };
    }
    return { x: CONFIG.ARENA_WIDTH * 0.5, y: CONFIG.ARENA_HEIGHT * 0.5 };
  }

  function pickSafeSpawn(excludeId = null) {
    let best = findOpenPoint(CONFIG.CHEF_RADIUS, CONFIG.SPAWN_MARGIN, 48);
    let bestScore = -1;

    for (let i = 0; i < CONFIG.SPAWN_CANDIDATES; i++) {
      const pt = findOpenPoint(CONFIG.CHEF_RADIUS, CONFIG.SPAWN_MARGIN, 48);
      let minDSq = Infinity;
      for (const other of state.chefs) {
        if (!other.alive || other.id === excludeId) continue;
        const d = distSq(pt.x, pt.y, other.x, other.y);
        if (d < minDSq) minDSq = d;
      }
      if (minDSq === Infinity) return pt;
      if (minDSq > bestScore) {
        bestScore = minDSq;
        best = pt;
      }
    }
    return best;
  }

  function spawnIngredient(x, y, type = null, pickupDelay = 0, vx = 0, vy = 0, isGolden = false, isLucky = false) {
    if (state.ingredients.length >= CONFIG.MAX_INGREDIENTS) return null;
    const ing = {
      id: state.nextIngredientId++,
      type: type || rng.pick(INGREDIENT_TYPES),
      x,
      y,
      vx,
      vy,
      isGolden,
      isLucky,
      pickupDelay,
      bobOffset: rng.range(0, Math.PI * 2),
    };
    clampToArena(ing, CONFIG.INGREDIENT_RADIUS);
    resolveObstacleCollisions(ing, CONFIG.INGREDIENT_RADIUS + 4, state.obstacles);
    state.ingredients.push(ing);
    return ing;
  }

  function spawnRandomIngredient() {
    const pt = findOpenPoint(CONFIG.INGREDIENT_RADIUS, CONFIG.INGREDIENT_SPAWN_MARGIN, 22);
    const roll = rng.next();
    const isLucky = roll < CONFIG.LUCKY_INGREDIENT_CHANCE;
    const isGolden = !isLucky && state.rushActive && rng.next() < CONFIG.GOLDEN_INGREDIENT_CHANCE;
    return spawnIngredient(pt.x, pt.y, null, 0, 0, 0, isGolden, isLucky);
  }

  function spawnRandomPowerup(forcedType = null) {
    if (state.powerups.length >= CONFIG.POWERUPS.MAX_ACTIVE) return null;
    const pt = findOpenPoint(CONFIG.POWERUPS.RADIUS, CONFIG.INGREDIENT_SPAWN_MARGIN, 34);
    const p = {
      id: state.nextPowerupId++,
      type: forcedType || rng.pick(POWERUP_TYPES),
      x: pt.x,
      y: pt.y,
      bobOffset: rng.range(0, Math.PI * 2),
    };
    state.powerups.push(p);
    return p;
  }

  function clearChefBuffs(chef) {
    chef.hasShield = false;
    chef.speedTimer = 0;
    chef.magnetTimer = 0;
    chef.giantPanTimer = 0;
    chef.fireTimer = 0;
    chef.fireDropTimer = 0;
    chef.freezeTimer = 0;
    chef.stoveCooldown = 0;
    chef.fireHitCooldown = 0;
    chef.dashTimer = 0;
    chef.dashCooldown = 0;
    chef.dashIframes = 0;
    chef.comboCount = 0;
    chef.comboTimer = 0;
    chef.snackSpeedTimer = 0;
    chef.inPot = false;
  }

  function initRoster(roster) {
    state.chefs = [];
    const cx = CONFIG.ARENA_WIDTH * 0.5;
    const cy = CONFIG.ARENA_HEIGHT * 0.5;
    const ringRadius = 310; // completely clear inside the 4 pots
    const total = Math.max(1, roster.length);

    roster.forEach((p, idx) => {
      const a = (idx / total) * Math.PI * 2;
      state.chefs.push(
        createChefEntity({
          id: p.id,
          name: p.name,
          isBot: !!p.isBot,
          cuisine: p.cuisine || null,
          x: cx + Math.cos(a) * ringRadius,
          y: cy + Math.sin(a) * ringRadius,
          angle: a + Math.PI,
        })
      );
    });
  }

  function resetRound(events = [], keepRoster = true) {
    state.phase = skipCountdown ? MATCH_PHASE.PLAYING : MATCH_PHASE.COUNTDOWN;
    state.countdownBeat = CONFIG.COUNTDOWN_SECONDS;
    state.countdownTimer = CONFIG.COUNTDOWN_BEAT_DURATION;
    state.timeRemaining = CONFIG.MATCH_DURATION;
    state.rushActive = false;
    state.ingredientSpawnTimer = 0;
    state.powerupSpawnTimer = 0;
    state.winnerId = null;
    state.ingredients = [];
    state.powerups = [];
    state.firePatches = [];
    state.stoveFlareState = 'idle';
    state.stoveFlareTimer = CONFIG.STOVE_FLARE_CYCLE;
    state.nextIngredientId = 1;
    state.nextPowerupId = 1;
    state.nextFirePatchId = 1;

    if (keepRoster && state.chefs.length > 0) {
      const cx = CONFIG.ARENA_WIDTH * 0.5;
      const cy = CONFIG.ARENA_HEIGHT * 0.5;
      const ringRadius = 310;
      state.chefs.forEach((chef, idx) => {
        const a = (idx / state.chefs.length) * Math.PI * 2;
        chef.x = cx + Math.cos(a) * ringRadius;
        chef.y = cy + Math.sin(a) * ringRadius;
        chef.vx = 0;
        chef.vy = 0;
        chef.kbVx = 0;
        chef.kbVy = 0;
        chef.angle = a + Math.PI;
        chef.alive = true;
        chef.hp = CONFIG.MAX_HP;
        chef.score = 0;
        chef.kills = 0;
        chef.deaths = 0;
        chef.ingredientsCount = 0;
        chef.totalIngredientsPicked = 0;
        chef.powerupsPicked = 0;
        chef.rushScore = 0;
        chef.maxPanScale = CONFIG.PAN_MIN_SCALE;
        chef.luckyPicked = 0;
        chef.critsLanded = 0;
        chef.panScale = CONFIG.PAN_MIN_SCALE;
        chef.swingActive = false;
        chef.swingTimer = 0;
        chef.swingCooldown = 0;
        chef.swingBuffer = 0;
        chef.hitIds.clear();
        chef.clashIds.clear();
        chef.respawnTimer = 0;
        chef.spawnProtect = CONFIG.SPAWN_PROTECT_TIME;
        chef.hitFlash = 0;
        chef.streakCount = 0;
        chef.streakTimer = 0;
        chef.walkPhase = 0;
        chef.moving = false;
        clearChefBuffs(chef);
      });
    } else {
      initRoster(players);
    }

    for (let i = 0; i < CONFIG.TARGET_INGREDIENTS; i++) {
      spawnRandomIngredient();
    }
    for (let i = 0; i < CONFIG.POWERUPS.INITIAL_COUNT; i++) {
      spawnRandomPowerup();
    }

    events.push({ type: SIM_EVENT.ROUND_STARTED, round: state.round });
    if (state.phase === MATCH_PHASE.COUNTDOWN) {
      events.push({ type: SIM_EVENT.COUNTDOWN, beat: state.countdownBeat });
    } else {
      events.push({ type: SIM_EVENT.MATCH_STARTED, round: state.round });
    }
  }

  function startNewRound() {
    const events = [];
    state.round += 1;
    resetRound(events, true);
    return events;
  }

  function getLeaderboard() {
    return [...state.chefs].sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.kills !== a.kills) return b.kills - a.kills;
      return a.deaths - b.deaths;
    });
  }

  function triggerSwing(chef, events) {
    chef.swingActive = true;
    chef.swingTimer = 0;
    chef.swingCooldown = CONFIG.SWING_COOLDOWN;
    chef.swingBuffer = 0;
    chef.swingId += 1;
    chef.hitIds.clear();
    chef.clashIds.clear();
    chef.spawnProtect = 0;

    chef.kbVx += Math.cos(chef.angle) * CONFIG.SWING_LUNGE_SPEED;
    chef.kbVy += Math.sin(chef.angle) * CONFIG.SWING_LUNGE_SPEED;

    events.push({
      type: SIM_EVENT.SWING_STARTED,
      chefId: chef.id,
      x: chef.x,
      y: chef.y,
      angle: chef.angle,
    });
  }

  function handleDefeat(victim, attacker, events, cause = 'pan') {
    victim.alive = false;
    victim.hp = 0;
    victim.deaths += 1;
    victim.respawnTimer = CONFIG.RESPAWN_TIME;
    victim.swingActive = false;
    victim.swingBuffer = 0;
    victim.vx = 0;
    victim.vy = 0;
    victim.kbVx = 0;
    victim.kbVy = 0;
    victim.streakCount = 0;
    victim.streakTimer = 0;

    if (attacker && attacker.id !== victim.id) {
      attacker.score += CONFIG.KILL_SCORE;
      if (state.rushActive) attacker.rushScore += CONFIG.KILL_SCORE;
      attacker.kills += 1;
      attacker.streakCount = attacker.streakTimer > 0 ? attacker.streakCount + 1 : 1;
      attacker.streakTimer = CONFIG.STREAK_WINDOW;
      if (attacker.streakCount >= 2) {
        events.push({
          type: SIM_EVENT.STREAK,
          chefId: attacker.id,
          count: attacker.streakCount,
          x: attacker.x,
          y: attacker.y,
        });
      }
    }

    const dropCount = Math.floor(victim.ingredientsCount * CONFIG.DROP_FRACTION);
    for (let i = 0; i < dropCount; i++) {
      const a = rng.range(0, Math.PI * 2);
      const speed = rng.range(CONFIG.DROP_SCATTER_MIN, CONFIG.DROP_SCATTER_MAX) * 2.2;
      spawnIngredient(
        victim.x,
        victim.y,
        rng.pick(INGREDIENT_TYPES),
        CONFIG.DROP_PICKUP_DELAY,
        Math.cos(a) * speed,
        Math.sin(a) * speed,
        false
      );
    }

    victim.ingredientsCount = 0;
    victim.panScale = CONFIG.PAN_MIN_SCALE;
    clearChefBuffs(victim);

    events.push({
      type: SIM_EVENT.DEFEAT,
      victimId: victim.id,
      victimName: victim.name,
      attackerId: attacker ? attacker.id : null,
      attackerName: attacker ? attacker.name : null,
      cause,
      x: victim.x,
      y: victim.y,
      dropped: dropCount,
    });
  }

  function applyPowerup(chef, type, events) {
    switch (type) {
      case 'speed':
        chef.speedTimer = CONFIG.POWERUPS.SPEED_DURATION;
        break;
      case 'shield':
        chef.hasShield = true;
        break;
      case 'magnet':
        chef.magnetTimer = CONFIG.POWERUPS.MAGNET_DURATION;
        break;
      case 'giant_pan':
        chef.giantPanTimer = CONFIG.POWERUPS.GIANT_PAN_DURATION;
        break;
      case 'fire':
        chef.fireTimer = CONFIG.POWERUPS.FIRE_DURATION;
        chef.fireDropTimer = 0.05; // drop first sizzling patch right away
        break;
      case 'freeze': {
        const rSq = CONFIG.POWERUPS.FREEZE_WAVE_RADIUS * CONFIG.POWERUPS.FREEZE_WAVE_RADIUS;
        const frozenTargets = [];
        let closestEnemy = null;
        let closestDSq = Infinity;

        for (const other of state.chefs) {
          if (!other.alive || other.id === chef.id) continue;
          const d = distSq(chef.x, chef.y, other.x, other.y);
          if (d < closestDSq) {
            closestDSq = d;
            closestEnemy = other;
          }
          if (d <= rSq) {
            other.freezeTimer = CONFIG.POWERUPS.FREEZE_DURATION;
            frozenTargets.push({ id: other.id, x: other.x, y: other.y });
          }
        }

        // Always freeze at least the single closest living enemy even if outside the wave radius
        if (frozenTargets.length === 0 && closestEnemy) {
          closestEnemy.freezeTimer = CONFIG.POWERUPS.FREEZE_DURATION;
          frozenTargets.push({ id: closestEnemy.id, x: closestEnemy.x, y: closestEnemy.y });
        }

        events.push({
          type: SIM_EVENT.FREEZE_WAVE,
          chefId: chef.id,
          x: chef.x,
          y: chef.y,
          radius: CONFIG.POWERUPS.FREEZE_WAVE_RADIUS,
          targets: frozenTargets,
        });
        break;
      }
      case 'health':
        chef.hp = Math.min(chef.maxHp, chef.hp + CONFIG.POWERUPS.HEALTH_AMOUNT);
        break;
      default:
        break;
    }

    events.push({
      type: SIM_EVENT.POWERUP_COLLECTED,
      chefId: chef.id,
      powerupType: type,
      x: chef.x,
      y: chef.y,
    });
    chef.powerupsPicked += 1;
  }

  function step(dt, inputs = {}) {
    const events = [];
    const safeDt = clamp(dt, 0, CONFIG.MAX_FRAME_DT);
    state.elapsed += safeDt;

    if (state.phase === MATCH_PHASE.ROUND_OVER) {
      return events;
    }

    // Countdown phase: chefs can aim their pans, match starts on GO!
    if (state.phase === MATCH_PHASE.COUNTDOWN) {
      for (const chef of state.chefs) {
        const input = inputs[chef.id];
        if (input && Number.isFinite(input.angle)) {
          chef.angle = moveAngleToward(chef.angle, input.angle, CONFIG.CHEF_TURN_RATE * safeDt);
        }
      }
      state.countdownTimer -= safeDt;
      if (state.countdownTimer <= 0) {
        state.countdownBeat -= 1;
        state.countdownTimer = CONFIG.COUNTDOWN_BEAT_DURATION;
        if (state.countdownBeat > 0) {
          events.push({ type: SIM_EVENT.COUNTDOWN, beat: state.countdownBeat });
        } else {
          state.phase = MATCH_PHASE.PLAYING;
          events.push({ type: SIM_EVENT.MATCH_STARTED, round: state.round });
        }
      }
      return events;
    }

    state.timeRemaining = Math.max(0, state.timeRemaining - safeDt);

    // Final 60s Kitchen Rush escalation
    if (!state.rushActive && state.timeRemaining <= CONFIG.FINAL_RUSH_TIME) {
      state.rushActive = true;
      events.push({ type: SIM_EVENT.RUSH_START });
    }

    // 1. Update fire patches & flaring stove cycle
    for (let i = state.firePatches.length - 1; i >= 0; i--) {
      state.firePatches[i].life -= safeDt;
      if (state.firePatches[i].life <= 0) {
        state.firePatches.splice(i, 1);
      }
    }

    state.stoveFlareTimer -= safeDt;
    if (state.stoveFlareTimer <= 0) {
      if (state.stoveFlareState === 'idle') {
        state.stoveFlareState = 'warn';
        state.stoveFlareTimer = CONFIG.STOVE_FLARE_WARN;
        events.push({ type: SIM_EVENT.STOVE_FLARE_WARN });
      } else if (state.stoveFlareState === 'warn') {
        state.stoveFlareState = 'active';
        state.stoveFlareTimer = CONFIG.STOVE_FLARE_DURATION;
        events.push({ type: SIM_EVENT.STOVE_FLARE_START });
      } else {
        state.stoveFlareState = 'idle';
        state.stoveFlareTimer = CONFIG.STOVE_FLARE_CYCLE;
        events.push({ type: SIM_EVENT.STOVE_FLARE_END });
      }
    }

    // 2. Update chefs (movement, buffs, obstacles, stove hazards, swing start)
    for (const chef of state.chefs) {
      if (chef.hitFlash > 0) chef.hitFlash = Math.max(0, chef.hitFlash - safeDt);
      if (chef.streakTimer > 0) {
        chef.streakTimer = Math.max(0, chef.streakTimer - safeDt);
        if (chef.streakTimer === 0) chef.streakCount = 0;
      }

      if (!chef.alive) {
        chef.respawnTimer -= safeDt;
        if (chef.respawnTimer <= 0) {
          const spot = pickSafeSpawn(chef.id);
          chef.x = spot.x;
          chef.y = spot.y;
          chef.alive = true;
          chef.hp = CONFIG.MAX_HP;
          chef.spawnProtect = CONFIG.SPAWN_PROTECT_TIME;
          chef.swingCooldown = 0;
          chef.swingActive = false;
          chef.swingBuffer = 0;
          chef.kbVx = 0;
          chef.kbVy = 0;
          clearChefBuffs(chef);
          events.push({
            type: SIM_EVENT.RESPAWN,
            chefId: chef.id,
            x: chef.x,
            y: chef.y,
          });
        }
        continue;
      }

      if (chef.spawnProtect > 0) chef.spawnProtect = Math.max(0, chef.spawnProtect - safeDt);
      if (chef.swingCooldown > 0) chef.swingCooldown = Math.max(0, chef.swingCooldown - safeDt);
      if (chef.speedTimer > 0) chef.speedTimer = Math.max(0, chef.speedTimer - safeDt);
      if (chef.magnetTimer > 0) chef.magnetTimer = Math.max(0, chef.magnetTimer - safeDt);
      if (chef.giantPanTimer > 0) chef.giantPanTimer = Math.max(0, chef.giantPanTimer - safeDt);
      if (chef.freezeTimer > 0) chef.freezeTimer = Math.max(0, chef.freezeTimer - safeDt);
      if (chef.stoveCooldown > 0) chef.stoveCooldown = Math.max(0, chef.stoveCooldown - safeDt);
      if (chef.fireHitCooldown > 0) chef.fireHitCooldown = Math.max(0, chef.fireHitCooldown - safeDt);
      if (chef.dashCooldown > 0) chef.dashCooldown = Math.max(0, chef.dashCooldown - safeDt);
      if (chef.dashTimer > 0) chef.dashTimer = Math.max(0, chef.dashTimer - safeDt);
      if (chef.dashIframes > 0) chef.dashIframes = Math.max(0, chef.dashIframes - safeDt);
      if (chef.snackSpeedTimer > 0) chef.snackSpeedTimer = Math.max(0, chef.snackSpeedTimer - safeDt);
      if (chef.comboTimer > 0) {
        chef.comboTimer = Math.max(0, chef.comboTimer - safeDt);
        if (chef.comboTimer === 0) chef.comboCount = 0;
      }

      // Fire trail spawning
      if (chef.fireTimer > 0) {
        chef.fireTimer = Math.max(0, chef.fireTimer - safeDt);
        chef.fireDropTimer -= safeDt;
        if (chef.fireDropTimer <= 0) {
          chef.fireDropTimer = CONFIG.POWERUPS.FIRE_PATCH_INTERVAL;
          state.firePatches.push({
            id: state.nextFirePatchId++,
            ownerId: chef.id,
            x: chef.x - Math.cos(chef.angle) * 20,
            y: chef.y - Math.sin(chef.angle) * 20,
            radius: CONFIG.POWERUPS.FIRE_PATCH_RADIUS,
            life: CONFIG.POWERUPS.FIRE_PATCH_LIFETIME,
            maxLife: CONFIG.POWERUPS.FIRE_PATCH_LIFETIME,
          });
        }
      }

      chef.inPot = isInPot(chef.x, chef.y, state.obstacles);

      const input = inputs[chef.id] || { mx: 0, my: 0, angle: chef.angle, swing: false, dash: false };
      if (Number.isFinite(input.angle)) {
        chef.angle = moveAngleToward(chef.angle, input.angle, CONFIG.CHEF_TURN_RATE * safeDt);
      }

      let mx = Number.isFinite(input.mx) ? input.mx : 0;
      let my = Number.isFinite(input.my) ? input.my : 0;
      const mag = Math.hypot(mx, my);
      if (mag > 1) {
        mx /= mag;
        my /= mag;
      }

      // Trigger Dash / Dodge roll (cannot dash while frozen)
      if (input.dash && chef.dashCooldown <= 0 && chef.dashTimer <= 0 && chef.freezeTimer <= 0) {
        chef.dashCooldown = CONFIG.DASH_COOLDOWN;
        chef.dashTimer = CONFIG.DASH_DURATION;
        chef.dashIframes = CONFIG.DASH_IFRAMES;
        if (mag > 0.1) {
          chef.dashDirX = mx / (Math.min(1, mag) || 1);
          chef.dashDirY = my / (Math.min(1, mag) || 1);
        } else {
          chef.dashDirX = Math.cos(chef.angle);
          chef.dashDirY = Math.sin(chef.angle);
        }
        events.push({
          type: SIM_EVENT.DASH_STARTED,
          chefId: chef.id,
          x: chef.x,
          y: chef.y,
        });
      }

      if (chef.dashTimer > 0) {
        chef.vx = chef.dashDirX * CONFIG.DASH_SPEED;
        chef.vy = chef.dashDirY * CONFIG.DASH_SPEED;
        chef.moving = true;
      } else {
        const speed = getChefSpeed(chef, chef.inPot);
        chef.vx = mx * speed;
        chef.vy = my * speed;
        chef.moving = mag > 0.05;
      }
      if (chef.moving) {
        chef.walkPhase += safeDt * CONFIG.WALK_BOB_FREQ * clamp(mag, 0.4, 1);
      }

      if (input.swing) {
        chef.swingBuffer = CONFIG.INPUT_BUFFER_TIME;
      } else if (chef.swingBuffer > 0) {
        chef.swingBuffer = Math.max(0, chef.swingBuffer - safeDt);
      }

      if (!chef.swingActive && chef.swingBuffer > 0 && chef.swingCooldown <= 0) {
        triggerSwing(chef, events);
      }

      chef.x += (chef.vx + chef.kbVx) * safeDt;
      chef.y += (chef.vy + chef.kbVy) * safeDt;

      const decay = Math.exp(-CONFIG.KNOCKBACK_DECAY * safeDt);
      chef.kbVx *= decay;
      chef.kbVy *= decay;
      if (Math.hypot(chef.kbVx, chef.kbVy) < 4) {
        chef.kbVx = 0;
        chef.kbVy = 0;
      }

      clampToArena(chef, CONFIG.CHEF_RADIUS);

      // Solid obstacles + stove contact bounce/damage (plus expanded flare aura when active!)
      hazardBuf.length = 0;
      resolveObstacleCollisions(chef, CONFIG.CHEF_RADIUS, state.obstacles, hazardBuf);
      if (hazardBuf.length > 0 && chef.stoveCooldown <= 0 && chef.spawnProtect <= 0 && chef.dashIframes <= 0) {
        const h = hazardBuf[0];
        chef.stoveCooldown = CONFIG.OBSTACLES.STOVE_TICK_INTERVAL;
        chef.hp -= CONFIG.OBSTACLES.STOVE_DAMAGE;
        chef.hitFlash = CONFIG.HIT_FLASH_TIME;
        chef.kbVx += h.nx * CONFIG.OBSTACLES.STOVE_KNOCKBACK;
        chef.kbVy += h.ny * CONFIG.OBSTACLES.STOVE_KNOCKBACK;
        events.push({
          type: SIM_EVENT.STOVE_HIT,
          chefId: chef.id,
          damage: CONFIG.OBSTACLES.STOVE_DAMAGE,
          x: chef.x,
          y: chef.y,
        });
        if (chef.hp <= 0) {
          handleDefeat(chef, null, events, 'stove');
          continue;
        }
      } else if (
        state.stoveFlareState === 'active' &&
        chef.stoveCooldown <= 0 &&
        chef.spawnProtect <= 0 &&
        chef.dashIframes <= 0
      ) {
        const pad = CONFIG.STOVE_FLARE_EXTRA_RADIUS + CONFIG.CHEF_RADIUS;
        for (const ob of state.obstacles) {
          if (!ob.hazard) continue;
          const cx = clamp(chef.x, ob.x - ob.hw, ob.x + ob.hw);
          const cy = clamp(chef.y, ob.y - ob.hh, ob.y + ob.hh);
          const dx = chef.x - cx;
          const dy = chef.y - cy;
          if (dx * dx + dy * dy <= pad * pad) {
            const d = Math.hypot(dx, dy) || 1;
            chef.stoveCooldown = CONFIG.OBSTACLES.STOVE_TICK_INTERVAL;
            chef.hp -= CONFIG.OBSTACLES.STOVE_DAMAGE;
            chef.hitFlash = CONFIG.HIT_FLASH_TIME;
            chef.kbVx += (dx / d) * CONFIG.OBSTACLES.STOVE_KNOCKBACK * 0.7;
            chef.kbVy += (dy / d) * CONFIG.OBSTACLES.STOVE_KNOCKBACK * 0.7;
            events.push({
              type: SIM_EVENT.STOVE_HIT,
              chefId: chef.id,
              damage: CONFIG.OBSTACLES.STOVE_DAMAGE,
              flare: true,
              x: chef.x,
              y: chef.y,
            });
            if (chef.hp <= 0) {
              handleDefeat(chef, null, events, 'stove');
            }
            break;
          }
        }
        if (!chef.alive) continue;
      }

      // Enemy fire patch damage ticks
      if (chef.fireHitCooldown <= 0 && chef.spawnProtect <= 0 && chef.dashIframes <= 0) {
        for (const fp of state.firePatches) {
          if (fp.ownerId === chef.id) continue;
          if (circlesOverlap(chef.x, chef.y, CONFIG.CHEF_RADIUS * 0.75, fp.x, fp.y, fp.radius)) {
            chef.fireHitCooldown = CONFIG.POWERUPS.FIRE_TICK_INTERVAL;
            chef.hp -= CONFIG.POWERUPS.FIRE_TICK_DAMAGE;
            chef.hitFlash = CONFIG.HIT_FLASH_TIME * 0.8;
            const owner = state.chefs.find((c) => c.id === fp.ownerId) || null;
            events.push({
              type: SIM_EVENT.FIRE_TICK,
              chefId: chef.id,
              ownerId: fp.ownerId,
              damage: CONFIG.POWERUPS.FIRE_TICK_DAMAGE,
              x: chef.x,
              y: chef.y,
            });
            if (chef.hp <= 0) {
              handleDefeat(chef, owner, events, 'fire');
            }
            break;
          }
        }
      }

      if (chef.swingActive) {
        chef.swingTimer += safeDt;
        if (chef.swingTimer >= CONFIG.SWING_DURATION) {
          chef.swingActive = false;
          chef.swingTimer = 0;
          chef.hitIds.clear();
          chef.clashIds.clear();
        }
      }
    }

    // 3. Soft chef-to-chef separation (re-resolve walls/obstacles cleanly)
    const minSep = CONFIG.CHEF_RADIUS * 2;
    const minSepSq = minSep * minSep;
    for (let i = 0; i < state.chefs.length; i++) {
      const a = state.chefs[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < state.chefs.length; j++) {
        const b = state.chefs[j];
        if (!b.alive) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dSq = dx * dx + dy * dy;
        if (dSq < minSepSq) {
          const d = Math.sqrt(dSq) || 0.001;
          const overlap = (minSep - d) * 0.5;
          const nx = dx / d;
          const ny = dy / d;
          a.x -= nx * overlap;
          a.y -= ny * overlap;
          b.x += nx * overlap;
          b.y += ny * overlap;
          clampToArena(a, CONFIG.CHEF_RADIUS);
          clampToArena(b, CONFIG.CHEF_RADIUS);
          resolveObstacleCollisions(a, CONFIG.CHEF_RADIUS, state.obstacles);
          resolveObstacleCollisions(b, CONFIG.CHEF_RADIUS, state.obstacles);
        }
      }
    }

    // 4a. Pan Clash / Parry when two actively swinging pans collide head-on
    const activeSwingers = [];
    for (const c of state.chefs) {
      if (!c.alive || !c.swingActive) continue;
      const t = c.swingTimer / CONFIG.SWING_DURATION;
      if (t >= CONFIG.SWING_ACTIVE_START && t <= CONFIG.SWING_ACTIVE_END) {
        activeSwingers.push({ chef: c, pose: getPanWorldPose(c) });
      }
    }
    for (let i = 0; i < activeSwingers.length; i++) {
      const a = activeSwingers[i];
      for (let j = i + 1; j < activeSwingers.length; j++) {
        const b = activeSwingers[j];
        if (a.chef.clashIds.has(b.chef.id) || b.chef.clashIds.has(a.chef.id)) continue;
        if (
          circlesOverlap(
            a.pose.headX,
            a.pose.headY,
            a.pose.headRadius + 10,
            b.pose.headX,
            b.pose.headY,
            b.pose.headRadius + 10
          )
        ) {
          a.chef.clashIds.add(b.chef.id);
          b.chef.clashIds.add(a.chef.id);
          // Prevent mutual damage on this clashed swing
          a.chef.hitIds.add(b.chef.id);
          b.chef.hitIds.add(a.chef.id);
          const dx = b.chef.x - a.chef.x;
          const dy = b.chef.y - a.chef.y;
          const d = Math.hypot(dx, dy) || 1;
          const nx = dx / d;
          const ny = dy / d;
          a.chef.kbVx -= nx * CONFIG.CLASH_KNOCKBACK;
          a.chef.kbVy -= ny * CONFIG.CLASH_KNOCKBACK;
          b.chef.kbVx += nx * CONFIG.CLASH_KNOCKBACK;
          b.chef.kbVy += ny * CONFIG.CLASH_KNOCKBACK;
          events.push({
            type: SIM_EVENT.PAN_CLASH,
            aId: a.chef.id,
            bId: b.chef.id,
            x: (a.pose.headX + b.pose.headX) * 0.5,
            y: (a.pose.headY + b.pose.headY) * 0.5,
          });
        }
      }
    }

    // 4b. Pan combat hits (shield blocks 1 pan swing hit; dash iframes dodge swings!)
    for (const attacker of state.chefs) {
      if (!attacker.alive || !attacker.swingActive) continue;
      const t = attacker.swingTimer / CONFIG.SWING_DURATION;
      if (t < CONFIG.SWING_ACTIVE_START || t > CONFIG.SWING_ACTIVE_END) continue;

      const pose = getPanWorldPose(attacker);

      for (const victim of state.chefs) {
        if (!victim.alive || victim.id === attacker.id) continue;
        if (victim.spawnProtect > 0 || victim.dashIframes > 0) continue;
        if (attacker.hitIds.has(victim.id)) continue;

        if (circlesOverlap(pose.headX, pose.headY, pose.headRadius, victim.x, victim.y, CONFIG.CHEF_RADIUS)) {
          attacker.hitIds.add(victim.id);

          const dx = victim.x - attacker.x;
          const dy = victim.y - attacker.y;
          const d = Math.hypot(dx, dy) || 1;
          const hitX = (pose.headX + victim.x) * 0.5;
          const hitY = (pose.headY + victim.y) * 0.5;

          if (victim.hasShield) {
            victim.hasShield = false;
            victim.kbVx += (dx / d) * CONFIG.KNOCKBACK_SPEED * 0.65;
            victim.kbVy += (dy / d) * CONFIG.KNOCKBACK_SPEED * 0.65;
            events.push({
              type: SIM_EVENT.SHIELD_BLOCKED,
              attackerId: attacker.id,
              victimId: victim.id,
              x: hitX,
              y: hitY,
            });
            continue;
          }

          const isCrit = rng.next() < CONFIG.CRIT_CHANCE;
          const damage = isCrit ? Math.round(CONFIG.SWING_DAMAGE * CONFIG.CRIT_MULTIPLIER) : CONFIG.SWING_DAMAGE;
          const kbMult = isCrit ? 1.32 : 1.0;

          victim.hp -= damage;
          victim.hitFlash = CONFIG.HIT_FLASH_TIME;
          victim.kbVx += (dx / d) * CONFIG.KNOCKBACK_SPEED * kbMult;
          victim.kbVy += (dy / d) * CONFIG.KNOCKBACK_SPEED * kbMult;
          if (isCrit) attacker.critsLanded += 1;

          events.push({
            type: SIM_EVENT.HIT,
            attackerId: attacker.id,
            victimId: victim.id,
            damage,
            crit: isCrit,
            x: hitX,
            y: hitY,
          });

          if (victim.hp <= 0) {
            handleDefeat(victim, attacker, events);
          }
        }
      }
    }

    // 5. Magnet pull + ingredient physics & pickups
    const magRSq = CONFIG.POWERUPS.MAGNET_RADIUS * CONFIG.POWERUPS.MAGNET_RADIUS;
    for (let i = state.ingredients.length - 1; i >= 0; i--) {
      const ing = state.ingredients[i];
      if (ing.pickupDelay > 0) ing.pickupDelay = Math.max(0, ing.pickupDelay - safeDt);

      // Magnet pulls ready ingredients toward nearest magnetized chef
      if (ing.pickupDelay <= 0) {
        let bestMagChef = null;
        let bestMagDSq = magRSq;
        for (const chef of state.chefs) {
          if (!chef.alive || chef.magnetTimer <= 0) continue;
          const d = distSq(chef.x, chef.y, ing.x, ing.y);
          if (d < bestMagDSq) {
            bestMagDSq = d;
            bestMagChef = chef;
          }
        }
        if (bestMagChef) {
          const dx = bestMagChef.x - ing.x;
          const dy = bestMagChef.y - ing.y;
          const d = Math.hypot(dx, dy) || 1;
          ing.x += (dx / d) * CONFIG.POWERUPS.MAGNET_PULL_SPEED * safeDt;
          ing.y += (dy / d) * CONFIG.POWERUPS.MAGNET_PULL_SPEED * safeDt;
        }
      }

      if (ing.vx !== 0 || ing.vy !== 0) {
        ing.x += ing.vx * safeDt;
        ing.y += ing.vy * safeDt;
        const d = Math.exp(-5.2 * safeDt);
        ing.vx *= d;
        ing.vy *= d;
        if (Math.hypot(ing.vx, ing.vy) < 4) {
          ing.vx = 0;
          ing.vy = 0;
        }
        clampToArena(ing, CONFIG.INGREDIENT_RADIUS);
        resolveObstacleCollisions(ing, CONFIG.INGREDIENT_RADIUS, state.obstacles);
      }

      if (ing.pickupDelay > 0) continue;

      let pickedBy = null;
      for (const chef of state.chefs) {
        if (!chef.alive) continue;
        if (circlesOverlap(chef.x, chef.y, CONFIG.CHEF_RADIUS + 4, ing.x, ing.y, CONFIG.INGREDIENT_RADIUS)) {
          pickedBy = chef;
          break;
        }
      }

      if (pickedBy) {
        const pts = ing.isLucky
          ? CONFIG.LUCKY_INGREDIENT_SCORE
          : ing.isGolden
          ? CONFIG.GOLDEN_INGREDIENT_SCORE
          : CONFIG.INGREDIENT_PICKUP_BONUS;
        pickedBy.score += pts;
        if (state.rushActive) pickedBy.rushScore += pts;

        // Tiny heal when picking up ingredients while damaged
        let healed = 0;
        if (pickedBy.hp < pickedBy.maxHp) {
          const healAmt = ing.isLucky
            ? CONFIG.LUCKY_INGREDIENT_HEAL_AMOUNT
            : ing.isGolden
            ? CONFIG.GOLDEN_INGREDIENT_HEAL_AMOUNT
            : CONFIG.INGREDIENT_HEAL_AMOUNT;
          const nextHp = Math.min(pickedBy.maxHp, pickedBy.hp + healAmt);
          healed = Math.round(nextHp - pickedBy.hp);
          pickedBy.hp = nextHp;
        }

        pickedBy.ingredientsCount += 1;
        pickedBy.totalIngredientsPicked += 1;
        if (ing.isLucky) pickedBy.luckyPicked += 1;

        // Ingredient Snack Combo (3 pickups within 2.5s -> +15% speed burst for 1.5s)
        pickedBy.comboCount = pickedBy.comboTimer > 0 ? pickedBy.comboCount + 1 : 1;
        pickedBy.comboTimer = CONFIG.SNACK_COMBO_WINDOW;
        if (pickedBy.comboCount > 0 && pickedBy.comboCount % CONFIG.SNACK_COMBO_STEP === 0) {
          pickedBy.snackSpeedTimer = CONFIG.SNACK_SPEED_DURATION;
          events.push({
            type: SIM_EVENT.SNACK_COMBO,
            chefId: pickedBy.id,
            count: pickedBy.comboCount,
            x: pickedBy.x,
            y: pickedBy.y,
          });
        }
        pickedBy.panScale = clamp(
          CONFIG.PAN_MIN_SCALE + pickedBy.ingredientsCount * CONFIG.INGREDIENT_PAN_GROWTH,
          CONFIG.PAN_MIN_SCALE,
          CONFIG.PAN_MAX_SCALE
        );
        pickedBy.maxPanScale = Math.max(pickedBy.maxPanScale, pickedBy.panScale);
        state.ingredients.splice(i, 1);
        events.push({
          type: SIM_EVENT.INGREDIENT_COLLECTED,
          chefId: pickedBy.id,
          ingredientType: ing.type,
          isGolden: ing.isGolden,
          isLucky: ing.isLucky,
          points: pts,
          healed,
          x: ing.x,
          y: ing.y,
        });
      }
    }

    // 6. Power-up pickups
    for (let i = state.powerups.length - 1; i >= 0; i--) {
      const pu = state.powerups[i];
      let pickedBy = null;
      for (const chef of state.chefs) {
        if (!chef.alive) continue;
        if (circlesOverlap(chef.x, chef.y, CONFIG.CHEF_RADIUS + 4, pu.x, pu.y, CONFIG.POWERUPS.RADIUS)) {
          pickedBy = chef;
          break;
        }
      }
      if (pickedBy) {
        state.powerups.splice(i, 1);
        applyPowerup(pickedBy, pu.type, events);
      }
    }

    // 7. Maintain ingredient & power-up spawn density
    const targetIng = state.rushActive ? CONFIG.RUSH_TARGET_INGREDIENTS : CONFIG.TARGET_INGREDIENTS;
    const ingInterval = state.rushActive ? CONFIG.RUSH_INGREDIENT_SPAWN_INTERVAL : CONFIG.INGREDIENT_SPAWN_INTERVAL;
    if (state.ingredients.length < targetIng) {
      state.ingredientSpawnTimer += safeDt;
      if (state.ingredientSpawnTimer >= ingInterval) {
        state.ingredientSpawnTimer = 0;
        spawnRandomIngredient();
      }
    }

    const puInterval = state.rushActive ? CONFIG.POWERUPS.RUSH_SPAWN_INTERVAL : CONFIG.POWERUPS.SPAWN_INTERVAL;
    if (state.powerups.length < CONFIG.POWERUPS.MAX_ACTIVE) {
      state.powerupSpawnTimer += safeDt;
      if (state.powerupSpawnTimer >= puInterval) {
        state.powerupSpawnTimer = 0;
        spawnRandomPowerup();
      }
    }

    // 8. Round end
    if (state.timeRemaining <= 0) {
      state.phase = MATCH_PHASE.ROUND_OVER;
      const ranking = getLeaderboard();
      state.winnerId = ranking[0] ? ranking[0].id : null;
      events.push({
        type: SIM_EVENT.ROUND_OVER,
        winnerId: state.winnerId,
        ranking: ranking.map((c) => ({
          id: c.id,
          name: c.name,
          isBot: c.isBot,
          score: c.score,
          kills: c.kills,
          deaths: c.deaths,
        })),
      });
    }

    return events;
  }

  resetRound([], false);

  return {
    state,
    rng,
    step,
    startNewRound,
    getLeaderboard,
    getChefById: (id) => state.chefs.find((c) => c.id === id) || null,
    spawnPowerupAt: (type, x, y) => {
      const pu = { id: state.nextPowerupId++, type, x, y, bobOffset: 0 };
      state.powerups.push(pu);
      return pu;
    },
    replaceBotWithHuman: (humanId, humanName, cuisine = null) => {
      const existing = state.chefs.find((c) => c.id === humanId);
      if (existing) {
        existing.isBot = false;
        existing.name = humanName;
        if (cuisine) existing.cuisine = cuisine;
        return existing;
      }
      const botSlot = state.chefs.find((c) => c.isBot);
      if (!botSlot) return null;
      const spot = pickSafeSpawn(botSlot.id);
      botSlot.id = humanId;
      botSlot.name = humanName;
      botSlot.isBot = false;
      botSlot.cuisine = cuisine || null;
      botSlot.x = spot.x;
      botSlot.y = spot.y;
      botSlot.alive = true;
      botSlot.hp = CONFIG.MAX_HP;
      botSlot.score = 0;
      botSlot.kills = 0;
      botSlot.deaths = 0;
      botSlot.ingredientsCount = 0;
      botSlot.panScale = CONFIG.PAN_MIN_SCALE;
      botSlot.spawnProtect = CONFIG.SPAWN_PROTECT_TIME;
      clearChefBuffs(botSlot);
      return botSlot;
    },
    replaceHumanWithBot: (humanId, botName = 'Chef Bot') => {
      const chef = state.chefs.find((c) => c.id === humanId);
      if (!chef) return null;
      chef.isBot = true;
      chef.name = botName;
      return chef;
    },
    hydrateFromSnapshot: (snap) => {
      if (!snap || !Array.isArray(snap.chefs)) return;
      state.round = snap.round || state.round;
      state.phase = snap.phase || state.phase;
      state.countdownBeat = snap.countdownBeat || 0;
      state.timeRemaining = Number.isFinite(snap.timeRemaining) ? snap.timeRemaining : state.timeRemaining;
      state.rushActive = !!snap.rushActive;
      state.stoveFlareState = snap.stoveFlareState || 'idle';
      state.stoveFlareTimer = Number.isFinite(snap.stoveFlareTimer) ? snap.stoveFlareTimer : CONFIG.STOVE_FLARE_CYCLE;
      state.winnerId = snap.winnerId || null;
      state.elapsed = Number.isFinite(snap.elapsed) ? snap.elapsed : state.elapsed;

      state.chefs = snap.chefs.map((sc) => {
        const entity = createChefEntity({
          id: sc.id,
          name: sc.name,
          isBot: !!sc.isBot,
          cuisine: sc.cuisine || null,
          x: sc.x,
          y: sc.y,
          angle: sc.angle || 0,
        });
        Object.assign(entity, sc);
        entity.hitIds = new Set();
        entity.clashIds = new Set();
        return entity;
      });
      if (Array.isArray(snap.ingredients)) {
        state.ingredients = snap.ingredients.map((i) => ({ ...i, vx: 0, vy: 0 }));
        state.nextIngredientId = state.ingredients.reduce((m, i) => Math.max(m, i.id), 0) + 1;
      }
      if (Array.isArray(snap.powerups)) {
        state.powerups = snap.powerups.map((p) => ({ ...p }));
        state.nextPowerupId = state.powerups.reduce((m, p) => Math.max(m, p.id), 0) + 1;
      }
      if (Array.isArray(snap.firePatches)) {
        state.firePatches = snap.firePatches.map((f) => ({ ...f }));
        state.nextFirePatchId = state.firePatches.reduce((m, f) => Math.max(m, f.id), 0) + 1;
      }
    },
  };
}
