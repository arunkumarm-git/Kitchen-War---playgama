import { CONFIG } from '../config.js';

export function clamp(val, min, max) {
  return val < min ? min : val > max ? max : val;
}

export function normalizeAngle(rad) {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function moveAngleToward(current, target, maxDelta) {
  const diff = normalizeAngle(target - current);
  if (Math.abs(diff) <= maxDelta) return target;
  return normalizeAngle(current + Math.sign(diff) * maxDelta);
}

export function distSq(ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}

export function circlesOverlap(ax, ay, ar, bx, by, br) {
  const sum = ar + br;
  return distSq(ax, ay, bx, by) <= sum * sum;
}

export function clampToArena(entity, radius) {
  const pad = CONFIG.WALL_THICKNESS + radius;
  entity.x = clamp(entity.x, pad, CONFIG.ARENA_WIDTH - pad);
  entity.y = clamp(entity.y, pad, CONFIG.ARENA_HEIGHT - pad);
}

/**
 * Exact world-space pan angle during idle or swing animation.
 * Positive angle rotates clockwise (+Y down), matching right-hand swing sweep.
 */
export function getPanAngle(chef) {
  if (!chef.swingActive) {
    return normalizeAngle(chef.angle + CONFIG.PAN_IDLE_ANGLE_OFFSET);
  }
  const t = clamp(chef.swingTimer / CONFIG.SWING_DURATION, 0, 1);
  // Smooth ease-out-in swing feel (quick whip across the front arc)
  const eased = t < 0.15 ? t / 0.15 * 0.08 : 0.08 + ((t - 0.15) / 0.85) * 0.92;
  const offset =
    CONFIG.SWING_WINDUP_ANGLE +
    (CONFIG.SWING_END_ANGLE - CONFIG.SWING_WINDUP_ANGLE) * eased;
  return normalizeAngle(chef.angle + offset);
}

/**
 * Exact world-space pan pivot, head circle center, and head radius
 * derived directly from assets/pan.svg so visuals and hitbox match identically.
 */
export function getPanWorldPose(chef) {
  const chefToWorld = CONFIG.CHEF_DISPLAY_SIZE / CONFIG.CHEF_SVG_SIZE;
  const handLocalX = CONFIG.PAN_HAND_OFFSET_X * chefToWorld;
  const handLocalY = CONFIG.PAN_HAND_OFFSET_Y * chefToWorld;

  const cosC = Math.cos(chef.angle);
  const sinC = Math.sin(chef.angle);
  const pivotX = chef.x + handLocalX * cosC - handLocalY * sinC;
  const pivotY = chef.y + handLocalX * sinC + handLocalY * cosC;

  const panAngle = getPanAngle(chef);
  const scale = CONFIG.PAN_BASE_SCALE * chef.panScale;
  const centerDist = (CONFIG.PAN_SVG.HEAD_CENTER_X - CONFIG.PAN_SVG.PIVOT_X) * scale;
  const headRadius = CONFIG.PAN_SVG.HEAD_RADIUS * scale;

  const headX = pivotX + Math.cos(panAngle) * centerDist;
  const headY = pivotY + Math.sin(panAngle) * centerDist;

  return {
    pivotX,
    pivotY,
    panAngle,
    scale,
    centerDist,
    headX,
    headY,
    headRadius,
  };
}

/**
 * Approximate effective reach distance from chef center to pan tip, used by bot AI.
 */
export function getPanReach(chef) {
  const scale = CONFIG.PAN_BASE_SCALE * chef.panScale;
  const len = (CONFIG.PAN_SVG.HEAD_CENTER_X - CONFIG.PAN_SVG.PIVOT_X + CONFIG.PAN_SVG.HEAD_RADIUS) * scale;
  const chefToWorld = CONFIG.CHEF_DISPLAY_SIZE / CONFIG.CHEF_SVG_SIZE;
  return len + CONFIG.PAN_HAND_OFFSET_X * chefToWorld;
}

/**
 * Chef move speed factoring in pan growth penalty (up to -25% at 250% scale).
 */
export function getChefSpeed(chef) {
  const ratio =
    (chef.panScale - CONFIG.PAN_MIN_SCALE) /
    (CONFIG.PAN_MAX_SCALE - CONFIG.PAN_MIN_SCALE);
  const penalty = clamp(ratio, 0, 1) * CONFIG.MAX_SPEED_PENALTY;
  return CONFIG.BASE_SPEED * (1 - penalty);
}
