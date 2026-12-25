// Single source of truth for all tunable Kitchen War numbers.
export const CONFIG = {
  GAME_TITLE: 'Kitchen War',
  GAME_VERSION: '0.1.0',

  // World
  ARENA_WIDTH: 3000,
  ARENA_HEIGHT: 3000,
  WALL_THICKNESS: 64,
  FLOOR_TILE_SIZE: 512,
  WALL_TILE_WIDTH: 256,
  WALL_TILE_HEIGHT: 128,

  // Match & loop
  FIXED_DT: 1 / 60,
  MAX_FRAME_DT: 0.05,
  MAX_CHEFS: 8,
  MATCH_DURATION: 180, // seconds (3 minutes)
  ROUND_OVER_AUTO_RESET: 0, // 0 = wait for Play Again click in M1

  // Chef stats
  CHEF_SVG_SIZE: 256,
  CHEF_DISPLAY_SIZE: 88,
  CHEF_RADIUS: 28,
  MAX_HP: 100,
  BASE_SPEED: 260, // px/s
  MAX_SPEED_PENALTY: 0.25, // up to 25% slower at max pan scale
  RESPAWN_TIME: 3.0, // seconds
  SPAWN_PROTECT_TIME: 2.0, // seconds
  SPAWN_MARGIN: 140,
  SPAWN_CANDIDATES: 12,
  CHEF_TURN_RATE: 18, // rad/s smoothing for facing angle

  // Pan geometry from assets/pan.svg (360x256, pivot at 16,128, head circle at 246,128 r=104)
  PAN_SVG: {
    WIDTH: 360,
    HEIGHT: 256,
    PIVOT_X: 16,
    PIVOT_Y: 128,
    HEAD_CENTER_X: 246,
    HEAD_CENTER_Y: 128,
    HEAD_RADIUS: 104,
  },
  // Chef right-hand offset relative to chef center (128,128) in chef SVG units
  PAN_HAND_OFFSET_X: 26,
  PAN_HAND_OFFSET_Y: 80,
  PAN_BASE_SCALE: 0.26,
  PAN_MIN_SCALE: 1.0,
  PAN_MAX_SCALE: 2.5,
  PAN_IDLE_ANGLE_OFFSET: 0.42, // rad relative to chef facing angle

  // Combat / swing
  SWING_DAMAGE: 34,
  SWING_COOLDOWN: 0.7, // seconds from swing start
  SWING_DURATION: 0.24, // seconds of active swing sweep
  SWING_WINDUP_ANGLE: 1.25, // rad (chef right side)
  SWING_END_ANGLE: -1.15, // rad (across chef front to left side)
  SWING_ACTIVE_START: 0.12, // normalized [0..1] when hitbox turns live
  SWING_ACTIVE_END: 0.92,
  SWING_LUNGE_SPEED: 140, // small forward lunge impulse on swing start
  SWING_LUNGE_DECAY: 8.5,
  INPUT_BUFFER_TIME: 0.12, // buffer click/Space slightly before cooldown ends
  KNOCKBACK_SPEED: 340,
  KNOCKBACK_DECAY: 7.5,
  HIT_FLASH_TIME: 0.14,
  KILL_SCORE: 10,
  DROP_FRACTION: 0.5, // loser drops half their ingredients
  DROP_SCATTER_MIN: 40,
  DROP_SCATTER_MAX: 105,
  DROP_PICKUP_DELAY: 0.35, // seconds before dropped ingredients can be grabbed

  // Ingredients
  INGREDIENT_RADIUS: 22,
  INGREDIENT_DISPLAY_SIZE: 48,
  INGREDIENT_PICKUP_BONUS: 1, // +1 score
  INGREDIENT_PAN_GROWTH: 0.03, // +3% pan scale per ingredient
  TARGET_INGREDIENTS: 68,
  MAX_INGREDIENTS: 120,
  INGREDIENT_SPAWN_INTERVAL: 0.65,
  INGREDIENT_SPAWN_MARGIN: 120,
  INGREDIENT_DESPAWN_DROPPED: 0, // 0 = persist until collected

  // Input / Controls
  MOUSE_DEADZONE: 18, // px around chef where mouse movement stops
  MOUSE_FULL_SPEED_DIST: 110, // px from chef to reach full move speed

  // Camera & Viewport
  CAMERA_LERP: 0.14,
  CAMERA_ZOOM_MIN: 0.55,
  CAMERA_ZOOM_MAX: 1.15,
  BASE_VIEW_WIDTH: 1280,
  BASE_VIEW_HEIGHT: 720,
  MAX_DESKTOP_ASPECT: 2.0,

  // Bots
  BOT_REACTION_MIN: 0.2, // seconds
  BOT_REACTION_MAX: 0.5,
  BOT_AIM_ERROR_RAD: 0.26, // ~15 deg error so new players beat them
  BOT_FLEE_HP: 35,
  BOT_SWING_RANGE_MARGIN: 24,
  BOT_CHASE_MAX_DIST: 560,
  BOT_FLEE_DIST: 480,
  BOT_WANDER_INTERVAL_MIN: 1.8,
  BOT_WANDER_INTERVAL_MAX: 3.6,
  BOT_SWING_CHANCE: 0.78, // occasional hesitation
  BOT_NAMES: [
    'Chef Nori',
    'Chef Pasta',
    'Chef Taco',
    'Chef Roux',
    'Chef Spice',
    'Chef Wok',
    'Chef Basil',
    'Chef Chili',
  ],

  // Visual / animation tuning (M1)
  WALK_BOB_FREQ: 13,
  WALK_BOB_AMP: 0.06,
  CHEF_DEPTH: 20,
  PAN_DEPTH: 22,
  SHADOW_ALPHA: 0.2,
  RING_COLOR: 0xffe066,
  SHIELD_RING_COLOR: 0x7ad3f0,
  HUD_BG_COLOR: '#3a2430',

  // Storage keys (Playgama Bridge storage only — never localStorage)
  STORAGE_KEYS: {
    MUSIC_ENABLED: 'music_enabled',
    SFX_ENABLED: 'sfx_enabled',
  },

  // Audio settings (matching AUDIO.md)
  AUDIO: {
    NEARBY_FULL_DIST: 300, // px: full volume within 300 px of local chef
    NEARBY_MAX_DIST: 900, // px: fades to silent at 900 px
    MAX_CONCURRENT_PER_KEY: 3, // max simultaneous plays of the same sound
    MIN_INTERVAL_MS: 50, // min ms gap between plays of the same sound
    PITCH_MIN: 0.95,
    PITCH_MAX: 1.05,
    MUSIC_KEY: 'music_loop',
    KEYS: [
      'swing',
      'hit_1',
      'hit_2',
      'hit_3',
      'collect',
      'splat',
      'powerup',
      'speed',
      'magnet',
      'giant_pan',
      'fire',
      'freeze',
      'shield',
      'heal',
      'defeat',
      'respawn',
      'button',
      'countdown',
      'start',
      'win',
      'lose',
      'music_loop',
    ],
    HIT_VARIANTS: ['hit_1', 'hit_2', 'hit_3'],
    SOUNDS: {
      swing: { volume: 0.4, nearby: true, jitter: true },
      hit_1: { volume: 0.8, nearby: true, jitter: true },
      hit_2: { volume: 0.8, nearby: true, jitter: true },
      hit_3: { volume: 0.8, nearby: true, jitter: true },
      collect: { volume: 0.4, nearby: false, jitter: true },
      splat: { volume: 0.5, nearby: true, jitter: false },
      powerup: { volume: 0.6, nearby: false, jitter: false },
      speed: { volume: 0.6, nearby: false, jitter: false },
      magnet: { volume: 0.6, nearby: false, jitter: false },
      giant_pan: { volume: 0.6, nearby: false, jitter: false },
      fire: { volume: 0.6, nearby: true, jitter: false },
      freeze: { volume: 0.6, nearby: true, jitter: false },
      shield: { volume: 0.7, nearby: true, jitter: false },
      heal: { volume: 0.6, nearby: false, jitter: false },
      defeat: { volume: 0.7, nearby: true, jitter: false },
      respawn: { volume: 0.5, nearby: false, jitter: false },
      button: { volume: 0.5, nearby: false, jitter: false },
      countdown: { volume: 0.6, nearby: false, jitter: false },
      start: { volume: 0.7, nearby: false, jitter: false },
      win: { volume: 0.8, nearby: false, jitter: false },
      lose: { volume: 0.8, nearby: false, jitter: false },
      music_loop: { volume: 0.35, nearby: false, jitter: false },
    },
    POWERUP_SOUNDS: {
      speed: 'speed',
      magnet: 'magnet', // magnet plays `magnet` only, not `powerup`
      giant_pan: 'giant_pan',
      fire: 'fire',
      freeze: 'freeze',
      shield: 'shield',
      health: 'heal',
    },
  },
};
