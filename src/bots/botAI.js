import { CONFIG } from '../config.js';
import { BOT_STATE } from '../game/constants.js';
import { distSq, getPanReach, normalizeAngle } from '../game/collision.js';
import { createRng } from '../game/rng.js';

/**
 * Pure bot AI controller shared by offline mode and multiplayer host.
 * Includes reaction delay (200-500 ms) and aim error so new players can beat bots.
 */
export function createBotController(seed = 4242) {
  const rng = createRng(seed >>> 0);
  const brains = new Map();

  function getBrain(chefId) {
    let brain = brains.get(chefId);
    if (!brain) {
      brain = {
        state: BOT_STATE.COLLECT,
        thinkTimer: rng.range(CONFIG.BOT_REACTION_MIN, CONFIG.BOT_REACTION_MAX),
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
    let bestD = Infinity;
    for (const ing of ingredients) {
      if (ing.pickupDelay > 0) continue;
      const d = distSq(chef.x, chef.y, ing.x, ing.y);
      if (d < bestD) {
        bestD = d;
        best = ing;
      }
    }
    return best;
  }

  function findThreatAndPrey(chef, chefs) {
    let nearestThreat = null;
    let nearestThreatDSq = Infinity;
    let bestPrey = null;
    let bestPreyDSq = Infinity;

    for (const other of chefs) {
      if (!other.alive || other.id === chef.id) continue;
      const d = distSq(chef.x, chef.y, other.x, other.y);

      if (d < nearestThreatDSq) {
        nearestThreatDSq = d;
        nearestThreat = other;
      }

      // Prefer weaker or smaller chefs within chase radius
      const isWeakerOrSmaller =
        other.hp <= chef.hp + 15 || other.panScale <= chef.panScale + 0.08;
      if (isWeakerOrSmaller && other.spawnProtect <= 0 && d < CONFIG.BOT_CHASE_MAX_DIST * CONFIG.BOT_CHASE_MAX_DIST) {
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

  function computeInputs(simState, dt) {
    const out = {};

    for (const chef of simState.chefs) {
      if (!chef.isBot || !chef.alive) continue;
      const brain = getBrain(chef.id);
      brain.thinkTimer -= dt;
      brain.wanderTimer -= dt;
      brain.wantSwing = false;

      if (brain.thinkTimer <= 0) {
        brain.thinkTimer = rng.range(CONFIG.BOT_REACTION_MIN, CONFIG.BOT_REACTION_MAX);
        brain.aimError = rng.range(-CONFIG.BOT_AIM_ERROR_RAD, CONFIG.BOT_AIM_ERROR_RAD);

        const { nearestThreat, nearestThreatDist, bestPrey, bestPreyDist } =
          findThreatAndPrey(chef, simState.chefs);
        const nearestIng = findNearestIngredient(chef, simState.ingredients);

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
          // Keep flee target inside arena so bots don't faceplant walls
          const margin = CONFIG.WALL_THICKNESS + 120;
          if (targetX < margin || targetX > CONFIG.ARENA_WIDTH - margin) {
            targetX = CONFIG.ARENA_WIDTH * 0.5;
          }
          if (targetY < margin || targetY > CONFIG.ARENA_HEIGHT - margin) {
            targetY = CONFIG.ARENA_HEIGHT * 0.5;
          }
        } else if (bestPrey && (bestPreyDist < 360 || chef.panScale >= 1.18)) {
          brain.state = BOT_STATE.CHASE;
          targetX = bestPrey.x;
          targetY = bestPrey.y;
          const reach = getPanReach(chef) + CONFIG.CHEF_RADIUS;
          if (bestPreyDist <= reach + CONFIG.BOT_SWING_RANGE_MARGIN) {
            if (rng.next() < CONFIG.BOT_SWING_CHANCE) {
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

        // Opportunistic self-defense swing if anyone gets very close
        if (
          nearestThreat &&
          nearestThreat.spawnProtect <= 0 &&
          nearestThreatDist <= getPanReach(chef) + CONFIG.CHEF_RADIUS * 0.9 &&
          brain.state !== BOT_STATE.FLEE &&
          rng.next() < CONFIG.BOT_SWING_CHANCE * 0.85
        ) {
          brain.wantSwing = true;
          targetX = nearestThreat.x;
          targetY = nearestThreat.y;
        }

        const dx = targetX - chef.x;
        const dy = targetY - chef.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 8) {
          brain.desiredMx = (dx / dist) * targetSpeedFactor;
          brain.desiredMy = (dy / dist) * targetSpeedFactor;
          brain.desiredAngle = normalizeAngle(Math.atan2(dy, dx) + brain.aimError);
        } else {
          brain.desiredMx = 0;
          brain.desiredMy = 0;
        }
      }

      out[chef.id] = {
        mx: brain.desiredMx,
        my: brain.desiredMy,
        angle: brain.desiredAngle,
        swing: brain.wantSwing,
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
