import { CONFIG } from '../config.js';
import { MATCH_PHASE, SIM_EVENT } from '../game/constants.js';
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
const SYNC_STATE_MAX_BYTES = 60000; // stay safely under Bridge's 64 KB syncState hard cap
const QUICK_MATCH_TIMEOUT_MS = CONFIG.QUICK_MATCH_TIMEOUT_MS; // never trap players in an empty lobby

const ERROR_CODE_TO_I18N = {
  MULTIPLAYER_NOT_SUPPORTED: 'mp_not_supported',
  MULTIPLAYER_ALREADY_IN_ROOM: 'mp_already_in_room',
  MULTIPLAYER_ROOM_NOT_FOUND: 'room_not_found',
  MULTIPLAYER_ROOM_FULL: 'room_full',
  MULTIPLAYER_ROOM_CLOSED: 'room_closed',
  MULTIPLAYER_INVALID_REQUEST: 'mp_invalid_request',
  MULTIPLAYER_CONNECTION_FAILED: 'mp_connection_failed',
  MULTIPLAYER_TIMEOUT: 'mp_timeout',
};

export function formatMultiplayerError(err) {
  const rawCode = err?.code || err?.message || 'MULTIPLAYER_CONNECTION_FAILED';
  const code = ERROR_CODE_TO_I18N[rawCode] ? rawCode : 'MULTIPLAYER_CONNECTION_FAILED';
  return { code, messageKey: ERROR_CODE_TO_I18N[code] };
}

