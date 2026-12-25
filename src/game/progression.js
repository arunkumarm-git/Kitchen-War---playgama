import { COSMETICS, getAllCosmeticsFlat } from './cosmetics.js';

export const CHEF_TITLES = [
  { minLevel: 1, title: 'Commis' },
  { minLevel: 3, title: 'Prep Cook' },
  { minLevel: 5, title: 'Line Cook' },
  { minLevel: 8, title: 'Station Chef' },
  { minLevel: 12, title: 'Sous Chef' },
  { minLevel: 16, title: 'Head Chef' },
  { minLevel: 21, title: 'Executive Chef' },
  { minLevel: 27, title: 'Master Chef' },
  { minLevel: 35, title: 'Iron Legend' },
];

export const WEEKLY_SPECIALS = [
  {
    id: 'chilli_fiesta',
    name: 'Chilli Fiesta',
    cuisines: ['mexican', 'indian'],
    bonusXpPct: 20,
    accent: 0xef5350,
  },
  {
    id: 'golden_brunch',
    name: 'Golden Brunch',
    cuisines: ['french', 'italian'],
    bonusXpPct: 20,
    accent: 0xffb02e,
  },
  {
    id: 'sushi_showdown',
    name: 'Wok & Roll',
    cuisines: ['japanese', 'chinese'],
    bonusXpPct: 20,
    accent: 0x29b6f6,
  },
];

export const DAILY_REWARD_DEFS = [
  { day: 1, id: '100_coins', label: '100 Coins', coins: 100, xp: 40 },
  { day: 2, id: '150_coins', label: '150 Coins', coins: 150, xp: 60 },
  { day: 3, id: 'streak_shield', label: '+1 Shield', coins: 120, streakShield: 1, xp: 80 },
  { day: 4, id: '250_coins', label: '250 Coins', coins: 250, xp: 100 },
  { day: 5, id: '300_coins', label: '300 Coins', coins: 300, xp: 120 },
  { day: 6, id: '400_coins', label: '400 Coins', coins: 400, xp: 150 },
  { day: 7, id: 'golden_bonus', label: '500 + Skin', coins: 500, xp: 220, cosmeticRoll: true },
];

export const QUEST_DEFS = {
  daily_ko_5: { id: 'daily_ko_5', type: 'daily', label: 'KO 5 Chefs', metric: 'ko', target: 5, coins: 120, xp: 90 },
  daily_ing_35: { id: 'daily_ing_35', type: 'daily', label: 'Collect 35 Ingredients', metric: 'ingredient', target: 35, coins: 100, xp: 75 },
  daily_pu_3: { id: 'daily_pu_3', type: 'daily', label: 'Grab 3 Power-ups', metric: 'powerup', target: 3, coins: 90, xp: 70 },
  weekly_win_3: { id: 'weekly_win_3', type: 'weekly', label: 'Win 3 Matches', metric: 'win', target: 3, coins: 350, xp: 250 },
  weekly_ko_20: { id: 'weekly_ko_20', type: 'weekly', label: 'KO 20 Chefs', metric: 'ko', target: 20, coins: 300, xp: 220 },
  perm_matches_5: { id: 'perm_matches_5', type: 'permanent', label: 'Play 5 Matches', metric: 'match', target: 5, coins: 250, xp: 180 },
  perm_ko_30: { id: 'perm_ko_30', type: 'permanent', label: 'KO 30 Chefs', metric: 'ko', target: 30, coins: 400, xp: 300 },
  perm_score_180: { id: 'perm_score_180', type: 'permanent', label: 'Score 180 in a Round', metric: 'best_score', target: 180, coins: 500, xp: 350 },
};

export const ACHIEVEMENT_DEFS = [
  { id: 'first_ko', name: 'First Splat', desc: 'Score your first KO', coins: 60 },
  { id: 'first_win', name: 'Head of the Line', desc: 'Win a round', coins: 120 },
  { id: 'giant_chef', name: 'Cast-Iron Giant', desc: 'Reach 200% pan scale', coins: 100 },
  { id: 'win_streak_3', name: 'Hot Kitchen', desc: 'Win 3 rounds in a row', coins: 200 },
  { id: 'rush_hero', name: 'Rush Hour', desc: 'Score 60+ in Final Rush', coins: 140 },
  { id: 'master_collect', name: 'Pantry Raid', desc: 'Collect 250 ingredients', coins: 180 },
  { id: 'kitchen_legend', name: 'Kitchen Legend', desc: 'Reach Chef Level 10', coins: 300 },
];

