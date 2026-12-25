export const INGREDIENT_TYPES = [
  'tomato',
  'egg',
  'cheese',
  'mushroom',
  'chilli',
];

export const POWERUP_TYPES = [
  'speed',
  'shield',
  'magnet',
  'giant_pan',
  'fire',
  'freeze',
  'health',
];

export const OBSTACLE_TYPES = {
  TABLE: 'table',
  CRATE: 'crate',
  STOVE: 'stove',
  POT: 'pot',
};

export const MATCH_PHASE = {
  COUNTDOWN: 'countdown',
  PLAYING: 'playing',
  ROUND_OVER: 'round_over',
};

export const BOT_STATE = {
  COLLECT: 'collect',
  CHASE: 'chase',
  FLEE: 'flee',
  POWERUP: 'powerup',
  PATROL: 'patrol',
};

export const SIM_EVENT = {
  INGREDIENT_COLLECTED: 'ingredient_collected',
  POWERUP_COLLECTED: 'powerup_collected',
  SHIELD_BLOCKED: 'shield_blocked',
  SWING_STARTED: 'swing_started',
  PAN_CLASH: 'pan_clash',
  DASH_STARTED: 'dash_started',
  SNACK_COMBO: 'snack_combo',
  HIT: 'hit',
  STOVE_HIT: 'stove_hit',
  STOVE_FLARE_WARN: 'stove_flare_warn',
  STOVE_FLARE_START: 'stove_flare_start',
  STOVE_FLARE_END: 'stove_flare_end',
  FIRE_TICK: 'fire_tick',
  FREEZE_WAVE: 'freeze_wave',
  DEFEAT: 'defeat',
  RESPAWN: 'respawn',
  COUNTDOWN: 'countdown',
  MATCH_STARTED: 'match_started',
  RUSH_START: 'rush_start',
  STREAK: 'streak',
  ROUND_OVER: 'round_over',
  ROUND_STARTED: 'round_started',
};
