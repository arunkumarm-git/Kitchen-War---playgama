import { CONFIG } from '../config.js';
import { OBSTACLE_TYPES } from './constants.js';
import { clamp, circlesOverlap } from './collision.js';

/**
 * Symmetric 3000x3000 kitchen obstacle layout.
 * Collision dimensions derived straight from assets/obstacle_*.svg (256x256 viewBox).
 */
export function createArenaObstacles() {
  const cx = CONFIG.ARENA_WIDTH * 0.5;
  const cy = CONFIG.ARENA_HEIGHT * 0.5;
  const obs = [];
  let id = 1;

  const addTable = (x, y, size = 210, rotated = false) => {
    const rawW = size * CONFIG.OBSTACLES.TABLE_W_RATIO;
    const rawH = size * CONFIG.OBSTACLES.TABLE_H_RATIO;
    obs.push({
      id: id++,
      type: OBSTACLE_TYPES.TABLE,
      x,
      y,
      size,
      rotated,
      solid: true,
      shape: 'rect',
      hw: (rotated ? rawH : rawW) * 0.5,
      hh: (rotated ? rawW : rawH) * 0.5,
    });
  };

  const addCrate = (x, y, size = 132) => {
    const side = size * CONFIG.OBSTACLES.CRATE_RATIO;
    obs.push({
      id: id++,
      type: OBSTACLE_TYPES.CRATE,
      x,
      y,
      size,
      rotated: false,
      solid: true,
      shape: 'rect',
      hw: side * 0.5,
      hh: side * 0.5,
    });
  };

  const addStove = (x, y, size = 148) => {
    const side = size * CONFIG.OBSTACLES.STOVE_RATIO;
    obs.push({
      id: id++,
      type: OBSTACLE_TYPES.STOVE,
      x,
      y,
      size,
      rotated: false,
      solid: true,
      hazard: true,
      shape: 'rect',
      hw: side * 0.5,
      hh: side * 0.5,
    });
  };

  const addPot = (x, y, size = 186) => {
    obs.push({
      id: id++,
      type: OBSTACLE_TYPES.POT,
      x,
      y,
      size,
      rotated: false,
      solid: false,
      slowZone: true,
      shape: 'circle',
      radius: size * CONFIG.OBSTACLES.POT_RADIUS_RATIO,
    });
  };

  // 4 inner-ring simmering soup pots on the diagonals (risk/reward slow zones)
  const potDist = 470;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      addPot(cx + sx * potDist, cy + sy * potDist, 188);
    }
  }

  // 4 quadrant prep tables (horizontal/vertical symmetry for flanking lanes)
  addTable(cx - 760, cy - 360, 210, false);
  addTable(cx + 760, cy - 360, 210, false);
  addTable(cx - 760, cy + 360, 210, false);
  addTable(cx + 760, cy + 360, 210, false);

  // 2 outer north/south tables (vertical/rotated)
  addTable(cx, cy - 940, 210, true);
  addTable(cx, cy + 940, 210, true);

  // 4 corner-mid stoves (solid hot hazards!)
  const stoveX = 860;
  const stoveY = 860;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      addStove(cx + sx * stoveX, cy + sy * stoveY, 150);
    }
  }

  // 4 mid-cardinal crates near outer lanes
  addCrate(cx - 1080, cy, 134);
  addCrate(cx + 1080, cy, 134);
  addCrate(cx, cy - 580, 124);
  addCrate(cx, cy + 580, 124);

  // 4 outer corner crate pairs for cover
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      addCrate(cx + sx * 1160, cy + sy * 1120, 132);
    }
  }

  return obs;
}

/**
 * Push a circle out of a solid axis-aligned box; returns push normal or null.
 */
export function resolveCircleRect(entity, radius, rect) {
  const closestX = clamp(entity.x, rect.x - rect.hw, rect.x + rect.hw);
  const closestY = clamp(entity.y, rect.y - rect.hh, rect.y + rect.hh);
  const dx = entity.x - closestX;
  const dy = entity.y - closestY;
  const dSq = dx * dx + dy * dy;

  if (dSq >= radius * radius) return null;

  if (dSq > 1e-6) {
    const d = Math.sqrt(dSq);
    const nx = dx / d;
    const ny = dy / d;
    const overlap = radius - d;
    entity.x += nx * overlap;
    entity.y += ny * overlap;
    return { nx, ny };
  }

  // Entity center is inside the rectangle: push along shallowest axis
  const leftPen = entity.x - (rect.x - rect.hw);
  const rightPen = rect.x + rect.hw - entity.x;
  const topPen = entity.y - (rect.y - rect.hh);
  const bottomPen = rect.y + rect.hh - entity.y;
  const minPen = Math.min(leftPen, rightPen, topPen, bottomPen);

  if (minPen === leftPen) {
    entity.x = rect.x - rect.hw - radius;
    return { nx: -1, ny: 0 };
  }
  if (minPen === rightPen) {
    entity.x = rect.x + rect.hw + radius;
    return { nx: 1, ny: 0 };
  }
  if (minPen === topPen) {
    entity.y = rect.y - rect.hh - radius;
    return { nx: 0, ny: -1 };
  }
  entity.y = rect.y + rect.hh + radius;
  return { nx: 0, ny: 1 };
}

/**
 * Resolves entity against all solid obstacles.
 * Writes hit hazard obstacles (e.g. stoves) into caller-provided `outHazards` array
 * when passed, avoiding per-call array allocations on hot physics ticks.
 */
export function resolveObstacleCollisions(entity, radius, obstacles, outHazards = null) {
  for (const ob of obstacles) {
    if (!ob.solid || ob.shape !== 'rect') continue;
    const hit = resolveCircleRect(entity, radius, ob);
    if (hit && ob.hazard && outHazards) {
      outHazards.push({ obstacle: ob, nx: hit.nx, ny: hit.ny });
    }
  }
  return outHazards;
}

export function isPointBlocked(x, y, radius, obstacles, extraPad = 0) {
  const r = radius + extraPad;
  for (const ob of obstacles) {
    if (!ob.solid) continue;
    if (ob.shape === 'rect') {
      const cx = clamp(x, ob.x - ob.hw, ob.x + ob.hw);
      const cy = clamp(y, ob.y - ob.hh, ob.y + ob.hh);
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy < r * r) return true;
    } else if (ob.shape === 'circle') {
      if (circlesOverlap(x, y, r, ob.x, ob.y, ob.radius)) return true;
    }
  }
  return false;
}

export function isInPot(x, y, obstacles) {
  for (const ob of obstacles) {
    if (!ob.slowZone) continue;
    if (circlesOverlap(x, y, 4, ob.x, ob.y, ob.radius)) return true;
  }
  return false;
}