export function xpForLevel(level) {
  const lv = Math.max(1, Math.floor(level));
  return Math.round(100 + (lv - 1) * 45 + Math.pow(lv - 1, 1.35) * 18);
}

export function getLevelInfo(totalXp) {
  let xp = Math.max(0, Math.floor(totalXp || 0));
  let level = 1;
  while (level < 99) {
    const need = xpForLevel(level);
    if (xp < need) {
      return {
        level,
        currentXp: xp,
        nextLevelXp: need,
        progress: need > 0 ? xp / need : 1,
        title: getChefTitle(level),
      };
    }
    xp -= need;
    level += 1;
  }
  return { level: 99, currentXp: xp, nextLevelXp: 1, progress: 1, title: getChefTitle(99) };
}

export function getChefTitle(level) {
  let out = CHEF_TITLES[0].title;
  for (const row of CHEF_TITLES) {
    if (level >= row.minLevel) out = row.title;
  }
  return out;
}

export function getUtcDayKey(utcMs = Date.now()) {
  const d = new Date(utcMs);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function getUtcWeekKey(utcMs = Date.now()) {
  const d = new Date(utcMs);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() - day + 1); // Monday start
  return `${d.getUTCFullYear()}-W${String(Math.ceil((((d - new Date(Date.UTC(d.getUTCFullYear(), 0, 1))) / 86400000) + 1) / 7)).padStart(2, '0')}`;
}

export function getWeeklyTimeLeftText(utcMs = Date.now()) {
  const d = new Date(utcMs);
  const day = d.getUTCDay() || 7;
  const nextMon = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + (8 - day), 0, 0, 0);
  const diffSec = Math.max(0, Math.floor((nextMon - utcMs) / 1000));
  const days = Math.floor(diffSec / 86400);
  const hrs = Math.floor((diffSec % 86400) / 3600);
  return `${days}d ${hrs}h`;
}

export function getCurrentWeeklySpecial(utcMs = Date.now()) {
  const weekNum = Math.floor(utcMs / (7 * 86400 * 1000));
  const spec = WEEKLY_SPECIALS[Math.abs(weekNum) % WEEKLY_SPECIALS.length];
  return { ...spec, resetsIn: getWeeklyTimeLeftText(utcMs) };
}

export function getCuisineMastery(profile, cuisine) {
  const wins = profile.cuisineWins?.[cuisine] || 0;
  if (wins >= 15) return { tier: 'gold', label: 'GOLD', wins, next: null };
  if (wins >= 5) return { tier: 'silver', label: 'SILVER', wins, next: 15 };
  if (wins >= 1) return { tier: 'bronze', label: 'BRONZE', wins, next: 5 };
  return { tier: 'none', label: 'NEW', wins, next: 1 };
}

/**
 * Flow-State bot difficulty scaling: gentle for newcomers, spicier for high-win veterans.
 * 0.78 -> slower bots & wider aim error; 1.12 -> snappier bots.
 */
export function getBotSkillFactor(profile) {
  if (!profile || profile.matchesPlayed < 2) return 0.8;
  const winRate = profile.totalWins / Math.max(1, profile.matchesPlayed);
  const raw = 0.84 + winRate * 0.34 + Math.min(profile.winStreak, 5) * 0.025;
  return Math.max(0.78, Math.min(1.16, raw));
}

export function createDefaultProfile() {
  return {
    version: 1,
    totalXp: 0,
    level: 1,
    coins: 0,
    bestScore: 0,
    totalWins: 0,
    totalKills: 0,
    totalIngredients: 0,
    matchesPlayed: 0,
    winStreak: 0,
    streakShields: 0,
    welcomeClaimed: false,
    welcomeBoostMatchesLeft: 0,
    dailyStreakDay: 0, // 0..7
    lastDailyClaimDayKey: '',
    owned: {
      pan: ['iron'],
      ring: ['sunbeam'],
      splat: ['classic'],
    },
    equipped: {
      pan: 'iron',
      ring: 'sunbeam',
      splat: 'classic',
    },
    cuisineWins: {},
    unlockedAchievements: [],
    questProgress: {},
    questClaimed: {},
    questDayKey: '',
    questWeekKey: '',
    recentMatches: [], // last 8 local matches for offline Rankings history
  };
}

