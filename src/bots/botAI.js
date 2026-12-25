import { CONFIG } from '../config.js';
import { BOT_STATE } from '../game/constants.js';
import { circlesOverlap, distSq, getPanReach, normalizeAngle } from '../game/collision.js';
import { createRng } from '../game/rng.js';

/**
 * Pure bot AI controller shared by offline mode, MenuScene live battle, and M3 multiplayer host.
 * States: collect, chase, flee (<35 HP), powerup, patrol.
 * Includes obstacle/stove/fire steering avoidance + 200-500ms reaction delay & aim error.
 */
export function createBotController(seed = 4242, skillFactor = 1.0) {
  const rng = createRng(seed >>> 0);
  const brains = new Map();
  const safeSkill = Math.max(0.75, Math.min(1.25, skillFactor || 1.0));
  const reactMin = CONFIG.BOT_REACTION_MIN / safeSkill;
  const reactMax = CONFIG.BOT_REACTION_MAX / safeSkill;
  const aimErrMax = CONFIG.BOT_AIM_ERROR_RAD / safeSkill;
  const swingChance = Math.min(0.95, CONFIG.BOT_SWING_CHANCE * safeSkill);

  function getBrain(chefId) {
    let brain = brains.get(chefId);
    if (!brain) {
      brain = {
        state: BOT_STATE.COLLECT,
        thinkTimer: rng.range(reactMin, reactMax),
        wanderTimer: 0,
        wanderX: CONFIG.ARENA_WIDTH * 0.5,
        wanderY: CONFIG.ARENA_HEIGHT * 0.5,
        aimError: 0,
        desiredAngle: 0,
        desiredMx: 0,
        desiredMy: 0,
        wantSwing: false,
      };
      brains.set(chefId, brain);
    }
    return brain;
  }

  function reset() {
    brains.clear();
  }

  function findNearestIngredient(chef, ingredients) {
    let best = null;
    let bestScore = Infinity;
    for (const ing of ingredients) {
      if (ing.pickupDelay > 0) continue;
      const d = distSq(chef.x, chef.y, ing.x, ing.y);
      // Prefer golden ingredients slightly when close
      const score = ing.isGolden ? d * 0.55 : d;
      if (score < bestScore) {
        bestScore = score;
        best = ing;
      }
    }
    return best;
  }

  function findDesiredPowerup(chef, powerups) {
    let best = null;
    let bestScore = CONFIG.BOT_POWERUP_SEEK_DIST * CONFIG.BOT_POWERUP_SEEK_DIST;
    for (const pu of powerups) {
      if (pu.type === 'health' && chef.hp > 75) continue;
      if (pu.type === 'shield' && chef.hasShield) continue;
      const d = distSq(chef.x, chef.y, pu.x, pu.y);
      const priority =
        pu.type === 'health' && chef.hp < 55
          ? 0.4
          : pu.type === 'shield'
          ? 0.65
          : 0.85;
      const weighted = d * priority;
      if (weighted < bestScore) {
        bestScore = weighted;
        best = pu;
      }
    }
    return best;
  }

  function findThreatAndPrey(chef, chefs, rushActive) {
    let nearestThreat = null;
    let nearestThreatDSq = Infinity;
    let bestPrey = null;
    let bestPreyDSq = Infinity;
    const chaseMax = rushActive ? CONFIG.BOT_RUSH_CHASE_MAX_DIST : CONFIG.BOT_CHASE_MAX_DIST;
    const chaseMaxSq = chaseMax * chaseMax;

    for (const other of chefs) {
      if (!other.alive || other.id === chef.id) continue;
      const d = distSq(chef.x, chef.y, other.x, other.y);

      if (d < nearestThreatDSq) {
        nearestThreatDSq = d;
        nearestThreat = other;
      }

      const isWeakerOrSmaller =
        other.hp <= chef.hp + 15 || other.panScale <= chef.panScale + 0.08;
      if (isWeakerOrSmaller && other.spawnProtect <= 0 && d < chaseMaxSq) {
        if (d < bestPreyDSq) {
          bestPreyDSq = d;
          bestPrey = other;
        }
      }
    }

    return {
      nearestThreat,
      nearestThreatDist: Math.sqrt(nearestThreatDSq),
      bestPrey,
      bestPreyDist: Math.sqrt(bestPreyDSq),
    };
  }

  function applyAvoidance(chef, dirX, dirY, obstacles, firePatches, stoveFlareState = 'idle') {
    let ax = dirX;
    let ay = dirY;
    const stoveMargin = stoveFlareState === 'active' ? 145 : stoveFlareState === 'warn' ? 128 : 95;

    for (const ob of obstacles) {
      if (!ob.solid) continue;
      const radius = Math.max(ob.hw || 0, ob.hh || 0) + (ob.hazard ? stoveMargin : 68);
      const dx = chef.x - ob.x;
      const dy = chef.y - ob.y;
      const d = Math.hypot(dx, dy);
      if (d < radius && d > 0.001) {
        const strength = (1 - d / radius) * (ob.hazard ? (stoveFlareState !== 'idle' ? 3.1 : 2.4) : 1.4);
        ax += (dx / d) * strength;
        ay += (dy / d) * strength;
      }
    }

    for (const fp of firePatches) {
      if (fp.ownerId === chef.id) continue;
      if (circlesOverlap(chef.x, chef.y, 110, fp.x, fp.y, fp.radius)) {
        const dx = chef.x - fp.x;
        const dy = chef.y - fp.y;
        const d = Math.hypot(dx, dy) || 1;
        ax += (dx / d) * 1.9;
        ay += (dy / d) * 1.9;
      }
    }

    const len = Math.hypot(ax, ay);
    if (len > 0.001) {
      return { x: ax / len, y: ay / len };
    }
    return { x: dirX, y: dirY };
  }

  function computeInputs(simState, dt) {
    const out = {};

    for (const chef of simState.chefs) {
      if (!chef.isBot || !chef.alive) continue;
      const brain = getBrain(chef.id);
      brain.thinkTimer -= dt;
      brain.wanderTimer -= dt;
      brain.wantSwing = false;
      brain.wantDash = false;

      if (brain.thinkTimer <= 0) {
        brain.thinkTimer = rng.range(reactMin, reactMax);
        brain.aimError = rng.range(-aimErrMax, aimErrMax);

        const { nearestThreat, nearestThreatDist, bestPrey, bestPreyDist } =
          findThreatAndPrey(chef, simState.chefs, simState.rushActive);
        const nearestIng = findNearestIngredient(chef, simState.ingredients);
        const bestPu = findDesiredPowerup(chef, simState.powerups || []);

        let targetX = chef.x;
        let targetY = chef.y;
        let targetSpeedFactor = 1.0;

        if (chef.hp < CONFIG.BOT_FLEE_HP && nearestThreat && nearestThreatDist < CONFIG.BOT_FLEE_DIST) {
          brain.state = BOT_STATE.FLEE;
          const awayX = chef.x - nearestThreat.x;
          const awayY = chef.y - nearestThreat.y;
          const len = Math.hypot(awayX, awayY) || 1;
          targetX = chef.x + (awayX / len) * 280;
          targetY = chef.y + (awayY / len) * 280;
          const margin = CONFIG.WALL_THICKNESS + 140;
          if (targetX < margin || targetX > CONFIG.ARENA_WIDTH - margin) {
            targetX = CONFIG.ARENA_WIDTH * 0.5;
          }
          if (targetY < margin || targetY > CONFIG.ARENA_HEIGHT - margin) {
            targetY = CONFIG.ARENA_HEIGHT * 0.5;
          }
        } else if (bestPu && (chef.hp < 55 || !bestPrey || bestPreyDist > 260)) {
          brain.state = BOT_STATE.POWERUP;
          targetX = bestPu.x;
          targetY = bestPu.y;
        } else if (bestPrey && (bestPreyDist < 360 || chef.panScale >= 1.18)) {
          brain.state = BOT_STATE.CHASE;
          targetX = bestPrey.x;
          targetY = bestPrey.y;
          const reach = getPanReach(chef) + CONFIG.CHEF_RADIUS;
          if (bestPreyDist <= reach + CONFIG.BOT_SWING_RANGE_MARGIN) {
            if (rng.next() < swingChance) {
              brain.wantSwing = true;
            }
          }
        } else if (nearestIng) {
          brain.state = BOT_STATE.COLLECT;
          targetX = nearestIng.x;
          targetY = nearestIng.y;
        } else {
          brain.state = BOT_STATE.PATROL;
          if (brain.wanderTimer <= 0) {
            brain.wanderTimer = rng.range(CONFIG.BOT_WANDER_INTERVAL_MIN, CONFIG.BOT_WANDER_INTERVAL_MAX);
            const pad = CONFIG.WALL_THICKNESS + 200;
            brain.wanderX = rng.range(pad, CONFIG.ARENA_WIDTH - pad);
            brain.wanderY = rng.range(pad, CONFIG.ARENA_HEIGHT - pad);
          }
          targetX = brain.wanderX;
          targetY = brain.wanderY;
          targetSpeedFactor = 0.78;
        }

        // Opportunistic self-defense swing if someone gets within reach
        let aimTargetX = targetX;
        let aimTargetY = targetY;
        if (
          nearestThreat &&
          nearestThreat.spawnProtect <= 0 &&
          nearestThreatDist <= getPanReach(chef) + CONFIG.CHEF_RADIUS * 0.9 &&
          brain.state !== BOT_STATE.FLEE &&
          rng.next() < swingChance * 0.85
        ) {
          brain.wantSwing = true;
          aimTargetX = nearestThreat.x;
          aimTargetY = nearestThreat.y;
        }

        const dx = targetX - chef.x;
        const dy = targetY - chef.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 8) {
          const steered = applyAvoidance(
            chef,
            dx / dist,
            dy / dist,
            simState.obstacles || [],
            simState.firePatches || [],
            simState.stoveFlareState || 'idle'
          );
          brain.desiredMx = steered.x * targetSpeedFactor;
          brain.desiredMy = steered.y * targetSpeedFactor;
          brain.desiredAngle = normalizeAngle(
            Math.atan2(aimTargetY - chef.y, aimTargetX - chef.x) + brain.aimError
          );
        } else {
          brain.desiredMx = 0;
          brain.desiredMy = 0;
        }

        // Occasional smart dodge dash when fleeing or evading a nearby swinging threat
        if (
          chef.dashCooldown <= 0 &&
          chef.freezeTimer <= 0 &&
          ((brain.state === BOT_STATE.FLEE && nearestThreatDist < 240) ||
            (nearestThreat?.swingActive && nearestThreatDist < 180)) &&
          rng.next() < CONFIG.BOT_DASH_CHANCE * safeSkill
        ) {
          brain.wantDash = true;
        }
      }

      out[chef.id] = {
        mx: brain.desiredMx,
        my: brain.desiredMy,
        angle: brain.desiredAngle,
        swing: brain.wantSwing,
        dash: brain.wantDash,
      };
    }

    return out;
  }

  return {
    computeInputs,
    reset,
    getState: (chefId) => brains.get(chefId)?.state || BOT_STATE.COLLECT,
  };
}
