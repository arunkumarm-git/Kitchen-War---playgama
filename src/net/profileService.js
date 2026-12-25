import { CONFIG } from '../config.js';
import {
  ACHIEVEMENT_DEFS,
  applyMatchRewardsToProfile,
  canClaimDailyReward,
  claimLocalDailyReward,
  claimQuestReward,
  claimWelcomeGift,
  getBotSkillFactor,
  getClosestQuest,
  getCurrentWeeklySpecial,
  getLevelInfo,
  getQuestList,
  normalizeProfile,
  unlockOrEquipCosmetic,
} from '../game/progression.js';
import {
  bridgeAddTaskProgress,
  bridgeClaimDailyReward,
  bridgeClaimTaskReward,
  bridgeUnlockAchievement,
  storageSet,
  submitLeaderboardScore,
} from './bridge.js';

/**
 * Coordinates the player's persistent profile in Playgama Bridge Storage ONLY
 * (never localStorage), and mirrors meaningful milestones to Playgama Bridge
 * leaderboards / tasks / dailyRewards / achievements when available.
 */
export function createProfileService({ rawProfile = null, fallbackStats = null, utcNowMs = Date.now() } = {}) {
  const profile = normalizeProfile(rawProfile, fallbackStats);
  let clockOffsetMs = utcNowMs - Date.now();

  function nowUtc() {
    return Date.now() + clockOffsetMs;
  }

  function persist() {
    return storageSet(
      [
        CONFIG.STORAGE_KEYS.PROFILE,
        CONFIG.STORAGE_KEYS.BEST_SCORE,
        CONFIG.STORAGE_KEYS.TOTAL_WINS,
        CONFIG.STORAGE_KEYS.MATCHES_PLAYED,
      ],
      [
        JSON.stringify(profile),
        profile.bestScore,
        profile.totalWins,
        profile.matchesPlayed,
      ]
    );
  }

  function recordMatch(matchResult) {
    const summary = applyMatchRewardsToProfile(profile, matchResult, Math.random, nowUtc());
    persist();

    // Best-effort sync to Playgama Bridge modules (human scores only — never bots!)
    submitLeaderboardScore('best_round_score', matchResult.score);
    submitLeaderboardScore('total_xp', summary.xpBreakdown.totalXpEarned + summary.chest.xp);

    if (matchResult.kills > 0) bridgeAddTaskProgress('ko', matchResult.kills);
    if (matchResult.ingredients > 0) bridgeAddTaskProgress('ingredient', matchResult.ingredients);
    if (matchResult.powerups > 0) bridgeAddTaskProgress('powerup', matchResult.powerups);
    if (matchResult.rank === 1) bridgeAddTaskProgress('win', 1);
    bridgeAddTaskProgress('match', 1);
    if (matchResult.score > 0) bridgeAddTaskProgress('best_score', matchResult.score);

    for (const ach of summary.newAchievements) {
      bridgeUnlockAchievement(ach.id);
    }

    return summary;
  }

  function claimDaily() {
    const result = claimLocalDailyReward(profile, nowUtc());
    if (!result) return null;
    bridgeClaimDailyReward();
    persist();
    return result;
  }

  function claimWelcome() {
    const ok = claimWelcomeGift(profile);
    if (!ok) return false;
    persist();
    return true;
  }

  function claimQuest(questId) {
    const q = claimQuestReward(profile, questId, nowUtc());
    if (!q) return null;
    bridgeClaimTaskReward(questId);
    persist();
    return q;
  }

  function selectCosmetic(slot, id) {
    const res = unlockOrEquipCosmetic(profile, slot, id);
    if (res.ok) persist();
    return res;
  }

  function unlockLiveAchievement(id) {
    if (profile.unlockedAchievements.includes(id)) return null;
    const def = ACHIEVEMENT_DEFS.find((a) => a.id === id);
    if (!def) return null;
    profile.unlockedAchievements.push(id);
    profile.coins += def.coins;
    bridgeUnlockAchievement(id);
    persist();
    return def;
  }

  function addRewardedBonus(coins = 0, xp = 0) {
    const safeCoins = Math.max(0, Math.floor(coins));
    const safeXp = Math.max(0, Math.floor(xp));
    profile.coins += safeCoins;
    profile.totalXp += safeXp;
    if (safeXp > 0) submitLeaderboardScore('total_xp', safeXp);
    persist();
    return { coins: safeCoins, xp: safeXp };
  }

  return {
    get profile() {
      return profile;
    },
    nowUtc,
    getLevelInfo: () => getLevelInfo(profile.totalXp),
    getBotSkillFactor: () => getBotSkillFactor(profile),
    getWeeklySpecial: () => getCurrentWeeklySpecial(nowUtc()),
    getQuests: () => getQuestList(profile, nowUtc()),
    getClosestQuest: () => getClosestQuest(profile, nowUtc()),
    canClaimDaily: () => canClaimDailyReward(profile, nowUtc()),
    hasClaimableBadge: () => {
      if (!profile.welcomeClaimed) return true;
      if (canClaimDailyReward(profile, nowUtc())) return true;
      return getQuestList(profile, nowUtc()).some((q) => q.completed && !q.claimed);
    },
    recordMatch,
    claimDaily,
    claimWelcome,
    claimQuest,
    selectCosmetic,
    unlockLiveAchievement,
    addRewardedBonus,
    persist,
  };
}