export function normalizeProfile(raw, fallbackStats = null) {
  const base = createDefaultProfile();
  const parsed =
    raw && typeof raw === 'string'
      ? (() => {
          try {
            return JSON.parse(raw);
          } catch {
            return null;
          }
        })()
      : raw && typeof raw === 'object'
      ? raw
      : null;

  if (parsed) {
    Object.assign(base, parsed);
    base.owned = {
      pan: Array.isArray(parsed.owned?.pan) ? [...new Set(['iron', ...parsed.owned.pan])] : ['iron'],
      ring: Array.isArray(parsed.owned?.ring) ? [...new Set(['sunbeam', ...parsed.owned.ring])] : ['sunbeam'],
      splat: Array.isArray(parsed.owned?.splat) ? [...new Set(['classic', ...parsed.owned.splat])] : ['classic'],
    };
    base.equipped = {
      pan: parsed.equipped?.pan || 'iron',
      ring: parsed.equipped?.ring || 'sunbeam',
      splat: parsed.equipped?.splat || 'classic',
    };
    base.cuisineWins = parsed.cuisineWins && typeof parsed.cuisineWins === 'object' ? { ...parsed.cuisineWins } : {};
    base.unlockedAchievements = Array.isArray(parsed.unlockedAchievements) ? [...parsed.unlockedAchievements] : [];
    base.questProgress = parsed.questProgress && typeof parsed.questProgress === 'object' ? { ...parsed.questProgress } : {};
    base.questClaimed = parsed.questClaimed && typeof parsed.questClaimed === 'object' ? { ...parsed.questClaimed } : {};
    base.recentMatches = Array.isArray(parsed.recentMatches) ? parsed.recentMatches.slice(0, 8) : [];
  } else if (fallbackStats) {
    // Seamless upgrade from Milestone 2 flat keys
    base.bestScore = Math.max(0, Number(fallbackStats.bestScore) || 0);
    base.totalWins = Math.max(0, Number(fallbackStats.totalWins) || 0);
    base.matchesPlayed = Math.max(0, Number(fallbackStats.matchesPlayed) || 0);
  }

  base.level = getLevelInfo(base.totalXp).level;
  return base;
}

export function syncQuestPeriods(profile, utcMs = Date.now()) {
  const dayKey = getUtcDayKey(utcMs);
  const weekKey = getUtcWeekKey(utcMs);
  if (profile.questDayKey !== dayKey) {
    profile.questDayKey = dayKey;
    for (const q of Object.values(QUEST_DEFS)) {
      if (q.type === 'daily') {
        delete profile.questProgress[q.id];
        delete profile.questClaimed[q.id];
      }
    }
  }
  if (profile.questWeekKey !== weekKey) {
    profile.questWeekKey = weekKey;
    for (const q of Object.values(QUEST_DEFS)) {
      if (q.type === 'weekly') {
        delete profile.questProgress[q.id];
        delete profile.questClaimed[q.id];
      }
    }
  }
}

export function getQuestList(profile, utcMs = Date.now()) {
  syncQuestPeriods(profile, utcMs);
  return Object.values(QUEST_DEFS).map((q) => {
    const progress = Math.min(q.target, Number(profile.questProgress[q.id]) || 0);
    const completed = progress >= q.target;
    const claimed = !!profile.questClaimed[q.id];
    const ratio = q.target > 0 ? progress / q.target : 0;
    return { ...q, progress, completed, claimed, ratio };
  });
}

/**
 * Zeigarnik spotlight: returns a completed-unclaimed quest first,
 * otherwise the single unfinished quest closest to 100%!
 */
export function getClosestQuest(profile, utcMs = Date.now()) {
  const list = getQuestList(profile, utcMs);
  const claimable = list.find((q) => q.completed && !q.claimed);
  if (claimable) return claimable;
  const open = list.filter((q) => !q.completed);
  if (open.length === 0) return null;
  open.sort((a, b) => b.ratio - a.ratio || a.target - a.progress - (b.target - b.progress));
  return open[0];
}

