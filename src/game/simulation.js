import { CONFIG } from '../config.js';
import { INGREDIENT_TYPES, MATCH_PHASE, SIM_EVENT } from './constants.js';
import {
  circlesOverlap,
  clamp,
  clampToArena,
  distSq,
  getChefSpeed,
  getPanWorldPose,
  moveAngleToward,
} from './collision.js';
import { createRng } from './rng.js';

function createChefEntity({ id, name, isBot, x, y, angle }) {
  return {
    id,
    name,
    isBot,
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
    panScale: CONFIG.PAN_MIN_SCALE,
    swingActive: false,
    swingTimer: 0,
    swingCooldown: 0,
    swingBuffer: 0,
    swingId: 0,
    hitIds: new Set(),
    respawnTimer: 0,
    spawnProtect: CONFIG.SPAWN_PROTECT_TIME,
    hitFlash: 0,
    walkPhase: 0,
    moving: false,
  };
}

/**
 * Pure game simulation: no Phaser, no DOM, no network imports.
 * Shared by offline mode and the multiplayer host in Milestone 3.
 */
export function createSimulation({ seed = Date.now(), players = [] } = {}) {
  const rng = createRng(seed >>> 0);
  const state = {
    seed: seed >>> 0,
    phase: MATCH_PHASE.PLAYING,
    round: 1,
    timeRemaining: CONFIG.MATCH_DURATION,
    elapsed: 0,
    spawnTimer: 0,
    nextIngredientId: 1,
    chefs: [],
    ingredients: [],
    winnerId: null,
  };

  function pickSafeSpawn(excludeId = null) {
    let best = {
      x: rng.range(CONFIG.SPAWN_MARGIN + CONFIG.WALL_THICKNESS, CONFIG.ARENA_WIDTH - CONFIG.SPAWN_MARGIN - CONFIG.WALL_THICKNESS),
      y: rng.range(CONFIG.SPAWN_MARGIN + CONFIG.WALL_THICKNESS, CONFIG.ARENA_HEIGHT - CONFIG.SPAWN_MARGIN - CONFIG.WALL_THICKNESS),
    };
    let bestMinDistSq = -1;

    for (let i = 0; i < CONFIG.SPAWN_CANDIDATES; i++) {
      const cx = rng.range(
        CONFIG.WALL_THICKNESS + CONFIG.SPAWN_MARGIN,
        CONFIG.ARENA_WIDTH - CONFIG.WALL_THICKNESS - CONFIG.SPAWN_MARGIN
      );
      const cy = rng.range(
        CONFIG.WALL_THICKNESS + CONFIG.SPAWN_MARGIN,
        CONFIG.ARENA_HEIGHT - CONFIG.WALL_THICKNESS - CONFIG.SPAWN_MARGIN
      );

      let minDSq = Infinity;
      for (const other of state.chefs) {
        if (!other.alive || other.id === excludeId) continue;
        const d = distSq(cx, cy, other.x, other.y);
        if (d < minDSq) minDSq = d;
      }
      if (minDSq === Infinity) return { x: cx, y: cy };
      if (minDSq > bestMinDistSq) {
        bestMinDistSq = minDSq;
        best = { x: cx, y: cy };
      }
    }
    return best;
  }

  function spawnIngredient(x, y, type = null, pickupDelay = 0, vx = 0, vy = 0) {
    if (state.ingredients.length >= CONFIG.MAX_INGREDIENTS) return null;
    const ing = {
      id: state.nextIngredientId++,
      type: type || rng.pick(INGREDIENT_TYPES),
      x,
      y,
      vx,
      vy,
      pickupDelay,
      bobOffset: rng.range(0, Math.PI * 2),
    };
    clampToArena(ing, CONFIG.INGREDIENT_RADIUS);
    state.ingredients.push(ing);
    return ing;
  }

  function spawnRandomIngredient() {
    const pad = CONFIG.WALL_THICKNESS + CONFIG.INGREDIENT_SPAWN_MARGIN;
    const x = rng.range(pad, CONFIG.ARENA_WIDTH - pad);
    const y = rng.range(pad, CONFIG.ARENA_HEIGHT - pad);
    return spawnIngredient(x, y);
  }

  function initRoster(roster) {
    state.chefs = [];
    const cx = CONFIG.ARENA_WIDTH / 2;
    const cy = CONFIG.ARENA_HEIGHT / 2;
    const ringRadius = 520;
    const total = Math.max(1, roster.length);

    roster.forEach((p, idx) => {
      const a = (idx / total) * Math.PI * 2;
      const sx = cx + Math.cos(a) * ringRadius;
      const sy = cy + Math.sin(a) * ringRadius;
      state.chefs.push(
        createChefEntity({
          id: p.id,
          name: p.name,
          isBot: !!p.isBot,
          x: sx,
          y: sy,
          angle: a + Math.PI,
        })
      );
    });
  }

  function resetRound(events = [], keepRoster = true) {
    state.phase = MATCH_PHASE.PLAYING;
    state.timeRemaining = CONFIG.MATCH_DURATION;
    state.spawnTimer = 0;
    state.winnerId = null;
    state.ingredients = [];
    state.nextIngredientId = 1;

    if (keepRoster && state.chefs.length > 0) {
      const cx = CONFIG.ARENA_WIDTH / 2;
      const cy = CONFIG.ARENA_HEIGHT / 2;
      const ringRadius = 520;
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
        chef.panScale = CONFIG.PAN_MIN_SCALE;
        chef.swingActive = false;
        chef.swingTimer = 0;
        chef.swingCooldown = 0;
        chef.swingBuffer = 0;
        chef.hitIds.clear();
        chef.respawnTimer = 0;
        chef.spawnProtect = CONFIG.SPAWN_PROTECT_TIME;
        chef.hitFlash = 0;
        chef.walkPhase = 0;
        chef.moving = false;
      });
    } else {
      initRoster(players);
    }

    for (let i = 0; i < CONFIG.TARGET_INGREDIENTS; i++) {
      spawnRandomIngredient();
    }

    events.push({ type: SIM_EVENT.ROUND_STARTED, round: state.round });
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
    // Attacking ends spawn protection early for fair arena play
    chef.spawnProtect = 0;

    // Small forward lunge impulse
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

  function handleDefeat(victim, attacker, events) {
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

    if (attacker && attacker.id !== victim.id) {
      attacker.score += CONFIG.KILL_SCORE;
      attacker.kills += 1;
    }

    // Drop half of loser's collected ingredients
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
        Math.sin(a) * speed
      );
    }

    victim.ingredientsCount = 0;
    victim.panScale = CONFIG.PAN_MIN_SCALE;

    events.push({
      type: SIM_EVENT.DEFEAT,
      victimId: victim.id,
      attackerId: attacker ? attacker.id : null,
      x: victim.x,
      y: victim.y,
      dropped: dropCount,
    });
  }

  function step(dt, inputs = {}) {
    const events = [];
    const safeDt = clamp(dt, 0, CONFIG.MAX_FRAME_DT);

    if (state.phase !== MATCH_PHASE.PLAYING) {
      return events;
    }

    state.elapsed += safeDt;
    state.timeRemaining = Math.max(0, state.timeRemaining - safeDt);

    // 1. Update chefs (movement, timers, swing initiation)
    for (const chef of state.chefs) {
      if (chef.hitFlash > 0) chef.hitFlash = Math.max(0, chef.hitFlash - safeDt);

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
          events.push({
            type: SIM_EVENT.RESPAWN,
            chefId: chef.id,
            x: chef.x,
            y: chef.y,
          });
        }
        continue;
      }

      if (chef.spawnProtect > 0) {
        chef.spawnProtect = Math.max(0, chef.spawnProtect - safeDt);
      }
      if (chef.swingCooldown > 0) {
        chef.swingCooldown = Math.max(0, chef.swingCooldown - safeDt);
      }

      const input = inputs[chef.id] || { mx: 0, my: 0, angle: chef.angle, swing: false };

      // Smooth facing angle
      if (Number.isFinite(input.angle)) {
        chef.angle = moveAngleToward(chef.angle, input.angle, CONFIG.CHEF_TURN_RATE * safeDt);
      }

      // Normalize move vector up to length 1
      let mx = Number.isFinite(input.mx) ? input.mx : 0;
      let my = Number.isFinite(input.my) ? input.my : 0;
      const mag = Math.hypot(mx, my);
      if (mag > 1) {
        mx /= mag;
        my /= mag;
      }

      const speed = getChefSpeed(chef);
      chef.vx = mx * speed;
      chef.vy = my * speed;
      chef.moving = mag > 0.05;
      if (chef.moving) {
        chef.walkPhase += safeDt * CONFIG.WALK_BOB_FREQ * clamp(mag, 0.4, 1);
      }

      // Input buffering for responsive swinging
      if (input.swing) {
        chef.swingBuffer = CONFIG.INPUT_BUFFER_TIME;
      } else if (chef.swingBuffer > 0) {
        chef.swingBuffer = Math.max(0, chef.swingBuffer - safeDt);
      }

      if (!chef.swingActive && chef.swingBuffer > 0 && chef.swingCooldown <= 0) {
        triggerSwing(chef, events);
      }

      // Apply movement + knockback decay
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

      // Advance active swing timer
      if (chef.swingActive) {
        chef.swingTimer += safeDt;
        if (chef.swingTimer >= CONFIG.SWING_DURATION) {
          chef.swingActive = false;
          chef.swingTimer = 0;
          chef.hitIds.clear();
        }
      }
    }

    // 2. Soft chef-to-chef separation so chefs don't stack identically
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
        }
      }
    }

    // 3. Pan combat hits (active arc derived straight from pan.svg geometry)
    for (const attacker of state.chefs) {
      if (!attacker.alive || !attacker.swingActive) continue;
      const t = attacker.swingTimer / CONFIG.SWING_DURATION;
      if (t < CONFIG.SWING_ACTIVE_START || t > CONFIG.SWING_ACTIVE_END) continue;

      const pose = getPanWorldPose(attacker);

      for (const victim of state.chefs) {
        if (!victim.alive || victim.id === attacker.id) continue;
        if (victim.spawnProtect > 0) continue;
        if (attacker.hitIds.has(victim.id)) continue;

        if (circlesOverlap(pose.headX, pose.headY, pose.headRadius, victim.x, victim.y, CONFIG.CHEF_RADIUS)) {
          attacker.hitIds.add(victim.id);
          victim.hp -= CONFIG.SWING_DAMAGE;
          victim.hitFlash = CONFIG.HIT_FLASH_TIME;

          // Knockback away from attacker
          const dx = victim.x - attacker.x;
          const dy = victim.y - attacker.y;
          const d = Math.hypot(dx, dy) || 1;
          victim.kbVx += (dx / d) * CONFIG.KNOCKBACK_SPEED;
          victim.kbVy += (dy / d) * CONFIG.KNOCKBACK_SPEED;

          events.push({
            type: SIM_EVENT.HIT,
            attackerId: attacker.id,
            victimId: victim.id,
            damage: CONFIG.SWING_DAMAGE,
            x: (pose.headX + victim.x) * 0.5,
            y: (pose.headY + victim.y) * 0.5,
          });

          if (victim.hp <= 0) {
            handleDefeat(victim, attacker, events);
          }
        }
      }
    }

    // 4. Update ingredients & handle pickups
    for (let i = state.ingredients.length - 1; i >= 0; i--) {
      const ing = state.ingredients[i];
      if (ing.pickupDelay > 0) {
        ing.pickupDelay = Math.max(0, ing.pickupDelay - safeDt);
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
        pickedBy.score += CONFIG.INGREDIENT_PICKUP_BONUS;
        pickedBy.ingredientsCount += 1;
        pickedBy.panScale = clamp(
          CONFIG.PAN_MIN_SCALE + pickedBy.ingredientsCount * CONFIG.INGREDIENT_PAN_GROWTH,
          CONFIG.PAN_MIN_SCALE,
          CONFIG.PAN_MAX_SCALE
        );
        state.ingredients.splice(i, 1);
        events.push({
          type: SIM_EVENT.INGREDIENT_COLLECTED,
          chefId: pickedBy.id,
          ingredientType: ing.type,
          x: ing.x,
          y: ing.y,
        });
      }
    }

    // 5. Maintain arena ingredient density
    if (state.ingredients.length < CONFIG.TARGET_INGREDIENTS) {
      state.spawnTimer += safeDt;
      if (state.spawnTimer >= CONFIG.INGREDIENT_SPAWN_INTERVAL) {
        state.spawnTimer = 0;
        spawnRandomIngredient();
      }
    }

    // 6. Round end check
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

  // Initialize first round immediately
  resetRound([], false);

  return {
    state,
    rng,
    step,
    startNewRound,
    getLeaderboard,
    getChefById: (id) => state.chefs.find((c) => c.id === id) || null,
  };
}
