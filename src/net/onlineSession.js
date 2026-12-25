import { CONFIG } from '../config.js';
import { createSimulation } from '../game/simulation.js';
import { createBotController } from '../bots/botAI.js';
import { getChefSpeed } from '../game/collision.js';
import {
  getBridgeEventNames,
  getMultiplayer,
  getMultiplayerTargetHost,
  isMultiplayerSupported,
} from './bridge.js';
import { sanitizeDisplayName } from './profanity.js';
import {
  decodeClientInput,
  decodeSnapshot,
  encodeClientInput,
  encodeSnapshot,
  estimateBytes,
} from './snapshot.js';

const INPUT_SEND_INTERVAL = 1 / 15; // ~15 Hz client -> host
const SNAP_SEND_INTERVAL = 1 / 12; // ~12 Hz host -> clients
const ITEMS_EVERY_N_SNAPS = 3; // full items ~4 Hz keeps bandwidth far below 64 KB/s
const SYNC_STATE_INTERVAL = 0.5; // 2 Hz authoritative host backup on Bridge server
const QUICK_MATCH_TIMEOUT_MS = 4000; // never trap players in an empty lobby

/**
 * Unified online Playgama Bridge multiplayer session:
 * - Always 8 chefs (bots fill every empty seat)
 * - Joining humans replace a bot seat; leaving humans convert cleanly back to a bot
 * - Host runs pure simulation.js + botAI.js and sends compact snapshots (~12 Hz) + syncState (2 Hz)
 * - Clients send compact input (~15 Hz), predict local movement, and interpolate remotes
 * - On MULTIPLAYER_HOST_CHANGED, promoted host seamlessly continues from latest snapshot
 * - On error / connection_lost / timeout, gracefully falls back to offline bots keeping progress
 */
export async function joinMatchOnline({
  mode = 'quick', // 'quick' | 'create' | 'join'
  roomCode = '',
  localName = 'You',
  preferredCuisine = null,
  botSkillFactor = 1.0,
  onStatusChange = null,
} = {}) {
  const mp = getMultiplayer();
  if (!mp || !isMultiplayerSupported()) {
    throw new Error('MULTIPLAYER_NOT_SUPPORTED');
  }

  const safeName = sanitizeDisplayName(localName, 'local');
  const syncOpt = { updatesPerSecond: 2 };
  const playerProps = { name: safeName, cuisine: preferredCuisine || '' };

  let timedOut = false;
  const joinPromise = (async () => {
    if (mode === 'create') {
      return mp.createRoom({
        maxPlayers: CONFIG.MAX_CHEFS,
        isVisible: false,
        isOpen: true,
        properties: { mode: 'friends', v: 1 },
        playerProperties: playerProps,
        syncState: syncOpt,
      });
    }
    if (mode === 'join' && roomCode) {
      return mp.joinRoom(String(roomCode).trim().toUpperCase(), {
        playerProperties: playerProps,
        syncState: syncOpt,
      });
    }
    return mp.joinOrCreateRoom({
      maxPlayers: CONFIG.MAX_CHEFS,
      filter: { v: 1 },
      properties: { mode: 'arena' },
      playerProperties: playerProps,
      syncState: syncOpt,
    });
  })();

  const timeoutPromise = new Promise((_, reject) => {
    const id = setTimeout(() => {
      timedOut = true;
      reject(new Error('MULTIPLAYER_TIMEOUT'));
    }, QUICK_MATCH_TIMEOUT_MS);
    joinPromise.finally(() => clearTimeout(id));
  });

  if (onStatusChange) onStatusChange('connecting');
  const joinedRoomId = await Promise.race([joinPromise, timeoutPromise]);
  if (timedOut) {
    try { mp.leaveRoom(); } catch {}
    throw new Error('MULTIPLAYER_TIMEOUT');
  }

  return createOnlineSessionController({
    mp,
    roomId: joinedRoomId || mp.roomId,
    localName: safeName,
    preferredCuisine,
    botSkillFactor,
    onStatusChange,
  });
}

