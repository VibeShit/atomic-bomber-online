import { AuthenticAudio, MUSIC_CATALOG } from "/audio.js";

const GRID_COLS = 15;
const GRID_ROWS = 11;
const CANVAS_W = 1440;
const CANVAS_H = 1080;
const SCALE = 2.25; // exact 2.25x native 640x480 -> 1440x1080
const ORIGIN_X = 45; // 20 * 2.25
const ORIGIN_Y = 144; // 64 * 2.25
const TILE_W = 90; // 40 * 2.25
const TILE_H = 81; // 36 * 2.25

const TILE_EMPTY = 0;
const TILE_WALL = 1;
const TILE_BRICK = 2;
const TILE_SUDDEN_DEATH = 3;

const PLAYER_COLORS = [
  { id: 0, name: "White", body: "#f8fafc" },
  { id: 1, name: "Black", body: "#2c2c24" },
  { id: 2, name: "Red", body: "#ef1929" },
  { id: 3, name: "Blue", body: "#1d4ed8" },
  { id: 4, name: "Green", body: "#22c55e" },
  { id: 5, name: "Yellow", body: "#facc15" },
  { id: 6, name: "Cyan", body: "#06d6e0" },
  { id: 7, name: "Magenta", body: "#e619db" },
  { id: 8, name: "Orange", body: "#ff7f00" },
  { id: 9, name: "Purple", body: "#8819ff" },
];

let rmpTriplets = [
  [100, 100, 100],
  [15, 15, 10],
  [100, 0, 10],
  [0, 10, 85],
  [0, 100, 0],
  [100, 100, 0],
  [0, 90, 95],
  [95, 0, 90],
  [100, 50, 0],
  [50, 0, 100],
];

const POWERUP_LABELS = {
  bomb: "+BOMB",
  flame: "+FLAME",
  skate: "+SPEED",
  kick: "KICK!",
  punch: "PUNCH!",
  grab: "GRAB!",
  trigger: "TRIGGER!",
  spooger: "LINE BOMB!",
  goldflame: "GOLD FLAME!",
  jelly: "JELLY!",
  gun: "REVOLVER!",
  uzi: "UZI SMG!",
  disease: "SKULL!",
};

const DIR_ROW = { right: 0, up: 1, down: 2, left: 3 };
const FLAME_ROW = {
  center: 0,
  horiz: 1,
  vert: 2,
  end_left: 3,
  end_right: 4,
  end_up: 5,
  end_down: 6,
};

// =========================================================================
// CUSTOMIZABLE KEYBINDS (Default: Z = Bomb/Shoot, X = Special/Spin, C = Detonate/Reload, V = Roulette, B = Slap, H = Duel)
// =========================================================================
const CONTROLS_KEY = "ab_controls_v5";
const DEFAULT_BINDS = {
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  bomb: "KeyZ",
  action: "KeyX",
  detonate: "KeyC",
  roulette: "KeyV",
  slap: "KeyB",
  duel: "KeyH",
};

const ACTION_LABELS = {
  up: "Move Up",
  down: "Move Down",
  left: "Move Left",
  right: "Move Right",
  bomb: "Bomb / Shoot Gun / UZI",
  action: "Hold / Punch / Spin Gun",
  detonate: "Detonate / Reload",
  roulette: "Russian Roulette",
  slap: "Slap Player",
  duel: "Cowboy Duel Countdown",
};

function loadBinds() {
  try {
    const raw = localStorage.getItem(CONTROLS_KEY);
    if (!raw) return { ...DEFAULT_BINDS };
    return { ...DEFAULT_BINDS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_BINDS };
  }
}

let keybinds = loadBinds();
let rebindingAction = null;

function saveBinds() {
  try {
    localStorage.setItem(CONTROLS_KEY, JSON.stringify(keybinds));
  } catch {
    // ignore
  }
}

function formatKeyCode(code) {
  if (!code) return "???";
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  if (code === "Space") return "SPACE";
  if (code === "ShiftLeft" || code === "ShiftRight") return "SHIFT";
  if (code === "ControlLeft" || code === "ControlRight") return "CTRL";
  if (code === "ArrowUp") return "↑";
  if (code === "ArrowDown") return "↓";
  if (code === "ArrowLeft") return "←";
  if (code === "ArrowRight") return "→";
  return code.toUpperCase();
}

const audio = new AuthenticAudio();

// DOM references
const landingScreen = document.getElementById("landing-screen");
const gameScreen = document.getElementById("game-screen");
const playerNameInput = document.getElementById("player-name-input");
const roomCodeInput = document.getElementById("room-code-input");
const landingError = document.getElementById("landing-error");
const publicRoomsList = document.getElementById("public-rooms-list");
const joinDrawer = document.getElementById("join-drawer");
const roomsDrawer = document.getElementById("rooms-drawer");

const canvas = document.getElementById("game-canvas");
const ctx = canvas.getContext("2d");
const stageOverlay = document.getElementById("stage-overlay");
const overlayCard = document.getElementById("overlay-card");

const hudRoomCode = document.getElementById("hud-room-code");
const floatingRoomCode = document.getElementById("floating-room-code");
const gameLayout = document.getElementById("game-layout");
const btnToggleDrawer = document.getElementById("btn-toggle-drawer");
const hudPing = document.getElementById("hud-ping");
const hudPlayerCount = document.getElementById("hud-player-count");
const hudPhasePill = document.getElementById("hud-phase-pill");
const playerRoster = document.getElementById("player-roster");
const lobbyControls = document.getElementById("lobby-controls");
const renameForm = document.getElementById("rename-form");
const inGameNameInput = document.getElementById("in-game-name-input");
const colorPicker = document.getElementById("color-picker");
const powerupOddsModal = document.getElementById("powerup-odds-modal");
const powerupOddsList = document.getElementById("powerup-odds-list");
const hostControls = document.getElementById("host-controls");
const cfgScheme = document.getElementById("cfg-scheme");
const cfgTheme = document.getElementById("cfg-theme");
const cfgWins = document.getElementById("cfg-wins");
const cfgPublic = document.getElementById("cfg-public");
const cfgRandomRound = document.getElementById("cfg-random-round");
const cfgRandomThemeRound = document.getElementById("cfg-random-theme-round");
const btnStartMatch = document.getElementById("btn-start-match");
const btnRestartRound = document.getElementById("btn-restart-round");
const btnReady = document.getElementById("btn-ready");
const btnSoundToggle = document.getElementById("btn-sound-toggle");
const chatLog = document.getElementById("chat-log");
const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");
const controlsBar = document.getElementById("controls-bar");

// Options Modal refs
const optionsModal = document.getElementById("options-modal");
const optMusicVol = document.getElementById("opt-music-vol");
const optMusicVal = document.getElementById("opt-music-val");
const optMusicMute = document.getElementById("opt-music-mute");
const optSfxVol = document.getElementById("opt-sfx-vol");
const optSfxVal = document.getElementById("opt-sfx-val");
const optSfxMute = document.getElementById("opt-sfx-mute");
const optMusicTrack = document.getElementById("opt-music-track");
const keybindsList = document.getElementById("keybinds-list");

// Secret T+P Cheat Modal refs
const cheatModal = document.getElementById("cheat-modal");
const cheatItemsGrid = document.getElementById("cheat-items-grid");
const cheatTargetsList = document.getElementById("cheat-targets-list");
const cheatGodBtn = document.getElementById("cheat-god");
const cheatTurboBtn = document.getElementById("cheat-turbo");
const cheatTriggerBtn = document.getElementById("cheat-trigger");
const secretComboKeys = new Set();
let secretComboFired = false;

// =========================================================================
// EXACT 1997 SPRITE & ASSET LOADER + GREEN-CHANNEL .RMP COLOR REMAPPER
// =========================================================================
const fieldImages = new Map();
const tileSheets = new Map();
const xbrickSheets = new Map();
const powerupImages = new Map();

const DEATH_ANIM_COUNT = 24;

const baseSprites = {
  walk: null,
  stand: null,
  bombwalk: null,
  punch: null,
  kick: null,
  dies: Array.from({ length: DEATH_ANIM_COUNT }, () => null),
  bombs: null,
  trigbomb: null,
  flames: null,
  shadow: null,
  hurry: null,
  kface: null,
  kfont: null,
  bfont: null,
  corners: [null, null, null, null, null, null, null, null],
};

// Cached color-remapped offscreen canvases per player color 0..9
const coloredWalk = new Map();
const coloredStand = new Map();
const coloredBombwalk = new Map();
const coloredPunch = new Map();
const coloredKick = new Map();
const coloredDies = Array.from({ length: DEATH_ANIM_COUNT }, () => new Map());
const coloredBombs = new Map();
const coloredTrigBombs = new Map();
const coloredKface = new Map();
const coloredCorners = Array.from({ length: 8 }, () => new Map());
let fieryFlamesCanvas = null;

let metaSchemes = [];
let metaThemes = [];

function loadImg(src, onload) {
  const img = new Image();
  if (onload) img.onload = () => onload(img);
  img.src = src;
  return img;
}

function remapGreenSprite(img, rPct, gPct, bPct, brightness = 1.0) {
  const off = document.createElement("canvas");
  off.width = img.naturalWidth;
  off.height = img.naturalHeight;
  const octx = off.getContext("2d");
  octx.drawImage(img, 0, 0);
  const imgData = octx.getImageData(0, 0, off.width, off.height);
  const data = imgData.data;

  const rMul = (rPct / 100) * brightness;
  const gMul = (gPct / 100) * brightness;
  const bMul = (bPct / 100) * brightness;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    if (g > r + 10 && g > b + 10) {
      const neutral = Math.min(r, b);
      const mask = g - neutral;
      data[i] = Math.min(255, Math.round(neutral + mask * rMul));
      data[i + 1] = Math.min(255, Math.round(neutral + mask * gMul));
      data[i + 2] = Math.min(255, Math.round(neutral + mask * bMul));
    }
  }
  octx.putImageData(imgData, 0, 0);
  return off;
}

function remapFlameSprite(img) {
  const off = document.createElement("canvas");
  off.width = img.naturalWidth;
  off.height = img.naturalHeight;
  const octx = off.getContext("2d");
  octx.drawImage(img, 0, 0);
  const imgData = octx.getImageData(0, 0, off.width, off.height);
  const data = imgData.data;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    if (g > r + 8 && g > b + 8) {
      const t = g / 255;
      data[i] = Math.min(255, Math.round(Math.min(1, t * 1.45) * 255));
      data[i + 1] = Math.min(255, Math.round(Math.pow(t, 1.35) * 255));
      data[i + 2] = Math.min(255, Math.round(Math.max(0, (t - 0.62) / 0.38) * 220));
    }
  }
  octx.putImageData(imgData, 0, 0);
  return off;
}

function getColoredSprite(cache, baseImg, colorId, brightness = 1.0) {
  if (!baseImg || !baseImg.complete || baseImg.naturalWidth === 0) return null;
  if (!cache.has(colorId)) {
    const [r, g, b] = rmpTriplets[colorId] || [100, 100, 100];
    cache.set(colorId, remapGreenSprite(baseImg, r, g, b, brightness));
  }
  return cache.get(colorId);
}

function preloadAssets() {
  for (let i = 0; i <= 10; i++) {
    fieldImages.set(i, loadImg(`/assets/fields/field${i}.png`));
    tileSheets.set(i, loadImg(`/assets/tiles/tiles${i}.png`));
    xbrickSheets.set(i, loadImg(`/assets/tiles/xbrick${i}.png`));
  }

  const powerupKeys = [
    "bomb", "flame", "skate", "kick", "punch", "grab",
    "spooger", "goldflame", "trigger", "jelly", "gun", "uzi", "disease", "random",
  ];
  for (const key of powerupKeys) {
    powerupImages.set(key, loadImg(`/assets/powerups/${key}.png`));
  }

  baseSprites.walk = loadImg("/assets/sprites/walk.png");
  baseSprites.stand = loadImg("/assets/sprites/stand.png");
  baseSprites.bombwalk = loadImg("/assets/sprites/bombwalk.png");
  baseSprites.punch = loadImg("/assets/sprites/punch.png");
  baseSprites.kick = loadImg("/assets/sprites/kick.png");
  for (let i = 0; i < DEATH_ANIM_COUNT; i++) {
    baseSprites.dies[i] = loadImg(`/assets/sprites/die${i}.png`);
  }
  baseSprites.bombs = loadImg("/assets/sprites/bombs.png");
  baseSprites.trigbomb = loadImg("/assets/sprites/trigbomb.png");
  baseSprites.shadow = loadImg("/assets/sprites/shadow.png");
  baseSprites.hurry = loadImg("/assets/sprites/hurry.png");
  baseSprites.kface = loadImg("/assets/sprites/kface.png");
  baseSprites.kfont = loadImg("/assets/sprites/kfont.png");
  baseSprites.bfont = loadImg("/assets/sprites/bfont.png");
  for (let i = 0; i < 8; i++) {
    baseSprites.corners[i] = loadImg(`/assets/sprites/corner${i}.png`);
  }
  baseSprites.flames = loadImg("/assets/sprites/flames.png", (img) => {
    fieryFlamesCanvas = remapFlameSprite(img);
  });
}

// =========================================================================
// CONNECTION & GAME STATE
// =========================================================================
let ws = null;
let myPlayerId = null;
let currentRoomCode = null;
let serverState = null;
let prevGrid = null;
let prevAliveSet = new Set();
let quickAutoStartPending = false;
let pingInterval = null;

// Visual interpolation + local client-side prediction
const interpPlayers = new Map(); // id -> { x, y, animFrame, cornerFrame, dir, moving }
const interpBombs = new Map();
const explodingBricks = [];
const dyingPlayers = [];
const fxParticles = [];
const floatingTexts = [];
let hurryBannerTimer = 0;
let screenShake = 0;
let nukeFlash = 0;

// Clean simultaneous-axis input tracking with most-recently-pressed axis preference (zero zigzag!)
const heldKeys = new Set();
const activeInput = { dx: 0, dy: 0, pref: "x", bomb: false, action: false, detonate: false, roulette: false, slap: false };
let localReloadPos = 0;
let lastServerReloadPos = 0;
let lastSentJson = "";

async function loadMeta() {
  try {
    const res = await fetch("/api/meta");
    const data = await res.json();
    metaSchemes = data.schemes || [];
    metaThemes = data.themes || [];
    if (Array.isArray(data.rmpColors) && data.rmpColors.length === 10) {
      rmpTriplets = data.rmpColors;
    }

    cfgScheme.innerHTML = "";
    for (const s of metaSchemes) {
      const opt = document.createElement("option");
      opt.value = s.id;
      opt.textContent = s.name;
      cfgScheme.appendChild(opt);
    }

    cfgTheme.innerHTML = "";
    for (const t of metaThemes) {
      const opt = document.createElement("option");
      opt.value = String(t.id);
      opt.textContent = `${t.id}: ${t.name}`;
      cfgTheme.appendChild(opt);
    }
  } catch (err) {
    console.error("Failed to load metadata", err);
  }
}

