import { INGREDIENT_TYPES, MATCH_PHASE, POWERUP_TYPES } from '../game/constants.js';

const PHASE_TO_CODE = {
  [MATCH_PHASE.COUNTDOWN]: 0,
  [MATCH_PHASE.PLAYING]: 1,
  [MATCH_PHASE.ROUND_OVER]: 2,
};
const CODE_TO_PHASE = [MATCH_PHASE.COUNTDOWN, MATCH_PHASE.PLAYING, MATCH_PHASE.ROUND_OVER];

const FLARE_TO_CODE = { idle: 0, warn: 1, active: 2 };
const CODE_TO_FLARE = ['idle', 'warn', 'active'];

const ING_INDEX = new Map(INGREDIENT_TYPES.map((t, i) => [t, i]));
const PU_INDEX = new Map(POWERUP_TYPES.map((t, i) => [t, i]));

const r0 = (n) => Math.round(n || 0);
const r1 = (n) => Math.round((n || 0) * 10);
const r2 = (n) => Math.round((n || 0) * 100);

/**
 * Compact quantized snapshot encoder/decoder for Playgama Multiplayer messages (~12 Hz)
 * and syncState backup (~2 Hz). Stays far below the 64 KB/s per-player limit.
 */
export function encodeSnapshot(state, includeItems = true) {
  const chefIdx = new Map();
  const chefs = state.chefs.map((c, idx) => {
    chefIdx.set(c.id, idx);
    let flags = 0;
    if (c.alive) flags |= 1;
    if (c.isBot) flags |= 2;
    if (c.swingActive) flags |= 4;
    if (c.hasShield) flags |= 8;
    if (c.inPot) flags |= 16;
    if (c.dashTimer > 0) flags |= 32;
    if (c.hitFlash > 0) flags |= 64;
    return [
      c.id,
      c.name,
      c.cuisine || '',
      flags,
      r0(c.x),
      r0(c.y),
      r2(c.angle),
      r0(c.hp),
      r0(c.score),
      r0(c.kills),
      r0(c.deaths),
      r2(c.panScale),
      r1(c.swingTimer),
      r1(c.swingCooldown),
      r1(c.dashCooldown),
      r1(c.respawnTimer),
      r1(c.spawnProtect),
      r1(c.speedTimer),
      r1(c.magnetTimer),
      r1(c.giantPanTimer),
      r1(c.fireTimer),
      r1(c.freezeTimer),
      r1(c.snackSpeedTimer),
      r0(c.ingredientsCount),
    ];
  });

  const snap = {
    v: 1,
    r: state.round,
    p: PHASE_TO_CODE[state.phase] ?? 1,
    cb: state.countdownBeat,
    t: r1(state.timeRemaining),
    ru: state.rushActive ? 1 : 0,
    fs: FLARE_TO_CODE[state.stoveFlareState] ?? 0,
    ft: r1(state.stoveFlareTimer),
    w: state.winnerId || '',
    e: r1(state.elapsed),
    c: chefs,
  };

  if (includeItems) {
    snap.i = state.ingredients.map((ing) => [
      ing.id,
      ING_INDEX.get(ing.type) ?? 0,
      r0(ing.x),
      r0(ing.y),
      (ing.isGolden ? 2 : 0) | (ing.isLucky ? 1 : 0) | (ing.pickupDelay > 0 ? 4 : 0),
    ]);
    snap.u = state.powerups.map((pu) => [
      pu.id,
      PU_INDEX.get(pu.type) ?? 0,
      r0(pu.x),
      r0(pu.y),
    ]);
    snap.f = state.firePatches.map((fp) => [
      fp.id,
      chefIdx.get(fp.ownerId) ?? -1,
      r0(fp.x),
      r0(fp.y),
      r0(fp.radius),
      r1(fp.life),
    ]);
  }

  return snap;
}

