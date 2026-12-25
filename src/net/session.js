import { CONFIG } from '../config.js';
import { createSimulation } from '../game/simulation.js';
import { createBotController } from '../bots/botAI.js';

/**
 * Session abstraction separating GameScene from offline vs multiplayer execution.
 * Milestone 1 runs offline with 1 local player + 7 bots.
 * Milestone 3 extends this same interface with Playgama Bridge rooms, host/client snapshots & handover.
 */
export function createOfflineSession({ localId = 'player_local', localName = 'You', seed = Date.now() } = {}) {
  const players = [{ id: localId, name: localName, isBot: false }];
  for (let i = 0; i < CONFIG.MAX_CHEFS - 1; i++) {
    players.push({
      id: `bot_${i + 1}`,
      name: CONFIG.BOT_NAMES[i % CONFIG.BOT_NAMES.length],
      isBot: true,
    });
  }

  const sim = createSimulation({ seed, players });
  const bots = createBotController((seed ^ 0x9e3779b9) >>> 0);

  let accumulator = 0;

  function step(frameDt, localInput) {
    const safeDt = Math.min(frameDt, CONFIG.MAX_FRAME_DT);
    accumulator += safeDt;

    const events = [];
    const fixedDt = CONFIG.FIXED_DT;

    while (accumulator >= fixedDt) {
      const inputs = bots.computeInputs(sim.state, fixedDt);
      if (localInput) {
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
    localId,
    get state() {
      return sim.state;
    },
    getPlayers: () => players,
    getLeaderboard: () => sim.getLeaderboard(),
    getChefById: (id) => sim.getChefById(id),
    step,
    startNewRound,
  };
}