async function refreshPublicRooms() {
  try {
    const res = await fetch("/api/rooms");
    const data = await res.json();
    const rooms = data.rooms || [];
    if (rooms.length === 0) {
      publicRoomsList.innerHTML = `<div class="empty-state">No public rooms active.<br/>Click "Start Network Game" to host one!</div>`;
      return;
    }
    publicRoomsList.innerHTML = "";
    for (const r of rooms) {
      const schemeName = metaSchemes.find((s) => s.id === r.schemeId)?.name || r.schemeId.toUpperCase();
      const row = document.createElement("div");
      row.className = "room-row";
      row.innerHTML = `
        <div class="room-row-info">
          <div class="room-row-title">
            <span class="room-row-code">${escapeHtml(r.roomCode)}</span>
            <span>${escapeHtml(r.hostName)}</span>
          </div>
          <div class="room-row-meta">
            ${escapeHtml(schemeName)} · ${r.humanCount}P${r.botCount ? ` + ${r.botCount}AI` : ""} · ${r.phase.toUpperCase()}
          </div>
        </div>
        <button class="btn btn-gold btn-xs">Join</button>
      `;
      row.querySelector("button").addEventListener("click", () => connectToRoom(r.roomCode, false));
      publicRoomsList.appendChild(row);
    }
  } catch {
    publicRoomsList.innerHTML = `<div class="empty-state">Could not reach room directory.</div>`;
  }
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function showLandingError(msg) {
  landingError.textContent = msg;
  landingError.classList.remove("hidden");
  setTimeout(() => landingError.classList.add("hidden"), 4500);
}

function clearLandingError() {
  landingError.classList.add("hidden");
}

function getCallsign() {
  const val = playerNameInput.value.trim().slice(0, 16);
  const name = val || `Bomber${Math.floor(10 + Math.random() * 89)}`;
  localStorage.setItem("ab_callsign", name);
  return name;
}

async function createRoom(quickAI = false) {
  clearLandingError();
  audio.unlock();
  audio.play("menu_click");
  try {
    const res = await fetch("/api/rooms", { method: "POST" });
    const data = await res.json();
    if (!data.roomCode) throw new Error("Missing roomCode");
    connectToRoom(data.roomCode, quickAI);
  } catch {
    showLandingError("Failed to create room on Cloudflare edge.");
  }
}

function connectToRoom(rawCode, autoQuickAI = false) {
  const code = String(rawCode || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (code.length < 3) {
    showLandingError("Enter a valid room code (at least 3 characters).");
    return;
  }
  clearLandingError();
  audio.unlock();
  joinDrawer.classList.add("hidden");
  roomsDrawer.classList.add("hidden");

  if (ws) {
    ws.close();
    ws = null;
  }

  quickAutoStartPending = autoQuickAI;
  currentRoomCode = code;
  myPlayerId = null;
  serverState = null;
  prevGrid = null;
  prevAliveSet.clear();
  interpPlayers.clear();
  interpBombs.clear();
  explodingBricks.length = 0;
  dyingPlayers.length = 0;
  hurryBannerTimer = 0;
  lastOverlayKey = "";
  chatLog.innerHTML = "";

  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(`${proto}//${location.host}/ws/${encodeURIComponent(code)}`);

  ws.addEventListener("open", () => {
    sendMsg({ type: "join", name: getCallsign() });

    const newUrl = new URL(window.location.href);
    newUrl.searchParams.set("room", code);
    window.history.replaceState({}, "", newUrl.toString());

    landingScreen.classList.remove("active");
    gameScreen.classList.add("active");
    hudRoomCode.textContent = code;
    if (floatingRoomCode) floatingRoomCode.textContent = code;
    gameLayout.classList.add("drawer-open");
    addSystemLog(`Connected to room ${code}.`);
    audio.playMusic("menu", true);

    if (pingInterval) clearInterval(pingInterval);
    pingInterval = setInterval(() => sendMsg({ type: "ping", t: Date.now() }), 2500);
    sendMsg({ type: "ping", t: Date.now() });
  });

  ws.addEventListener("message", (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    handleServerMessage(msg);
  });

  ws.addEventListener("close", () => {
    if (pingInterval) {
      clearInterval(pingInterval);
      pingInterval = null;
    }
    if (gameScreen.classList.contains("active")) {
      addSystemLog("Disconnected from room.");
    }
  });

  ws.addEventListener("error", () => {
    showLandingError(`Could not connect to room ${code}.`);
  });
}

function leaveRoom() {
  audio.play("menu_click");
  if (ws) {
    ws.close();
    ws = null;
  }
  if (pingInterval) {
    clearInterval(pingInterval);
    pingInterval = null;
  }
  currentRoomCode = null;
  myPlayerId = null;
  serverState = null;

  const cleanUrl = new URL(window.location.href);
  cleanUrl.searchParams.delete("room");
  window.history.replaceState({}, "", cleanUrl.toString());

  gameScreen.classList.remove("active");
  landingScreen.classList.add("active");
  audio.playMusic("title", true);
  refreshPublicRooms();
}

function sendMsg(payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function syncMusicForState(state) {
  if (!state) return;
  if (state.phase === "lobby") {
    audio.playMusic("menu", true);
  } else if (state.phase === "countdown" || state.phase === "playing") {
    const theme = metaThemes[state.config.themeId] || metaThemes[0];
    audio.playMusic(theme?.musicTrack || "grnacres", true);
  } else if (state.phase === "round_over" || state.phase === "match_over") {
    const isDraw = !state.roundWinnerId && !state.matchWinnerId;
    audio.playMusic(isDraw ? "draw" : "win", false);
  }
}

function handleServerMessage(msg) {
  switch (msg.type) {
    case "pong": {
      const ms = Math.max(1, Date.now() - msg.t);
      hudPing.textContent = `${ms} ms`;
      hudPing.style.color = ms < 60 ? "#22c55e" : ms < 130 ? "#facc15" : "#ef4444";
      return;
    }
    case "error": {
      showLandingError(msg.message);
      leaveRoom();
      return;
    }
    case "welcome": {
      myPlayerId = msg.playerId;
      applyServerState(msg.state);
      if (quickAutoStartPending) {
        quickAutoStartPending = false;
        sendMsg({ type: "add_bot" });
        sendMsg({ type: "add_bot" });
        sendMsg({ type: "add_bot" });
        setTimeout(() => sendMsg({ type: "start" }), 120);
      }
      return;
    }
    case "state": {
      applyServerState(msg.state);
      return;
    }
    case "chat": {
      const col = PLAYER_COLORS[msg.color]?.body || "#fff";
      const line = document.createElement("div");
      line.className = "chat-line";
      line.innerHTML = `<strong style="color:${col}">${escapeHtml(msg.sender)}:</strong> ${escapeHtml(msg.text)}`;
      chatLog.appendChild(line);
      chatLog.scrollTop = chatLog.scrollHeight;
      return;
    }
    case "event": {
      handleGameEvent(msg);
      return;
    }
  }
}

function handleGameEvent(ev) {
  audio.play(ev.kind);

  const px = typeof ev.tx === "number" ? ORIGIN_X + (ev.tx + 0.5) * TILE_W : CANVAS_W / 2;
  const py = typeof ev.ty === "number" ? ORIGIN_Y + (ev.ty + 0.5) * TILE_H : CANVAS_H / 2;

  if (ev.kind === "explosion") {
    screenShake = Math.min(14, screenShake + 5);
  } else if (ev.kind === "bomb_bounce") {
    spawnBounceParticles(px, py);
  } else if (ev.kind === "gun_shoot") {
    screenShake = Math.min(12, screenShake + 4.5);
    spawnSparkParticles(px, py, "#fde047", 14);
  } else if (ev.kind === "uzi_shoot") {
    screenShake = Math.min(8, screenShake + 1.8);
    spawnSparkParticles(px, py, "#fb923c", 6);
  } else if (ev.kind === "uzi_reload") {
    floatingTexts.push({ x: px, y: py - 26, text: "MAG RELOADED 32/32!", color: "#4ade80", life: 1.0, maxLife: 1.0 });
  } else if (ev.kind === "uzi_empty") {
    floatingTexts.push({ x: px, y: py - 28, text: "UZI EMPTY → BOMBS!", color: "#f87171", life: 1.3, maxLife: 1.3 });
  } else if (ev.kind === "bullet_hit") {
    if (ev.text === "HIT 1/2") {
      spawnSparkParticles(px, py - 10, "#ef4444", 12);
      floatingTexts.push({ x: px, y: py - 28, text: "HIT! (1/2)", color: "#fca5a5", life: 0.85, maxLife: 0.85 });
    } else {
      spawnSparkParticles(px, py, "#fb923c", 10);
    }
  } else if (ev.kind === "duel_tick" || ev.kind === "duel_draw") {
    if (ev.kind === "duel_draw") screenShake = Math.min(14, screenShake + 7);
    if (ev.text) addSystemLog(ev.text, "sys");
  } else if (ev.kind === "gun_click") {
    floatingTexts.push({
      x: px,
      y: py - 26,
      text: ev.text ? "*CLICK* SAFE!" : "*CLICK*",
      color: ev.text ? "#4ade80" : "#cbd5e1",
      life: 1.0,
      maxLife: 1.0,
    });
    if (ev.text) addSystemLog(ev.text, "sys");
  } else if (ev.kind === "gun_reload") {
    floatingTexts.push({ x: px, y: py - 24, text: ev.text || "+1 BULLET!", color: "#facc15", life: 0.9, maxLife: 0.9 });
  } else if (ev.kind === "gun_reload_fail") {
    floatingTexts.push({ x: px, y: py - 24, text: "MISSED!", color: "#f87171", life: 0.95, maxLife: 0.95 });
  } else if (ev.kind === "gun_spin") {
    floatingTexts.push({ x: px, y: py - 28, text: "🔄 CYLINDER SPUN!", color: "#38bdf8", life: 1.25, maxLife: 1.25 });
  } else if (ev.kind === "slap") {
    spawnSparkParticles(px, py - 10, "#f472b6", 12);
    floatingTexts.push({ x: px, y: py - 32, text: "👋 SLAP!", color: "#f472b6", life: 0.95, maxLife: 0.95 });
  } else if (ev.kind === "shart") {
    screenShake = 20;
    spawnShartParticles(px, py);
    floatingTexts.push({ x: px, y: py - 26, text: "💨 SHARTED TO DEATH! 💩", color: "#a3e635", life: 2.0, maxLife: 2.0 });
    if (ev.text) addSystemLog(ev.text, "kill");
  } else if (ev.kind === "nuke") {
    screenShake = 26;
    nukeFlash = 0.75;
    if (ev.text) addSystemLog(ev.text, "kill");
  } else if (ev.kind === "powerup" && ev.text) {
    const label = POWERUP_LABELS[ev.text] || ev.text.toUpperCase();
    floatingTexts.push({ x: px, y: py - 22, text: label, color: "#ffe619", life: 1.1, maxLife: 1.1 });
  } else if (ev.kind === "disease") {
    floatingTexts.push({ x: px, y: py - 24, text: "SKULL CURSE!", color: "#c084fc", life: 1.35, maxLife: 1.35 });
    if (ev.text) addSystemLog(ev.text, "kill");
  } else if (ev.kind === "kill" && ev.text) {
    addSystemLog(`💥 ${ev.text}`, "kill");
  } else if (ev.kind === "sudden_death") {
    hurryBannerTimer = 2.6;
    screenShake = 11;
    if (ev.text) addSystemLog(`⚠️ ${ev.text}`, "kill");
  } else if ((ev.kind === "round_win" || ev.kind === "round_draw" || ev.kind === "match_win") && ev.text) {
    addSystemLog(`🏆 ${ev.text}`, "sys");
  }
}

function addSystemLog(text, cls = "sys") {
  const line = document.createElement("div");
  line.className = `chat-line ${cls}`;
  line.textContent = text;
  chatLog.appendChild(line);
  chatLog.scrollTop = chatLog.scrollHeight;
}

function applyServerState(state) {
  const prevPhase = serverState?.phase;
  const prevTheme = serverState?.config?.themeId;

  if (prevGrid && state.phase === "playing") {
    for (let i = 0; i < state.grid.length; i++) {
      if (prevGrid[i] === TILE_BRICK && state.grid[i] === TILE_EMPTY) {
        explodingBricks.push({
          tx: i % GRID_COLS,
          ty: Math.floor(i / GRID_COLS),
          age: 0,
          duration: 0.5,
          themeId: state.config.themeId ?? 0,
        });
      }
    }
  }
  prevGrid = state.grid.slice();

  const nextAliveSet = new Set();
  for (const p of state.players) {
    if (p.alive) {
      nextAliveSet.add(p.id);
    } else if (prevAliveSet.has(p.id) && state.phase === "playing") {
      const ip = interpPlayers.get(p.id) || { x: p.x, y: p.y };
      dyingPlayers.push({ x: ip.x, y: ip.y, color: p.color, deathAnim: p.deathAnim ?? 0, age: 0, duration: 0.85 });
    }
  }
  prevAliveSet = nextAliveSet;

  serverState = state;

  if (prevPhase !== state.phase || prevTheme !== state.config.themeId) {
    syncMusicForState(state);
    // Auto-collapse sidebar for pure 100% fullscreen gameplay when match starts; reopen in lobby
    if (state.phase === "countdown" || state.phase === "playing") {
      gameLayout.classList.remove("drawer-open");
    } else if (state.phase === "lobby") {
      gameLayout.classList.add("drawer-open");
    }
    if (state.phase === "countdown") {
      for (const p of state.players) {
        interpPlayers.set(p.id, { x: p.x, y: p.y, animFrame: 0, cornerFrame: 0, dir: p.dir, moving: false });
      }
    }
  }

  const liveIds = new Set();
  for (const p of state.players) {
    liveIds.add(p.id);
    if (!interpPlayers.has(p.id)) {
      interpPlayers.set(p.id, { x: p.x, y: p.y, animFrame: 0, cornerFrame: 0, dir: p.dir, moving: p.moving });
    }
  }
  for (const key of interpPlayers.keys()) {
    if (!liveIds.has(key)) interpPlayers.delete(key);
  }

  const bombIds = new Set();
  for (const b of state.bombs) {
    bombIds.add(b.id);
    if (!interpBombs.has(b.id)) interpBombs.set(b.id, { x: b.x, y: b.y });
  }
  for (const key of interpBombs.keys()) {
    if (!bombIds.has(key)) interpBombs.delete(key);
  }

  updateSidebarUI(state);
  updateOverlayUI(state);
  if (cheatModal && !cheatModal.classList.contains("hidden")) {
    syncCheatModalUI(state);
  }
  if (powerupOddsModal && !powerupOddsModal.classList.contains("hidden")) {
    syncPowerupOddsUI(state);
  }

  const meLocal = state.players.find((p) => p.id === myPlayerId);
  if (meLocal?.reloadCheckActive) {
    if (meLocal.reloadCheckPos < lastServerReloadPos || Math.abs(meLocal.reloadCheckPos - localReloadPos) > 0.14) {
      localReloadPos = meLocal.reloadCheckPos;
    }
    lastServerReloadPos = meLocal.reloadCheckPos;
  } else {
    localReloadPos = 0;
    lastServerReloadPos = 0;
  }
}

let lastColorPickerKey = "";
function updateSidebarUI(state) {
  hudPlayerCount.textContent = String(state.players.length);
  hudPhasePill.textContent = state.phase.replace("_", " ").toUpperCase();

  const me = state.players.find((p) => p.id === myPlayerId);
  const isHost = Boolean(me?.isHost);

  playerRoster.innerHTML = "";
  for (const p of state.players) {
    const palette = PLAYER_COLORS[p.color] || PLAYER_COLORS[0];
    const item = document.createElement("div");
    item.className = `roster-item${p.id === myPlayerId ? " me" : ""}${!p.alive && state.phase !== "lobby" ? " dead" : ""}`;

    const tags = [];
    if (p.isHost) tags.push(`<span class="tag tag-host">HOST</span>`);
    if (p.isBot) tags.push(`<span class="tag tag-bot">AI</span>`);
    if (state.phase === "lobby" && p.ready) tags.push(`<span class="tag tag-ready">RDY</span>`);

    const powers = [];
    if (state.phase === "playing" && p.alive) {
      powers.push(`<span class="pow-stat"><img src="/assets/powerups/bomb.png" alt="B" class="pow-mini"/>${p.maxBombs}</span>`);
      powers.push(`<span class="pow-stat"><img src="/assets/powerups/flame.png" alt="F" class="pow-mini"/>${p.flameRange}</span>`);
      if (p.speedLevel > 0) powers.push(`<span class="pow-stat"><img src="/assets/powerups/skate.png" alt="S" class="pow-mini"/>${p.speedLevel}</span>`);
      if (p.canKick) powers.push(`<img src="/assets/powerups/kick.png" alt="Kick" title="Kick" class="pow-mini"/>`);
      if (p.canPunch) powers.push(`<img src="/assets/powerups/punch.png" alt="Punch" title="Punch" class="pow-mini"/>`);
      if (p.canGrab) powers.push(`<img src="/assets/powerups/grab.png" alt="Grab" title="Grab/Throw" class="pow-mini"/>`);
      if (p.hasTrigger) powers.push(`<img src="/assets/powerups/trigger.png" alt="Trigger" title="Remote Trigger" class="pow-mini"/>`);
      if (p.hasSpooger) powers.push(`<img src="/assets/powerups/spooger.png" alt="Spooger" title="Line Bomb" class="pow-mini"/>`);
      if (p.hasJelly) powers.push(`<img src="/assets/powerups/jelly.png" alt="Jelly" title="Jelly Bombs" class="pow-mini"/>`);
      if (p.hasGun) powers.push(`<img src="/assets/powerups/gun.png" alt="Gun" title="${p.gunCount >= 2 ? "Dual Revolvers" : "Revolver"}" class="pow-mini"/>`);
      if (p.hasUzi) powers.push(`<img src="/assets/powerups/uzi.png" alt="UZI" title="UZI SMG" class="pow-mini"/>`);
      if (p.disease !== "none") powers.push(`<img src="/assets/powerups/disease.png" alt="Skull" title="Disease" class="pow-mini"/>`);
    }

    item.innerHTML = `
      <div class="roster-left">
        <span class="swatch" style="background:${palette.body}"></span>
        <span class="roster-name">${escapeHtml(p.name)}</span>
        ${tags.join("")}
      </div>
      <div class="roster-right">
        ${powers.length ? `<span class="pow-row">${powers.join("")}</span>` : ""}
        <span class="win-score">${p.wins}</span>
      </div>
    `;
    playerRoster.appendChild(item);
  }

  // Always keep settings & suit colors accessible (in lobby AND midgame via Tab!)
  const inLobby = state.phase === "lobby";
  lobbyControls.classList.remove("hidden");
  btnReady.classList.toggle("hidden", !inLobby);
  if (inLobby) {
    btnReady.textContent = me?.ready ? "Unready" : "Ready";
    btnReady.className = `btn btn-xs ${me?.ready ? "btn-gold" : "btn-steel"}`;
  }

  // Sync in-game callsign input without interrupting typing!
  if (inGameNameInput && me && document.activeElement !== inGameNameInput) {
    inGameNameInput.value = me.name;
  }

  const takenColors = new Set(state.players.filter((p) => p.id !== myPlayerId).map((p) => p.color));
  const colorKey = `${me?.color ?? -1}|${[...takenColors].sort().join(",")}`;
  if (colorKey !== lastColorPickerKey) {
    lastColorPickerKey = colorKey;
    colorPicker.innerHTML = "";
    for (const c of PLAYER_COLORS) {
      const dot = document.createElement("button");
      const taken = takenColors.has(c.id);
      const selected = me?.color === c.id;
      dot.className = `color-dot${selected ? " selected" : ""}${taken ? " taken" : ""}`;
      dot.style.background = c.body;
      dot.title = c.name;
      dot.disabled = taken;
      dot.addEventListener("click", () => {
        audio.play("menu_hover");
        sendMsg({ type: "set_color", color: c.id });
      });
      colorPicker.appendChild(dot);
    }
  }

  hostControls.classList.toggle("hidden", !isHost);
  if (isHost) {
    if (document.activeElement !== cfgScheme) cfgScheme.value = state.config.schemeId;
    if (document.activeElement !== cfgTheme) cfgTheme.value = String(state.config.themeId);
    if (document.activeElement !== cfgWins) cfgWins.value = String(state.config.winsToWin);
    cfgPublic.checked = Boolean(state.config.isPublic);
    if (cfgRandomRound) cfgRandomRound.checked = Boolean(state.config.randomMapEachRound);
    if (cfgRandomThemeRound) cfgRandomThemeRound.checked = Boolean(state.config.randomThemeEachRound);
    btnStartMatch.classList.toggle("hidden", !inLobby);
    btnRestartRound.classList.toggle("hidden", inLobby);
  }
}

let lastOverlayKey = "";
function updateOverlayUI(state) {
  const me = state.players.find((p) => p.id === myPlayerId);
  const isHost = Boolean(me?.isHost);

  if (state.phase === "playing") {
    stageOverlay.classList.add("hidden");
    lastOverlayKey = "playing";
    return;
  }

  stageOverlay.classList.remove("hidden");
  const countdownNum = Math.max(1, Math.ceil(state.countdown));
  const key = `${state.phase}|${state.roomCode}|${state.config.schemeId}|${state.config.winsToWin}|${countdownNum}|${state.roundWinnerId}|${state.matchWinnerId}|${isHost}`;
  if (key === lastOverlayKey) return;
  lastOverlayKey = key;

  const isResults = state.phase === "round_over" || state.phase === "match_over";
  overlayCard.classList.toggle("results-bg", isResults);

  if (state.phase === "lobby") {
    const schemeName = metaSchemes.find((s) => s.id === state.config.schemeId)?.name || state.config.schemeId;
    overlayCard.innerHTML = `
      <h2>ROOM ${escapeHtml(state.roomCode)}</h2>
      <p>Scheme: <strong>${escapeHtml(schemeName)}</strong> · First to <strong>${state.config.winsToWin}</strong></p>
      <p style="font-size:13px">${isHost ? "Configure scheme, arena, and bots on the right, then start!" : "Waiting for host to start the game..."}</p>
      ${isHost ? `<button id="overlay-start-btn" class="btn btn-gold btn-lg">START GAME</button>` : ""}
    `;
    document.getElementById("overlay-start-btn")?.addEventListener("click", () => {
      audio.play("menu_click");
      sendMsg({ type: "start" });
    });
  } else if (state.phase === "countdown") {
    overlayCard.innerHTML = `
      <div style="font-family:Georgia,serif;font-size:16px;letter-spacing:0.14em;color:#ffe619;font-weight:900;margin-bottom:6px">ROUND ${state.roundNumber}</div>
      <div class="overlay-countdown">${countdownNum}</div>
      <p style="margin-top:8px;margin-bottom:0">GET READY!</p>
    `;
  } else if (state.phase === "round_over") {
    const winner = state.players.find((p) => p.id === state.roundWinnerId);
    const artSrc = winner ? `/assets/victory/victory${winner.color}.png` : "/assets/draw.png";
    const title = state.roundWinnerName ? `${escapeHtml(state.roundWinnerName)} WINS!` : "DRAW GAME!";
    overlayCard.innerHTML = `
      <img src="${artSrc}" alt="${title}" class="victory-art-banner" />
      <h2>${title}</h2>
      <p>Next round starting automatically...</p>
      ${isHost ? `<button id="overlay-next-btn" class="btn btn-gold">Next Round Now</button>` : ""}
    `;
    document.getElementById("overlay-next-btn")?.addEventListener("click", () => sendMsg({ type: "next_round" }));
  } else if (state.phase === "match_over") {
    const winner = state.players.find((p) => p.id === state.matchWinnerId);
    const artSrc = winner ? `/assets/victory/victory${winner.color}.png` : "/assets/draw.png";
    const winnerName = escapeHtml(state.matchWinnerName || "Champion");
    overlayCard.innerHTML = `
      <img src="${artSrc}" alt="${winnerName}" class="victory-art-banner" />
      <div style="font-family:Georgia,serif;font-size:14px;letter-spacing:0.16em;color:#ffe619;font-weight:900;margin-bottom:4px">ATOMIC CHAMPION</div>
      <h2>🏆 ${winnerName} 🏆</h2>
      ${isHost ? `<button id="overlay-rematch-btn" class="btn btn-gold btn-lg">PLAY REMATCH</button>` : `<p style="font-size:13px">Waiting for host to start a rematch...</p>`}
    `;
    document.getElementById("overlay-rematch-btn")?.addEventListener("click", () => sendMsg({ type: "rematch" }));
  }
}

// =========================================================================
// CLEAN SIMULTANEOUS-AXIS INPUT (Default: Z = Bomb, X = Special, Arrows/WASD = Move)
// =========================================================================
function isMoveKey(code, dir) {
  if (dir === "up") return code === keybinds.up || code === "ArrowUp" || code === "KeyW";
  if (dir === "down") return code === keybinds.down || code === "ArrowDown" || code === "KeyS";
  if (dir === "left") return code === keybinds.left || code === "ArrowLeft" || code === "KeyA";
  if (dir === "right") return code === keybinds.right || code === "ArrowRight" || code === "KeyD";
  return false;
}

function recomputeHeldAxes() {
  let dx = 0;
  let dy = 0;
  for (const code of heldKeys) {
    if (isMoveKey(code, "left")) dx -= 1;
    if (isMoveKey(code, "right")) dx += 1;
    if (isMoveKey(code, "up")) dy -= 1;
    if (isMoveKey(code, "down")) dy += 1;
  }
  activeInput.dx = dx < 0 ? -1 : dx > 0 ? 1 : 0;
  activeInput.dy = dy < 0 ? -1 : dy > 0 ? 1 : 0;
}

function pushInputNow(force = false) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const payload = {
    type: "input",
    dx: activeInput.dx,
    dy: activeInput.dy,
    pref: activeInput.pref,
    bomb: activeInput.bomb,
    action: activeInput.action,
    detonate: activeInput.detonate,
    roulette: activeInput.roulette,
    slap: activeInput.slap,
  };
  const json = JSON.stringify(payload);
  if (force || json !== lastSentJson) {
    lastSentJson = json;
    ws.send(json);
  }
}

function updateControlsLegend() {
  if (!controlsBar) return;
  const moveLabel =
    keybinds.up === "ArrowUp" && keybinds.down === "ArrowDown"
      ? `<kbd>Arrows</kbd> / <kbd>WASD</kbd>`
      : `<kbd>${formatKeyCode(keybinds.up)}</kbd><kbd>${formatKeyCode(keybinds.left)}</kbd><kbd>${formatKeyCode(keybinds.down)}</kbd><kbd>${formatKeyCode(keybinds.right)}</kbd>`;
  controlsBar.innerHTML = `
    <div>${moveLabel} Move</div>
    <div><kbd>${formatKeyCode(keybinds.bomb)}</kbd> Bomb/Shoot</div>
    <div><kbd>${formatKeyCode(keybinds.action)}</kbd> Special/Spin</div>
    <div><kbd>${formatKeyCode(keybinds.detonate)}</kbd> Det/Reload</div>
    <div><kbd>${formatKeyCode(keybinds.roulette)}</kbd> Roulette · <kbd>${formatKeyCode(keybinds.slap)}</kbd> Slap · <kbd>${formatKeyCode(keybinds.duel)}</kbd> Duel</div>
  `;
}

window.addEventListener("keydown", (e) => {
  if (rebindingAction) {
    e.preventDefault();
    e.stopPropagation();
    if (e.code !== "Escape") {
      for (const [act, bound] of Object.entries(keybinds)) {
        if (act !== rebindingAction && bound === e.code) {
          keybinds[act] = keybinds[rebindingAction];
        }
      }
      keybinds[rebindingAction] = e.code;
      saveBinds();
      updateControlsLegend();
    }
    rebindingAction = null;
    renderKeybindsUI();
    return;
  }

  // Secret T + P simultaneous combo toggles the hidden Cheat Menu!
  if (
    gameScreen.classList.contains("active") &&
    (!document.activeElement || (document.activeElement.tagName !== "INPUT" && document.activeElement.tagName !== "TEXTAREA"))
  ) {
    if (e.code === "KeyT" || e.code === "KeyP") {
      secretComboKeys.add(e.code);
      if (secretComboKeys.has("KeyT") && secretComboKeys.has("KeyP") && !secretComboFired) {
        secretComboFired = true;
        e.preventDefault();
        toggleCheatModal();
        return;
      }
    }
  }

  if (e.code === "Tab" && gameScreen.classList.contains("active")) {
    e.preventDefault();
    gameLayout.classList.toggle("drawer-open");
    return;
  }

  if (e.code === "Escape") {
    if (cheatModal && !cheatModal.classList.contains("hidden")) {
      closeCheatModal();
      return;
    }
    if (powerupOddsModal && !powerupOddsModal.classList.contains("hidden")) {
      closePowerupOddsModal();
      return;
    }
    if (!optionsModal.classList.contains("hidden")) {
      closeOptionsModal();
      return;
    }
    if (!joinDrawer.classList.contains("hidden") || !roomsDrawer.classList.contains("hidden")) {
      joinDrawer.classList.add("hidden");
      roomsDrawer.classList.add("hidden");
      return;
    }
    if (gameScreen.classList.contains("active")) {
      openOptionsModal();
      return;
    }
  }

  if (
    !optionsModal.classList.contains("hidden") ||
    (cheatModal && !cheatModal.classList.contains("hidden")) ||
    (powerupOddsModal && !powerupOddsModal.classList.contains("hidden"))
  ) {
    return;
  }
  if (document.activeElement && (document.activeElement.tagName === "INPUT" || document.activeElement.tagName === "TEXTAREA")) {
    return;
  }
  if (!gameScreen.classList.contains("active")) return;

  audio.unlock();

  const isHoriz = isMoveKey(e.code, "left") || isMoveKey(e.code, "right");
  const isVert = isMoveKey(e.code, "up") || isMoveKey(e.code, "down");
  if (isHoriz || isVert) {
    e.preventDefault();
    if (!heldKeys.has(e.code)) {
      heldKeys.add(e.code);
      activeInput.pref = isHoriz ? "x" : "y";
      recomputeHeldAxes();
      pushInputNow();
    }
    return;
  }

  if (e.code === keybinds.bomb) {
    e.preventDefault();
    if (!e.repeat) {
      activeInput.bomb = true;
      pushInputNow(true);
    }
    return;
  }

  if (e.code === keybinds.action) {
    e.preventDefault();
    if (!e.repeat) {
      activeInput.action = true;
      pushInputNow(true);
    }
    return;
  }

  if (e.code === keybinds.detonate) {
    e.preventDefault();
    if (!e.repeat) {
      activeInput.detonate = true;
      pushInputNow(true);
    }
    return;
  }

  if (e.code === keybinds.roulette) {
    e.preventDefault();
    if (!e.repeat) {
      activeInput.roulette = true;
      pushInputNow(true);
    }
    return;
  }

  if (e.code === keybinds.slap) {
    e.preventDefault();
    if (!e.repeat) {
      activeInput.slap = true;
      pushInputNow(true);
    }
    return;
  }

  if (e.code === keybinds.duel) {
    e.preventDefault();
    if (!e.repeat) {
      sendMsg({ type: "start_duel" });
    }
  }
});

window.addEventListener("keyup", (e) => {
  if (e.code === "KeyT" || e.code === "KeyP") {
    secretComboKeys.delete(e.code);
    if (!secretComboKeys.has("KeyT") && !secretComboKeys.has("KeyP")) {
      secretComboFired = false;
    }
  }
  if (heldKeys.has(e.code)) {
    heldKeys.delete(e.code);
    recomputeHeldAxes();
    pushInputNow();
  }
  if (e.code === keybinds.bomb) {
    activeInput.bomb = false;
    pushInputNow();
  }
  if (e.code === keybinds.action) {
    activeInput.action = false;
    pushInputNow();
  }
  if (e.code === keybinds.detonate) {
    activeInput.detonate = false;
    pushInputNow();
  }
  if (e.code === keybinds.roulette) {
    activeInput.roulette = false;
    pushInputNow();
  }
  if (e.code === keybinds.slap) {
    activeInput.slap = false;
    pushInputNow();
  }
});

window.addEventListener("blur", () => {
  heldKeys.clear();
  activeInput.dx = 0;
  activeInput.dy = 0;
  activeInput.bomb = false;
  activeInput.action = false;
  activeInput.detonate = false;
  activeInput.roulette = false;
  activeInput.slap = false;
  pushInputNow();
});

// Touch controls
for (const btn of document.querySelectorAll(".dpad-btn")) {
  const dir = btn.dataset.dir;
  const fakeCode = dir === "up" ? "ArrowUp" : dir === "down" ? "ArrowDown" : dir === "left" ? "ArrowLeft" : "ArrowRight";
  const start = (e) => {
    e.preventDefault();
    audio.unlock();
    heldKeys.add(fakeCode);
    recomputeHeldAxes();
    pushInputNow();
  };
  const end = (e) => {
    e.preventDefault();
    heldKeys.delete(fakeCode);
    recomputeHeldAxes();
    pushInputNow();
  };
  btn.addEventListener("touchstart", start, { passive: false });
  btn.addEventListener("touchend", end, { passive: false });
  btn.addEventListener("touchcancel", end, { passive: false });
}
document.getElementById("touch-bomb")?.addEventListener("touchstart", (e) => { e.preventDefault(); audio.unlock(); activeInput.bomb = true; pushInputNow(true); }, { passive: false });
document.getElementById("touch-bomb")?.addEventListener("touchend", (e) => { e.preventDefault(); activeInput.bomb = false; pushInputNow(); }, { passive: false });
document.getElementById("touch-action")?.addEventListener("touchstart", (e) => { e.preventDefault(); audio.unlock(); activeInput.action = true; pushInputNow(true); }, { passive: false });
document.getElementById("touch-action")?.addEventListener("touchend", (e) => { e.preventDefault(); activeInput.action = false; pushInputNow(); }, { passive: false });

// Gamepad polling
let prevGamepadState = { dx: 0, dy: 0, bomb: false, action: false };
function pollGamepad() {
  if (!navigator.getGamepads) return;
  const gp = navigator.getGamepads()[0];
  if (!gp) return;

  let dx = 0;
  let dy = 0;
  if (gp.axes[0] < -0.45 || gp.buttons[14]?.pressed) dx = -1;
  else if (gp.axes[0] > 0.45 || gp.buttons[15]?.pressed) dx = 1;
  if (gp.axes[1] < -0.45 || gp.buttons[12]?.pressed) dy = -1;
  else if (gp.axes[1] > 0.45 || gp.buttons[13]?.pressed) dy = 1;
  const bomb = Boolean(gp.buttons[0]?.pressed);
  const action = Boolean(gp.buttons[1]?.pressed || gp.buttons[2]?.pressed || gp.buttons[5]?.pressed);

  if (
    dx !== prevGamepadState.dx ||
    dy !== prevGamepadState.dy ||
    bomb !== prevGamepadState.bomb ||
    action !== prevGamepadState.action
  ) {
    prevGamepadState = { dx, dy, bomb, action };
    activeInput.dx = dx;
    activeInput.dy = dy;
    activeInput.bomb = bomb;
    activeInput.action = action;
    pushInputNow(true);
  }
}

// =========================================================================
// OPTIONS MODAL UI CONTROLLER
// =========================================================================
function syncOptionsUI() {
  optMusicVol.value = String(Math.round(audio.musicVolume * 100));
  optMusicVal.textContent = `${Math.round(audio.musicVolume * 100)}%`;
  optMusicMute.checked = audio.musicMuted;

  optSfxVol.value = String(Math.round(audio.sfxVolume * 100));
  optSfxVal.textContent = `${Math.round(audio.sfxVolume * 100)}%`;
  optSfxMute.checked = audio.sfxMuted;

  optMusicTrack.value = audio.musicOverride;

  const allMuted = audio.musicMuted && audio.sfxMuted;
  btnSoundToggle.textContent = allMuted ? "🔇" : "🔊";

  renderKeybindsUI();
  updateControlsLegend();
}

function renderKeybindsUI() {
  keybindsList.innerHTML = "";
  for (const [act, label] of Object.entries(ACTION_LABELS)) {
    const row = document.createElement("div");
    row.className = "keybind-row";
    const isListening = rebindingAction === act;
    row.innerHTML = `
      <span class="keybind-name">${label}</span>
      <button type="button" class="keybind-btn${isListening ? " listening" : ""}">
        ${isListening ? "Press key..." : formatKeyCode(keybinds[act])}
      </button>
    `;
    row.querySelector("button").addEventListener("click", () => {
      audio.play("menu_hover");
      rebindingAction = isListening ? null : act;
      renderKeybindsUI();
    });
    keybindsList.appendChild(row);
  }
}

function openOptionsModal() {
  audio.unlock();
  audio.play("menu_click");
  rebindingAction = null;
  syncOptionsUI();
  optionsModal.classList.remove("hidden");
}

function closeOptionsModal() {
  audio.play("menu_click");
  rebindingAction = null;
  optionsModal.classList.add("hidden");
}

optMusicTrack.innerHTML = "";
for (const tr of MUSIC_CATALOG) {
  const opt = document.createElement("option");
  opt.value = tr.id;
  opt.textContent = tr.label;
  optMusicTrack.appendChild(opt);
}

optMusicVol.addEventListener("input", () => {
  const val = Number(optMusicVol.value) / 100;
  audio.setMusicVolume(val);
  if (val > 0 && audio.musicMuted) audio.setMusicMuted(false);
  syncOptionsUI();
});
optMusicMute.addEventListener("change", () => { audio.setMusicMuted(optMusicMute.checked); syncOptionsUI(); });

optSfxVol.addEventListener("input", () => {
  const val = Number(optSfxVol.value) / 100;
  audio.setSfxVolume(val);
  if (val > 0 && audio.sfxMuted) audio.setSfxMuted(false);
  syncOptionsUI();
});
optSfxMute.addEventListener("change", () => { audio.setSfxMuted(optSfxMute.checked); syncOptionsUI(); });
document.getElementById("btn-test-sfx").addEventListener("click", () => audio.play("explosion"));

optMusicTrack.addEventListener("change", () => {
  audio.setMusicOverride(optMusicTrack.value);
  if (optMusicTrack.value === "auto") {
    if (serverState) syncMusicForState(serverState);
    else audio.playMusic("title", true);
  } else {
    audio.playMusic(optMusicTrack.value, true);
  }
});

document.getElementById("btn-reset-controls").addEventListener("click", () => {
  keybinds = { ...DEFAULT_BINDS };
  rebindingAction = null;
  saveBinds();
  syncOptionsUI();
});

document.getElementById("btn-reset-all-options").addEventListener("click", () => {
  audio.resetDefaults();
  keybinds = { ...DEFAULT_BINDS };
  rebindingAction = null;
  saveBinds();
  if (serverState) syncMusicForState(serverState);
  syncOptionsUI();
});

document.getElementById("btn-open-options-landing").addEventListener("click", openOptionsModal);
document.getElementById("btn-open-options").addEventListener("click", openOptionsModal);
document.getElementById("btn-close-options").addEventListener("click", closeOptionsModal);
document.getElementById("btn-done-options").addEventListener("click", closeOptionsModal);
optionsModal.addEventListener("click", (e) => {
  if (e.target === optionsModal) closeOptionsModal();
});

// =========================================================================
// LOCAL CLIENT-SIDE LANE-LOCKED PREDICTION (Matches Server Physics 1:1!)
// =========================================================================
function isBlockedClient(state, tx, ty, curTx, curTy) {
  if (tx < 0 || tx >= GRID_COLS || ty < 0 || ty >= GRID_ROWS) return true;
  if (state.grid[ty * GRID_COLS + tx] !== TILE_EMPTY) return true;
  // Allow stepping off a bomb we're currently standing on, block stepping into other bombs
  const bomb = state.bombs.find((b) => !b.flying && b.tx === tx && b.ty === ty);
  if (bomb && (tx !== curTx || ty !== curTy)) return true;
  return false;
}

function predictLocalMove(state, p, ip, dt) {
  if (p.flying || p.carriedById) return;

  let dx = activeInput.dx;
  let dy = activeInput.dy;
  if (p.disease === "reverse") {
    dx = -dx;
    dy = -dy;
  }

  let speed = p.turboSpeed ? 12.5 : 6.1 + p.speedLevel * 0.85;
  if (!p.turboSpeed) {
    if (p.disease === "molasses") speed = 2.3;
    if (p.disease === "crack") speed = 10.2;
  }

  const tx = Math.floor(ip.x);
  const ty = Math.floor(ip.y);

  if (dx !== 0 && dy !== 0) {
    const hBlocked = isBlockedClient(state, tx + dx, ty, tx, ty);
    const vBlocked = isBlockedClient(state, tx, ty + dy, tx, ty);
    if (activeInput.pref === "x") {
      if (!hBlocked || vBlocked) dy = 0;
      else dx = 0;
    } else {
      if (!vBlocked || hBlocked) dx = 0;
      else dy = 0;
    }
  }

  if (dx < 0) ip.dir = "left";
  else if (dx > 0) ip.dir = "right";
  else if (dy < 0) ip.dir = "up";
  else if (dy > 0) ip.dir = "down";

  const prevX = ip.x;
  const prevY = ip.y;
  const step = speed * dt;
  const cx = tx + 0.5;
  const cy = ty + 0.5;

  // Smooth, direct 90-degree arcade grid movement: smooth lane centering, ZERO sideways corner-sliding!
  if (dx !== 0) {
    const nextTx = tx + dx;
    const aheadBlocked = isBlockedClient(state, nextTx, ty, tx, ty);
    if (!aheadBlocked) {
      const yOff = cy - ip.y;
      if (Math.abs(yOff) > 0.0005) {
        ip.y += Math.sign(yOff) * Math.min(Math.abs(yOff), step * 1.45);
      }
      ip.x += dx * step;
    } else {
      if (dx > 0 && ip.x < cx) {
        ip.x = Math.min(cx, ip.x + step);
      } else if (dx < 0 && ip.x > cx) {
        ip.x = Math.max(cx, ip.x - step);
      }
    }
  } else if (dy !== 0) {
    const nextTy = ty + dy;
    const aheadBlocked = isBlockedClient(state, tx, nextTy, tx, ty);
    if (!aheadBlocked) {
      const xOff = cx - ip.x;
      if (Math.abs(xOff) > 0.0005) {
        ip.x += Math.sign(xOff) * Math.min(Math.abs(xOff), step * 1.45);
      }
      ip.y += dy * step;
    } else {
      if (dy > 0 && ip.y < cy) {
        ip.y = Math.min(cy, ip.y + step);
      } else if (dy < 0 && ip.y > cy) {
        ip.y = Math.max(cy, ip.y - step);
      }
    }
  }

  ip.x = Math.max(0.5, Math.min(GRID_COLS - 0.5, ip.x));
  ip.y = Math.max(0.5, Math.min(GRID_ROWS - 0.5, ip.y));
  ip.moving = Math.abs(ip.x - prevX) > 0.0005 || Math.abs(ip.y - prevY) > 0.0005;
}

// =========================================================================
// 1440x1080 AUTHENTIC 1997 SPRITE RENDER LOOP
// =========================================================================
let lastFrameTime = performance.now();

function renderLoop(now) {
  const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
  lastFrameTime = now;

  pollGamepad();
  updateAnimations(dt);

  if (serverState && gameScreen.classList.contains("active")) {
    drawFrame(serverState, now / 1000);
  }

  requestAnimationFrame(renderLoop);
}

function updateAnimations(dt) {
  if (serverState) {
    // Frame-rate-independent exponential smoothing (silky smooth at 60Hz, 120Hz, 144Hz+)
    const remoteBlend = 1 - Math.exp(-26 * dt);
    const settleBlend = 1 - Math.exp(-22 * dt);
    const pullBlend = 1 - Math.exp(-9 * dt);
    const bombBlend = 1 - Math.exp(-28 * dt);

    for (const p of serverState.players) {
      const ip = interpPlayers.get(p.id);
      if (!ip) continue;

      if (p.carriedById) {
        // Carried players track their carrier directly in a second pass below
        ip.dir = p.dir;
        ip.moving = false;
      } else if (p.id === myPlayerId && serverState.phase === "playing" && p.alive && !p.flying) {
        // Smooth local prediction with gentle non-dragging reconciliation
        predictLocalMove(serverState, p, ip, dt);
        const err = Math.hypot(p.x - ip.x, p.y - ip.y);
        if (err > 1.35) {
          ip.x = p.x;
          ip.y = p.y;
        } else if (!ip.moving) {
          ip.x += (p.x - ip.x) * settleBlend;
          ip.y += (p.y - ip.y) * settleBlend;
        } else if (err > 0.22) {
          ip.x += (p.x - ip.x) * pullBlend;
          ip.y += (p.y - ip.y) * pullBlend;
        }
      } else {
        // Buttery-smooth exponential interpolation for remote players, AI bots, and flying players
        if (Math.hypot(p.x - ip.x, p.y - ip.y) > 2.5) {
          ip.x = p.x;
          ip.y = p.y;
        } else {
          ip.x += (p.x - ip.x) * remoteBlend;
          ip.y += (p.y - ip.y) * remoteBlend;
        }
        ip.dir = p.dir;
        ip.moving = p.moving;
      }

      if ((ip.moving || p.flying || p.carriedById) && p.alive) {
        // Extra-snappy running stride (and rapid flailing when carried overhead or flying!)
        const animRate = p.flying || p.carriedById ? 95 : p.turboSpeed ? 105 : 70 + p.speedLevel * 10;
        ip.animFrame = (ip.animFrame + dt * animRate) % 15;
      } else {
        ip.animFrame = 0;
      }

      if (p.cornered && p.alive) {
        ip.cornerFrame = (ip.cornerFrame + dt * 24) % 16;
      } else {
        ip.cornerFrame = 0;
      }
    }

    // Lock carried players cleanly to their carrier's exact interpolated position (zero visual lag!)
    for (const p of serverState.players) {
      if (!p.carriedById) continue;
      const ip = interpPlayers.get(p.id);
      const carrierIp = interpPlayers.get(p.carriedById);
      if (ip && carrierIp) {
        ip.x = carrierIp.x;
        ip.y = carrierIp.y;
      }
    }

    for (const b of serverState.bombs) {
      const ib = interpBombs.get(b.id);
      if (!ib) continue;
      if (Math.hypot(b.x - ib.x, b.y - ib.y) > 2.5) {
        ib.x = b.x;
        ib.y = b.y;
      } else {
        ib.x += (b.x - ib.x) * bombBlend;
        ib.y += (b.y - ib.y) * bombBlend;
      }
    }
  }

  for (let i = explodingBricks.length - 1; i >= 0; i--) {
    explodingBricks[i].age += dt;
    if (explodingBricks[i].age >= explodingBricks[i].duration) explodingBricks.splice(i, 1);
  }

  for (let i = dyingPlayers.length - 1; i >= 0; i--) {
    dyingPlayers[i].age += dt;
    if (dyingPlayers[i].age >= dyingPlayers[i].duration) dyingPlayers.splice(i, 1);
  }

  for (let i = fxParticles.length - 1; i >= 0; i--) {
    const pt = fxParticles[i];
    pt.life -= dt;
    if (pt.life <= 0) {
      fxParticles.splice(i, 1);
      continue;
    }
    pt.vy += pt.gravity * dt;
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
  }

  for (let i = floatingTexts.length - 1; i >= 0; i--) {
    const ft = floatingTexts[i];
    ft.life -= dt;
    ft.y -= dt * 44;
    if (ft.life <= 0) floatingTexts.splice(i, 1);
  }

  if (hurryBannerTimer > 0) hurryBannerTimer = Math.max(0, hurryBannerTimer - dt);
  if (screenShake > 0) screenShake = Math.max(0, screenShake - dt * 36);
  if (nukeFlash > 0) nukeFlash = Math.max(0, nukeFlash - dt * 1.6);

  const meAct = serverState?.players?.find((p) => p.id === myPlayerId);
  if (meAct?.reloadCheckActive) {
    localReloadPos = Math.min(1, localReloadPos + dt * 1.15);
  }
}

function spawnBounceParticles(x, y) {
  const cols = ["#f8fafc", "#fde047", "#cbd5e1", "#fb923c"];
  for (let i = 0; i < 12; i++) {
    const ang = (i / 12) * Math.PI * 2 + Math.random() * 0.3;
    const spd = 65 + Math.random() * 145;
    fxParticles.push({
      x,
      y: y + 12,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd * 0.65 - 65,
      size: 6 + Math.random() * 7,
      color: cols[i % cols.length],
      life: 0.28 + Math.random() * 0.22,
      maxLife: 0.5,
      gravity: 340,
    });
  }
}

function spawnSparkParticles(x, y, mainCol, count = 12) {
  const cols = [mainCol, "#ffffff", "#f97316", "#facc15"];
  for (let i = 0; i < count; i++) {
    const ang = Math.random() * Math.PI * 2;
    const spd = 90 + Math.random() * 240;
    fxParticles.push({
      x,
      y,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd - 30,
      size: 5 + Math.random() * 6,
      color: cols[i % cols.length],
      life: 0.18 + Math.random() * 0.18,
      maxLife: 0.36,
      gravity: 220,
    });
  }
}

function spawnShartParticles(x, y) {
  const cols = ["#713f12", "#854d0e", "#422006", "#65a30d", "#a3e635", "#3f6212"];
  for (let i = 0; i < 64; i++) {
    const ang = Math.random() * Math.PI * 2;
    const spd = 70 + Math.random() * 380;
    fxParticles.push({
      x: x + (Math.random() - 0.5) * 24,
      y: y + (Math.random() - 0.5) * 24,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd - 110,
      size: 8 + Math.random() * 14,
      color: cols[Math.floor(Math.random() * cols.length)],
      life: 0.6 + Math.random() * 0.7,
      maxLife: 1.3,
      gravity: 420,
    });
  }
}

function drawFrame(state, timeSec) {
  ctx.save();
  if (screenShake > 0.2) {
    ctx.translate((Math.random() - 0.5) * screenShake * 1.4, (Math.random() - 0.5) * screenShake * 1.4);
  }

  const themeId = state.config.themeId ?? 0;

  // 1. Exact FIELD0..10.PCX arena background
  const bgImg = fieldImages.get(themeId);
  if (bgImg && bgImg.complete && bgImg.naturalWidth > 0) {
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(bgImg, 0, 0, CANVAS_W, CANVAS_H);
  } else {
    ctx.fillStyle = "#165c1f";
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  }

  // 2. Exact VALUELST.RES 1997 Top Scoreboard Bar (2x5 player grid on left + digital clock on right!)
  drawAuthenticTopHud(state, timeSec);

  // 3. Exact TILES0..10.ANI Solid Walls, Bricks, & Sudden Death Blocks
  const tSheet = tileSheets.get(themeId);
  const tilesReady = tSheet && tSheet.complete && tSheet.naturalWidth > 0;
  ctx.imageSmoothingEnabled = false;

  for (let ty = 0; ty < GRID_ROWS; ty++) {
    for (let tx = 0; tx < GRID_COLS; tx++) {
      const tile = state.grid[ty * GRID_COLS + tx];
      if (tile === TILE_EMPTY) continue;
      const x = ORIGIN_X + tx * TILE_W;
      const y = ORIGIN_Y + ty * TILE_H;

      if (tilesReady) {
        if (tile === TILE_WALL || tile === TILE_SUDDEN_DEATH) {
          ctx.drawImage(tSheet, 0, 0, 40, 36, x, y, TILE_W, TILE_H);
        } else if (tile === TILE_BRICK) {
          ctx.drawImage(tSheet, 40, 0, 40, 36, x, y, TILE_W, TILE_H);
        }
      } else {
        ctx.fillStyle = tile === TILE_BRICK ? "#a85a3a" : "#55606e";
        ctx.fillRect(x, y, TILE_W, TILE_H);
      }
    }
  }

  // 3.5 UZI Brick Crack Overlays (bricks take 5 UZI bullets to destroy!)
  if (Array.isArray(state.brickCracks) && state.brickCracks.length > 0) {
    ctx.save();
    for (const bc of state.brickCracks) {
      if (state.grid[bc.ty * GRID_COLS + bc.tx] !== TILE_BRICK) continue;
      const bx = ORIGIN_X + bc.tx * TILE_W;
      const by = ORIGIN_Y + bc.ty * TILE_H;
      const lvl = Math.min(4, Math.max(1, bc.hits));
      ctx.strokeStyle = "rgba(10, 8, 12, 0.85)";
      ctx.lineWidth = 2.5 + lvl * 0.4;
      ctx.beginPath();
      ctx.moveTo(bx + TILE_W * 0.2, by + TILE_H * 0.25);
      ctx.lineTo(bx + TILE_W * 0.48, by + TILE_H * 0.48);
      if (lvl >= 2) {
        ctx.lineTo(bx + TILE_W * 0.78, by + TILE_H * 0.3);
        ctx.moveTo(bx + TILE_W * 0.48, by + TILE_H * 0.48);
        ctx.lineTo(bx + TILE_W * 0.35, by + TILE_H * 0.82);
      }
      if (lvl >= 3) {
        ctx.moveTo(bx + TILE_W * 0.48, by + TILE_H * 0.48);
        ctx.lineTo(bx + TILE_W * 0.82, by + TILE_H * 0.76);
      }
      if (lvl >= 4) {
        ctx.moveTo(bx + TILE_W * 0.15, by + TILE_H * 0.65);
        ctx.lineTo(bx + TILE_W * 0.62, by + TILE_H * 0.18);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // 4. Exact XBRICK0..10.ANI Disintegrating Brick Animations
  for (const eb of explodingBricks) {
    const xSheet = xbrickSheets.get(eb.themeId);
    if (xSheet && xSheet.complete && xSheet.naturalWidth > 0) {
      const totalFrames = Math.max(1, Math.floor(xSheet.naturalWidth / 40));
      const fIdx = Math.min(totalFrames - 1, Math.floor((eb.age / eb.duration) * totalFrames));
      ctx.drawImage(
        xSheet,
        fIdx * 40,
        0,
        40,
        36,
        ORIGIN_X + eb.tx * TILE_W,
        ORIGIN_Y + eb.ty * TILE_H,
        TILE_W,
        TILE_H
      );
    }
  }

  // 5. Exact POW*.PCX Power-up Tiles
  for (const pu of state.powerups) {
    const x = ORIGIN_X + pu.tx * TILE_W;
    const y = ORIGIN_Y + pu.ty * TILE_H;
    const pulse = 1 + Math.sin(timeSec * 7 + pu.tx + pu.ty) * 0.035;
    const w = TILE_W * pulse;
    const h = TILE_H * pulse;
    const img = powerupImages.get(pu.type);
    if (img && img.complete && img.naturalWidth > 0) {
      ctx.drawImage(img, x + (TILE_W - w) / 2, y + (TILE_H - h) / 2, w, h);
    }
  }

  // 6. Exact FLAME.ANI Explosions
  for (const f of state.flames) {
    drawAuthenticFlame(f);
  }

  // 7. Exact BOMBS.ANI & TRIGBOMB.ANI Grounded Bombs
  for (const b of state.bombs) {
    if (!b.flying) drawAuthenticBomb(b, state, timeSec);
  }

  // 8. ALL 24 Exact XPLODE1..17.ANI Dying Players
  for (const dp of dyingPlayers) {
    const dIdx = (dp.deathAnim ?? 0) % DEATH_ANIM_COUNT;
    const dieSheet = getColoredSprite(coloredDies[dIdx], baseSprites.dies[dIdx], dp.color);
    if (dieSheet) {
      const fIdx = Math.min(15, Math.floor((dp.age / dp.duration) * 16));
      const dw = 110 * SCALE;
      const dh = 110 * SCALE;
      const cx = ORIGIN_X + dp.x * TILE_W;
      const cy = ORIGIN_Y + dp.y * TILE_H;
      ctx.drawImage(dieSheet, fIdx * 110, 0, 110, 110, cx - dw / 2, cy + 32 - 95 * SCALE, dw, dh);
    }
  }

  // 9. Exact WALK.ANI / STAND.ANI / CORNER0..7.ANI / SHADOW.ANI Grounded Alive Players (depth-sorted)
  const groundedPlayers = state.players
    .filter((p) => p.alive && !p.flying && !p.carriedById)
    .sort((a, b) => (interpPlayers.get(a.id)?.y ?? a.y) - (interpPlayers.get(b.id)?.y ?? b.y));
  for (const p of groundedPlayers) {
    drawAuthenticPlayer(p, timeSec);
  }

  // 10. Flying (Punched/Thrown/Bouncing) Bombs, Overhead-Carried Players & Flying Players soaring over walls!
  for (const b of state.bombs) {
    if (b.flying) drawAuthenticBomb(b, state, timeSec);
  }
  const overheadPlayers = state.players
    .filter((p) => p.alive && (p.carriedById || p.flying))
    .sort((a, b) => (interpPlayers.get(a.id)?.y ?? a.y) - (interpPlayers.get(b.id)?.y ?? b.y));
  for (const p of overheadPlayers) {
    drawAuthenticPlayer(p, timeSec);
  }

  // 10.5 Revolver Bullets!
  if (Array.isArray(state.bullets) && state.bullets.length > 0) {
    drawBullets(state.bullets);
  }

  // 11. Exact HURRY.ANI Flying Sudden-Death Banner
  if (hurryBannerTimer > 0 && baseSprites.hurry?.complete && baseSprites.hurry.naturalWidth > 0) {
    const progress = 1 - hurryBannerTimer / 2.6;
    const hw = baseSprites.hurry.naturalWidth * SCALE;
    const hh = baseSprites.hurry.naturalHeight * SCALE;
    const hx = -hw + progress * (CANVAS_W + hw * 2);
    const hy = CANVAS_H * 0.48 - hh / 2 + Math.sin(timeSec * 14) * 10;
    ctx.drawImage(baseSprites.hurry, hx, hy, hw, hh);
  }

  // 11.5 Toxic Shart Particles & Nuke Flash
  for (const pt of fxParticles) {
    ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, pt.size * 0.55, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  if (nukeFlash > 0) {
    ctx.fillStyle = `rgba(255, 240, 150, ${Math.min(0.85, nukeFlash)})`;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  }

  // 12. Floating Power-up Popups
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const ft of floatingTexts) {
    ctx.globalAlpha = Math.min(1, ft.life / ft.maxLife);
    ctx.font = "900 24px Georgia, serif";
    ctx.lineWidth = 5;
    ctx.strokeStyle = "rgba(0,0,0,0.9)";
    ctx.strokeText(ft.text, ft.x, ft.y);
    ctx.fillStyle = ft.color;
    ctx.fillText(ft.text, ft.x, ft.y);
  }
  ctx.globalAlpha = 1;

  // 13. Weapon HUD (Single/Dual Revolvers OR UZI SMG) + Global Cowboy Duel Banner!
  const mePlayer = state.players.find((p) => p.id === myPlayerId);
  if (mePlayer && mePlayer.alive && state.phase === "playing") {
    if (mePlayer.hasGun) {
      drawGunCylinderHud(mePlayer, timeSec);
    } else if (mePlayer.hasUzi) {
      drawUziHud(mePlayer);
    }
  }
  if ((state.duelTimer ?? 0) > 0 && state.phase === "playing") {
    drawDuelBanner(state, timeSec);
  }

  ctx.restore();
}

function drawAuthenticFlame(f) {
  const x = ORIGIN_X + f.tx * TILE_W;
  const y = ORIGIN_Y + f.ty * TILE_H;
  if (fieryFlamesCanvas) {
    // Crisp 0.33s burst: explodes immediately to full beam and shrinks briskly with zero linger
    const norm = 1 - Math.max(0, Math.min(1, f.timer / 0.33));
    const seq = [2, 4, 4, 3, 2, 1, 0];
    const frameIdx = seq[Math.min(seq.length - 1, Math.floor(norm * seq.length))];
    const row = FLAME_ROW[f.kind] ?? 0;
    ctx.drawImage(fieryFlamesCanvas, frameIdx * 40, row * 36, 40, 36, x, y, TILE_W, TILE_H);
  } else {
    ctx.fillStyle = "#f97316";
    ctx.fillRect(x, y, TILE_W, TILE_H);
  }
}

function drawAuthenticBomb(b, state, timeSec) {
  const ib = interpBombs.get(b.id) || { x: b.x, y: b.y };
  const cx = ORIGIN_X + ib.x * TILE_W;
  const cy = ORIGIN_Y + ib.y * TILE_H;
  const owner = state.players.find((p) => p.id === b.ownerId);
  const colorId = owner ? owner.color : 1;

  const isBouncing = b.flying && (b.bounceCount ?? 0) > 0;
  const fp = Math.max(0, Math.min(1, b.flyProgress ?? 0));
  const peakHeight = !b.flying ? 0 : isBouncing ? Math.max(46, 78 - b.bounceCount * 6) : 95;
  const arcHeight = b.flying ? Math.sin(fp * Math.PI) * peakHeight : 0;

  // Squash & stretch during obstacle bounces!
  let scaleX = 1;
  let scaleY = 1;
  if (isBouncing) {
    if (fp < 0.22) {
      const sq = 1 - fp / 0.22;
      scaleX = 1 + sq * 0.28;
      scaleY = 1 - sq * 0.24;
    } else if (fp > 0.82) {
      const sq = (fp - 0.82) / 0.18;
      scaleX = 1 + sq * 0.2;
      scaleY = 1 - sq * 0.16;
    } else {
      const lift = Math.sin(fp * Math.PI);
      scaleX = 1 - lift * 0.08;
      scaleY = 1 + lift * 0.12;
    }
  }

  if (baseSprites.shadow?.complete && baseSprites.shadow.naturalWidth > 0) {
    const heightScale = Math.max(0.58, 1 - arcHeight / 210);
    const sw = baseSprites.shadow.naturalWidth * SCALE * 0.95 * heightScale;
    const sh = baseSprites.shadow.naturalHeight * SCALE * 0.95 * heightScale;
    ctx.drawImage(baseSprites.shadow, cx - sw / 2, cy + 10, sw, sh);
  }

  const urgency = Math.max(0, 1 - b.fuse / Math.max(0.5, b.maxFuse));
  const dw = 40 * SCALE * scaleX;
  const dh = 40 * SCALE * scaleY;
  const drawX = cx - dw / 2;
  const drawY = cy - dh * 0.54 - arcHeight;

  if (b.trigger) {
    const tSheet = getColoredSprite(coloredTrigBombs, baseSprites.trigbomb, colorId, 0.95);
    if (tSheet) {
      const fIdx = Math.floor(timeSec * 12) % 7;
      ctx.drawImage(tSheet, fIdx * 40, 0, 40, 40, drawX, drawY - 2, dw, dh);
      return;
    }
  }

  const bSheet = getColoredSprite(coloredBombs, baseSprites.bombs, colorId, 0.72);
  if (bSheet) {
    if (b.jelly) {
      const fIdx = Math.floor(timeSec * 14) % 7;
      ctx.drawImage(bSheet, fIdx * 40, 40, 40, 40, drawX, drawY, dw, dh);
    } else {
      const rate = 8 + urgency * 18;
      const raw = Math.floor(timeSec * rate) % 10;
      const pingPong = raw < 6 ? raw : 10 - raw;
      const fIdx = Math.min(9, pingPong);
      ctx.drawImage(bSheet, fIdx * 40, 0, 40, 40, drawX, drawY, dw, dh);
    }
  }
}

function drawBullets(bullets) {
  ctx.save();
  for (const bl of bullets) {
    const bx = ORIGIN_X + bl.x * TILE_W;
    const by = ORIGIN_Y + bl.y * TILE_H;
    const spd = Math.hypot(bl.vx, bl.vy) || 1;
    const nx = bl.vx / spd;
    const ny = bl.vy / spd;
    const isUzi = bl.weapon === "uzi";

    const streakLen = isUzi ? 26 : 36;
    const grad = ctx.createLinearGradient(bx - nx * streakLen, by - ny * streakLen, bx, by);
    grad.addColorStop(0, "rgba(251, 146, 60, 0)");
    grad.addColorStop(1, isUzi ? "rgba(253, 186, 116, 0.92)" : "rgba(254, 240, 138, 0.96)");
    ctx.strokeStyle = grad;
    ctx.lineWidth = isUzi ? 4.5 : 7;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(bx - nx * streakLen, by - ny * streakLen);
    ctx.lineTo(bx, by);
    ctx.stroke();

    ctx.fillStyle = isUzi ? "#fde68a" : "#fef9c3";
    ctx.beginPath();
    ctx.arc(bx, by, isUzi ? 4.2 : 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = isUzi ? "#ea580c" : "#f97316";
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }
  ctx.restore();
}

function drawSingleRevolverAt(x, y, rot, flipY) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(1, flipY);
  // Grip
  ctx.fillStyle = "#7c2d12";
  ctx.strokeStyle = "#09090b";
  ctx.lineWidth = 2;
  ctx.fillRect(-10, 2, 9, 13);
  ctx.strokeRect(-10, 2, 9, 13);
  // Cylinder
  ctx.fillStyle = "#94a3b8";
  ctx.fillRect(-4, -5, 11, 9);
  ctx.strokeRect(-4, -5, 11, 9);
  // Silver barrel
  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(5, -6, 17, 6);
  ctx.strokeRect(5, -6, 17, 6);
  ctx.restore();
}

function drawHeldRevolver(cx, cy, dir, arcHeight, gunCount = 1) {
  let ox = 0;
  let oy = -14 - arcHeight;
  let rot = 0;
  let flipY = 1;
  let px = 0;
  let py = 0;
  if (dir === "right") {
    ox = 30;
    rot = 0;
    py = 14;
  } else if (dir === "left") {
    ox = -30;
    rot = Math.PI;
    flipY = -1;
    py = 14;
  } else if (dir === "up") {
    ox = 16;
    oy = -34 - arcHeight;
    rot = -Math.PI / 2;
    px = -32;
  } else {
    ox = 18;
    oy = -4 - arcHeight;
    rot = Math.PI / 2;
    px = -36;
  }

  if (gunCount >= 2) {
    if (dir === "left" || dir === "right") {
      drawSingleRevolverAt(cx + ox, cy + oy - 11, rot, flipY);
      drawSingleRevolverAt(cx + ox + (dir === "right" ? 4 : -4), cy + oy + 12, rot, flipY);
    } else {
      drawSingleRevolverAt(cx + ox, cy + oy, rot, flipY);
      drawSingleRevolverAt(cx + ox + px, cy + oy, rot, -flipY);
    }
  } else {
    drawSingleRevolverAt(cx + ox, cy + oy, rot, flipY);
  }
}

function drawHeldUzi(cx, cy, dir, arcHeight) {
  ctx.save();
  let ox = 0;
  let oy = -14 - arcHeight;
  let rot = 0;
  let flipY = 1;
  if (dir === "right") { ox = 28; rot = 0; }
  else if (dir === "left") { ox = -28; rot = Math.PI; flipY = -1; }
  else if (dir === "up") { ox = 16; oy = -34 - arcHeight; rot = -Math.PI / 2; }
  else { ox = 18; oy = -4 - arcHeight; rot = Math.PI / 2; }

  ctx.translate(cx + ox, cy + oy);
  ctx.rotate(rot);
  ctx.scale(1, flipY);
  ctx.strokeStyle = "#09090b";
  ctx.lineWidth = 2;

  // Compact black UZI receiver body
  ctx.fillStyle = "#1e293b";
  ctx.fillRect(-10, -7, 25, 11);
  ctx.strokeRect(-10, -7, 25, 11);

  // Extended vertical box magazine
  ctx.fillStyle = "#334155";
  ctx.fillRect(-2, 4, 8, 17);
  ctx.strokeRect(-2, 4, 8, 17);

  // Short stubby barrel + rail highlight
  ctx.fillStyle = "#64748b";
  ctx.fillRect(15, -5, 10, 5);
  ctx.strokeRect(15, -5, 10, 5);
  ctx.fillStyle = "#94a3b8";
  ctx.fillRect(-7, -5, 19, 3);
  ctx.restore();
}

function drawCylinderDrum(drumX, drumY, drumR, chambersSlice, activeIdx, isSpinning, isMystery, timeSec) {
  ctx.fillStyle = "#334155";
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(drumX, drumY, drumR, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#0f172a";
  ctx.beginPath();
  ctx.arc(drumX, drumY, drumR * 0.2, 0, Math.PI * 2);
  ctx.fill();

  // Top hammer indicator triangle
  ctx.fillStyle = "#ef4444";
  ctx.beginPath();
  ctx.moveTo(drumX, drumY - drumR - 1);
  ctx.lineTo(drumX - 6, drumY - drumR - 10);
  ctx.lineTo(drumX + 6, drumY - drumR - 10);
  ctx.closePath();
  ctx.fill();

  const spinAngle = isSpinning ? timeSec * 28 : 0;
  const ringR = drumR * 0.58;
  const chR = drumR * 0.23;
  for (let i = 0; i < 6; i++) {
    const rel = (i - activeIdx + 6) % 6;
    const angle = -Math.PI / 2 + (rel * Math.PI * 2) / 6 + spinAngle;
    const chX = drumX + Math.cos(angle) * ringR;
    const chY = drumY + Math.sin(angle) * ringR;
    const loaded = Boolean(chambersSlice[i]);

    ctx.beginPath();
    ctx.arc(chX, chY, chR, 0, Math.PI * 2);
    if (isMystery || isSpinning) {
      ctx.fillStyle = "#1e293b";
      ctx.fill();
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.fillStyle = "#38bdf8";
      ctx.font = "900 11px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("?", chX, chY + 1);
    } else if (loaded) {
      ctx.fillStyle = "#facc15";
      ctx.fill();
      ctx.strokeStyle = "#78350f";
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.fillStyle = "#b45309";
      ctx.beginPath();
      ctx.arc(chX, chY, chR * 0.34, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = "#090d16";
      ctx.fill();
      ctx.strokeStyle = "#475569";
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
  }
}

function drawGunCylinderHud(me, timeSec) {
  const isDual = (me.gunCount ?? 1) >= 2;
  const totalSlots = isDual ? 12 : 6;
  const chambers = Array.isArray(me.gunChambers) ? me.gunChambers : Array.from({ length: totalSlots }, () => false);
  const loadedCount = chambers.filter(Boolean).length;
  const activeIdx = (me.gunIndex ?? 0) % 6;
  const isSpinning = (me.gunSpinTimer ?? 0) > 0;
  const isMystery = Boolean(me.gunSpun);

  const panelX = 24;
  const panelY = CANVAS_H - 134;
  const panelW = isDual ? 452 : 365;
  const panelH = 112;

  ctx.save();
  ctx.fillStyle = "rgba(8, 11, 20, 0.88)";
  ctx.strokeStyle = isDual ? "#fb923c" : "#facc15";
  ctx.lineWidth = 3;
  roundRect(ctx, panelX, panelY, panelW, panelH, 12);
  ctx.fill();
  ctx.stroke();

  if (isDual) {
    drawCylinderDrum(panelX + 52, panelY + 58, 36, chambers.slice(0, 6), activeIdx, isSpinning, isMystery, timeSec);
    drawCylinderDrum(panelX + 134, panelY + 58, 36, chambers.slice(6, 12), activeIdx, isSpinning, isMystery, timeSec);
  } else {
    drawCylinderDrum(panelX + 58, panelY + 56, 40, chambers.slice(0, 6), activeIdx, isSpinning, isMystery, timeSec);
  }

  const infoX = isDual ? panelX + 188 : panelX + 114;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = "900 19px Georgia, serif";
  ctx.fillStyle = "#ffe619";
  ctx.fillText(`${isDual ? "DUAL REVOLVERS" : "REVOLVER"}  ${loadedCount}/${totalSlots}`, infoX, panelY + 26);

  ctx.font = "800 13px 'Segoe UI', sans-serif";
  ctx.fillStyle = me.reloadCheckActive ? "#facc15" : isMystery ? "#38bdf8" : "#cbd5e1";
  ctx.fillText(
    me.reloadCheckActive
      ? `PRESS [${formatKeyCode(keybinds.detonate)}] IN GOLD ZONE!`
      : isSpinning
        ? "SPINNING CYLINDER..."
        : isMystery
          ? "CHAMBERS RANDOMIZED (?)"
          : `CHAMBER #${activeIdx + 1} READY`,
    infoX,
    panelY + 50
  );

  if (me.reloadCheckActive) {
    drawSkillcheckBar(infoX, panelY + 67, panelX + panelW - infoX - 16, 24, localReloadPos, me.reloadCheckZoneStart ?? 0.45, me.reloadCheckZoneEnd ?? 0.67);
  } else {
    ctx.font = "700 13px 'Segoe UI', sans-serif";
    ctx.fillStyle = "#e2e8f0";
    ctx.fillText(`[${formatKeyCode(keybinds.bomb)}] Shoot   [${formatKeyCode(keybinds.detonate)}] Reload`, infoX, panelY + 75);
    ctx.fillStyle = "#fca5a5";
    ctx.fillText(`[${formatKeyCode(keybinds.action)}] Spin   [${formatKeyCode(keybinds.roulette)}] Roulette`, infoX, panelY + 95);
  }
  ctx.restore();
}

function drawUziHud(me) {
  const ammo = me.uziAmmo ?? 0;
  const mags = me.uziMags ?? 0;
  const reloading = (me.uziReloadTimer ?? 0) > 0;

  const panelX = 24;
  const panelY = CANVAS_H - 128;
  const panelW = 365;
  const panelH = 106;

  ctx.save();
  ctx.fillStyle = "rgba(8, 14, 20, 0.9)";
  ctx.strokeStyle = "#4ade80";
  ctx.lineWidth = 3;
  roundRect(ctx, panelX, panelY, panelW, panelH, 12);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = "900 20px Georgia, serif";
  ctx.fillStyle = "#4ade80";
  ctx.fillText(`UZI SMG   ${ammo} / 32`, panelX + 16, panelY + 24);

  ctx.textAlign = "right";
  ctx.font = "800 13px 'Segoe UI', sans-serif";
  ctx.fillStyle = mags > 0 ? "#fde047" : "#f87171";
  ctx.fillText(mags > 0 ? `SPARE MAGS: ${mags}` : "FINAL MAG!", panelX + panelW - 16, panelY + 24);

  // 32-round visual ammo strip
  const barX = panelX + 16;
  const barY = panelY + 44;
  const barW = panelW - 32;
  const segW = barW / 32;
  for (let i = 0; i < 32; i++) {
    ctx.fillStyle = reloading ? "#38bdf8" : i < ammo ? (ammo <= 6 ? "#ef4444" : "#facc15") : "#1e293b";
    ctx.fillRect(barX + i * segW + 1, barY, Math.max(2, segW - 2.5), 18);
  }

  ctx.textAlign = "left";
  ctx.font = "700 13px 'Segoe UI', sans-serif";
  ctx.fillStyle = reloading ? "#38bdf8" : ammo === 0 ? "#f87171" : "#e2e8f0";
  ctx.fillText(
    reloading
      ? "RELOADING FULL 32-ROUND MAG..."
      : ammo === 0
        ? `PRESS [${formatKeyCode(keybinds.detonate)}] TO RELOAD MAGAZINE!`
        : `Hold [${formatKeyCode(keybinds.bomb)}] Rapid Fire   [${formatKeyCode(keybinds.detonate)}] Reload Full Mag`,
    panelX + 16,
    panelY + 84
  );
  ctx.restore();
}

function drawDuelBanner(state, timeSec) {
  const t = state.duelTimer ?? 0;
  if (t <= 0) return;

  const isDraw = t <= 0.8;
  const label = t > 2.8 ? "3" : t > 1.8 ? "2" : t > 0.8 ? "1" : "🤠 DRAW!!";
  const pulse = 1 + Math.sin(timeSec * 22) * (isDraw ? 0.09 : 0.04);

  ctx.save();
  ctx.translate(CANVAS_W / 2, 178);
  ctx.scale(pulse, pulse);

  ctx.fillStyle = isDraw ? "rgba(153, 27, 27, 0.92)" : "rgba(12, 10, 18, 0.86)";
  ctx.strokeStyle = isDraw ? "#fde047" : "#f59e0b";
  ctx.lineWidth = 4;
  roundRect(ctx, -210, -54, 420, 108, 14);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "900 16px Georgia, serif";
  ctx.fillStyle = "#fde68a";
  const sub = state.duelStarterName ? `HIGH NOON DUEL · ${state.duelStarterName.toUpperCase()}` : "HIGH NOON COWBOY DUEL";
  ctx.fillText(sub, 0, -28);

  ctx.font = isDraw ? "900 50px Georgia, serif" : "900 58px Georgia, serif";
  ctx.lineWidth = 6;
  ctx.strokeStyle = "rgba(0,0,0,0.92)";
  ctx.strokeText(label, 0, 18);
  ctx.fillStyle = isDraw ? "#fef08a" : "#ff8c1a";
  ctx.fillText(label, 0, 18);
  ctx.restore();
}

function drawSkillcheckBar(x, y, w, h, pos, zoneStart, zoneEnd) {
  ctx.save();
  ctx.fillStyle = "#090d16";
  ctx.strokeStyle = "#94a3b8";
  ctx.lineWidth = 2;
  roundRect(ctx, x, y, w, h, 5);
  ctx.fill();
  ctx.stroke();

  // Glowing gold sweet-spot zone!
  const zx = x + Math.max(0, Math.min(1, zoneStart)) * w;
  const zw = Math.max(8, (Math.min(1, zoneEnd) - Math.max(0, zoneStart)) * w);
  ctx.fillStyle = "rgba(250, 204, 21, 0.9)";
  ctx.fillRect(zx, y + 2, zw, h - 4);
  ctx.fillStyle = "#fef9c3";
  ctx.fillRect(zx + zw * 0.35, y + 2, zw * 0.3, h - 4);

  // Moving razor needle
  const nx = x + Math.max(0, Math.min(1, pos)) * w;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(nx - 2.5, y - 3, 5, h + 6);
  ctx.strokeStyle = "#ef4444";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(nx - 2.5, y - 3, 5, h + 6);
  ctx.restore();
}

function drawSlapSwoosh(cx, cy, dir, progress, arcHeight) {
  ctx.save();
  let ox = 0;
  let oy = -18 - arcHeight;
  let baseAngle = 0;
  if (dir === "right") { ox = 34; baseAngle = 0; }
  else if (dir === "left") { ox = -34; baseAngle = Math.PI; }
  else if (dir === "up") { oy = -52 - arcHeight; baseAngle = -Math.PI / 2; }
  else { oy = 14 - arcHeight; baseAngle = Math.PI / 2; }

  ctx.translate(cx + ox, cy + oy);
  ctx.rotate(baseAngle);
  const alpha = Math.max(0, 1 - progress * 0.85);
  ctx.globalAlpha = alpha;

  // Sweeping comic slap motion arc
  const startA = -1.15 + progress * 1.4;
  const endA = startA + 1.1;
  ctx.strokeStyle = "#f472b6";
  ctx.lineWidth = 7;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(-10, 0, 34, startA, endA);
  ctx.stroke();

  ctx.strokeStyle = "#fef08a";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(-10, 0, 26, startA + 0.15, endA - 0.1);
  ctx.stroke();

  // Comic open palm at the tip of the arc
  const handX = -10 + Math.cos(endA) * 34;
  const handY = Math.sin(endA) * 34;
  ctx.fillStyle = "#fde68a";
  ctx.strokeStyle = "#09090b";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(handX, handY, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawAuthenticPlayer(p, timeSec) {
  const ip = interpPlayers.get(p.id) || { x: p.x, y: p.y, animFrame: 0, cornerFrame: 0, dir: p.dir, moving: p.moving };
  const isCarried = Boolean(p.carriedById);
  const carrierIp = isCarried ? interpPlayers.get(p.carriedById) : null;
  const baseX = carrierIp ? carrierIp.x : ip.x;
  const baseY = carrierIp ? carrierIp.y : ip.y;
  const wiggleX = isCarried ? Math.sin(timeSec * 24) * 3 : 0;
  const cx = ORIGIN_X + baseX * TILE_W + wiggleX;
  const cy = ORIGIN_Y + baseY * TILE_H;

  ctx.save();
  if (p.disease === "invisible") {
    ctx.globalAlpha = p.id === myPlayerId ? 0.42 : 0.08;
  } else if (p.invulnTimer > 0 && Math.floor(timeSec * 14) % 2 === 0) {
    ctx.globalAlpha = 0.6;
  }

  // Exact ground shadow from SHADOW.ANI (skip when held overhead on top of another player)
  if (!isCarried && baseSprites.shadow?.complete && baseSprites.shadow.naturalWidth > 0) {
    const sw = baseSprites.shadow.naturalWidth * SCALE;
    const sh = baseSprites.shadow.naturalHeight * SCALE;
    ctx.drawImage(baseSprites.shadow, cx - sw / 2, cy + 12, sw, sh);
  }

  // Height offset for thrown/punched parabolic arc OR being held overhead by another player!
  const arcHeight = isCarried
    ? 78 + Math.sin(timeSec * 18) * 3
    : p.flying
      ? Math.sin((p.flyProgress ?? 0) * Math.PI) * 110
      : 0;

  // Disease toxic aura
  if (p.disease !== "none" && p.disease !== "invisible") {
    ctx.strokeStyle = "#c084fc";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy - 10 - arcHeight, 42 + Math.sin(timeSec * 10) * 4, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Subtle gold marker under local player's feet
  if (p.id === myPlayerId && !p.flying && !isCarried) {
    ctx.strokeStyle = "rgba(255, 230, 25, 0.85)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(cx, cy + 28, 30, 13, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  const dirRow = DIR_ROW[ip.dir] ?? 2;
  const drawW = 110 * SCALE;
  const drawH = 110 * SCALE;
  const drawX = cx - 55 * SCALE;
  const drawY = cy + 32 - 94 * SCALE - arcHeight;

  // Priority: Flying/Carried -> Punch -> Kick -> Carrying Bomb (BOMBWALK) -> Cornered (CORNER0..7) -> Walk -> Stand
  if (p.flying || isCarried) {
    const walkSheet = getColoredSprite(coloredWalk, baseSprites.walk, p.color);
    if (walkSheet) {
      const fIdx = Math.floor(ip.animFrame) % 15;
      ctx.drawImage(walkSheet, fIdx * 110, dirRow * 110, 110, 110, drawX, drawY, drawW, drawH);
    }
  } else if (p.actionAnim === "slap" && p.actionTimer > 0) {
    const pSheet = getColoredSprite(coloredPunch, baseSprites.punch, p.color);
    const slapProgress = Math.max(0, Math.min(1, 1 - p.actionTimer / 0.24));
    if (pSheet) {
      const fIdx = Math.min(9, Math.floor(slapProgress * 10));
      const pw = 74 * SCALE;
      const ph = 74 * SCALE;
      ctx.drawImage(pSheet, fIdx * 74, dirRow * 74, 74, 74, cx - pw / 2, cy + 32 - ph - arcHeight, pw, ph);
    }
    drawSlapSwoosh(cx, cy, ip.dir, slapProgress, arcHeight);
  } else if (p.actionAnim === "punch" && p.actionTimer > 0) {
    const pSheet = getColoredSprite(coloredPunch, baseSprites.punch, p.color);
    if (pSheet) {
      const fIdx = Math.min(9, Math.floor((1 - p.actionTimer / 0.22) * 10));
      const pw = 74 * SCALE;
      const ph = 74 * SCALE;
      ctx.drawImage(pSheet, fIdx * 74, dirRow * 74, 74, 74, cx - pw / 2, cy + 32 - ph - arcHeight, pw, ph);
    }
  } else if (p.actionAnim === "kick" && p.actionTimer > 0) {
    const kSheet = getColoredSprite(coloredKick, baseSprites.kick, p.color);
    if (kSheet) {
      const fIdx = Math.min(9, Math.floor((1 - p.actionTimer / 0.22) * 10));
      const kw = 52 * SCALE;
      const kh = 66 * SCALE;
      ctx.drawImage(kSheet, fIdx * 52, dirRow * 66, 52, 66, cx - kw / 2, cy + 32 - kh - arcHeight, kw, kh);
    }
  } else if (p.carryingBomb) {
    const bwSheet = getColoredSprite(coloredBombwalk, baseSprites.bombwalk, p.color);
    if (bwSheet) {
      const fIdx = ip.moving ? Math.floor(ip.animFrame) % 15 : 0;
      const bw = 74 * SCALE;
      const bh = 146 * SCALE;
      ctx.drawImage(bwSheet, fIdx * 74, dirRow * 146, 74, 146, cx - bw / 2, cy + 32 - 135 * SCALE - arcHeight, bw, bh);
    }
  } else if (p.cornered && !ip.moving) {
    const animIdx = (p.cornerAnim ?? 0) % 8;
    const cSheet = getColoredSprite(coloredCorners[animIdx], baseSprites.corners[animIdx], p.color);
    if (cSheet) {
      const fIdx = Math.floor(ip.cornerFrame) % 16;
      ctx.drawImage(cSheet, fIdx * 110, 0, 110, 110, drawX, drawY, drawW, drawH);
    }
  } else if (ip.moving) {
    const walkSheet = getColoredSprite(coloredWalk, baseSprites.walk, p.color);
    if (walkSheet) {
      const fIdx = Math.floor(ip.animFrame) % 15;
      ctx.drawImage(walkSheet, fIdx * 110, dirRow * 110, 110, 110, drawX, drawY, drawW, drawH);
    }
  } else {
    const standSheet = getColoredSprite(coloredStand, baseSprites.stand, p.color);
    if (standSheet) {
      ctx.drawImage(standSheet, dirRow * 110, 0, 110, 110, drawX, drawY, drawW, drawH);
    }
  }

  // Draw held Revolver(s) or UZI SMG in hand!
  if (!p.carryingBomb) {
    if (p.hasGun) {
      drawHeldRevolver(cx, cy, ip.dir, arcHeight, p.gunCount ?? 1);
    } else if (p.hasUzi) {
      drawHeldUzi(cx, cy, ip.dir, arcHeight);
    }
  }

  // Crisp Nameplate
  ctx.font = "800 15px 'Segoe UI', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const tagText = p.disease !== "none" ? `☠ ${p.name}` : p.name;
  const textW = ctx.measureText(tagText).width + 14;
  ctx.fillStyle = "rgba(6, 8, 14, 0.78)";
  roundRect(ctx, cx - textW / 2, cy - 118 - arcHeight, textW, 21, 5);
  ctx.fill();
  ctx.fillStyle = p.id === myPlayerId ? "#ffe619" : "#f8fafc";
  ctx.fillText(tagText, cx, cy - 107 - arcHeight);

  // Floating overhead Reload Skillcheck bar right above local player's head!
  if (p.id === myPlayerId && p.reloadCheckActive) {
    const bw = 112;
    const bh = 16;
    drawSkillcheckBar(
      cx - bw / 2,
      cy - 144 - arcHeight,
      bw,
      bh,
      localReloadPos,
      p.reloadCheckZoneStart ?? 0.45,
      p.reloadCheckZoneEnd ?? 0.67
    );
  }

  ctx.restore();
}

function drawKFontText(text, rightOrCenterX, topY, scaleFactor, align = "center") {
  const kf = baseSprites.kfont;
  if (!kf || !kf.complete || kf.naturalWidth === 0) return false;
  const charW = 20 * scaleFactor;
  const charH = 28 * scaleFactor;
  const step = 18 * scaleFactor;
  const totalW = text.length * step;
  let startX = align === "right" ? rightOrCenterX - totalW : align === "center" ? rightOrCenterX - totalW / 2 : rightOrCenterX;
  ctx.imageSmoothingEnabled = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const idx = ch === ":" ? 10 : ch >= "0" && ch <= "9" ? ch.charCodeAt(0) - 48 : -1;
    if (idx >= 0) {
      ctx.drawImage(kf, idx * 20, 0, 20, 28, startX + i * step, topY, charW, charH);
    }
  }
  return true;
}

// =========================================================================
// EXACT 1997 VALUELST.RES TOP SCOREBOARD BAR (with real KFACE.ANI & KFONT.ANI!)
// =========================================================================
function drawAuthenticTopHud(state, timeSec) {
  ctx.save();
  ctx.fillStyle = "#000000";
  ctx.fillRect(16, 13, 1408, 82);

  const colXs = [10, 110, 210, 310, 410].map((v) => Math.round(v * SCALE));
  const rowYs = [Math.round(6 * SCALE), Math.round(25 * SCALE)];
  const cellW = Math.round(96 * SCALE);

  const players = state.players.slice(0, 10);
  players.forEach((p, idx) => {
    const col = idx % 5;
    const row = Math.floor(idx / 5);
    const sx = colXs[col];
    const sy = rowYs[row];
    const isAlive = p.alive || state.phase === "lobby";

    ctx.globalAlpha = isAlive ? 1.0 : 0.36;

    const kfSheet = getColoredSprite(coloredKface, baseSprites.kface, p.color);
    if (kfSheet) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(kfSheet, 2 * 40, 0, 40, 40, sx, sy, 38, 38);
      ctx.imageSmoothingEnabled = false;
    } else {
      const pal = PLAYER_COLORS[p.color] || PLAYER_COLORS[0];
      ctx.fillStyle = pal.body;
      ctx.beginPath();
      ctx.arc(sx + 18, sy + 19, 14, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = "800 17px 'Segoe UI', sans-serif";
    ctx.fillStyle = p.id === myPlayerId ? "#ffe619" : "#e2e8f0";
    const shortName = p.name.length > 8 ? p.name.slice(0, 7) + "…" : p.name;
    ctx.fillText(shortName, sx + 42, sy + 20);

    // Draw player win score using exact KFONT.ANI bitmap digits!
    if (!drawKFontText(String(p.wins), sx + cellW - 4, sy + 5, 1.05, "right")) {
      ctx.textAlign = "right";
      ctx.font = "900 22px 'Cascadia Code', Consolas, monospace";
      ctx.fillStyle = "#ffe619";
      ctx.fillText(String(p.wins), sx + cellW - 6, sy + 20);
    }

    if (!isAlive) {
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(sx + 4, sy + 4);
      ctx.lineTo(sx + 34, sy + 34);
      ctx.moveTo(sx + 34, sy + 4);
      ctx.lineTo(sx + 4, sy + 34);
      ctx.stroke();
    }

    ctx.globalAlpha = 1;
  });

  // Far-Right Digital Clock at exact VALUELST.RES coordinate (525, 36) using REAL KFONT.ANI digits!
  const timerX = Math.round(525 * SCALE);
  const secs = Math.max(0, Math.ceil(state.timeRemaining));
  const mm = Math.floor(secs / 60);
  const ss = String(secs % 60).padStart(2, "0");
  const clockStr = `${mm}:${ss}`;
  const blink = state.suddenDeath && Math.floor(timeSec * 6) % 2 === 0;

  if (!blink) {
    if (!drawKFontText(clockStr, timerX + 108, 22, 2.05, "center")) {
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "900 50px 'Cascadia Code', Consolas, monospace";
      ctx.fillStyle = state.suddenDeath ? "#ff2a2a" : "#ffe619";
      ctx.fillText(clockStr, timerX + 108, 52);
    }
  } else {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "900 32px Georgia, serif";
    ctx.fillStyle = "#ff2a2a";
    ctx.fillText("HURRY!", timerX + 108, 52);
  }

  ctx.restore();
}

function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

// =========================================================================
// CLASSIC MAIN MENU & SIDEBAR EVENT WIRING
// =========================================================================
for (const btn of document.querySelectorAll(".classic-menu-btn")) {
  btn.addEventListener("mouseenter", () => audio.play("menu_hover"));
}

document.getElementById("btn-quick-ai").addEventListener("click", () => createRoom(true));
document.getElementById("btn-create-room").addEventListener("click", () => createRoom(false));

document.getElementById("btn-toggle-join").addEventListener("click", () => {
  audio.unlock();
  audio.play("menu_click");
  roomsDrawer.classList.add("hidden");
  joinDrawer.classList.toggle("hidden");
  if (!joinDrawer.classList.contains("hidden")) roomCodeInput.focus();
});
document.getElementById("btn-close-join").addEventListener("click", () => joinDrawer.classList.add("hidden"));

document.getElementById("btn-toggle-rooms").addEventListener("click", () => {
  audio.unlock();
  audio.play("menu_click");
  joinDrawer.classList.add("hidden");
  roomsDrawer.classList.toggle("hidden");
  if (!roomsDrawer.classList.contains("hidden")) refreshPublicRooms();
});
document.getElementById("btn-close-rooms").addEventListener("click", () => roomsDrawer.classList.add("hidden"));

document.getElementById("btn-join-room").addEventListener("click", () => connectToRoom(roomCodeInput.value, false));
document.getElementById("btn-refresh-rooms").addEventListener("click", refreshPublicRooms);
roomCodeInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") connectToRoom(roomCodeInput.value, false);
});

document.getElementById("btn-leave-room").addEventListener("click", leaveRoom);
btnToggleDrawer?.addEventListener("click", () => {
  audio.play("menu_hover");
  gameLayout.classList.toggle("drawer-open");
});
document.getElementById("btn-collapse-drawer")?.addEventListener("click", () => {
  audio.play("menu_hover");
  gameLayout.classList.remove("drawer-open");
});
document.getElementById("btn-copy-link").addEventListener("click", async () => {
  const url = `${window.location.origin}/?room=${encodeURIComponent(currentRoomCode || "")}`;
  try {
    await navigator.clipboard.writeText(url);
    addSystemLog(`Copied invite link: ${url}`);
  } catch {
    addSystemLog(`Share link: ${url}`);
  }
});

btnSoundToggle.addEventListener("click", () => {
  audio.toggleAllMute();
  syncOptionsUI();
});

document.getElementById("btn-fullscreen").addEventListener("click", () => {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
});

btnReady.addEventListener("click", () => {
  audio.play("menu_hover");
  const me = serverState?.players?.find((p) => p.id === myPlayerId);
  sendMsg({ type: "ready", ready: !me?.ready });
});

cfgScheme.addEventListener("change", () => sendMsg({ type: "config", config: { schemeId: cfgScheme.value } }));
cfgTheme.addEventListener("change", () => sendMsg({ type: "config", config: { themeId: Number(cfgTheme.value) } }));
cfgWins.addEventListener("change", () => sendMsg({ type: "config", config: { winsToWin: Number(cfgWins.value) } }));
cfgPublic.addEventListener("change", () => sendMsg({ type: "config", config: { isPublic: cfgPublic.checked } }));
cfgRandomRound?.addEventListener("change", () =>
  sendMsg({ type: "config", config: { randomMapEachRound: cfgRandomRound.checked } })
);
cfgRandomThemeRound?.addEventListener("change", () =>
  sendMsg({ type: "config", config: { randomThemeEachRound: cfgRandomThemeRound.checked } })
);

document.getElementById("btn-random-map")?.addEventListener("click", () => {
  audio.play("menu_click");
  sendMsg({ type: "random_map" });
});
document.getElementById("btn-random-theme")?.addEventListener("click", () => {
  audio.play("menu_click");
  sendMsg({ type: "random_theme" });
});

document.getElementById("btn-add-bot").addEventListener("click", () => {
  audio.play("menu_hover");
  sendMsg({ type: "add_bot" });
});
document.getElementById("btn-remove-bot").addEventListener("click", () => {
  audio.play("menu_hover");
  sendMsg({ type: "remove_bot" });
});
btnStartMatch.addEventListener("click", () => {
  audio.play("menu_click");
  sendMsg({ type: "start" });
});
btnRestartRound.addEventListener("click", () => {
  audio.play("menu_click");
  sendMsg({ type: "restart_round" });
});

// =========================================================================
// IN-GAME RENAME & HOST POWER-UP PROBABILITIES MODAL
// =========================================================================
renameForm?.addEventListener("submit", (e) => {
  e.preventDefault();
  const nextName = (inGameNameInput?.value || "").trim().slice(0, 16);
  if (!nextName) return;
  audio.play("menu_click");
  try {
    localStorage.setItem("ab_callsign", nextName);
  } catch {
    // ignore
  }
  if (playerNameInput) playerNameInput.value = nextName;
  sendMsg({ type: "set_name", name: nextName });
  inGameNameInput?.blur();
});

const POWERUP_ODDS_CATALOG = [
  { key: "bomb", label: "Extra Bomb", def: 26 },
  { key: "flame", label: "Flame Up", def: 26 },
  { key: "skate", label: "Speed Skate", def: 20 },
  { key: "kick", label: "Kick Bombs", def: 11 },
  { key: "punch", label: "Punch", def: 8 },
  { key: "grab", label: "Hold / Throw", def: 8 },
  { key: "spooger", label: "Line Bomb", def: 5 },
  { key: "trigger", label: "Remote Trigger", def: 5 },
  { key: "jelly", label: "Jelly Bombs", def: 5 },
  { key: "goldflame", label: "Gold Flame", def: 3 },
  { key: "gun", label: "Revolver Gun", def: 5 },
  { key: "uzi", label: "UZI SMG", def: 5 },
  { key: "disease", label: "Skull Curse", def: 9 },
];

const powerupOddsRows = new Map();
const rememberedPowerupWeights = new Map();
let powerupOddsBuilt = false;

function sendPowerupWeights(weights) {
  sendMsg({ type: "config", config: { powerupWeights: weights } });
}

function getLivePowerupWeights() {
  const src = serverState?.config?.powerupWeights || {};
  const out = {};
  for (const item of POWERUP_ODDS_CATALOG) {
    out[item.key] = typeof src[item.key] === "number" ? src[item.key] : item.def;
  }
  return out;
}

function ensurePowerupOddsBuilt() {
  if (powerupOddsBuilt || !powerupOddsList) return;
  powerupOddsBuilt = true;
  powerupOddsList.innerHTML = "";
  for (const item of POWERUP_ODDS_CATALOG) {
    const row = document.createElement("div");
    row.className = "pu-odds-row";
    row.innerHTML = `
      <div class="pu-odds-top">
        <label class="pu-odds-label">
          <input type="checkbox" class="pu-odds-toggle" checked />
          <img src="/assets/powerups/${item.key}.png" alt="${item.label}" />
          <span>${item.label}</span>
        </label>
        <span class="pu-odds-pct">0%</span>
      </div>
      <input type="range" class="pu-odds-slider" min="0" max="100" value="${item.def}" />
    `;
    const toggle = row.querySelector(".pu-odds-toggle");
    const slider = row.querySelector(".pu-odds-slider");
    const pct = row.querySelector(".pu-odds-pct");

    toggle.addEventListener("change", () => {
      const weights = getLivePowerupWeights();
      if (!toggle.checked) {
        if (weights[item.key] > 0) rememberedPowerupWeights.set(item.key, weights[item.key]);
        weights[item.key] = 0;
      } else {
        weights[item.key] = rememberedPowerupWeights.get(item.key) || item.def || 10;
      }
      sendPowerupWeights(weights);
    });

    slider.addEventListener("input", () => {
      const val = Number(slider.value);
      if (val > 0) rememberedPowerupWeights.set(item.key, val);
      const weights = getLivePowerupWeights();
      weights[item.key] = val;
      sendPowerupWeights(weights);
    });

    powerupOddsRows.set(item.key, { row, toggle, slider, pct });
    powerupOddsList.appendChild(row);
  }
}

function syncPowerupOddsUI(state) {
  ensurePowerupOddsBuilt();
  const weights = getLivePowerupWeights();
  let total = 0;
  for (const item of POWERUP_ODDS_CATALOG) total += Math.max(0, weights[item.key] || 0);

  for (const item of POWERUP_ODDS_CATALOG) {
    const refs = powerupOddsRows.get(item.key);
    if (!refs) continue;
    const w = Math.max(0, weights[item.key] || 0);
    if (document.activeElement !== refs.slider) {
      refs.slider.value = String(w);
    }
    refs.toggle.checked = w > 0;
    refs.row.classList.toggle("disabled", w === 0);
    const share = total > 0 && w > 0 ? Math.round((w / total) * 100) : 0;
    refs.pct.textContent = w === 0 ? "OFF" : `${share}% (${w})`;
  }
}

function openPowerupOddsModal() {
  if (!powerupOddsModal) return;
  audio.play("menu_click");
  if (serverState) syncPowerupOddsUI(serverState);
  powerupOddsModal.classList.remove("hidden");
}

function closePowerupOddsModal() {
  if (!powerupOddsModal) return;
  powerupOddsModal.classList.add("hidden");
}

document.getElementById("btn-open-powerup-odds")?.addEventListener("click", openPowerupOddsModal);
document.getElementById("btn-close-pu-odds")?.addEventListener("click", closePowerupOddsModal);
document.getElementById("btn-done-pu-odds")?.addEventListener("click", closePowerupOddsModal);
powerupOddsModal?.addEventListener("click", (e) => { if (e.target === powerupOddsModal) closePowerupOddsModal(); });

document.getElementById("btn-pu-reset")?.addEventListener("click", () => {
  const weights = {};
  for (const item of POWERUP_ODDS_CATALOG) weights[item.key] = item.def;
  sendPowerupWeights(weights);
});
document.getElementById("btn-pu-equal")?.addEventListener("click", () => {
  const weights = {};
  for (const item of POWERUP_ODDS_CATALOG) weights[item.key] = 20;
  sendPowerupWeights(weights);
});
document.getElementById("btn-pu-disable-all")?.addEventListener("click", () => {
  const weights = {};
  for (const item of POWERUP_ODDS_CATALOG) weights[item.key] = 0;
  sendPowerupWeights(weights);
});

// =========================================================================
// HIDDEN SECRET CHEAT MENU CONTROLLER (Triggered ONLY by T + P)
// =========================================================================
function toggleCheatModal() {
  if (!cheatModal) return;
  if (cheatModal.classList.contains("hidden")) {
    audio.unlock();
    audio.play("menu_click");
    if (serverState) syncCheatModalUI(serverState);
    cheatModal.classList.remove("hidden");
  } else {
    closeCheatModal();
  }
}

function closeCheatModal() {
  if (!cheatModal) return;
  cheatModal.classList.add("hidden");
}

function sendCheat(action, targetId, item) {
  audio.play("menu_hover");
  sendMsg({ type: "cheat", action, targetId, item });
}

const CHEAT_ITEM_CATALOG = [
  { key: "bomb", label: "Bomb +1", icon: "bomb", stat: (me) => (me ? `x${me.maxBombs}` : "") },
  { key: "flame", label: "Flame +1", icon: "flame", stat: (me) => (me ? `x${me.flameRange}` : "") },
  { key: "goldflame", label: "Gold Fire", icon: "goldflame", active: (me) => Boolean(me && me.flameRange >= 10) },
  { key: "skate", label: "Skate +1", icon: "skate", stat: (me) => (me ? `x${me.speedLevel}` : "") },
  { key: "kick", label: "Kick", icon: "kick", active: (me) => Boolean(me?.canKick) },
  { key: "punch", label: "Punch", icon: "punch", active: (me) => Boolean(me?.canPunch) },
  { key: "grab", label: "Hold/Grab", icon: "grab", active: (me) => Boolean(me?.canGrab) },
  { key: "trigger", label: "Trigger", icon: "trigger", active: (me) => Boolean(me?.hasTrigger) },
  { key: "spooger", label: "Line Bomb", icon: "spooger", active: (me) => Boolean(me?.hasSpooger) },
  { key: "jelly", label: "Jelly", icon: "jelly", active: (me) => Boolean(me?.hasJelly) },
  {
    key: "gun",
    label: "Revolver",
    icon: "gun",
    active: (me) => Boolean(me?.hasGun),
    stat: (me) =>
      me?.hasGun
        ? `${(me.gunCount ?? 1) >= 2 ? "DUAL " : ""}${(me.gunChambers || []).filter(Boolean).length}/${(me.gunCount ?? 1) >= 2 ? 12 : 6}`
        : "",
  },
  {
    key: "uzi",
    label: "UZI SMG",
    icon: "uzi",
    active: (me) => Boolean(me?.hasUzi),
    stat: (me) => (me?.hasUzi ? `${me.uziAmmo ?? 0}|${me.uziMags ?? 0}m` : ""),
  },
];

// Build cheat item buttons ONCE so 40Hz server state updates NEVER swallow clicks!
const cheatItemButtons = new Map();
let cheatItemsBuilt = false;
let lastCheatTargetsKey = "";

function ensureCheatItemsBuilt() {
  if (cheatItemsBuilt || !cheatItemsGrid) return;
  cheatItemsBuilt = true;
  cheatItemsGrid.innerHTML = "";
  for (const item of CHEAT_ITEM_CATALOG) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cheat-item-btn";
    const img = document.createElement("img");
    img.src = `/assets/powerups/${item.icon}.png`;
    img.alt = item.label;
    const span = document.createElement("span");
    span.textContent = item.label;
    btn.appendChild(img);
    btn.appendChild(span);
    btn.addEventListener("click", () => sendCheat("give_item", undefined, item.key));
    cheatItemButtons.set(item.key, { btn, span });
    cheatItemsGrid.appendChild(btn);
  }
}

function syncCheatModalUI(state) {
  const me = state.players.find((p) => p.id === myPlayerId);
  if (cheatGodBtn) {
    cheatGodBtn.textContent = `🛡️ God Mode: ${me?.godMode ? "ON" : "OFF"}`;
    cheatGodBtn.classList.toggle("btn-cheat-active", Boolean(me?.godMode));
  }
  if (cheatTurboBtn) {
    cheatTurboBtn.textContent = `🚀 Turbo Speed: ${me?.turboSpeed ? "ON" : "OFF"}`;
    cheatTurboBtn.classList.toggle("btn-cheat-active", Boolean(me?.turboSpeed));
  }
  if (cheatTriggerBtn) {
    cheatTriggerBtn.textContent = `📡 Remote Trigger: ${me?.hasTrigger ? "ON" : "OFF"}`;
    cheatTriggerBtn.classList.toggle("btn-cheat-active", Boolean(me?.hasTrigger));
  }

  ensureCheatItemsBuilt();
  for (const item of CHEAT_ITEM_CATALOG) {
    const refs = cheatItemButtons.get(item.key);
    if (!refs) continue;
    const isActive = item.active ? item.active(me) : false;
    const statStr = item.stat ? item.stat(me) : isActive ? "ON" : "";
    refs.btn.classList.toggle("btn-cheat-active", isActive);
    refs.span.textContent = `${item.label}${statStr ? ` (${statStr})` : ""}`;
  }

  if (!cheatTargetsList) return;
  const targets = state.players.filter((p) => p.id !== myPlayerId);
  const targetsKey = `${state.phase}|${targets.map((p) => `${p.id}:${p.name}:${p.color}:${p.alive ? 1 : 0}`).join(",")}`;
  if (targetsKey === lastCheatTargetsKey) return;
  lastCheatTargetsKey = targetsKey;

  if (targets.length === 0) {
    cheatTargetsList.innerHTML = `<div class="empty-state">No other players in room to troll yet!</div>`;
    return;
  }
  cheatTargetsList.innerHTML = "";
  for (const p of targets) {
    const pal = PLAYER_COLORS[p.color] || PLAYER_COLORS[0];
    const row = document.createElement("div");
    row.className = "cheat-target-row";
    row.innerHTML = `
      <div class="cheat-target-name">
        <span class="swatch" style="background:${pal.body}"></span>
        <span>${escapeHtml(p.name)}${!p.alive && state.phase === "playing" ? " (DEAD)" : ""}</span>
      </div>
      <div class="cheat-target-actions">
        <button class="btn btn-danger btn-xs" data-act="cage_target" title="Box in with 4 bombs">📦 Cage</button>
        <button class="btn btn-steel btn-xs" data-act="reverse_target" title="Reverse controls">🔄 Rev</button>
        <button class="btn btn-steel btn-xs" data-act="slow_target" title="Molasses slow">🐌 Slow</button>
      </div>
    `;
    for (const btn of row.querySelectorAll("button")) {
      btn.addEventListener("click", () => sendCheat(btn.dataset.act, p.id));
    }
    cheatTargetsList.appendChild(row);
  }
}

document.getElementById("btn-close-cheats")?.addEventListener("click", closeCheatModal);
document.getElementById("btn-done-cheats")?.addEventListener("click", closeCheatModal);
cheatModal?.addEventListener("click", (e) => { if (e.target === cheatModal) closeCheatModal(); });

cheatGodBtn?.addEventListener("click", () => sendCheat("god_toggle"));
document.getElementById("cheat-max")?.addEventListener("click", () => sendCheat("max_power"));
cheatTurboBtn?.addEventListener("click", () => sendCheat("turbo_toggle"));
cheatTriggerBtn?.addEventListener("click", () => sendCheat("trigger_toggle"));
document.getElementById("cheat-cure")?.addEventListener("click", () => sendCheat("cure_self"));
document.getElementById("cheat-revive")?.addEventListener("click", () => sendCheat("revive_self"));

document.getElementById("cheat-nuke")?.addEventListener("click", () => sendCheat("nuke_arena"));
document.getElementById("cheat-carpet")?.addEventListener("click", () => sendCheat("carpet_bomb"));
document.getElementById("cheat-sudden")?.addEventListener("click", () => sendCheat("instant_sudden_death"));
document.getElementById("cheat-rain")?.addEventListener("click", () => sendCheat("powerup_rain"));
document.getElementById("cheat-curse-all")?.addEventListener("click", () => sendCheat("curse_all"));
document.getElementById("cheat-scramble")?.addEventListener("click", () => sendCheat("scramble_all"));

chatForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = chatInput.value.trim();
  if (!text) return;
  sendMsg({ type: "chat", text });
  chatInput.value = "";
  chatInput.blur();
});

window.addEventListener("pointerdown", () => audio.unlock(), { once: true });

async function boot() {
  preloadAssets();
  syncOptionsUI();

  const savedName = localStorage.getItem("ab_callsign");
  if (savedName) playerNameInput.value = savedName;

  await loadMeta();
  await refreshPublicRooms();
  setInterval(() => {
    if (landingScreen.classList.contains("active") && !roomsDrawer.classList.contains("hidden")) {
      refreshPublicRooms();
    }
  }, 6000);

  const params = new URLSearchParams(window.location.search);
  const autoRoom = params.get("room");
  if (autoRoom) {
    roomCodeInput.value = autoRoom.toUpperCase();
    connectToRoom(autoRoom, false);
  } else {
    audio.playMusic("title", true);
  }

  requestAnimationFrame(renderLoop);
}

boot();