export function decodeSnapshot(snap) {
  if (!snap || snap.v !== 1 || !Array.isArray(snap.c)) return null;

  const chefs = snap.c.map((a) => {
    const flags = a[3] || 0;
    return {
      id: a[0],
      name: a[1],
      cuisine: a[2] || null,
      alive: (flags & 1) !== 0,
      isBot: (flags & 2) !== 0,
      swingActive: (flags & 4) !== 0,
      hasShield: (flags & 8) !== 0,
      inPot: (flags & 16) !== 0,
      dashTimer: (flags & 32) !== 0 ? 0.1 : 0,
      hitFlash: (flags & 64) !== 0 ? 0.1 : 0,
      x: a[4],
      y: a[5],
      angle: a[6] / 100,
      hp: a[7],
      maxHp: 100,
      score: a[8],
      kills: a[9],
      deaths: a[10],
      panScale: a[11] / 100,
      swingTimer: a[12] / 10,
      swingCooldown: a[13] / 10,
      dashCooldown: a[14] / 10,
      respawnTimer: a[15] / 10,
      spawnProtect: a[16] / 10,
      speedTimer: a[17] / 10,
      magnetTimer: a[18] / 10,
      giantPanTimer: a[19] / 10,
      fireTimer: a[20] / 10,
      freezeTimer: a[21] / 10,
      snackSpeedTimer: a[22] / 10,
      ingredientsCount: a[23] || 0,
      moving: false,
      walkPhase: 0,
    };
  });

  const result = {
    round: snap.r,
    phase: CODE_TO_PHASE[snap.p] || MATCH_PHASE.PLAYING,
    countdownBeat: snap.cb || 0,
    timeRemaining: snap.t / 10,
    rushActive: snap.ru === 1,
    stoveFlareState: CODE_TO_FLARE[snap.fs] || 'idle',
    stoveFlareTimer: snap.ft / 10,
    winnerId: snap.w || null,
    elapsed: (snap.e || 0) / 10,
    chefs,
  };

  if (Array.isArray(snap.i)) {
    result.ingredients = snap.i.map((a) => ({
      id: a[0],
      type: INGREDIENT_TYPES[a[1]] || INGREDIENT_TYPES[0],
      x: a[2],
      y: a[3],
      isLucky: (a[4] & 1) !== 0,
      isGolden: (a[4] & 2) !== 0,
      pickupDelay: (a[4] & 4) !== 0 ? 0.2 : 0,
      bobOffset: (a[0] * 1.3) % (Math.PI * 2),
    }));
  }
  if (Array.isArray(snap.u)) {
    result.powerups = snap.u.map((a) => ({
      id: a[0],
      type: POWERUP_TYPES[a[1]] || POWERUP_TYPES[0],
      x: a[2],
      y: a[3],
      bobOffset: (a[0] * 1.7) % (Math.PI * 2),
    }));
  }
  if (Array.isArray(snap.f)) {
    result.firePatches = snap.f.map((a) => ({
      id: a[0],
      ownerId: a[1] >= 0 && chefs[a[1]] ? chefs[a[1]].id : '',
      x: a[2],
      y: a[3],
      radius: a[4],
      life: a[5] / 10,
      maxLife: 3.2,
    }));
  }

  return result;
}

export function estimateBytes(obj) {
  try {
    return JSON.stringify(obj).length;
  } catch {
    return 0;
  }
}

export function encodeClientInput(seq, input) {
  let b = 0;
  if (input.swing) b |= 1;
  if (input.dash) b |= 2;
  return [
    seq & 0xffff,
    Math.round((input.mx || 0) * 100),
    Math.round((input.my || 0) * 100),
    Math.round((input.angle || 0) * 100),
    b,
  ];
}

export function decodeClientInput(arr) {
  if (!Array.isArray(arr) || arr.length < 5) return null;
  const b = arr[4] || 0;
  return {
    seq: arr[0],
    mx: Math.max(-1, Math.min(1, arr[1] / 100)),
    my: Math.max(-1, Math.min(1, arr[2] / 100)),
    angle: arr[3] / 100,
    swing: (b & 1) !== 0,
    dash: (b & 2) !== 0,
  };
}
