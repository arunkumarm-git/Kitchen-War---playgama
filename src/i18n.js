// Centralized localization powered by bridge.platform.language (Playgama 3.4.1–3.4.3).
// English is the default and fallback language; every UI string flows through t().
const STRINGS = {
  en: {
    play: 'PLAY',
    finding_chefs: 'Finding chefs...',
    play_now: 'Play Now',
    play_with_friends: 'FRIENDS',
    invite: 'INVITE',
    copied: 'COPIED!',
    copy_code: 'COPY CODE',
    join_code: 'JOIN CODE',
    create_room: 'CREATE ROOM',
    room_label: 'ROOM',
    live_badge: '{live} LIVE • {bots} BOT',
    offline_mode: 'Offline Match (Bots)',
    online_lost: 'Connection lost — continuing with bots',
    chef_style: 'CHEF STYLE',
    gifts: 'GIFTS',
    quests: 'QUESTS',
    style: 'STYLE',
    ranks: 'RANKS',
    menu: 'MENU',
    play_again: 'Play Again',
    hint_desktop: 'Mouse/WASD: move  •  Click/Space: swing  •  Shift/Right-Click: dash',
    hint_touch: 'Left thumb moves  •  Right buttons: SWING & DASH',
    watch_ad_double_chest: 'WATCH AD: 2x CHEST REWARD',
    chest_doubled: 'DOUBLED! +{coins}C  •  +{xp} XP!',
    watch_ad_shield: 'WATCH AD: START WITH SHIELD',
    shield_ready: 'SHIELD READY!',
    tap_open_chest: 'TAP TO OPEN FREE BONUS CHEST',
    you_won: 'YOU WON!',
    wins: '{name} WINS!',
    respawning: 'Respawning in {s}...',
    final_rush: 'FINAL RUSH! x2 GOLD',
    stoves_heating: 'STOVES HEATING UP!',
    stove_flare: 'STOVE FLARE!',
    go: 'GO!',
    best_wins_ko: 'Best: {best}   •   Wins: {wins}   •   KO: {ko}',
    coins: '{n} COINS',
    leading: 'Leading the kitchen!',
    rival_gap: 'Rival #{rank}: {name} (+{gap})',
    ranks_offline_note: 'Global Playgama leaderboard turns on automatically when live token is configured.',
  },
};

let activeLang = 'en';

export function setLanguage(langCode) {
  const code = String(langCode || 'en').slice(0, 2).toLowerCase();
  activeLang = STRINGS[code] ? code : 'en';
  return activeLang;
}

export function getLanguage() {
  return activeLang;
}

export function t(key, vars = null) {
  const dict = STRINGS[activeLang] || STRINGS.en;
  let str = dict[key] ?? STRINGS.en[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      str = str.replaceAll(`{${k}}`, String(v));
    }
  }
  return str;
}