export function applyMatchRewardsToProfile(profile, matchResult, rng = Math.random, utcMs = Date.now()) {
  syncQuestPeriods(profile, utcMs);
  const prevInfo = getLevelInfo(profile.totalXp);
  const score = Math.max(0, Math.floor(matchResult.score || 0));
  const kills = Math.max(0, Math.floor(matchResult.kills || 0));
  const rank = Math.max(1, Math.floor(matchResult.rank || 8));
  const ingredients = Math.max(0, Math.floor(matchResult.ingredients || 0));
  const powerups = Math.max(0, Math.floor(matchResult.powerups || 0));
  const rushScore = Math.max(0, Math.floor(matchResult.rushScore || 0));
  const maxPanScale = Number(matchResult.maxPanScale || 1);
  const luckyCount = Math.max(0, Math.floor(matchResult.luckyCount || 0));
  const cuisine = matchResult.cuisine || null;
  const won = rank === 1;

  // XP & Coin breakdown
  const scoreXp = Math.round(score * 1.15);
  const koXp = kills * 22;
  const placeXp = won ? 120 : rank <= 3 ? 65 : 30;
  const luckyXp = luckyCount * 15;
  let totalXpEarned = scoreXp + koXp + placeXp + luckyXp;

  const special = getCurrentWeeklySpecial(utcMs);
  const specialActive = !!(cuisine && special.cuisines.includes(cuisine));
  let specialBonusXp = 0;
  if (specialActive) {
    specialBonusXp = Math.round(totalXpEarned * (special.bonusXpPct / 100));
    totalXpEarned += specialBonusXp;
  }

  let welcomeBonusXp = 0;
  if (profile.welcomeBoostMatchesLeft > 0) {
    welcomeBonusXp = totalXpEarned;
    totalXpEarned *= 2;
    profile.welcomeBoostMatchesLeft -= 1;
  }

  const coinsEarned = Math.round(25 + score * 0.4 + kills * 12 + (won ? 60 : rank <= 3 ? 30 : 10) + luckyCount * 10);

  // Update career totals
  const isNewBest = score > profile.bestScore;
  profile.bestScore = Math.max(profile.bestScore, score);
  profile.matchesPlayed += 1;
  profile.totalKills += kills;
  profile.totalIngredients += ingredients;
  profile.totalXp += totalXpEarned;
  profile.coins += coinsEarned;

  if (won) {
    profile.totalWins += 1;
    profile.winStreak += 1;
    if (cuisine) {
      profile.cuisineWins[cuisine] = (profile.cuisineWins[cuisine] || 0) + 1;
    }
  } else {
    profile.winStreak = 0;
  }

  const nextInfo = getLevelInfo(profile.totalXp);
  profile.level = nextInfo.level;
  const leveledUp = nextInfo.level > prevInfo.level;

  // Update quest progress
  for (const q of Object.values(QUEST_DEFS)) {
    if (profile.questClaimed[q.id]) continue;
    const prev = Number(profile.questProgress[q.id]) || 0;
    let next = prev;
    if (q.metric === 'ko') next = prev + kills;
    else if (q.metric === 'ingredient') next = prev + ingredients;
    else if (q.metric === 'powerup') next = prev + powerups;
    else if (q.metric === 'win') next = prev + (won ? 1 : 0);
    else if (q.metric === 'match') next = prev + 1;
    else if (q.metric === 'best_score') next = Math.max(prev, score);
    profile.questProgress[q.id] = Math.min(q.target, next);
  }

  // Unlock achievements
  const newAchievements = [];
  const tryAch = (id, cond) => {
    if (cond && !profile.unlockedAchievements.includes(id)) {
      profile.unlockedAchievements.push(id);
      const def = ACHIEVEMENT_DEFS.find((a) => a.id === id);
      if (def) {
        profile.coins += def.coins;
        newAchievements.push(def);
      }
    }
  };
  tryAch('first_ko', profile.totalKills >= 1);
  tryAch('first_win', profile.totalWins >= 1);
  tryAch('giant_chef', maxPanScale >= 2.0);
  tryAch('win_streak_3', profile.winStreak >= 3);
  tryAch('rush_hero', rushScore >= 60);
  tryAch('master_collect', profile.totalIngredients >= 250);
  tryAch('kitchen_legend', profile.level >= 10);

  // Free post-match Bonus Chest roll (variable-ratio, non-gambling, ZERO real money!)
  const chestCoins = 30 + Math.floor(rng() * 75);
  const chestXp = 25 + Math.floor(rng() * 45);
  let chestCosmetic = null;
  const unowned = getAllCosmeticsFlat().filter(
    (item) => item.cost > 0 && !profile.owned[item.slot]?.includes(item.id)
  );
  if (unowned.length > 0 && rng() < 0.22) {
    const pick = unowned[Math.floor(rng() * unowned.length)];
    profile.owned[pick.slot].push(pick.id);
    chestCosmetic = pick;
  }
  profile.coins += chestCoins;
  profile.totalXp += chestXp;
  profile.level = getLevelInfo(profile.totalXp).level;

  // Store recent match history for offline Rankings tab
  profile.recentMatches.unshift({
    score,
    kills,
    rank,
    cuisine: cuisine || 'auto',
    at: utcMs,
  });
  profile.recentMatches = profile.recentMatches.slice(0, 8);

  return {
    isNewBest,
    prevLevelInfo: prevInfo,
    newLevelInfo: getLevelInfo(profile.totalXp),
    leveledUp,
    xpBreakdown: { scoreXp, koXp, placeXp, luckyXp, specialBonusXp, welcomeBonusXp, totalXpEarned },
    coinsEarned,
    newAchievements,
    chest: { coins: chestCoins, xp: chestXp, cosmetic: chestCosmetic },
    closestQuest: getClosestQuest(profile, utcMs),
    specialActive,
    specialName: special.name,
  };
}