function createOnlineSessionController({
  mp,
  roomId,
  localName,
  preferredCuisine,
  botSkillFactor,
  onStatusChange,
}) {
  const EV = getBridgeEventNames();
  const localId = mp.playerId || 'player_local';
  const targetHost = getMultiplayerTargetHost();

  let role = mp.isHost ? 'host' : 'client';
  let activeRoom = true;
  let fallbackToOffline = false;
  let accumulator = 0;
  let inputSeq = 0;
  let inputSendTimer = 0;
  let snapSendTimer = 0;
  let syncStateTimer = 0;
  let snapCount = 0;
  let latestDecodedSnap = null;
  let remoteEventsQueue = [];
  let txBytesWindow = 0;
  let rxBytesWindow = 0;
  let bwTimer = 0;
  let txBps = 0;
  let rxBps = 0;

  const remoteInputs = new Map();
  const interpTargets = new Map();

  // Build local authoritative simulation (always ready for host role OR fallback/migration!)
  const seed = Date.now();
  const initialRoster = [];
  const connected = Array.isArray(mp.players) ? mp.players : [];
  const usedHumans = new Set();

  for (const p of connected) {
    if (initialRoster.length >= CONFIG.MAX_CHEFS) break;
    usedHumans.add(p.id);
    initialRoster.push({
      id: p.id,
      name: sanitizeDisplayName(p.id === localId ? localName : p.name, p.id),
      isBot: false,
      cuisine: p.id === localId ? preferredCuisine : p.properties?.cuisine || null,
    });
  }
  if (!usedHumans.has(localId) && initialRoster.length < CONFIG.MAX_CHEFS) {
    initialRoster.push({
      id: localId,
      name: localName,
      isBot: false,
      cuisine: preferredCuisine,
    });
  }
  let botIdx = 1;
  while (initialRoster.length < CONFIG.MAX_CHEFS) {
    initialRoster.push({
      id: `bot_${botIdx}`,
      name: CONFIG.BOT_NAMES[(botIdx - 1) % CONFIG.BOT_NAMES.length],
      isBot: true,
    });
    botIdx += 1;
  }

  const sim = createSimulation({ seed, players: initialRoster });
  const bots = createBotController((seed ^ 0x9e3779b9) >>> 0, botSkillFactor);

  // If client joined a room that already has syncState, hydrate immediately
  if (mp.syncState && mp.syncState.v === 1) {
    const decoded = decodeSnapshot(mp.syncState);
    if (decoded) {
      latestDecodedSnap = decoded;
      sim.hydrateFromSnapshot(decoded);
    }
  }

  // Keep room open during matches so late-joining humans replace bots!
  if (role === 'host' && typeof mp.setRoomOpen === 'function') {
    try { mp.setRoomOpen(true); } catch {}
  }

  const sendTracked = (type, data, opts) => {
    try {
      txBytesWindow += estimateBytes(data);
      mp.send(type, data, opts);
    } catch {}
  };

  const applyDecodedToViewState = (decoded, isAuthoritativePromote = false) => {
    if (!decoded) return;
    latestDecodedSnap = decoded;
    if (isAuthoritativePromote || role === 'host') {
      sim.hydrateFromSnapshot(decoded);
      return;
    }

    // Store interpolation targets for remote chefs; gently reconcile local prediction
    sim.state.round = decoded.round;
    sim.state.phase = decoded.phase;
    sim.state.countdownBeat = decoded.countdownBeat;
    sim.state.timeRemaining = decoded.timeRemaining;
    sim.state.rushActive = decoded.rushActive;
    sim.state.stoveFlareState = decoded.stoveFlareState;
    sim.state.stoveFlareTimer = decoded.stoveFlareTimer;
    sim.state.winnerId = decoded.winnerId;
    sim.state.elapsed = decoded.elapsed;

    const existingMap = new Map(sim.state.chefs.map((c) => [c.id, c]));
    sim.state.chefs = decoded.chefs.map((sc) => {
      const cur = existingMap.get(sc.id);
      if (!cur) return { ...sc, hitIds: new Set(), clashIds: new Set() };
      const isMe = sc.id === localId;
      interpTargets.set(sc.id, { x: sc.x, y: sc.y, angle: sc.angle });
      if (isMe) {
        // Gentle reconciliation so local prediction feels instantaneous
        const err = Math.hypot(sc.x - cur.x, sc.y - cur.y);
        if (err > 110 || !sc.alive) {
          cur.x = sc.x;
          cur.y = sc.y;
        } else {
          cur.x += (sc.x - cur.x) * 0.25;
          cur.y += (sc.y - cur.y) * 0.25;
        }
        cur.angle = sc.angle;
      }
      cur.name = sc.name;
      cur.cuisine = sc.cuisine;
      cur.isBot = sc.isBot;
      cur.alive = sc.alive;
      cur.hp = sc.hp;
      cur.score = sc.score;
      cur.kills = sc.kills;
      cur.deaths = sc.deaths;
      cur.panScale = sc.panScale;
      cur.swingActive = sc.swingActive;
      cur.swingTimer = sc.swingTimer;
      cur.swingCooldown = sc.swingCooldown;
      cur.dashCooldown = sc.dashCooldown;
      cur.dashTimer = sc.dashTimer;
      cur.hasShield = sc.hasShield;
      cur.inPot = sc.inPot;
      cur.hitFlash = sc.hitFlash;
      cur.respawnTimer = sc.respawnTimer;
      cur.spawnProtect = sc.spawnProtect;
      cur.speedTimer = sc.speedTimer;
      cur.magnetTimer = sc.magnetTimer;
      cur.giantPanTimer = sc.giantPanTimer;
      cur.fireTimer = sc.fireTimer;
      cur.freezeTimer = sc.freezeTimer;
      cur.snackSpeedTimer = sc.snackSpeedTimer;
      cur.ingredientsCount = sc.ingredientsCount;
      return cur;
    });

    if (Array.isArray(decoded.ingredients)) sim.state.ingredients = decoded.ingredients;
    if (Array.isArray(decoded.powerups)) sim.state.powerups = decoded.powerups;
    if (Array.isArray(decoded.firePatches)) sim.state.firePatches = decoded.firePatches;
  };

  let statusHandler = onStatusChange;
  const emitStatus = (s) => {
    if (statusHandler) statusHandler(s);
  };

  // --- Bridge Multiplayer Event Subscriptions ---
  const onPlayerJoined = (player) => {
    if (!player || role !== 'host' || !activeRoom) return;
    const nm = sanitizeDisplayName(player.name, player.id);
    sim.replaceBotWithHuman(player.id, nm, player.properties?.cuisine || null);
    emitStatus('player_joined');
  };

  const onPlayerLeft = (player) => {
    if (!player || role !== 'host' || !activeRoom) return;
    remoteInputs.delete(player.id);
    const fallbackName = CONFIG.BOT_NAMES[Math.floor(Math.random() * CONFIG.BOT_NAMES.length)];
    sim.replaceHumanWithBot(player.id, fallbackName);
  };

  const onHostChanged = () => {
    if (!activeRoom || fallbackToOffline) return;
    const nowHost = !!mp.isHost;
    if (nowHost && role !== 'host') {
      role = 'host';
      // Seamlessly resume simulation from the latest authoritative snapshot!
      if (latestDecodedSnap) {
        sim.hydrateFromSnapshot(latestDecodedSnap);
      }
      bots.reset();
      // Sync roster against currently connected players
      const liveIds = new Set((mp.players || []).map((p) => p.id));
      for (const c of sim.state.chefs) {
        if (!c.isBot && c.id !== localId && !liveIds.has(c.id)) {
          c.isBot = true;
        }
      }
      emitStatus('host_migrated');
    } else if (!nowHost && role === 'host') {
      role = 'client';
    }
  };

  const onMessage = (msg) => {
    if (!msg || !activeRoom) return;
    rxBytesWindow += estimateBytes(msg.data);
    if (msg.type === 'in' && role === 'host') {
      const parsed = decodeClientInput(msg.data);
      if (parsed && msg.from && msg.from !== localId) {
        remoteInputs.set(msg.from, parsed);
      }
    } else if (msg.type === 'sn' && role === 'client') {
      const decoded = decodeSnapshot(msg.data);
      if (decoded) applyDecodedToViewState(decoded, false);
    } else if (msg.type === 'ev' && role === 'client' && Array.isArray(msg.data)) {
      for (const e of msg.data) remoteEventsQueue.push(e);
    } else if (msg.type === 'rr' && role === 'client') {
      remoteEventsQueue.push({ type: 'round_started' });
    }
  };

  const onSyncState = (world) => {
    if (!world || !activeRoom) return;
    rxBytesWindow += estimateBytes(world);
    const decoded = decodeSnapshot(world);
    if (!decoded) return;
    latestDecodedSnap = decoded;
    if (role === 'client') {
      applyDecodedToViewState(decoded, false);
    }
  };

  const onRoomLeft = (reason) => {
    if (!activeRoom) return;
    activeRoom = false;
    if (reason === 'connection_lost' || reason === 'room_closed') {
      // Seamless fallback to offline bots keeping the player's current match state!
      fallbackToOffline = true;
      role = 'host';
      for (const c of sim.state.chefs) {
        if (c.id !== localId) c.isBot = true;
      }
      emitStatus('offline_fallback');
    }
  };

  if (EV.MULTIPLAYER_PLAYER_JOINED) mp.on(EV.MULTIPLAYER_PLAYER_JOINED, onPlayerJoined);
  if (EV.MULTIPLAYER_PLAYER_LEFT) mp.on(EV.MULTIPLAYER_PLAYER_LEFT, onPlayerLeft);
  if (EV.MULTIPLAYER_HOST_CHANGED) mp.on(EV.MULTIPLAYER_HOST_CHANGED, onHostChanged);
  if (EV.MULTIPLAYER_MESSAGE_RECEIVED) mp.on(EV.MULTIPLAYER_MESSAGE_RECEIVED, onMessage);
  if (EV.MULTIPLAYER_SYNC_STATE_RECEIVED) mp.on(EV.MULTIPLAYER_SYNC_STATE_RECEIVED, onSyncState);
  if (EV.MULTIPLAYER_ROOM_LEFT) mp.on(EV.MULTIPLAYER_ROOM_LEFT, onRoomLeft);

  function step(frameDt, localInput) {
    const safeDt = Math.min(frameDt, CONFIG.MAX_FRAME_DT);

    // Track bandwidth bytes/sec (dev F3 diagnostic)
    bwTimer += safeDt;
    if (bwTimer >= 1.0) {
      txBps = Math.round(txBytesWindow / bwTimer);
      rxBps = Math.round(rxBytesWindow / bwTimer);
      txBytesWindow = 0;
      rxBytesWindow = 0;
      bwTimer = 0;
    }

    if (role === 'host') {
      accumulator += safeDt;
      const events = [];
      const fixedDt = CONFIG.FIXED_DT;
      while (accumulator >= fixedDt) {
        const inputs = bots.computeInputs(sim.state, fixedDt);
        if (localInput) inputs[localId] = localInput;
        for (const [pid, rin] of remoteInputs) {
          inputs[pid] = rin;
        }
        const tickEvs = sim.step(fixedDt, inputs);
        for (const e of tickEvs) events.push(e);
        accumulator -= fixedDt;
      }

      if (activeRoom && !fallbackToOffline) {
        snapSendTimer += safeDt;
        if (snapSendTimer >= SNAP_SEND_INTERVAL) {
          snapSendTimer = 0;
          snapCount += 1;
          const includeItems = snapCount % ITEMS_EVERY_N_SNAPS === 0;
          sendTracked('sn', encodeSnapshot(sim.state, includeItems));
        }

        syncStateTimer += safeDt;
        if (syncStateTimer >= SYNC_STATE_INTERVAL && typeof mp.setSyncState === 'function') {
          syncStateTimer = 0;
          try {
            mp.setSyncState(encodeSnapshot(sim.state, true));
          } catch {}
        }

        if (events.length > 0) {
          sendTracked('ev', events);
        }
      }

      return events;
    }

    // --- CLIENT MODE: send input (~15 Hz), predict local movement, interpolate remotes ---
    if (localInput && activeRoom) {
      inputSendTimer += safeDt;
      if (inputSendTimer >= INPUT_SEND_INTERVAL) {
        inputSendTimer = 0;
        inputSeq += 1;
        sendTracked('in', encodeClientInput(inputSeq, localInput), { to: targetHost });
      }
    }

    const me = sim.getChefById(localId);
    if (me && me.alive && localInput && sim.state.phase === 'playing') {
      const sp = getChefSpeed(me, me.inPot);
      me.x = Math.max(CONFIG.WALL_THICKNESS + CONFIG.CHEF_RADIUS, Math.min(CONFIG.ARENA_WIDTH - CONFIG.WALL_THICKNESS - CONFIG.CHEF_RADIUS, me.x + localInput.mx * sp * safeDt));
      me.y = Math.max(CONFIG.WALL_THICKNESS + CONFIG.CHEF_RADIUS, Math.min(CONFIG.ARENA_HEIGHT - CONFIG.WALL_THICKNESS - CONFIG.CHEF_RADIUS, me.y + localInput.my * sp * safeDt));
      me.angle = localInput.angle;
      me.moving = Math.hypot(localInput.mx, localInput.my) > 0.05;
      if (me.moving) me.walkPhase += safeDt * CONFIG.WALK_BOB_FREQ;
    }

    // Smooth remote interpolation
    const lerp = Math.min(1, safeDt * 12);
    for (const c of sim.state.chefs) {
      if (c.id === localId) continue;
      const tgt = interpTargets.get(c.id);
      if (!tgt) continue;
      const dist = Math.hypot(tgt.x - c.x, tgt.y - c.y);
      if (dist > 180) {
        c.x = tgt.x;
        c.y = tgt.y;
      } else {
        c.x += (tgt.x - c.x) * lerp;
        c.y += (tgt.y - c.y) * lerp;
      }
      c.moving = dist > 2;
      if (c.moving) c.walkPhase += safeDt * CONFIG.WALK_BOB_FREQ;
      c.angle = tgt.angle;
    }

    const evs = remoteEventsQueue;
    remoteEventsQueue = [];
    return evs;
  }

  function startNewRound() {
    if (role !== 'host') return [];
    accumulator = 0;
    bots.reset();
    const evs = sim.startNewRound();
    if (activeRoom && !fallbackToOffline) {
      sendTracked('rr', 1);
      sendTracked('sn', encodeSnapshot(sim.state, true));
    }
    return evs;
  }

  function destroy() {
    activeRoom = false;
    if (typeof mp.off === 'function') {
      try {
        if (EV.MULTIPLAYER_PLAYER_JOINED) mp.off(EV.MULTIPLAYER_PLAYER_JOINED, onPlayerJoined);
        if (EV.MULTIPLAYER_PLAYER_LEFT) mp.off(EV.MULTIPLAYER_PLAYER_LEFT, onPlayerLeft);
        if (EV.MULTIPLAYER_HOST_CHANGED) mp.off(EV.MULTIPLAYER_HOST_CHANGED, onHostChanged);
        if (EV.MULTIPLAYER_MESSAGE_RECEIVED) mp.off(EV.MULTIPLAYER_MESSAGE_RECEIVED, onMessage);
        if (EV.MULTIPLAYER_SYNC_STATE_RECEIVED) mp.off(EV.MULTIPLAYER_SYNC_STATE_RECEIVED, onSyncState);
        if (EV.MULTIPLAYER_ROOM_LEFT) mp.off(EV.MULTIPLAYER_ROOM_LEFT, onRoomLeft);
      } catch {}
    }
    if (!fallbackToOffline && typeof mp.leaveRoom === 'function') {
      try { mp.leaveRoom(); } catch {}
    }
  }

  return {
    get mode() {
      return fallbackToOffline ? 'offline' : 'online';
    },
    get roomId() {
      return roomId;
    },
    get isHost() {
      return role === 'host';
    },
    localId,
    get state() {
      return sim.state;
    },
    getSeatCounts: () => {
      const live = sim.state.chefs.filter((c) => !c.isBot).length;
      const botCount = sim.state.chefs.length - live;
      return { live, bots: botCount };
    },
    getBandwidthStats: () => ({ txBps, rxBps }),
    setStatusHandler: (fn) => {
      statusHandler = fn;
    },
    getLeaderboard: () => sim.getLeaderboard(),
    getChefById: (id) => sim.getChefById(id),
    spawnPowerupAt: (type, x, y) => sim.spawnPowerupAt(type, x, y),
    step,
    startNewRound,
    destroy,
  };
}
