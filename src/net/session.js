import { CONFIG } from '../config.js';
import { createSimulation } from '../game/simulation.js';
import { createBotController } from '../bots/botAI.js';

/**
 * Session abstraction separating GameScene from offline vs multiplayer execution.
 * Supports normal matches, MenuScene live bot demo (allBots: true), and future M3 online rooms.
 */
export function createOfflineSession({
  localId = 'player_local',
  localName = 'You',
  preferredCuisine = null,
  botSkillFactor = 1.0,
  seed = Date.now(),
  skipCountdown = false,
  allBots = false,
} = {}) {
  const players = [];
  if (allBots) {
    for (let i = 0; i < CONFIG.MAX_CHEFS; i++) {
      players.push({
        id: `demo_${i + 1}`,
        name: CONFIG.BOT_NAMES[i % CONFIG.BOT_NAMES.length],
        isBot: true,
      });
    }
  } else {
    players.push({
      id: localId,
      name: localName,
      isBot: false,
      cuisine: preferredCuisine || null,
    });
    for (let i = 0; i < CONFIG.MAX_CHEFS - 1; i++) {
      players.push({
        id: `bot_${i + 1}`,
        name: CONFIG.BOT_NAMES[i % CONFIG.BOT_NAMES.length],
        isBot: true,
      });
    }
  }

  const sim = createSimulation({ seed, players, skipCountdown });
  const bots = createBotController((seed ^ 0x9e3779b9) >>> 0, botSkillFactor);

  let accumulator = 0;

  function step(frameDt, localInput) {
    const safeDt = Math.min(frameDt, CONFIG.MAX_FRAME_DT);
    accumulator += safeDt;

    const events = [];
    const fixedDt = CONFIG.FIXED_DT;

    while (accumulator >= fixedDt) {
      const inputs = bots.computeInputs(sim.state, fixedDt);
      if (!allBots && localInput) {
        inputs[localId] = localInput;
      }
      const tickEvents = sim.step(fixedDt, inputs);
      for (const ev of tickEvents) {
        events.push(ev);
      }
      accumulator -= fixedDt;
    }

    return events;
  }

  function startNewRound() {
    accumulator = 0;
    bots.reset();
    return sim.startNewRound();
  }

  return {
    mode: 'offline',
    roomId: '',
    isHost: true,
    localId: allBots ? null : localId,
    get state() {
      return sim.state;
    },
    getSeatCounts: () => {
      const live = sim.state.chefs.filter((c) => !c.isBot).length;
      return { live, bots: sim.state.chefs.length - live };
    },
    getBandwidthStats: () => ({ txBps: 0, rxBps: 0 }),
    getPlayers: () => players,
    getLeaderboard: () => sim.getLeaderboard(),
    getChefById: (id) => sim.getChefById(id),
    spawnPowerupAt: (type, x, y) => sim.spawnPowerupAt(type, x, y),
    step,
    startNewRound,
    destroy: () => {},
  };
}
