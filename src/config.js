// Single source of truth for all tunable Kitchen War numbers.
export const CONFIG = {
  GAME_TITLE: 'Kitchen War',
  GAME_VERSION: '1.0.2',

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
  QUICK_MATCH_TIMEOUT_MS: 4000, // never trap players in an empty lobby
  MATCH_DURATION: 180, // seconds (3 minutes)
  COUNTDOWN_SECONDS: 3,
  COUNTDOWN_BEAT_DURATION: 0.72, // crisp 3-2-1-GO pacing
  FINAL_RUSH_TIME: 60, // last 60s escalation (Playgama 3.1.2)
  GOLDEN_INGREDIENT_CHANCE: 0.25, // during Final Rush
  GOLDEN_INGREDIENT_SCORE: 2,
  LUCKY_INGREDIENT_CHANCE: 0.045, // rare variable-ratio surprise drop (+3 score, +15 XP)
  LUCKY_INGREDIENT_SCORE: 3,
  STREAK_WINDOW: 8.0, // seconds between kills to chain streak callouts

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
  SPAWN_CANDIDATES: 18,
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
  PAN_HAND_OFFSET_X: 26,
  PAN_HAND_OFFSET_Y: 80,
  PAN_BASE_SCALE: 0.26,
  PAN_MIN_SCALE: 1.0,
  PAN_MAX_SCALE: 2.5,
  PAN_IDLE_ANGLE_OFFSET: 0.42, // rad relative to chef facing angle

  // Combat / swing
  SWING_DAMAGE: 34,
  CRIT_CHANCE: 0.12, // variable-ratio Spicy Crit hit
  CRIT_MULTIPLIER: 1.35, // ~46 dmg + extra knockback + gold burst
  SWING_COOLDOWN: 0.7, // seconds from swing start
  SWING_DURATION: 0.24, // seconds of active swing sweep
  SWING_WINDUP_ANGLE: 1.25, // rad (chef right side)
  SWING_END_ANGLE: -1.15, // rad (across chef front to left side)
  SWING_ACTIVE_START: 0.12, // normalized [0..1] when hitbox turns live
  SWING_ACTIVE_END: 0.92,
  SWING_LUNGE_SPEED: 140,
  INPUT_BUFFER_TIME: 0.12,
  KNOCKBACK_SPEED: 340,
  KNOCKBACK_DECAY: 7.5,
  HIT_FLASH_TIME: 0.14,
  KILL_SCORE: 10,
  DROP_FRACTION: 0.5, // loser drops half their ingredients
  DROP_SCATTER_MIN: 40,
  DROP_SCATTER_MAX: 105,
  DROP_PICKUP_DELAY: 0.35,

  // Ingredients
  INGREDIENT_RADIUS: 22,
  INGREDIENT_DISPLAY_SIZE: 48,
  INGREDIENT_PICKUP_BONUS: 1,
  INGREDIENT_HEAL_AMOUNT: 4, // tiny heal when damaged
  GOLDEN_INGREDIENT_HEAL_AMOUNT: 6,
  LUCKY_INGREDIENT_HEAL_AMOUNT: 10,
  INGREDIENT_PAN_GROWTH: 0.03,
  TARGET_INGREDIENTS: 72,
  RUSH_TARGET_INGREDIENTS: 92,
  MAX_INGREDIENTS: 135,
  INGREDIENT_SPAWN_INTERVAL: 0.65,
  RUSH_INGREDIENT_SPAWN_INTERVAL: 0.42,
  INGREDIENT_SPAWN_MARGIN: 120,

  // Obstacles (ratios verified directly from assets/obstacle_*.svg 256x256 viewBox)
  OBSTACLES: {
    TABLE_W_RATIO: 228 / 256,
    TABLE_H_RATIO: 160 / 256,
    CRATE_RATIO: 196 / 256,
    STOVE_RATIO: 224 / 256,
    POT_RADIUS_RATIO: 96 / 256,
    STOVE_DAMAGE: 12,
    STOVE_TICK_INTERVAL: 0.5,
    STOVE_KNOCKBACK: 280,
    POT_SPEED_MULTIPLIER: 0.55, // -45% slow inside simmering pot
    SPAWN_CLEARANCE: 36,
  },

  // Power-ups (from GAME_PLAN.md)
  POWERUPS: {
    RADIUS: 26,
    DISPLAY_SIZE: 54,
    MAX_ACTIVE: 8,
    SPAWN_INTERVAL: 6.5,
    RUSH_SPAWN_INTERVAL: 4.2,
    INITIAL_COUNT: 5,
    SPEED_MULT: 1.4, // +40%
    SPEED_DURATION: 5.0,
    MAGNET_RADIUS: 260,
    MAGNET_PULL_SPEED: 430,
    MAGNET_DURATION: 8.0,
    GIANT_PAN_MULT: 1.5, // +50%
    GIANT_PAN_MAX_EFFECTIVE: 3.1,
    GIANT_PAN_DURATION: 6.0,
    FIRE_DURATION: 6.0,
    FIRE_PATCH_INTERVAL: 0.42,
    FIRE_PATCH_RADIUS: 52,
    FIRE_PATCH_LIFETIME: 3.2,
    FIRE_TICK_DAMAGE: 10,
    FIRE_TICK_INTERVAL: 0.45,
    FREEZE_WAVE_RADIUS: 520, // wide wave + always freezes closest enemy even if further away
    FREEZE_SLOW_MULT: 0.08, // near-complete freeze for unmistakable impact
    FREEZE_DURATION: 3.0,
    HEALTH_AMOUNT: 40,
  },

  // Input / Controls
  MOUSE_DEADZONE: 18,
  MOUSE_FULL_SPEED_DIST: 110,
  TOUCH_JOYSTICK_RADIUS: 68,
  TOUCH_KNOB_MAX_DIST: 44,
  TOUCH_SWING_RADIUS: 52,
  TOUCH_DASH_RADIUS: 34,
  TOUCH_AUTOAIM_EXTRA_RANGE: 190,

  // Dash / Dodge roll
  DASH_COOLDOWN: 3.0,
  DASH_DURATION: 0.19,
  DASH_SPEED: 740,
  DASH_IFRAMES: 0.14,

  // Pan clash / parry
  CLASH_KNOCKBACK: 300,

  // Ingredient snack combo (3 pickups in 2.5s -> +15% speed for 1.5s)
  SNACK_COMBO_WINDOW: 2.5,
  SNACK_COMBO_STEP: 3,
  SNACK_SPEED_MULT: 1.15,
  SNACK_SPEED_DURATION: 1.5,

  // Flaring stove telegraph cycle
  STOVE_FLARE_CYCLE: 38.0,
  STOVE_FLARE_WARN: 2.5,
  STOVE_FLARE_DURATION: 4.5,
  STOVE_FLARE_EXTRA_RADIUS: 42,

  // Damage & low-HP vignette
  LOW_HP_THRESHOLD: 30,

  // Camera & Viewport
  CAMERA_LERP: 0.14,
  CAMERA_ZOOM_MIN: 0.55,
  CAMERA_ZOOM_MIN_PORTRAIT: 0.4, // wider left-right visibility on tall phone screens
  CAMERA_ZOOM_MAX: 1.15,
  BASE_VIEW_WIDTH: 1280,
  BASE_VIEW_HEIGHT: 720,
  MAX_DESKTOP_ASPECT: 2.0,

  // Juice & Effects
  MAX_SPLATS: 40,
  SPLAT_LIFETIME_MS: 10000,
  HITSTOP_HIT_SEC: 0.025,
  HITSTOP_DEFEAT_SEC: 0.045,
  SHAKE_HIT_INTENSITY: 0.0045,
  SHAKE_HIT_MS: 110,
  SHAKE_DEFEAT_INTENSITY: 0.009,
  SHAKE_DEFEAT_MS: 200,
  MINIMAP_SIZE_DESKTOP: 116,
  MINIMAP_SIZE_MOBILE: 90,

  // Bots
  BOT_REACTION_MIN: 0.2,
  BOT_REACTION_MAX: 0.5,
  BOT_AIM_ERROR_RAD: 0.26,
  BOT_FLEE_HP: 35,
  BOT_SWING_RANGE_MARGIN: 24,
  BOT_CHASE_MAX_DIST: 560,
  BOT_RUSH_CHASE_MAX_DIST: 680,
  BOT_POWERUP_SEEK_DIST: 460,
  BOT_FLEE_DIST: 480,
  BOT_DASH_CHANCE: 0.22,
  BOT_WANDER_INTERVAL_MIN: 1.8,
  BOT_WANDER_INTERVAL_MAX: 3.6,
  BOT_SWING_CHANCE: 0.78,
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

  // Visual / animation tuning
  WALK_BOB_FREQ: 13,
  WALK_BOB_AMP: 0.06,
  CHEF_DEPTH: 20,
  PAN_DEPTH: 22,
  SHADOW_ALPHA: 0.2,
  RING_COLOR: 0xffe066,
  SHIELD_RING_COLOR: 0x7ad3f0,
  MAGNET_RING_COLOR: 0xba68c8,
  FREEZE_TINT_COLOR: 0x7ad3f0,
  RUSH_GOLD_COLOR: 0xffd54f,
  HUD_BG_COLOR: '#3a2430',

  // Storage keys (Playgama Bridge storage only — never localStorage)
  STORAGE_KEYS: {
    MUSIC_ENABLED: 'music_enabled',
    SFX_ENABLED: 'sfx_enabled',
    BEST_SCORE: 'best_score',
    TOTAL_WINS: 'total_wins',
    MATCHES_PLAYED: 'matches_played',
    PREFERRED_CUISINE: 'preferred_cuisine',
    PROFILE: 'kw_profile_v1',
  },

  // Audio settings (matching AUDIO.md)
  AUDIO: {
    NEARBY_FULL_DIST: 300,
    NEARBY_MAX_DIST: 900,
    MAX_CONCURRENT_PER_KEY: 3,
    MIN_INTERVAL_MS: 50,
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
      magnet: 'magnet', // magnet plays `magnet` only, never `powerup`
      giant_pan: 'giant_pan',
      fire: 'fire',
      freeze: 'freeze',
      shield: 'shield',
      health: 'heal',
    },
  },
};