/**
 * Unified online Playgama Bridge multiplayer session:
 * - Always 8 chefs (bots fill every empty seat)
 * - Starting world + event subscriptions happen BEFORE room entry per Bridge docs
 * - Joining humans replace a bot seat; leaving humans convert cleanly back to a bot
 * - Host runs pure simulation.js + botAI.js and sends compact snapshots (~12 Hz) + syncState (2 Hz)
 * - Clients send compact input (~15 Hz), predict local movement, and interpolate remotes
 * - On MULTIPLAYER_HOST_CHANGED, promoted host seamlessly continues from merged latest snapshot
 * - On connection_lost / room_closed, gracefully falls back to offline bots keeping progress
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
    const err = new Error('MULTIPLAYER_NOT_SUPPORTED');
    err.code = 'MULTIPLAYER_NOT_SUPPORTED';
    throw err;
  }

  const EV = getBridgeEventNames();
  const targetHost = getMultiplayerTargetHost();
  const safeName = sanitizeDisplayName(localName, 'local');
  const syncOpt = { updatesPerSecond: 2 };
  const playerProps = { name: safeName, cuisine: preferredCuisine || '' };

  let localId = mp.playerId || 'player_local';
  let roomId = '';
  let role = 'client';
  let entryCompleted = false;
  let activeRoom = false;
  let fallbackToOffline = false;
  let wasReconnecting = false;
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
  let statusHandler = onStatusChange;

  const clientStats = {
    totalIngredientsPicked: 0,
    powerupsPicked: 0,
    rushScore: 0,
    maxPanScale: CONFIG.PAN_MIN_SCALE,
    luckyPicked: 0,
  };
  const resetClientStats = () => {
    clientStats.totalIngredientsPicked = 0;
    clientStats.powerupsPicked = 0;
    clientStats.rushScore = 0;
    clientStats.maxPanScale = CONFIG.PAN_MIN_SCALE;
    clientStats.luckyPicked = 0;
  };

  const remoteInputs = new Map();
  const interpTargets = new Map();

  // Build initial simulation BEFORE room entry so syncState has a valid starting world.
  const seed = Date.now();
  const buildInitialRoster = (selfId, connectedList = []) => {
    const roster = [];
    const seen = new Set();
    for (const p of connectedList) {
      if (!p || roster.length >= CONFIG.MAX_CHEFS || seen.has(p.id)) continue;
      seen.add(p.id);
      roster.push({
        id: p.id,
        name: sanitizeDisplayName(p.id === selfId ? safeName : p.name, p.id),
        isBot: false,
        cuisine: p.id === selfId ? preferredCuisine : p.properties?.cuisine || null,
      });
    }
    if (!seen.has(selfId) && roster.length < CONFIG.MAX_CHEFS) {
      roster.push({
        id: selfId,
        name: safeName,
        isBot: false,
        cuisine: preferredCuisine || null,
      });
    }
    let botIdx = 1;
    while (roster.length < CONFIG.MAX_CHEFS) {
      roster.push({
        id: `bot_${botIdx}`,
        name: CONFIG.BOT_NAMES[(botIdx - 1) % CONFIG.BOT_NAMES.length],
        isBot: true,
      });
      botIdx += 1;
    }
    return roster;
  };

  const sim = createSimulation({ seed, players: buildInitialRoster(localId, []) });
  const bots = createBotController((seed ^ 0x9e3779b9) >>> 0, botSkillFactor);

  const emitStatus = (s) => {
    if (statusHandler) statusHandler(s);
  };

  const setSyncStateSafe = (worldObj) => {
    if (typeof mp.setSyncState !== 'function' || !worldObj || typeof worldObj !== 'object') return;
    if (estimateBytes(worldObj) >= SYNC_STATE_MAX_BYTES) return;
    try {
      mp.setSyncState(worldObj);
    } catch {}
  };

  const sendTracked = (type, data, opts) => {
    try {
      txBytesWindow += estimateBytes(data);
      mp.send(type, data, opts);
    } catch {}
  };

  const mergeSnapshot = (decoded) => {
    if (!decoded) return null;
    latestDecodedSnap = {
      ...decoded,
      ingredients: Array.isArray(decoded.ingredients)
        ? decoded.ingredients
        : latestDecodedSnap?.ingredients,
      powerups: Array.isArray(decoded.powerups)
        ? decoded.powerups
        : latestDecodedSnap?.powerups,
      firePatches: Array.isArray(decoded.firePatches)
        ? decoded.firePatches
        : latestDecodedSnap?.firePatches,
    };
    return latestDecodedSnap;
  };

  const applyClientStatsToLocalChef = (chef) => {
    if (!chef) return;
    clientStats.maxPanScale = Math.max(clientStats.maxPanScale, chef.panScale || CONFIG.PAN_MIN_SCALE);
    chef.totalIngredientsPicked = clientStats.totalIngredientsPicked;
    chef.powerupsPicked = clientStats.powerupsPicked;
    chef.rushScore = clientStats.rushScore;
    chef.maxPanScale = clientStats.maxPanScale;
    chef.luckyPicked = clientStats.luckyPicked;
  };

  const applyDecodedToViewState = (decoded, isAuthoritativePromote = false) => {
    const merged = mergeSnapshot(decoded);
    if (!merged) return;
    if (isAuthoritativePromote || role === 'host') {
      sim.hydrateFromSnapshot(merged);
      applyClientStatsToLocalChef(sim.getChefById(localId));
      return;
    }

    // Store interpolation targets for remote chefs; gently reconcile local prediction
    sim.state.round = merged.round;
    sim.state.phase = merged.phase;
    sim.state.countdownBeat = merged.countdownBeat;
    sim.state.timeRemaining = merged.timeRemaining;
    sim.state.rushActive = merged.rushActive;
    sim.state.stoveFlareState = merged.stoveFlareState;
    sim.state.stoveFlareTimer = merged.stoveFlareTimer;
    sim.state.winnerId = merged.winnerId;
    sim.state.elapsed = merged.elapsed;

    const existingMap = new Map(sim.state.chefs.map((c) => [c.id, c]));
    sim.state.chefs = merged.chefs.map((sc) => {
      const cur = existingMap.get(sc.id);
      if (!cur) {
        const added = { ...sc, hitIds: new Set(), clashIds: new Set() };
        if (sc.id === localId) applyClientStatsToLocalChef(added);
        return added;
      }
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
      if (isMe) applyClientStatsToLocalChef(cur);
      return cur;
    });

    if (Array.isArray(merged.ingredients)) sim.state.ingredients = merged.ingredients;
    if (Array.isArray(merged.powerups)) sim.state.powerups = merged.powerups;
    if (Array.isArray(merged.firePatches)) sim.state.firePatches = merged.firePatches;
  };

  const trackClientEvent = (ev) => {
    if (!ev) return;
    if (ev.type === SIM_EVENT.INGREDIENT_COLLECTED && ev.chefId === localId) {
      clientStats.totalIngredientsPicked += 1;
      if (ev.isLucky) clientStats.luckyPicked += 1;
      if (sim.state.rushActive) clientStats.rushScore += ev.points || 1;
    } else if (ev.type === SIM_EVENT.POWERUP_COLLECTED && ev.chefId === localId) {
      clientStats.powerupsPicked += 1;
    } else if (ev.type === SIM_EVENT.DEFEAT && ev.attackerId === localId && sim.state.rushActive) {
      clientStats.rushScore += CONFIG.KILL_SCORE;
    }
  };

  // --- Bridge Multiplayer Event Subscriptions (attached BEFORE room entry!) ---
  const onPlayerJoined = (player) => {
    if (!player || !entryCompleted || role !== 'host' || !activeRoom) return;
    const nm = sanitizeDisplayName(player.name, player.id);
    sim.replaceBotWithHuman(player.id, nm, player.properties?.cuisine || null);
    emitStatus('player_joined');
  };

  const onPlayerLeft = (player) => {
    if (!player || !entryCompleted || role !== 'host' || !activeRoom) return;
    remoteInputs.delete(player.id);
    const fallbackName = CONFIG.BOT_NAMES[Math.floor(Math.random() * CONFIG.BOT_NAMES.length)];
    sim.replaceHumanWithBot(player.id, fallbackName);
  };

  const onPlayerUpdated = (player) => {
    if (!player || !entryCompleted || role !== 'host' || !activeRoom) return;
    const chef = sim.getChefById(player.id);
    if (!chef) return;
    if (player.name) chef.name = sanitizeDisplayName(player.name, player.id);
    if (player.properties?.cuisine) chef.cuisine = player.properties.cuisine;
  };

  const onRoomUpdated = () => {
    // Keep role aligned defensively whenever room metadata changes
    if (!entryCompleted || !activeRoom || fallbackToOffline) return;
    if (mp.isHost && role !== 'host') onHostChanged();
  };

  const onStateChanged = (state) => {
    if (!activeRoom || fallbackToOffline) return;
    if (state === 'reconnecting') {
      wasReconnecting = true;
      emitStatus('reconnecting');
    } else if (state === 'connected' && wasReconnecting) {
      wasReconnecting = false;
      emitStatus('connected');
    }
  };

  const onHostChanged = () => {
    if (!entryCompleted || !activeRoom || fallbackToOffline) return;
    const nowHost = !!mp.isHost;
    if (nowHost && role !== 'host') {
      role = 'host';
      // Seamlessly resume simulation from the merged latest authoritative snapshot!
      if (latestDecodedSnap) {
        sim.hydrateFromSnapshot(latestDecodedSnap);
        applyClientStatsToLocalChef(sim.getChefById(localId));
      }
      bots.reset();
      // Sync roster against currently connected players
      const liveIds = new Set((mp.players || []).map((p) => p.id));
      for (const c of sim.state.chefs) {
        if (!c.isBot && c.id !== localId && !liveIds.has(c.id)) {
          c.isBot = true;
        }
      }
      if (typeof mp.setRoomOpen === 'function') {
        try { mp.setRoomOpen(true); } catch {}
      }
      setSyncStateSafe(encodeSnapshot(sim.state, true));
      emitStatus('host_migrated');
    } else if (!nowHost && role === 'host') {
      role = 'client';
    }
  };

  const onMessage = (msg) => {
    if (!msg || (!activeRoom && entryCompleted)) return;
    rxBytesWindow += estimateBytes(msg.data);
    if (msg.type === 'in' && entryCompleted && role === 'host') {
      const parsed = decodeClientInput(msg.data);
      if (parsed && msg.from && msg.from !== localId) {
        remoteInputs.set(msg.from, parsed);
      }
    } else if (msg.type === 'sn' && role === 'client') {
      if (mp.hostId && msg.from && msg.from !== mp.hostId) return;
      const decoded = decodeSnapshot(msg.data);
      if (decoded) {
        if (entryCompleted) applyDecodedToViewState(decoded, false);
        else mergeSnapshot(decoded);
      }
    } else if (msg.type === 'ev' && entryCompleted && role === 'client' && Array.isArray(msg.data)) {
      for (const e of msg.data) {
        trackClientEvent(e);
        remoteEventsQueue.push(e);
      }
      applyClientStatsToLocalChef(sim.getChefById(localId));
    } else if (msg.type === 'rr' && entryCompleted && role === 'client') {
      resetClientStats();
      remoteEventsQueue.push({ type: 'round_started' });
    }
  };

  const onSyncState = (world) => {
    if (!world || (entryCompleted && !activeRoom)) return;
    rxBytesWindow += estimateBytes(world);
    const decoded = decodeSnapshot(world);
    if (!decoded) return;
    if (entryCompleted && role === 'client') {
      applyDecodedToViewState(decoded, false);
    } else {
      mergeSnapshot(decoded);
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

  const subscribe = (eventName, fn) => {
    if (eventName && typeof mp.on === 'function') mp.on(eventName, fn);
  };
  const unsubscribe = (eventName, fn) => {
    if (eventName && typeof mp.off === 'function') {
      try { mp.off(eventName, fn); } catch {}
    }
  };

  const detachListeners = () => {
    unsubscribe(EV.MULTIPLAYER_PLAYER_JOINED, onPlayerJoined);
    unsubscribe(EV.MULTIPLAYER_PLAYER_LEFT, onPlayerLeft);
    unsubscribe(EV.MULTIPLAYER_PLAYER_UPDATED, onPlayerUpdated);
    unsubscribe(EV.MULTIPLAYER_ROOM_UPDATED, onRoomUpdated);
    unsubscribe(EV.MULTIPLAYER_STATE_CHANGED, onStateChanged);
    unsubscribe(EV.MULTIPLAYER_HOST_CHANGED, onHostChanged);
    unsubscribe(EV.MULTIPLAYER_MESSAGE_RECEIVED, onMessage);
    unsubscribe(EV.MULTIPLAYER_SYNC_STATE_RECEIVED, onSyncState);
    unsubscribe(EV.MULTIPLAYER_ROOM_LEFT, onRoomLeft);
  };

  subscribe(EV.MULTIPLAYER_PLAYER_JOINED, onPlayerJoined);
  subscribe(EV.MULTIPLAYER_PLAYER_LEFT, onPlayerLeft);
  subscribe(EV.MULTIPLAYER_PLAYER_UPDATED, onPlayerUpdated);
  subscribe(EV.MULTIPLAYER_ROOM_UPDATED, onRoomUpdated);
  subscribe(EV.MULTIPLAYER_STATE_CHANGED, onStateChanged);
  subscribe(EV.MULTIPLAYER_HOST_CHANGED, onHostChanged);
  subscribe(EV.MULTIPLAYER_MESSAGE_RECEIVED, onMessage);
  subscribe(EV.MULTIPLAYER_SYNC_STATE_RECEIVED, onSyncState);
  subscribe(EV.MULTIPLAYER_ROOM_LEFT, onRoomLeft);

  // Set starting world BEFORE entering the room per Playgama syncState docs.
  setSyncStateSafe(encodeSnapshot(sim.state, true));

  let timedOut = false;
  const normalizedCode = String(roomCode || '').trim().toUpperCase();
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
    if (mode === 'join' && normalizedCode) {
      return mp.joinRoom(normalizedCode, {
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

  // If joinPromise resolves AFTER timeout fired, leave immediately so no ghost room remains.
  joinPromise
    .then(() => {
      if (timedOut) {
        detachListeners();
        try { mp.leaveRoom?.(); } catch {}
      }
    })
    .catch(() => {});

  let timeoutId = null;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      const err = new Error('MULTIPLAYER_TIMEOUT');
      err.code = 'MULTIPLAYER_TIMEOUT';
      reject(err);
    }, QUICK_MATCH_TIMEOUT_MS);
  });

  emitStatus('connecting');
  let joinedRoomId = '';
  try {
    joinedRoomId = await Promise.race([joinPromise, timeoutPromise]);
  } catch (err) {
    detachListeners();
    throw err;
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
  }

  // Entry succeeded! Finalize true identity, role, roster, and initial snapshot sync.
  entryCompleted = true;
  activeRoom = true;
  roomId = joinedRoomId || mp.roomId || '';
  localId = mp.playerId || localId;
  role = mp.isHost ? 'host' : 'client';

  if (role === 'host') {
    if (latestDecodedSnap && Array.isArray(latestDecodedSnap.chefs)) {
      // Joined/promoted into an existing match state before entry resolved
      sim.hydrateFromSnapshot(latestDecodedSnap);
      const liveIds = new Set((mp.players || []).map((p) => p.id));
      for (const c of sim.state.chefs) {
        if (!c.isBot && c.id !== localId && !liveIds.has(c.id)) {
          c.isBot = true;
        }
      }
    } else {
      const me = sim.state.chefs.find((c) => !c.isBot);
      if (me) {
        me.id = localId;
        me.name = safeName;
        me.cuisine = preferredCuisine || null;
      }
      const connected = Array.isArray(mp.players) ? mp.players : [];
      for (const p of connected) {
        if (!p || p.id === localId) continue;
        sim.replaceBotWithHuman(p.id, sanitizeDisplayName(p.name, p.id), p.properties?.cuisine || null);
      }
    }
    // Keep room open during matches so late-joining humans replace bots!
    if (typeof mp.setRoomOpen === 'function') {
      try { mp.setRoomOpen(true); } catch {}
    }
    setSyncStateSafe(encodeSnapshot(sim.state, true));
  } else {
    // Client: hydrate immediately from any pre-entry syncState or mp.syncState
    const serverState = latestDecodedSnap || (mp.syncState?.v === 1 ? decodeSnapshot(mp.syncState) : null);
    if (serverState) {
      applyDecodedToViewState(serverState, false);
    }
  }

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
        if (syncStateTimer >= SYNC_STATE_INTERVAL) {
          syncStateTimer = 0;
          setSyncStateSafe(encodeSnapshot(sim.state, true));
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
    if (me && me.alive && localInput && sim.state.phase === MATCH_PHASE.PLAYING) {
      const sp = getChefSpeed(me, me.inPot);
      me.x = Math.max(
        CONFIG.WALL_THICKNESS + CONFIG.CHEF_RADIUS,
        Math.min(CONFIG.ARENA_WIDTH - CONFIG.WALL_THICKNESS - CONFIG.CHEF_RADIUS, me.x + localInput.mx * sp * safeDt)
      );
      me.y = Math.max(
        CONFIG.WALL_THICKNESS + CONFIG.CHEF_RADIUS,
        Math.min(CONFIG.ARENA_HEIGHT - CONFIG.WALL_THICKNESS - CONFIG.CHEF_RADIUS, me.y + localInput.my * sp * safeDt)
      );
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
    resetClientStats();
    const evs = sim.startNewRound();
    if (activeRoom && !fallbackToOffline) {
      sendTracked('rr', 1);
      const snap = encodeSnapshot(sim.state, true);
      sendTracked('sn', snap);
      setSyncStateSafe(snap);
    }
    return evs;
  }

  function destroy() {
    const shouldLeave = activeRoom && !fallbackToOffline;
    activeRoom = false;
    detachListeners();
    if (shouldLeave && typeof mp.leaveRoom === 'function') {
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