export function canClaimDailyReward(profile, utcMs = Date.now()) {
  const today = getUtcDayKey(utcMs);
  return profile.lastDailyClaimDayKey !== today;
}

export function claimLocalDailyReward(profile, utcMs = Date.now()) {
  const today = getUtcDayKey(utcMs);
  if (profile.lastDailyClaimDayKey === today) return null;

  const prev = profile.lastDailyClaimDayKey;
  let nextDay = 1;
  if (prev) {
    const prevDate = new Date(`${prev}T00:00:00Z`).getTime();
    const todayDate = new Date(`${today}T00:00:00Z`).getTime();
    const diffDays = Math.round((todayDate - prevDate) / 86400000);
    if (diffDays === 1) {
      nextDay = profile.dailyStreakDay >= 7 ? 1 : profile.dailyStreakDay + 1;
    } else if (diffDays === 2 && profile.streakShields > 0) {
      // Gentle Streak Shield saves a single missed day!
      profile.streakShields -= 1;
      nextDay = profile.dailyStreakDay >= 7 ? 1 : profile.dailyStreakDay + 1;
    } else {
      nextDay = 1;
    }
  }

  profile.dailyStreakDay = nextDay;
  profile.lastDailyClaimDayKey = today;

  const def = DAILY_REWARD_DEFS[(nextDay - 1) % DAILY_REWARD_DEFS.length];
  profile.coins += def.coins || 0;
  profile.totalXp += def.xp || 0;
  if (def.streakShield) profile.streakShields += def.streakShield;
  let bonusCosmetic = null;
  if (def.cosmeticRoll) {
    const unowned = getAllCosmeticsFlat().filter(
      (item) => item.cost > 0 && !profile.owned[item.slot]?.includes(item.id)
    );
    if (unowned.length > 0) {
      bonusCosmetic = unowned[0];
      profile.owned[bonusCosmetic.slot].push(bonusCosmetic.id);
    }
  }
  profile.level = getLevelInfo(profile.totalXp).level;
  return { ...def, day: nextDay, bonusCosmetic };
}

export function claimWelcomeGift(profile) {
  if (profile.welcomeClaimed) return false;
  profile.welcomeClaimed = true;
  profile.coins += 150;
  profile.welcomeBoostMatchesLeft = 3; // 2x XP for first 3 matches!
  return true;
}

export function unlockOrEquipCosmetic(profile, slot, id) {
  const list = COSMETICS[slot];
  if (!list) return { ok: false, reason: 'invalid' };
  const item = list.find((c) => c.id === id);
  if (!item) return { ok: false, reason: 'missing' };

  if (profile.owned[slot].includes(id)) {
    profile.equipped[slot] = id;
    return { ok: true, action: 'equipped', item };
  }

  const meetsMilestone =
    (item.unlockLevel && profile.level >= item.unlockLevel) ||
    (item.unlockWins && profile.totalWins >= item.unlockWins) ||
    (item.unlockKills && profile.totalKills >= item.unlockKills);

  if (meetsMilestone) {
    profile.owned[slot].push(id);
    profile.equipped[slot] = id;
    return { ok: true, action: 'unlocked_milestone', item };
  }

  if (profile.coins >= item.cost) {
    profile.coins -= item.cost;
    profile.owned[slot].push(id);
    profile.equipped[slot] = id;
    return { ok: true, action: 'purchased', item };
  }

  return { ok: false, reason: 'insufficient_coins', need: item.cost - profile.coins };
}

export function claimQuestReward(profile, questId, utcMs = Date.now()) {
  syncQuestPeriods(profile, utcMs);
  const q = QUEST_DEFS[questId];
  if (!q) return null;
  if (profile.questClaimed[questId]) return null;
  const prog = Number(profile.questProgress[questId]) || 0;
  if (prog < q.target) return null;

  profile.questClaimed[questId] = true;
  profile.coins += q.coins;
  profile.totalXp += q.xp;
  profile.level = getLevelInfo(profile.totalXp).level;
  return q;
}
