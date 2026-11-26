import { DurableObject } from "cloudflare:workers";
import {
  ALL_POWERUP_TYPES,
  DEFAULT_POWERUP_WEIGHTS,
  GRID_COLS,
  GRID_ROWS,
  PLAYER_COLORS,
  TICK_HZ,
  TICK_MS,
  TILE_BRICK,
  TILE_EMPTY,
  TILE_SUDDEN_DEATH,
  TILE_WALL,
  type BombSnapshot,
  type BulletSnapshot,
  type CheatAction,
  type ClientMessage,
  type Direction,
  type DiseaseType,
  type FlameSnapshot,
  type GameEventKind,
  type PlayerSnapshot,
  type PowerupSnapshot,
  type PowerupType,
  type RoomConfig,
  type RoomPhase,
  type RoomSnapshot,
  type ServerMessage,
} from "../shared/protocol";
import { ARENA_SCHEMES, ARENA_THEMES, type ArenaScheme } from "../shared/schemes";

const MAX_PLAYERS = 10;
const BASE_FUSE_SECONDS = 2.0; // VALUELST.RES #41: 40 frames @ 20fps = 2.0s
const TRIGGER_FUSE_SECONDS = 12.0;
const FLAME_DURATION = 0.33; // Crisp short blast burst (never lingers!)
const FLAME_LETHAL_MIN_TIMER = 0.06; // Final fading wisp frames are non-lethal
const SUDDEN_DEATH_THRESHOLD = 60; // VALUELST.RES #101: Hurry at 60s remaining
const SUDDEN_DEATH_INTERVAL = 0.55;
const ROUND_OVER_AUTO_NEXT = 5.0;

const BOT_NAMES = [
  "AtomicBot",
  "BlastCore",
  "FuseKing",
  "NukeBot",
  "Sparky",
  "KaboomAI",
  "PyroUnit",
  "Detonator",
  "MegaFuse",
  "NitroBot",
];

const POWERUP_WEIGHTS: Array<{ type: PowerupType; weight: number }> = [
  { type: "bomb", weight: 26 },
  { type: "flame", weight: 26 },
  { type: "skate", weight: 20 },
  { type: "kick", weight: 11 },
  { type: "punch", weight: 8 },
  { type: "grab", weight: 8 },
  { type: "spooger", weight: 5 },
  { type: "trigger", weight: 5 },
  { type: "jelly", weight: 5 },
  { type: "goldflame", weight: 3 },
  { type: "gun", weight: 5 },
  { type: "disease", weight: 9 },
];

const TOTAL_POWERUP_WEIGHT = POWERUP_WEIGHTS.reduce((acc, p) => acc + p.weight, 0);

interface PlayerInputState {
  dx: number;
  dy: number;
  pref: "x" | "y";
  bomb: boolean;
  action: boolean;
  detonate: boolean;
  roulette: boolean;
  slap: boolean;
  bombEdge: boolean;
  actionEdge: boolean;
  detonateEdge: boolean;
  rouletteEdge: boolean;
  slapEdge: boolean;
}

interface CarriedBombData {
  ownerId: string;
  range: number;
  trigger: boolean;
  jelly: boolean;
}

interface InternalPlayer extends PlayerSnapshot {
  input: PlayerInputState;
  botThinkTimer: number;
  botTarget: { tx: number; ty: number } | null;
  diarrheaTimer: number;
  carriedBomb: CarriedBombData | null;
  iceDx: number;
  iceDy: number;
  iceTimer: number;
  flyStartX: number;
  flyStartY: number;
  flyTargetTx: number;
  flyTargetTy: number;
  flyDirX: number;
  flyDirY: number;
  lastBombTileX: number;
  lastBombTileY: number;
  lastBombTime: number;
  gunCooldown: number;
  lastReloadTime: number;
  lastReloadLoadedIdx: number;
}

interface InternalBomb extends BombSnapshot {
  passThroughIds: Set<string>;
  flyStartX: number;
  flyStartY: number;
  flyTargetTx: number;
  flyTargetTy: number;
  flyDirX: number;
  flyDirY: number;
  createdAtTick: number;
}

interface InternalFlame extends FlameSnapshot {
  ownerId: string;
}

interface InternalPowerup extends PowerupSnapshot {
  spawnedAtTick: number;
}

function buildSpiralOrder(): Array<{ tx: number; ty: number }> {
  const order: Array<{ tx: number; ty: number }> = [];
  let left = 0;
  let right = GRID_COLS - 1;
  let top = 0;
  let bottom = GRID_ROWS - 1;
  while (left <= right && top <= bottom) {
    for (let x = left; x <= right; x++) order.push({ tx: x, ty: top });
    top++;
    for (let y = top; y <= bottom; y++) order.push({ tx: right, ty: y });
    right--;
    if (top <= bottom) {
      for (let x = right; x >= left; x--) order.push({ tx: x, ty: bottom });
      bottom--;
    }
    if (left <= right) {
      for (let y = bottom; y >= top; y--) order.push({ tx: left, ty: y });
      left++;
    }
  }
  return order;
}

const SPIRAL_ORDER = buildSpiralOrder();

function tileIndex(tx: number, ty: number): number {
  return ty * GRID_COLS + tx;
}

function inBounds(tx: number, ty: number): boolean {
  return tx >= 0 && tx < GRID_COLS && ty >= 0 && ty < GRID_ROWS;
}

function dirToVec(dir: Direction): { vx: number; vy: number } {
  switch (dir) {
    case "up":
      return { vx: 0, vy: -1 };
    case "down":
      return { vx: 0, vy: 1 };
    case "left":
      return { vx: -1, vy: 0 };
    case "right":
      return { vx: 1, vy: 0 };
  }
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export class GameRoom extends DurableObject<Env> {
  private roomCode = "ROOM";
  private phase: RoomPhase = "lobby";
  private roundNumber = 0;
  private countdown = 0;
  private timeRemaining = 150;
  private suddenDeath = false;
  private suddenDeathIndex = 0;
  private suddenDeathAccum = 0;
  private roundEndGrace = 0;
  private roundOverTimer = 0;
  private tickCount = 0;

  private config: RoomConfig = {
    schemeId: ARENA_SCHEMES[0]?.id ?? "basic",
    themeId: 0,
    winsToWin: 3,
    roundSeconds: 150,
    isPublic: true,
    randomMapEachRound: false,
    randomThemeEachRound: false,
    powerupWeights: { ...DEFAULT_POWERUP_WEIGHTS },
  };

  private grid: number[] = new Array(GRID_COLS * GRID_ROWS).fill(TILE_EMPTY);
  private initialBrickMask: Uint8Array = new Uint8Array(GRID_COLS * GRID_ROWS);
  private brickHits: Map<number, number> = new Map();
  private regenTimer = 0;
  private duelTimer = 0;
  private duelLastStage = "";
  private duelStarterName: string | null = null;
  private players: Map<string, InternalPlayer> = new Map();
  private sockets: Map<string, WebSocket> = new Map();
  private bombs: InternalBomb[] = [];
  private bullets: BulletSnapshot[] = [];
  private flames: InternalFlame[] = [];
  private powerups: InternalPowerup[] = [];
  private roundWinnerId: string | null = null;
  private roundWinnerName: string | null = null;
  private matchWinnerId: string | null = null;
  private matchWinnerName: string | null = null;

  private loopHandle: ReturnType<typeof setInterval> | null = null;
  private lastTickTime = 0;
  private lobbySyncAccum = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_meta (
          k TEXT PRIMARY KEY,
          v TEXT NOT NULL
        )
      `);
      const rows = this.ctx.storage.sql
        .exec<{ k: string; v: string }>("SELECT k, v FROM room_meta")
        .toArray();
      for (const row of rows) {
        if (row.k === "roomCode") this.roomCode = row.v;
        if (row.k === "config") {
          try {
            const parsed = JSON.parse(row.v) as Partial<RoomConfig>;
            this.config = {
              ...this.config,
              ...parsed,
              powerupWeights: {
                ...DEFAULT_POWERUP_WEIGHTS,
                ...(parsed.powerupWeights || {}),
              },
            };
          } catch {
            // ignore corrupted config
          }
        }
      }
      this.resetArenaGrid();
    });
  }

  private persistMeta(): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO room_meta (k, v) VALUES ('roomCode', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
      this.roomCode
    );
    this.ctx.storage.sql.exec(
      "INSERT INTO room_meta (k, v) VALUES ('config', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
      JSON.stringify(this.config)
    );
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const codeParam = url.searchParams.get("roomCode");
    if (codeParam) {
      this.roomCode = codeParam.toUpperCase();
      this.persistMeta();
    }

    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return Response.json(this.buildSnapshot());
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    server.accept();
    const playerId = crypto.randomUUID().slice(0, 10);
    const player = this.createHumanPlayer(playerId, `Bomber ${this.players.size + 1}`);
    if (!player) {
      server.send(JSON.stringify({ type: "error", message: "Room is full (10/10 players)." } satisfies ServerMessage));
      server.close(1008, "Room full");
      return new Response(null, { status: 101, webSocket: client });
    }

    this.sockets.set(playerId, server);
    this.players.set(playerId, player);
    this.ensureHost();
    this.ensureLoopRunning();

    server.addEventListener("message", (event) => {
      if (typeof event.data === "string") {
        this.handleClientMessage(playerId, server, event.data);
      }
    });
    server.addEventListener("close", () => this.handleDisconnect(playerId));
    server.addEventListener("error", () => this.handleDisconnect(playerId));

    this.sendToSocket(server, {
      type: "welcome",
      playerId,
      roomCode: this.roomCode,
      state: this.buildSnapshot(),
    });
    this.broadcastState();
    this.ctx.waitUntil(this.syncLobbyDirectory());

    return new Response(null, { status: 101, webSocket: client });
  }

  private handleClientMessage(playerId: string, ws: WebSocket, message: string): void {
    const player = this.players.get(playerId);
    if (!player) return;

    let msg: ClientMessage;
    try {
      msg = JSON.parse(message) as ClientMessage;
    } catch {
      return;
    }

    switch (msg.type) {
      case "ping": {
        this.sendToSocket(ws, { type: "pong", t: msg.t });
        return;
      }
      case "join": {
        const cleanName = String(msg.name || "Bomber").trim().slice(0, 16) || "Bomber";
        player.name = cleanName;
        if (typeof msg.color === "number" && msg.color >= 0 && msg.color < PLAYER_COLORS.length) {
          if (!this.isColorTaken(msg.color, player.id)) {
            player.color = msg.color;
          }
        }
        this.broadcastState();
        this.ctx.waitUntil(this.syncLobbyDirectory());
        return;
      }
      case "set_color": {
        const c = Math.floor(msg.color);
        if (c >= 0 && c < PLAYER_COLORS.length && !this.isColorTaken(c, player.id)) {
          player.color = c;
          this.broadcastState();
        }
        return;
      }
      case "set_name": {
        const cleanName = String(msg.name || "").trim().slice(0, 16);
        if (!cleanName) return;
        player.name = cleanName;
        this.broadcastState();
        if (player.isHost) {
          this.ctx.waitUntil(this.syncLobbyDirectory());
        }
        return;
      }
      case "ready": {
        if (this.phase !== "lobby") return;
        player.ready = Boolean(msg.ready);
        this.broadcastState();
        return;
      }
      case "chat": {
        const text = String(msg.text || "").trim().slice(0, 140);
        if (!text) return;
        this.broadcast({
          type: "chat",
          id: crypto.randomUUID().slice(0, 8),
          sender: player.name,
          color: player.color,
          text,
          ts: Date.now(),
        });
        return;
      }
      case "input": {
        const dx = msg.dx < 0 ? -1 : msg.dx > 0 ? 1 : 0;
        const dy = msg.dy < 0 ? -1 : msg.dy > 0 ? 1 : 0;
        const pref: "x" | "y" = msg.pref === "y" ? "y" : msg.pref === "x" ? "x" : dx !== 0 ? "x" : "y";
        const bomb = Boolean(msg.bomb);
        const action = Boolean(msg.action);
        const detonate = Boolean(msg.detonate);
        const roulette = Boolean(msg.roulette);
        const slap = Boolean(msg.slap);
        if (bomb && !player.input.bomb) player.input.bombEdge = true;
        if (action && !player.input.action) player.input.actionEdge = true;
        if (detonate && !player.input.detonate) player.input.detonateEdge = true;
        if (roulette && !player.input.roulette) player.input.rouletteEdge = true;
        if (slap && !player.input.slap) player.input.slapEdge = true;
        player.input.dx = dx;
        player.input.dy = dy;
        player.input.pref = pref;
        player.input.bomb = bomb;
        player.input.action = action;
        player.input.detonate = detonate;
        player.input.roulette = roulette;
        player.input.slap = slap;
        return;
      }
      case "config": {
        if (!player.isHost) return;
        const next = msg.config || {};
        if (typeof next.schemeId === "string" && ARENA_SCHEMES.some((s) => s.id === next.schemeId)) {
          this.config.schemeId = next.schemeId;
        }
        if (typeof next.themeId === "number" && next.themeId >= 0 && next.themeId < ARENA_THEMES.length) {
          this.config.themeId = Math.floor(next.themeId);
        }
        if (typeof next.winsToWin === "number") {
          this.config.winsToWin = clamp(Math.floor(next.winsToWin), 1, 5);
        }
        if (typeof next.roundSeconds === "number") {
          this.config.roundSeconds = clamp(Math.floor(next.roundSeconds), 60, 240);
        }
        if (typeof next.isPublic === "boolean") {
          this.config.isPublic = next.isPublic;
        }
        if (typeof next.randomMapEachRound === "boolean") {
          this.config.randomMapEachRound = next.randomMapEachRound;
        }
        if (typeof next.randomThemeEachRound === "boolean") {
          this.config.randomThemeEachRound = next.randomThemeEachRound;
        }
        if (next.powerupWeights && typeof next.powerupWeights === "object") {
          for (const key of ALL_POWERUP_TYPES) {
            const rawVal = next.powerupWeights[key];
            if (typeof rawVal === "number" && Number.isFinite(rawVal)) {
              this.config.powerupWeights[key] = clamp(Math.round(rawVal), 0, 100);
            }
          }
        }
        this.persistMeta();
        if (this.phase === "lobby") {
          this.resetArenaGrid();
        }
        this.broadcastState();
        this.ctx.waitUntil(this.syncLobbyDirectory());
        return;
      }
      case "random_map": {
        if (!player.isHost) return;
        this.pickRandomMap();
        this.persistMeta();
        if (this.phase === "lobby") {
          this.resetArenaGrid();
        }
        this.broadcastState();
        this.ctx.waitUntil(this.syncLobbyDirectory());
        return;
      }
      case "random_theme": {
        if (!player.isHost) return;
        this.pickRandomTheme();
        this.persistMeta();
        this.broadcastState();
        this.ctx.waitUntil(this.syncLobbyDirectory());
        return;
      }
      case "start_duel": {
        if (this.phase !== "playing" || !player.alive) return;
        if (this.duelTimer > 0) return;
        this.duelTimer = 3.8;
        this.duelLastStage = "3";
        this.duelStarterName = player.name;
        this.emitEvent("duel_tick", undefined, undefined, player.id, `🤠 ${player.name} called a HIGH NOON DUEL! 3...`);
        this.broadcastState();
        return;
      }
      case "add_bot": {
        if (!player.isHost) return;
        this.addBot();
        this.broadcastState();
        this.ctx.waitUntil(this.syncLobbyDirectory());
        return;
      }
      case "remove_bot": {
        if (!player.isHost) return;
        this.removeBot(msg.botId);
        this.broadcastState();
        this.ctx.waitUntil(this.syncLobbyDirectory());
        return;
      }
      case "start": {
        if (!player.isHost || this.phase !== "lobby") return;
        if (this.players.size < 2) {
          this.addBot();
        }
        this.startMatch();
        return;
      }
      case "restart_round": {
        if (!player.isHost) return;
        if (this.players.size < 2) {
          this.addBot();
        }
        this.roundNumber = Math.max(0, this.roundNumber - 1);
        this.startRound();
        return;
      }
      case "cheat": {
        this.handleCheat(player, msg.action, msg.targetId, msg.item);
        return;
      }
      case "next_round": {
        if (!player.isHost) return;
        if (this.phase === "round_over") {
          this.startRound();
        }
        return;
      }
      case "rematch": {
        if (!player.isHost) return;
        if (this.phase === "match_over" || this.phase === "round_over") {
          this.startMatch();
        }
        return;
      }
    }
  }

  private handleCheat(actor: InternalPlayer, action: CheatAction, targetId?: string, item?: PowerupType): void {
    const pickTarget = (): InternalPlayer | undefined => {
      if (targetId) {
        const found = this.players.get(targetId);
        if (found) return found;
      }
      return [...this.players.values()].find((p) => p.id !== actor.id && p.alive);
    };

    switch (action) {
      case "god_toggle":
        actor.godMode = !actor.godMode;
        break;
      case "turbo_toggle":
        actor.turboSpeed = !actor.turboSpeed;
        break;
      case "trigger_toggle":
        actor.hasTrigger = !actor.hasTrigger;
        break;
      case "give_item": {
        if (!item) break;
        const tx = Math.floor(actor.x);
        const ty = Math.floor(actor.y);
        switch (item) {
          case "bomb":
            actor.maxBombs = Math.min(8, actor.maxBombs + 1);
            this.emitEvent("powerup", tx, ty, actor.id, "bomb");
            break;
          case "flame":
            actor.flameRange = Math.min(10, actor.flameRange + 1);
            this.emitEvent("powerup", tx, ty, actor.id, "flame");
            break;
          case "goldflame":
            actor.flameRange = 10;
            this.emitEvent("powerup", tx, ty, actor.id, "goldflame");
            break;
          case "skate":
            actor.speedLevel = Math.min(4, actor.speedLevel + 1);
            this.emitEvent("powerup", tx, ty, actor.id, "skate");
            break;
          case "kick":
            actor.canKick = !actor.canKick;
            if (actor.canKick) this.emitEvent("powerup", tx, ty, actor.id, "kick");
            break;
          case "punch":
            actor.canPunch = !actor.canPunch;
            if (actor.canPunch) this.emitEvent("powerup", tx, ty, actor.id, "punch");
            break;
          case "grab":
            actor.canGrab = !actor.canGrab;
            if (!actor.canGrab && actor.carryingPlayerId) this.releaseCarriedPlayer(actor, false);
            if (actor.canGrab) this.emitEvent("powerup", tx, ty, actor.id, "grab");
            break;
          case "trigger":
            actor.hasTrigger = !actor.hasTrigger;
            if (actor.hasTrigger) this.emitEvent("powerup", tx, ty, actor.id, "trigger");
            break;
          case "spooger":
            actor.hasSpooger = !actor.hasSpooger;
            if (actor.hasSpooger) this.emitEvent("powerup", tx, ty, actor.id, "spooger");
            break;
          case "jelly":
            actor.hasJelly = !actor.hasJelly;
            if (actor.hasJelly) this.emitEvent("powerup", tx, ty, actor.id, "jelly");
            break;
          case "gun":
            if (!actor.hasGun) {
              this.equipRevolver(actor, 1);
              this.emitEvent("powerup", tx, ty, actor.id, "gun");
            } else if (actor.gunCount < 2) {
              this.equipRevolver(actor, 2);
              this.emitEvent("powerup", tx, ty, actor.id, "gun");
            } else {
              actor.hasGun = false;
              actor.gunCount = 0;
              actor.gunChambers = [false, false, false, false, false, false];
              actor.reloadCheckActive = false;
            }
            break;
          case "uzi":
            if (!actor.hasUzi) {
              this.equipUzi(actor);
              this.emitEvent("powerup", tx, ty, actor.id, "uzi");
            } else {
              actor.hasUzi = false;
              actor.uziAmmo = 0;
              actor.uziMags = 0;
              actor.uziReloadTimer = 0;
            }
            break;
        }
        break;
      }
      case "max_power":
        actor.maxBombs = 8;
        actor.flameRange = 10;
        actor.speedLevel = 4;
        actor.canKick = true;
        actor.canPunch = true;
        actor.canGrab = true;
        actor.hasSpooger = true;
        actor.hasJelly = true;
        this.emitEvent("powerup", Math.floor(actor.x), Math.floor(actor.y), actor.id, "goldflame");
        break;
      case "cure_self":
        actor.disease = "none";
        actor.diseaseTimer = 0;
        break;
      case "revive_self":
        if (!actor.alive && this.phase === "playing") {
          const open = this.findRandomEmptyTile();
          actor.alive = true;
          actor.x = open.tx + 0.5;
          actor.y = open.ty + 0.5;
          actor.invulnTimer = 2.0;
          actor.uziHits = 0;
          actor.cornered = false;
          actor.disease = "none";
          actor.diseaseTimer = 0;
        }
        break;
      case "nuke_arena": {
        if (this.phase !== "playing") break;
        const actorTx = Math.floor(actor.x);
        const actorTy = Math.floor(actor.y);
        // Protect actor for 1.2s during their own nuke!
        actor.invulnTimer = Math.max(actor.invulnTimer, 1.2);
        for (let ty = 0; ty < GRID_ROWS; ty++) {
          for (let tx = 0; tx < GRID_COLS; tx++) {
            const tile = this.grid[tileIndex(tx, ty)];
            if (tile === TILE_BRICK) {
              this.grid[tileIndex(tx, ty)] = TILE_EMPTY;
              this.brickHits.delete(tileIndex(tx, ty));
              this.maybeSpawnPowerup(tx, ty);
            }
            if (tile !== TILE_WALL && tile !== TILE_SUDDEN_DEATH && (tx !== actorTx || ty !== actorTy)) {
              this.spawnFlame(tx, ty, "center", actor.id);
            }
          }
        }
        this.emitEvent("nuke", actorTx, actorTy, actor.id, "☢️ TACTICAL NUKE DETONATED!");
        break;
      }
      case "carpet_bomb": {
        if (this.phase !== "playing") break;
        const empties: Array<{ tx: number; ty: number }> = [];
        for (let ty = 0; ty < GRID_ROWS; ty++) {
          for (let tx = 0; tx < GRID_COLS; tx++) {
            if (
              this.grid[tileIndex(tx, ty)] === TILE_EMPTY &&
              !this.bombs.some((b) => b.tx === tx && b.ty === ty) &&
              Math.abs(Math.floor(actor.x) - tx) + Math.abs(Math.floor(actor.y) - ty) > 2
            ) {
              empties.push({ tx, ty });
            }
          }
        }
        for (let i = 0; i < 14 && empties.length > 0; i++) {
          const pickIdx = Math.floor(Math.random() * empties.length);
          const cell = empties.splice(pickIdx, 1)[0];
          this.bombs.push({
            id: crypto.randomUUID().slice(0, 8),
            ownerId: actor.id,
            x: cell.tx + 0.5,
            y: cell.ty + 0.5,
            tx: cell.tx,
            ty: cell.ty,
            range: 4,
            fuse: 1.2 + Math.random() * 1.1,
            maxFuse: 2.0,
            trigger: false,
            jelly: false,
            sliding: false,
            vx: 0,
            vy: 0,
            flying: false,
            flyProgress: 0,
            bounceCount: 0,
            passThroughIds: new Set(),
            flyStartX: cell.tx + 0.5,
            flyStartY: cell.ty + 0.5,
            flyTargetTx: cell.tx,
            flyTargetTy: cell.ty,
            flyDirX: 0,
            flyDirY: 0,
            createdAtTick: this.tickCount,
          });
        }
        this.emitEvent("bomb_place", Math.floor(actor.x), Math.floor(actor.y), actor.id);
        break;
      }
      case "instant_sudden_death": {
        if (this.phase !== "playing") break;
        this.timeRemaining = Math.min(this.timeRemaining, SUDDEN_DEATH_THRESHOLD);
        if (!this.suddenDeath) {
          this.suddenDeath = true;
          this.emitEvent("sudden_death", undefined, undefined, undefined, "HURRY UP! SUDDEN DEATH!");
        }
        for (let i = 0; i < 15 && this.suddenDeathIndex < SPIRAL_ORDER.length; i++) {
          const cell = SPIRAL_ORDER[this.suddenDeathIndex++];
          this.dropSuddenDeathBlock(cell.tx, cell.ty);
        }
        break;
      }
      case "powerup_rain": {
        if (this.phase !== "playing") break;
        for (let i = 0; i < 20; i++) {
          const cell = this.findRandomEmptyTile();
          if (this.powerups.some((pu) => pu.tx === cell.tx && pu.ty === cell.ty)) continue;
          const enabledTypes = ALL_POWERUP_TYPES.filter((t) => (this.config.powerupWeights[t] ?? 0) > 0 && t !== "disease");
          const pool = enabledTypes.length > 0 ? enabledTypes : ALL_POWERUP_TYPES.filter((t) => t !== "disease");
          const chosen = pool[Math.floor(Math.random() * pool.length)];
          this.powerups.push({
            id: crypto.randomUUID().slice(0, 8),
            tx: cell.tx,
            ty: cell.ty,
            type: chosen,
            age: 0,
            spawnedAtTick: this.tickCount,
          });
        }
        this.emitEvent("powerup", Math.floor(actor.x), Math.floor(actor.y), actor.id, "goldflame");
        break;
      }
      case "curse_all": {
        const curses: DiseaseType[] = ["reverse", "poops", "molasses", "crack", "short_fuse"];
        for (const p of this.players.values()) {
          if (p.id !== actor.id && p.alive) {
            p.disease = curses[Math.floor(Math.random() * curses.length)];
            p.diseaseTimer = 14.0;
          }
        }
        this.emitEvent("disease", Math.floor(actor.x), Math.floor(actor.y), actor.id, "☠️ EVERYONE ELSE WAS CURSED!");
        break;
      }
      case "scramble_all": {
        if (this.phase !== "playing") break;
        for (const p of this.players.values()) {
          if (!p.alive) continue;
          const cell = this.findRandomEmptyTile();
          p.x = cell.tx + 0.5;
          p.y = cell.ty + 0.5;
        }
        this.emitEvent("powerup", Math.floor(actor.x), Math.floor(actor.y), actor.id, "skate");
        break;
      }
      case "cage_target": {
        const target = pickTarget();
        if (!target || !target.alive || this.phase !== "playing") break;
        const tx = Math.floor(target.x);
        const ty = Math.floor(target.y);
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const nx = tx + dx;
          const ny = ty + dy;
          if (
            inBounds(nx, ny) &&
            this.grid[tileIndex(nx, ny)] === TILE_EMPTY &&
            !this.bombs.some((b) => b.tx === nx && b.ty === ny)
          ) {
            this.bombs.push({
              id: crypto.randomUUID().slice(0, 8),
              ownerId: actor.id,
              x: nx + 0.5,
              y: ny + 0.5,
              tx: nx,
              ty: ny,
              range: 3,
              fuse: 1.8,
              maxFuse: 1.8,
              trigger: false,
              jelly: false,
              sliding: false,
              vx: 0,
              vy: 0,
              flying: false,
              flyProgress: 0,
              bounceCount: 0,
              passThroughIds: new Set(),
              flyStartX: nx + 0.5,
              flyStartY: ny + 0.5,
              flyTargetTx: nx,
              flyTargetTy: ny,
              flyDirX: 0,
              flyDirY: 0,
              createdAtTick: this.tickCount,
            });
          }
        }
        target.cornered = true;
        target.cornerAnim = Math.floor(Math.random() * 8);
        this.emitEvent("bomb_place", tx, ty, actor.id);
        break;
      }
      case "reverse_target": {
        const target = pickTarget();
        if (!target || !target.alive) break;
        target.disease = "reverse";
        target.diseaseTimer = 14.0;
        this.emitEvent("disease", Math.floor(target.x), Math.floor(target.y), target.id, `🔄 ${target.name}'s controls were REVERSED!`);
        break;
      }
      case "slow_target": {
        const target = pickTarget();
        if (!target || !target.alive) break;
        target.disease = "molasses";
        target.diseaseTimer = 14.0;
        this.emitEvent("disease", Math.floor(target.x), Math.floor(target.y), target.id, `🐌 ${target.name} is stuck in MOLASSES!`);
        break;
      }
    }

    this.broadcastState();
  }

  private findRandomEmptyTile(): { tx: number; ty: number } {
    const empties: Array<{ tx: number; ty: number }> = [];
    for (let ty = 0; ty < GRID_ROWS; ty++) {
      for (let tx = 0; tx < GRID_COLS; tx++) {
        if (this.grid[tileIndex(tx, ty)] === TILE_EMPTY) empties.push({ tx, ty });
      }
    }
    if (empties.length === 0) return { tx: 7, ty: 5 };
    return empties[Math.floor(Math.random() * empties.length)];
  }

  private handleDisconnect(playerId: string): void {
    this.sockets.delete(playerId);
    const p = this.players.get(playerId);
    if (p) {
      this.releaseCarriedPlayer(p, false);
      if (p.carriedById) {
        const carrier = this.players.get(p.carriedById);
        if (carrier && carrier.carryingPlayerId === p.id) carrier.carryingPlayerId = null;
        p.carriedById = null;
      }
      if (this.phase === "lobby") {
        this.players.delete(playerId);
      } else {
        p.connected = false;
        p.alive = false;
        p.input = { dx: 0, dy: 0, pref: "x", bomb: false, action: false, detonate: false, roulette: false, slap: false, bombEdge: false, actionEdge: false, detonateEdge: false, rouletteEdge: false, slapEdge: false };
      }
    }

    const activeHumans = this.getHumanCount();
    if (activeHumans === 0) {
      // Clean up bots & reset to lobby so room can hibernate cleanly
      this.stopLoop();
      this.players.clear();
      this.phase = "lobby";
      this.bombs = [];
      this.bullets = [];
      this.brickHits.clear();
      this.duelTimer = 0;
      this.duelLastStage = "";
      this.duelStarterName = null;
      this.flames = [];
      this.powerups = [];
      this.resetArenaGrid();
      this.ctx.waitUntil(this.syncLobbyDirectory());
      return;
    }

    this.ensureHost();
    this.broadcastState();
    this.ctx.waitUntil(this.syncLobbyDirectory());
  }

  private getHumanCount(): number {
    let count = 0;
    for (const p of this.players.values()) {
      if (!p.isBot && p.connected) count++;
    }
    return count;
  }

  private getBotCount(): number {
    let count = 0;
    for (const p of this.players.values()) {
      if (p.isBot) count++;
    }
    return count;
  }

  private isColorTaken(color: number, ignorePlayerId?: string): boolean {
    for (const p of this.players.values()) {
      if (p.id !== ignorePlayerId && p.color === color) return true;
    }
    return false;
  }

  private pickFreeColor(): number {
    for (let i = 0; i < PLAYER_COLORS.length; i++) {
      if (!this.isColorTaken(i)) return i;
    }
    return this.players.size % PLAYER_COLORS.length;
  }

  private createHumanPlayer(id: string, name: string): InternalPlayer | null {
    if (this.players.size >= MAX_PLAYERS) return null;
    const color = this.pickFreeColor();
    return {
      id,
      name,
      color,
      isBot: false,
      isHost: false,
      ready: false,
      connected: true,
      alive: this.phase === "lobby",
      x: 0.5,
      y: 0.5,
      dir: "down",
      moving: false,
      cornered: false,
      cornerAnim: color % 8,
      actionAnim: "none",
      actionTimer: 0,
      carryingBomb: false,
      carryingPlayerId: null,
      carriedById: null,
      flying: false,
      flyProgress: 0,
      deathAnim: Math.floor(Math.random() * 24),
      godMode: false,
      turboSpeed: false,
      wins: 0,
      kills: 0,
      maxBombs: 1,
      flameRange: 2,
      speedLevel: 0,
      canKick: false,
      canPunch: false,
      canGrab: false,
      hasTrigger: false,
      hasSpooger: false,
      hasJelly: false,
      hasGun: false,
      gunCount: 0,
      gunChambers: [false, false, false, false, false, false],
      gunIndex: 0,
      gunSpun: false,
      gunSpinTimer: 0,
      reloadCheckActive: false,
      reloadCheckPos: 0,
      reloadCheckZoneStart: 0.45,
      reloadCheckZoneEnd: 0.67,
      hasUzi: false,
      uziAmmo: 0,
      uziMags: 0,
      uziReloadTimer: 0,
      uziHits: 0,
      disease: "none",
      diseaseTimer: 0,
      invulnTimer: 0,
      input: { dx: 0, dy: 0, pref: "x", bomb: false, action: false, detonate: false, roulette: false, slap: false, bombEdge: false, actionEdge: false, detonateEdge: false, rouletteEdge: false, slapEdge: false },
      botThinkTimer: 0,
      botTarget: null,
      diarrheaTimer: 0,
      carriedBomb: null,
      iceDx: 0,
      iceDy: 0,
      iceTimer: 0,
      flyStartX: 0.5,
      flyStartY: 0.5,
      flyTargetTx: 0,
      flyTargetTy: 0,
      flyDirX: 0,
      flyDirY: 0,
      lastBombTileX: -1,
      lastBombTileY: -1,
      lastBombTime: 0,
      gunCooldown: 0,
      lastReloadTime: 0,
      lastReloadLoadedIdx: -1,
    };
  }

  private addBot(): void {
    if (this.players.size >= MAX_PLAYERS) return;
    const botIndex = this.getBotCount();
    const id = `bot-${crypto.randomUUID().slice(0, 6)}`;
    const name = BOT_NAMES[botIndex % BOT_NAMES.length];
    const bot = this.createHumanPlayer(id, name);
    if (!bot) return;
    bot.isBot = true;
    bot.ready = true;
    this.players.set(id, bot);
  }

  private removeBot(botId?: string): void {
    if (botId) {
      const p = this.players.get(botId);
      if (p?.isBot) this.players.delete(botId);
      return;
    }
    const bots = [...this.players.values()].filter((p) => p.isBot);
    const last = bots[bots.length - 1];
    if (last) this.players.delete(last.id);
  }

  private ensureHost(): void {
    let hasHost = false;
    for (const p of this.players.values()) {
      if (p.isHost && !p.isBot && p.connected) {
        hasHost = true;
        break;
      }
    }
    if (!hasHost) {
      for (const p of this.players.values()) p.isHost = false;
      for (const p of this.players.values()) {
        if (!p.isBot && p.connected) {
          p.isHost = true;
          break;
        }
      }
    }
  }

  private getCurrentScheme(): ArenaScheme {
    return ARENA_SCHEMES.find((s) => s.id === this.config.schemeId) ?? ARENA_SCHEMES[0];
  }

  private resetArenaGrid(): void {
    const scheme = this.getCurrentScheme();
    this.grid = new Array(GRID_COLS * GRID_ROWS).fill(TILE_EMPTY);
    this.initialBrickMask = new Uint8Array(GRID_COLS * GRID_ROWS);
    this.brickHits.clear();
    this.regenTimer = 0;

    for (let y = 0; y < GRID_ROWS; y++) {
      const row = scheme.rows[y] ?? "";
      for (let x = 0; x < GRID_COLS; x++) {
        const ch = row[x] ?? ".";
        if (ch === "#") {
          this.grid[tileIndex(x, y)] = TILE_WALL;
        } else if (ch === ":") {
          if (Math.random() * 100 < scheme.brickDensity) {
            this.grid[tileIndex(x, y)] = TILE_BRICK;
            this.initialBrickMask[tileIndex(x, y)] = 1;
          }
        }
      }
    }

    // Guarantee safe 3-tile spawn pockets for all active players
    const playerList = [...this.players.values()];
    for (let i = 0; i < Math.max(playerList.length, 4); i++) {
      const sp = scheme.spawns[i % scheme.spawns.length];
      this.clearSpawnPocket(sp.x, sp.y);
    }
  }

  private clearSpawnPocket(sx: number, sy: number): void {
    const offsets = [
      [0, 0],
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    for (const [ox, oy] of offsets) {
      const nx = sx + ox;
      const ny = sy + oy;
      if (inBounds(nx, ny) && this.grid[tileIndex(nx, ny)] === TILE_BRICK) {
        this.grid[tileIndex(nx, ny)] = TILE_EMPTY;
      }
    }
    if (inBounds(sx, sy) && this.grid[tileIndex(sx, sy)] !== TILE_EMPTY) {
      this.grid[tileIndex(sx, sy)] = TILE_EMPTY;
    }
  }

  private startMatch(): void {
    // Purge disconnected humans before new match
    for (const [id, p] of this.players) {
      if (!p.isBot && !p.connected) this.players.delete(id);
    }
    for (const p of this.players.values()) {
      p.wins = 0;
      p.kills = 0;
    }
    this.roundNumber = 0;
    this.matchWinnerId = null;
    this.matchWinnerName = null;
    this.startRound();
  }

  private pickRandomMap(): void {
    const scheme = ARENA_SCHEMES[Math.floor(Math.random() * ARENA_SCHEMES.length)];
    if (scheme) this.config.schemeId = scheme.id;
    this.pickRandomTheme();
  }

  private pickRandomTheme(): void {
    if (ARENA_THEMES.length <= 1) {
      this.config.themeId = 0;
      return;
    }
    let next = Math.floor(Math.random() * ARENA_THEMES.length);
    if (next === this.config.themeId) {
      next = (next + 1 + Math.floor(Math.random() * (ARENA_THEMES.length - 1))) % ARENA_THEMES.length;
    }
    this.config.themeId = next;
  }

  private startRound(): void {
    // Remove disconnected players between rounds
    for (const [id, p] of this.players) {
      if (!p.isBot && !p.connected) this.players.delete(id);
    }

    if (this.config.randomMapEachRound) {
      this.pickRandomMap();
      this.persistMeta();
    } else if (this.config.randomThemeEachRound) {
      this.pickRandomTheme();
      this.persistMeta();
    }

    this.roundNumber++;
    this.phase = "countdown";
    this.countdown = 3.0;
    this.timeRemaining = this.config.roundSeconds;
    this.suddenDeath = false;
    this.suddenDeathIndex = 0;
    this.suddenDeathAccum = 0;
    this.roundEndGrace = 0;
    this.roundOverTimer = 0;
    this.roundWinnerId = null;
    this.roundWinnerName = null;
    this.bombs = [];
    this.bullets = [];
    this.brickHits.clear();
    this.duelTimer = 0;
    this.duelLastStage = "";
    this.duelStarterName = null;
    this.flames = [];
    this.powerups = [];

    this.resetArenaGrid();

    const scheme = this.getCurrentScheme();
    const list = [...this.players.values()];
    // Shuffle spawn slots per round for fairness
    const slotIndices = scheme.spawns.map((_, i) => i);
    for (let i = slotIndices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [slotIndices[i], slotIndices[j]] = [slotIndices[j], slotIndices[i]];
    }

    list.forEach((p, idx) => {
      const sp = scheme.spawns[slotIndices[idx % slotIndices.length]];
      this.clearSpawnPocket(sp.x, sp.y);
      p.alive = true;
      p.x = sp.x + 0.5;
      p.y = sp.y + 0.5;
      p.dir = "down";
      p.moving = false;
      p.cornered = false;
      p.cornerAnim = Math.floor(Math.random() * 8);
      p.actionAnim = "none";
      p.actionTimer = 0;
      p.carryingBomb = false;
      p.carriedBomb = null;
      p.carryingPlayerId = null;
      p.carriedById = null;
      p.flying = false;
      p.flyProgress = 0;
      p.lastBombTileX = -1;
      p.lastBombTileY = -1;
      p.lastBombTime = 0;
      p.deathAnim = Math.floor(Math.random() * 24);
      p.maxBombs = 1;
      p.flameRange = 2;
      p.speedLevel = 0;
      p.canKick = false;
      p.canPunch = false;
      p.canGrab = false;
      p.hasTrigger = false;
      p.hasSpooger = false;
      p.hasJelly = false;
      p.hasGun = false;
      p.gunCount = 0;
      p.gunChambers = [false, false, false, false, false, false];
      p.gunIndex = 0;
      p.gunSpun = false;
      p.gunSpinTimer = 0;
      p.reloadCheckActive = false;
      p.reloadCheckPos = 0;
      p.reloadCheckZoneStart = 0.45;
      p.reloadCheckZoneEnd = 0.67;
      p.hasUzi = false;
      p.uziAmmo = 0;
      p.uziMags = 0;
      p.uziReloadTimer = 0;
      p.uziHits = 0;
      p.gunCooldown = 0;
      p.lastReloadTime = 0;
      p.lastReloadLoadedIdx = -1;
      p.disease = "none";
      p.diseaseTimer = 0;
      p.invulnTimer = 1.5;
      p.botThinkTimer = 0;
      p.botTarget = null;
      p.diarrheaTimer = 0;
      p.iceDx = 0;
      p.iceDy = 0;
      p.iceTimer = 0;
      p.input = { dx: 0, dy: 0, pref: "x", bomb: false, action: false, detonate: false, roulette: false, slap: false, bombEdge: false, actionEdge: false, detonateEdge: false, rouletteEdge: false, slapEdge: false };
    });

    this.emitEvent("round_start", undefined, undefined, undefined, `Round ${this.roundNumber}`);
    this.broadcastState();
    this.ctx.waitUntil(this.syncLobbyDirectory());
    this.ensureLoopRunning();
  }

  private ensureLoopRunning(): void {
    if (this.loopHandle !== null) return;
    this.lastTickTime = Date.now();
    this.loopHandle = setInterval(() => {
      const now = Date.now();
      const dt = clamp((now - this.lastTickTime) / 1000, 0.01, 0.1);
      this.lastTickTime = now;
      this.tick(dt);
    }, TICK_MS);
  }

  private stopLoop(): void {
    if (this.loopHandle !== null) {
      clearInterval(this.loopHandle);
      this.loopHandle = null;
    }
  }

  private tick(dt: number): void {
    this.tickCount++;
    this.lobbySyncAccum += dt;
    if (this.lobbySyncAccum >= 15) {
      this.lobbySyncAccum = 0;
      this.ctx.waitUntil(this.syncLobbyDirectory());
    }

    if (this.phase === "lobby" || this.phase === "match_over") {
      return;
    }

    if (this.phase === "countdown") {
      this.countdown -= dt;
      if (this.countdown <= 0) {
        this.countdown = 0;
        this.phase = "playing";
      }
      this.broadcastState();
      return;
    }

    if (this.phase === "round_over") {
      this.roundOverTimer -= dt;
      if (this.roundOverTimer <= 0) {
        this.startRound();
      } else {
        this.broadcastState();
      }
      return;
    }

    // === PLAYING PHASE ===
    this.timeRemaining = Math.max(0, this.timeRemaining - dt);

    // Sudden Death spiral blocks
    if (this.timeRemaining <= SUDDEN_DEATH_THRESHOLD) {
      if (!this.suddenDeath) {
        this.suddenDeath = true;
        this.emitEvent("sudden_death", undefined, undefined, undefined, "HURRY UP! SUDDEN DEATH!");
      }
      this.suddenDeathAccum += dt;
      while (this.suddenDeathAccum >= SUDDEN_DEATH_INTERVAL && this.suddenDeathIndex < SPIRAL_ORDER.length) {
        this.suddenDeathAccum -= SUDDEN_DEATH_INTERVAL;
        const cell = SPIRAL_ORDER[this.suddenDeathIndex++];
        this.dropSuddenDeathBlock(cell.tx, cell.ty);
      }
    }

    // Haunted House (themeId === 7) regenerating bricks (VALUELST.RES #347 = 4s, #695 = 4-tile clear radius)
    if (this.config.themeId === 7 && !this.suddenDeath) {
      this.regenTimer += dt;
      if (this.regenTimer >= 4.0) {
        this.regenTimer = 0;
        const candidates: number[] = [];
        for (let i = 0; i < GRID_COLS * GRID_ROWS; i++) {
          if (this.initialBrickMask[i] !== 1 || this.grid[i] !== TILE_EMPTY) continue;
          const tx = i % GRID_COLS;
          const ty = Math.floor(i / GRID_COLS);
          if (this.bombs.some((b) => b.tx === tx && b.ty === ty)) continue;
          if (this.powerups.some((pu) => pu.tx === tx && pu.ty === ty)) continue;
          let tooClose = false;
          for (const pl of this.players.values()) {
            if (pl.alive && Math.abs(Math.floor(pl.x) - tx) + Math.abs(Math.floor(pl.y) - ty) < 4) {
              tooClose = true;
              break;
            }
          }
          if (!tooClose) candidates.push(i);
        }
        if (candidates.length > 0) {
          const pick = candidates[Math.floor(Math.random() * candidates.length)];
          this.grid[pick] = TILE_BRICK;
        }
      }
    }

    // Update AI bot decisions
    for (const p of this.players.values()) {
      if (p.isBot && p.alive) {
        this.updateBotAI(p, dt);
      }
    }

    // Update players (movement, bombs, actions, diseases)
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      this.updatePlayer(p, dt);
    }

    // Detect cornered/trapped players for authentic CORNER0..3.ANI panic animations!
    const liveDanger = this.computeDangerMap();
    for (const p of this.players.values()) {
      if (!p.alive) {
        p.cornered = false;
        continue;
      }
      const curTx = Math.floor(p.x);
      const curTy = Math.floor(p.y);
      const curIdx = tileIndex(curTx, curTy);
      let openNeighbors = 0;
      for (const [ox, oy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        if (!this.isTileBlockedForPlayer(curTx + ox, curTy + oy, p, 0, 0)) openNeighbors++;
      }
      const inBlastDanger = liveDanger[curIdx] > 0;
      let trapped = false;
      if (inBlastDanger) {
        const escape = this.findSafePath(curTx, curTy, liveDanger);
        trapped = escape === null;
      } else if (openNeighbors === 0) {
        // Completely boxed in on all 4 sides
        trapped = true;
      }
      if (trapped && !p.cornered) {
        p.cornerAnim = Math.floor(Math.random() * 8);
      }
      p.cornered = trapped;
    }

    // Disease contagion on player contact
    const alivePlayers = [...this.players.values()].filter((p) => p.alive);
    for (let i = 0; i < alivePlayers.length; i++) {
      for (let j = i + 1; j < alivePlayers.length; j++) {
        const a = alivePlayers[i];
        const b = alivePlayers[j];
        const distSq = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
        if (distSq < 0.42 * 0.42) {
          if (a.disease !== "none" && b.disease === "none") {
            b.disease = a.disease;
            b.diseaseTimer = Math.max(4, a.diseaseTimer);
            this.emitEvent("disease", Math.floor(b.x), Math.floor(b.y), b.id, `${b.name} caught ${b.disease}!`);
          } else if (b.disease !== "none" && a.disease === "none") {
            a.disease = b.disease;
            a.diseaseTimer = Math.max(4, b.diseaseTimer);
            this.emitEvent("disease", Math.floor(a.x), Math.floor(a.y), a.id, `${a.name} caught ${a.disease}!`);
          }
        }
      }
    }

    // Update powerups age & pickups
    for (let i = this.powerups.length - 1; i >= 0; i--) {
      const pu = this.powerups[i];
      pu.age += dt;
      for (const p of alivePlayers) {
        if (Math.floor(p.x) === pu.tx && Math.floor(p.y) === pu.ty) {
          this.applyPowerup(p, pu);
          this.powerups.splice(i, 1);
          break;
        }
      }
    }

    // Global H-key Cowboy Duel countdown!
    if (this.duelTimer > 0) {
      this.duelTimer = Math.max(0, this.duelTimer - dt);
      const stage =
        this.duelTimer > 2.8 ? "3" : this.duelTimer > 1.8 ? "2" : this.duelTimer > 0.8 ? "1" : this.duelTimer > 0 ? "draw" : "";
      if (stage !== this.duelLastStage) {
        this.duelLastStage = stage;
        if (stage === "2" || stage === "1") {
          this.emitEvent("duel_tick");
        } else if (stage === "draw") {
          this.emitEvent("duel_draw", undefined, undefined, undefined, "🤠 DRAW!!");
        } else if (stage === "") {
          this.duelStarterName = null;
        }
      }
    }

    // Update bombs (sliding, flying, obstacle bouncing, fuse timers) & bullets
    this.updateBombs(dt);
    this.updateBullets(dt);

    // Update flames & check player/bomb/powerup hits
    this.updateFlames(dt);

    // Check round end condition (with 0.65s grace window for mutual KOs)
    const survivors = [...this.players.values()].filter((p) => p.alive);
    if (survivors.length <= 1 || this.timeRemaining <= 0) {
      this.roundEndGrace += dt;
      if (this.roundEndGrace >= 0.65 || (survivors.length === 0 && this.roundEndGrace >= 0.35)) {
        this.finishRound(survivors);
      }
    } else {
      this.roundEndGrace = 0;
    }

    this.broadcastState();
  }

  private dropSuddenDeathBlock(tx: number, ty: number): void {
    const idx = tileIndex(tx, ty);
    this.grid[idx] = TILE_SUDDEN_DEATH;
    this.emitEvent("block_slam", tx, ty);
    // Remove bombs and powerups on crushed tile
    this.bombs = this.bombs.filter((b) => b.tx !== tx || b.ty !== ty);
    this.powerups = this.powerups.filter((pu) => pu.tx !== tx || pu.ty !== ty);
    // Crush any player standing on the tile (God Mode protects!)
    for (const p of this.players.values()) {
      if (p.alive && !p.carriedById && !p.godMode && Math.floor(p.x) === tx && Math.floor(p.y) === ty) {
        p.alive = false;
        p.deathAnim = Math.floor(Math.random() * 24);
        this.releaseCarriedPlayer(p, false);
        this.emitEvent("kill", tx, ty, p.id, `${p.name} was crushed by Sudden Death!`);
      }
    }
  }

  private updatePlayer(p: InternalPlayer, dt: number): void {
    if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - dt);
    if (p.gunCooldown > 0) p.gunCooldown = Math.max(0, p.gunCooldown - dt);
    if (p.gunSpinTimer > 0) p.gunSpinTimer = Math.max(0, p.gunSpinTimer - dt);
    if (p.uziReloadTimer > 0) p.uziReloadTimer = Math.max(0, p.uziReloadTimer - dt);
    if (p.reloadCheckActive) {
      if (!p.hasGun || p.carriedById || p.flying) {
        p.reloadCheckActive = false;
        p.reloadCheckPos = 0;
      } else {
        p.reloadCheckPos += dt * 1.15;
        if (p.reloadCheckPos >= 1) {
          p.reloadCheckActive = false;
          p.reloadCheckPos = 0;
          this.emitEvent("gun_reload_fail", Math.floor(p.x), Math.floor(p.y), p.id);
        }
      }
    }
    if (p.actionTimer > 0) {
      p.actionTimer = Math.max(0, p.actionTimer - dt);
      if (p.actionTimer === 0) p.actionAnim = "none";
    }
    if (p.diseaseTimer > 0) {
      p.diseaseTimer -= dt;
      if (p.diseaseTimer <= 0) {
        p.disease = "none";
        p.diseaseTimer = 0;
      }
    }

    // If this player is being HELD OVERHEAD by another player, stay locked to the carrier!
    if (p.carriedById) {
      const carrier = this.players.get(p.carriedById);
      if (!carrier || !carrier.alive || carrier.carryingPlayerId !== p.id) {
        p.carriedById = null;
      } else {
        p.x = carrier.x;
        p.y = carrier.y;
        p.moving = false;
        p.cornered = false;
        p.input.bombEdge = false;
        p.input.actionEdge = false;
        p.input.detonateEdge = false;
        p.input.rouletteEdge = false;
        p.input.slapEdge = false;
        return;
      }
    }

    // If this player was PUNCHED or THROWN into the air, fly along the parabolic arc over walls/bricks!
    if (p.flying) {
      p.moving = false;
      p.cornered = false;
      p.input.bombEdge = false;
      p.input.actionEdge = false;
      p.input.detonateEdge = false;
      p.input.rouletteEdge = false;
      p.input.slapEdge = false;
      p.flyProgress += dt * 2.9;
      if (p.flyProgress >= 1) {
        let landTx = p.flyTargetTx;
        let landTy = p.flyTargetTy;
        for (let tries = 0; tries < 15; tries++) {
          const blocked =
            this.grid[tileIndex(landTx, landTy)] !== TILE_EMPTY ||
            this.bombs.some((b) => !b.flying && b.tx === landTx && b.ty === landTy);
          if (!blocked) break;
          landTx = (landTx + p.flyDirX + GRID_COLS) % GRID_COLS;
          landTy = (landTy + p.flyDirY + GRID_ROWS) % GRID_ROWS;
        }
        p.flying = false;
        p.flyProgress = 0;
        p.x = landTx + 0.5;
        p.y = landTy + 0.5;
        this.emitEvent("bonk", landTx, landTy, p.id);
      } else {
        p.x = p.flyStartX + (p.flyTargetTx + 0.5 - p.flyStartX) * p.flyProgress;
        p.y = p.flyStartY + (p.flyTargetTy + 0.5 - p.flyStartY) * p.flyProgress;
      }
      return;
    }

    let dx = p.input.dx;
    let dy = p.input.dy;
    if (p.disease === "reverse") {
      dx = -dx;
      dy = -dy;
    }

    // Fast, crisp arcade movement (6.1 tiles/sec base + 0.85 per skate, 12.5 with turbo cheat)
    let speed = p.turboSpeed ? 12.5 : 6.1 + p.speedLevel * 0.85;
    if (!p.turboSpeed) {
      if (p.disease === "molasses") speed = 2.3;
      if (p.disease === "crack") speed = 10.2;
    }

    // If both axes are held simultaneously, honor the most recently pressed axis (pref)
    // and only fall back to the other axis when pref is blocked — zero oscillation!
    if (dx !== 0 && dy !== 0) {
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.y);
      const hBlocked = this.isTileBlockedForPlayer(tx + dx, ty, p, 0, 0);
      const vBlocked = this.isTileBlockedForPlayer(tx, ty + dy, p, 0, 0);
      if (p.input.pref === "x") {
        if (!hBlocked || vBlocked) dy = 0;
        else dx = 0;
      } else {
        if (!vBlocked || hBlocked) dx = 0;
        else dy = 0;
      }
    }

    if (dx < 0) p.dir = "left";
    else if (dx > 0) p.dir = "right";
    else if (dy < 0) p.dir = "up";
    else if (dy > 0) p.dir = "down";

    const prevX = p.x;
    const prevY = p.y;
    if (dx !== 0 || dy !== 0) {
      this.movePlayerLaneLocked(p, dx, dy, speed * dt);
    }
    p.moving = Math.abs(p.x - prevX) > 0.0005 || Math.abs(p.y - prevY) > 0.0005;

    // Keep any carried rival player locked smoothly overhead!
    if (p.carryingPlayerId) {
      const victim = this.players.get(p.carryingPlayerId);
      if (!victim || !victim.alive || victim.carriedById !== p.id) {
        p.carryingPlayerId = null;
      } else {
        victim.x = p.x;
        victim.y = p.y;
      }
    }

    // Update bomb pass-through sets once player steps off a bomb tile
    const curTx = Math.floor(p.x);
    const curTy = Math.floor(p.y);
    for (const b of this.bombs) {
      if (b.passThroughIds.has(p.id)) {
        const dist = Math.hypot(p.x - (b.tx + 0.5), p.y - (b.ty + 0.5));
        if (dist > 0.78 && (curTx !== b.tx || curTy !== b.ty)) {
          b.passThroughIds.delete(p.id);
        }
      }
    }

    // Poops (diarrhea) disease auto-drops bombs!
    if (p.disease === "poops") {
      p.diarrheaTimer -= dt;
      if (p.diarrheaTimer <= 0) {
        p.diarrheaTimer = 0.25;
        this.tryPlaceBomb(p, curTx, curTy);
      }
    }

    // Primary button (Z): Rapid-fire UZI (hold or tap), Shoot Revolver(s), or Bomb + double-tap Line Bomb!
    if (p.hasUzi) {
      if (p.input.bomb && p.gunCooldown <= 0 && p.uziReloadTimer <= 0) {
        if (p.uziAmmo > 0) {
          this.fireUzi(p);
        } else if (p.input.bombEdge) {
          this.emitEvent("gun_click", curTx, curTy, p.id);
        }
      }
    } else if (p.input.bombEdge) {
      if (p.hasGun) {
        this.fireGun(p, false);
      } else {
        const nowMs = Date.now();
        const bombAlreadyHere = this.bombs.some((b) => !b.flying && b.tx === curTx && b.ty === curTy);
        if (
          p.hasSpooger &&
          bombAlreadyHere &&
          p.lastBombTileX === curTx &&
          p.lastBombTileY === curTy &&
          nowMs - p.lastBombTime <= 600
        ) {
          const { vx, vy } = dirToVec(p.dir);
          let lx = curTx + vx;
          let ly = curTy + vy;
          for (let i = 0; i < 8; i++) {
            if (!inBounds(lx, ly) || this.grid[tileIndex(lx, ly)] !== TILE_EMPTY) break;
            if (!this.tryPlaceBomb(p, lx, ly)) break;
            lx += vx;
            ly += vy;
          }
          p.lastBombTime = 0;
        } else {
          const placed = this.tryPlaceBomb(p, curTx, curTy);
          if (placed || bombAlreadyHere) {
            p.lastBombTileX = curTx;
            p.lastBombTileY = curTy;
            p.lastBombTime = nowMs;
          }
        }
      }
    }

    // Dedicated Detonate / Reload button (C by default):
    // - With UZI: reloads entire 32-round magazine at once (consumes 1 reserve mag; 2 mags total!)
    // - With Revolver(s): 1st press starts reload skillcheck bar; 2nd press inside sweet-spot loads bullet(s)!
    // - Without Gun/UZI + Remote Trigger: detonates oldest remote trigger bomb!
    if (p.input.detonateEdge) {
      if (p.hasUzi) {
        this.handleUziReload(p);
      } else if (p.hasGun) {
        this.handleGunReloadSkillcheck(p);
      } else if (p.hasTrigger) {
        const trigBomb = this.bombs.find((b) => b.ownerId === p.id && b.trigger && !b.flying);
        if (trigBomb) {
          this.detonateBomb(trigBomb);
        }
      }
    }

    // Russian Roulette button (V by default): pull the trigger aimed at YOURSELF!
    if (p.input.rouletteEdge && p.hasGun) {
      this.fireGun(p, true);
    }

    // Slap button (B by default): harmless comic slap (always plays animation; loud SLAP SFX if next to a player!)
    if (p.input.slapEdge) {
      this.handleSlap(p);
    }

    // Secondary action (X): Hold/Throw, Punch, Spin Revolver Cylinder, or Stop Kicked Bomb
    if (p.input.actionEdge) {
      this.handleSecondaryAction(p);
    }

    p.input.bombEdge = false;
    p.input.actionEdge = false;
    p.input.detonateEdge = false;
    p.input.rouletteEdge = false;
    p.input.slapEdge = false;
  }

  private equipRevolver(p: InternalPlayer, count: 1 | 2): void {
    p.hasUzi = false;
    p.uziAmmo = 0;
    p.uziMags = 0;
    p.uziReloadTimer = 0;
    p.hasGun = true;
    p.gunCount = count;
    p.gunChambers = Array.from({ length: count * 6 }, () => true);
    p.gunIndex = 0;
    p.gunSpun = false;
    p.gunSpinTimer = 0;
    p.reloadCheckActive = false;
    p.reloadCheckPos = 0;
  }

  private equipUzi(p: InternalPlayer): void {
    p.hasGun = false;
    p.gunCount = 0;
    p.gunChambers = [false, false, false, false, false, false];
    p.gunIndex = 0;
    p.gunSpun = false;
    p.gunSpinTimer = 0;
    p.reloadCheckActive = false;
    p.reloadCheckPos = 0;
    p.hasUzi = true;
    p.uziAmmo = 32;
    p.uziMags = 1; // 1 loaded + 1 spare = 2 magazines total!
    p.uziReloadTimer = 0;
  }

  private fireUzi(p: InternalPlayer): void {
    if (!p.alive || !p.hasUzi || p.uziAmmo <= 0) return;
    p.gunCooldown = 0.065; // ~15 rounds/sec rapid fire!
    p.uziAmmo--;

    const curTx = Math.floor(p.x);
    const curTy = Math.floor(p.y);
    const { vx, vy } = dirToVec(p.dir);
    const spread = (Math.random() - 0.5) * 1.3;
    this.bullets.push({
      id: crypto.randomUUID().slice(0, 8),
      ownerId: p.id,
      weapon: "uzi",
      x: p.x + vx * 0.34,
      y: p.y + vy * 0.34,
      vx: vx * 26 - vy * spread,
      vy: vy * 26 + vx * spread,
    });
    this.emitEvent("uzi_shoot", curTx, curTy, p.id);

    // Once both magazines are completely spent, automatically default back to bombs!
    if (p.uziAmmo <= 0 && p.uziMags <= 0) {
      p.hasUzi = false;
      p.uziAmmo = 0;
      p.uziMags = 0;
      p.uziReloadTimer = 0;
      this.emitEvent("uzi_empty", curTx, curTy, p.id);
    }
  }

  private handleUziReload(p: InternalPlayer): void {
    if (!p.hasUzi || p.uziReloadTimer > 0) return;
    const curTx = Math.floor(p.x);
    const curTy = Math.floor(p.y);
    if (p.uziAmmo >= 32) return;
    if (p.uziMags <= 0) {
      if (p.uziAmmo <= 0) {
        p.hasUzi = false;
        this.emitEvent("uzi_empty", curTx, curTy, p.id);
      } else {
        this.emitEvent("gun_click", curTx, curTy, p.id);
      }
      return;
    }
    p.uziMags--;
    p.uziAmmo = 32;
    p.uziReloadTimer = 0.5;
    this.emitEvent("uzi_reload", curTx, curTy, p.id);
  }

  private fireGun(p: InternalPlayer, selfShot: boolean): void {
    if (!p.alive || p.gunCooldown > 0) return;
    p.gunCooldown = 0.16;
    p.reloadCheckActive = false;
    p.reloadCheckPos = 0;

    const isDual = p.gunCount >= 2 && p.gunChambers.length >= 12;
    const curIdx = p.gunIndex % 6;
    const hasLeft = Boolean(p.gunChambers[curIdx]);
    const hasRight = isDual ? Boolean(p.gunChambers[curIdx + 6]) : false;

    p.gunChambers[curIdx] = false;
    if (isDual) p.gunChambers[curIdx + 6] = false;
    p.gunIndex = (curIdx + 1) % 6;

    const curTx = Math.floor(p.x);
    const curTy = Math.floor(p.y);

    if (!hasLeft && !hasRight) {
      if (selfShot) {
        this.emitEvent("gun_click", curTx, curTy, p.id, `😅 ${p.name} survived Russian Roulette! (*CLICK*)`);
      } else {
        this.emitEvent("gun_click", curTx, curTy, p.id);
      }
      return;
    }

    if (!p.gunChambers.some(Boolean)) {
      p.gunSpun = false;
    }

    if (selfShot) {
      this.emitEvent("gun_shoot", curTx, curTy, p.id);
      if (!p.godMode) {
        p.alive = false;
        p.deathAnim = Math.floor(Math.random() * 24);
        this.releaseCarriedPlayer(p, false);
        this.emitEvent("kill", curTx, curTy, p.id, `💀 ${p.name} lost at Russian Roulette!`);
      } else {
        this.emitEvent("gun_click", curTx, curTy, p.id, `🛡️ God Mode saved ${p.name} from Russian Roulette!`);
      }
      return;
    }

    const { vx, vy } = dirToVec(p.dir);
    const perpX = -vy;
    const perpY = vx;
    if (isDual) {
      if (hasLeft) {
        this.bullets.push({
          id: crypto.randomUUID().slice(0, 8),
          ownerId: p.id,
          weapon: "revolver",
          x: p.x + vx * 0.34 - perpX * 0.16,
          y: p.y + vy * 0.34 - perpY * 0.16,
          vx: vx * 24,
          vy: vy * 24,
        });
      }
      if (hasRight) {
        this.bullets.push({
          id: crypto.randomUUID().slice(0, 8),
          ownerId: p.id,
          weapon: "revolver",
          x: p.x + vx * 0.34 + perpX * 0.16,
          y: p.y + vy * 0.34 + perpY * 0.16,
          vx: vx * 24,
          vy: vy * 24,
        });
      }
    } else {
      this.bullets.push({
        id: crypto.randomUUID().slice(0, 8),
        ownerId: p.id,
        weapon: "revolver",
        x: p.x + vx * 0.34,
        y: p.y + vy * 0.34,
        vx: vx * 24,
        vy: vy * 24,
      });
    }
    this.emitEvent("gun_shoot", curTx, curTy, p.id);
  }

  private spinGunCylinder(p: InternalPlayer): void {
    p.reloadCheckActive = false;
    p.reloadCheckPos = 0;
    const shuffleDrum = (offset: number) => {
      for (let i = 5; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = p.gunChambers[offset + i];
        p.gunChambers[offset + i] = p.gunChambers[offset + j];
        p.gunChambers[offset + j] = tmp;
      }
    };
    shuffleDrum(0);
    if (p.gunCount >= 2 && p.gunChambers.length >= 12) {
      shuffleDrum(6);
    }
    p.gunIndex = Math.floor(Math.random() * 6);
    p.gunSpun = true;
    p.gunSpinTimer = 0.55;
    this.emitEvent("gun_spin", Math.floor(p.x), Math.floor(p.y), p.id);
  }

  private handleGunReloadSkillcheck(p: InternalPlayer): void {
    const curTx = Math.floor(p.x);
    const curTy = Math.floor(p.y);
    const isDual = p.gunCount >= 2 && p.gunChambers.length >= 12;

    // 2nd press of C while skillcheck bar is active -> evaluate timing!
    if (p.reloadCheckActive) {
      const pos = p.reloadCheckPos;
      const hit = pos >= p.reloadCheckZoneStart - 0.045 && pos <= p.reloadCheckZoneEnd + 0.045;
      p.reloadCheckActive = false;
      p.reloadCheckPos = 0;

      if (!hit) {
        this.emitEvent("gun_reload_fail", curTx, curTy, p.id);
        return;
      }

      // HIT! Load 1 bullet into each revolver drum (1 for single, up to 2 for dual)!
      p.gunSpun = false;
      const loadOneInDrum = (offset: number): number => {
        if (!p.gunChambers[offset + (p.gunIndex % 6)]) {
          p.gunChambers[offset + (p.gunIndex % 6)] = true;
          return p.gunIndex % 6;
        }
        for (let step = 1; step < 6; step++) {
          const cand = (p.gunIndex + step) % 6;
          if (!p.gunChambers[offset + cand]) {
            p.gunChambers[offset + cand] = true;
            return cand;
          }
        }
        return -1;
      };

      const loadedL = loadOneInDrum(0);
      const loadedR = isDual ? loadOneInDrum(6) : -1;
      const loadedAny = loadedL !== -1 || loadedR !== -1;
      if (loadedAny) {
        const refIdx = loadedL !== -1 ? loadedL : loadedR;
        p.gunIndex = (refIdx + 1) % 6;
        this.emitEvent("gun_reload", curTx, curTy, p.id, loadedL !== -1 && loadedR !== -1 ? "+2 BULLETS!" : "+1 BULLET!");
      } else {
        this.emitEvent("gun_click", curTx, curTy, p.id);
      }
      return;
    }

    // 1st press of C -> start reload skillcheck if at least one chamber is empty!
    if (!p.gunChambers.some((loaded) => !loaded)) {
      this.emitEvent("gun_click", curTx, curTy, p.id);
      return;
    }

    p.gunSpun = false;
    p.reloadCheckActive = true;
    p.reloadCheckPos = 0;
    p.reloadCheckZoneStart = Number((0.34 + Math.random() * 0.38).toFixed(2));
    p.reloadCheckZoneEnd = Number((p.reloadCheckZoneStart + 0.22).toFixed(2));
    this.emitEvent("gun_click", curTx, curTy, p.id);
  }

  private handleSlap(p: InternalPlayer): void {
    // Always play slap animation even if nobody is close!
    p.actionAnim = "slap";
    p.actionTimer = 0.24;

    const curTx = Math.floor(p.x);
    const curTy = Math.floor(p.y);
    const { vx, vy } = dirToVec(p.dir);
    const frontTx = curTx + vx;
    const frontTy = curTy + vy;

    let slapped: InternalPlayer | undefined;
    for (const other of this.players.values()) {
      if (other.id === p.id || !other.alive || other.flying || other.carriedById) continue;
      const otx = Math.floor(other.x);
      const oty = Math.floor(other.y);
      const dist = Math.hypot(other.x - p.x, other.y - p.y);
      if (
        dist <= 1.35 ||
        (otx === frontTx && oty === frontTy) ||
        (otx === curTx && oty === curTy)
      ) {
        slapped = other;
        break;
      }
    }

    if (slapped) {
      // Harmless comic slap: plays loud slap SFX & visual without hurting or moving them!
      this.emitEvent("slap", Math.floor(slapped.x), Math.floor(slapped.y), p.id);
    } else {
      this.emitEvent("slap_whiff", curTx, curTy, p.id);
    }
  }

  private updateBullets(dt: number): void {
    const subSteps = 2;
    const subDt = dt / subSteps;

    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      let removed = false;

      for (let step = 0; step < subSteps && !removed; step++) {
        b.x += b.vx * subDt;
        b.y += b.vy * subDt;

        const tx = Math.floor(b.x);
        const ty = Math.floor(b.y);
        if (!inBounds(tx, ty)) {
          removed = true;
          break;
        }

        const tile = this.grid[tileIndex(tx, ty)];
        if (tile === TILE_WALL || tile === TILE_SUDDEN_DEATH) {
          this.emitEvent("bullet_hit", tx, ty, b.ownerId);
          removed = true;
          break;
        }
        if (tile === TILE_BRICK) {
          const idx = tileIndex(tx, ty);
          if (b.weapon === "uzi") {
            const hits = (this.brickHits.get(idx) ?? 0) + 1;
            if (hits >= 5) {
              this.brickHits.delete(idx);
              this.grid[idx] = TILE_EMPTY;
              this.maybeSpawnPowerup(tx, ty);
            } else {
              this.brickHits.set(idx, hits);
            }
          } else {
            this.brickHits.delete(idx);
            this.grid[idx] = TILE_EMPTY;
            this.maybeSpawnPowerup(tx, ty);
          }
          this.emitEvent("bullet_hit", tx, ty, b.ownerId);
          removed = true;
          break;
        }

        const hitBomb = this.bombs.find((bm) => !bm.flying && bm.tx === tx && bm.ty === ty);
        if (hitBomb) {
          this.detonateBomb(hitBomb);
          removed = true;
          break;
        }

        for (const p of this.players.values()) {
          if (p.id === b.ownerId || !p.alive || p.flying || p.carriedById || p.godMode || p.invulnTimer > 0) continue;
          if (Math.hypot(p.x - b.x, p.y - b.y) < 0.46) {
            if (b.weapon === "uzi") {
              p.uziHits++;
              if (p.uziHits < 2) {
                this.emitEvent("bullet_hit", tx, ty, p.id, "HIT 1/2");
                removed = true;
                break;
              }
            }
            p.alive = false;
            p.uziHits = 0;
            p.deathAnim = Math.floor(Math.random() * 24);
            this.releaseCarriedPlayer(p, false);
            const killer = this.players.get(b.ownerId);
            if (killer && killer.id !== p.id) {
              killer.kills++;
              const verb = b.weapon === "uzi" ? "sprayed down" : "shot";
              this.emitEvent("kill", tx, ty, p.id, `🔫 ${killer.name} ${verb} ${p.name}!`);
            } else {
              this.emitEvent("kill", tx, ty, p.id, `🔫 ${p.name} was shot!`);
            }
            removed = true;
            break;
          }
        }
      }

      if (removed) {
        this.bullets.splice(i, 1);
      }
    }
  }

  // Smooth, direct 90-degree arcade grid movement: smooth lane centering, ZERO sideways corner-sliding!
  private movePlayerLaneLocked(p: InternalPlayer, dx: number, dy: number, step: number): void {
    const tx = Math.floor(p.x);
    const ty = Math.floor(p.y);
    const cx = tx + 0.5;
    const cy = ty + 0.5;

    if (dx !== 0) {
      const nextTx = tx + dx;
      const aheadBlocked = this.isTileBlockedForPlayer(nextTx, ty, p, dx, 0);
      if (!aheadBlocked) {
        // Smoothly glide onto the horizontal lane center (no jarring teleport snap!)
        const yOff = cy - p.y;
        if (Math.abs(yOff) > 0.0005) {
          p.y += Math.sign(yOff) * Math.min(Math.abs(yOff), step * 1.45);
        }
        p.x += dx * step;
      } else {
        // Move straight up to tile center and stop cleanly — zero corner sliding!
        if (dx > 0 && p.x < cx) {
          p.x = Math.min(cx, p.x + step);
        } else if (dx < 0 && p.x > cx) {
          p.x = Math.max(cx, p.x - step);
        }
      }
    } else if (dy !== 0) {
      const nextTy = ty + dy;
      const aheadBlocked = this.isTileBlockedForPlayer(tx, nextTy, p, 0, dy);
      if (!aheadBlocked) {
        // Smoothly glide onto the vertical lane center (no jarring teleport snap!)
        const xOff = cx - p.x;
        if (Math.abs(xOff) > 0.0005) {
          p.x += Math.sign(xOff) * Math.min(Math.abs(xOff), step * 1.45);
        }
        p.y += dy * step;
      } else {
        if (dy > 0 && p.y < cy) {
          p.y = Math.min(cy, p.y + step);
        } else if (dy < 0 && p.y > cy) {
          p.y = Math.max(cy, p.y - step);
        }
      }
    }

    p.x = clamp(p.x, 0.5, GRID_COLS - 0.5);
    p.y = clamp(p.y, 0.5, GRID_ROWS - 0.5);
  }

  private isTileBlockedForPlayer(
    tx: number,
    ty: number,
    player: InternalPlayer,
    pushDx: number,
    pushDy: number
  ): boolean {
    if (!inBounds(tx, ty)) return true;
    if (this.grid[tileIndex(tx, ty)] !== TILE_EMPTY) return true;

    const bomb = this.bombs.find((b) => !b.flying && b.tx === tx && b.ty === ty);
    if (bomb) {
      if (bomb.passThroughIds.has(player.id)) return false;
      // Kick mechanic!
      if (player.canKick && !bomb.sliding && (pushDx !== 0 || pushDy !== 0)) {
        const nextTx = tx + pushDx;
        const nextTy = ty + pushDy;
        if (this.canBombSlideInto(nextTx, nextTy)) {
          bomb.sliding = true;
          bomb.vx = pushDx * 8.5;
          bomb.vy = pushDy * 8.5;
          bomb.passThroughIds.clear();
          player.actionAnim = "kick";
          player.actionTimer = 0.22;
          this.emitEvent("kick", tx, ty, player.id);
        }
      }
      return true;
    }
    return false;
  }

  private canBombSlideInto(tx: number, ty: number): boolean {
    if (!inBounds(tx, ty)) return false;
    if (this.grid[tileIndex(tx, ty)] !== TILE_EMPTY) return false;
    if (this.bombs.some((b) => !b.flying && b.tx === tx && b.ty === ty)) return false;
    for (const p of this.players.values()) {
      if (p.alive && Math.floor(p.x) === tx && Math.floor(p.y) === ty) return false;
    }
    return true;
  }

  private tryPlaceBomb(p: InternalPlayer, tx: number, ty: number): boolean {
    if (p.disease === "constipation") return false;
    if (!inBounds(tx, ty) || this.grid[tileIndex(tx, ty)] !== TILE_EMPTY) return false;
    if (this.bombs.some((b) => !b.flying && b.tx === tx && b.ty === ty)) return false;

    const ownedCount = this.bombs.filter((b) => b.ownerId === p.id).length;
    if (ownedCount >= p.maxBombs) return false;

    const passThrough = new Set<string>([p.id]);
    for (const other of this.players.values()) {
      if (other.alive && Math.floor(other.x) === tx && Math.floor(other.y) === ty) {
        passThrough.add(other.id);
      }
    }

    const fuse = p.hasTrigger ? TRIGGER_FUSE_SECONDS : p.disease === "short_fuse" ? 0.85 : BASE_FUSE_SECONDS;
    const range = p.disease === "short_flame" ? 1 : p.flameRange;
    this.bombs.push({
      id: crypto.randomUUID().slice(0, 8),
      ownerId: p.id,
      x: tx + 0.5,
      y: ty + 0.5,
      tx,
      ty,
      range,
      fuse,
      maxFuse: fuse,
      trigger: p.hasTrigger,
      jelly: p.hasJelly,
      sliding: false,
      vx: 0,
      vy: 0,
      flying: false,
      flyProgress: 0,
      bounceCount: 0,
      passThroughIds: passThrough,
      flyStartX: tx + 0.5,
      flyStartY: ty + 0.5,
      flyTargetTx: tx,
      flyTargetTy: ty,
      flyDirX: 0,
      flyDirY: 0,
      createdAtTick: this.tickCount,
    });
    this.emitEvent("bomb_place", tx, ty, p.id);
    return true;
  }

  private releaseCarriedPlayer(carrier: InternalPlayer, throwForward: boolean): void {
    if (!carrier.carryingPlayerId) return;
    const victim = this.players.get(carrier.carryingPlayerId);
    carrier.carryingPlayerId = null;
    if (!victim) return;
    victim.carriedById = null;
    if (!victim.alive) return;

    const curTx = Math.floor(carrier.x);
    const curTy = Math.floor(carrier.y);
    if (throwForward) {
      const { vx, vy } = dirToVec(carrier.dir);
      victim.flying = true;
      victim.flyProgress = 0;
      victim.flyStartX = carrier.x;
      victim.flyStartY = carrier.y;
      victim.flyDirX = vx;
      victim.flyDirY = vy;
      victim.flyTargetTx = (curTx + vx * 3 + GRID_COLS * 3) % GRID_COLS;
      victim.flyTargetTy = (curTy + vy * 3 + GRID_ROWS * 3) % GRID_ROWS;
      victim.moving = false;
      victim.cornered = false;
      victim.actionAnim = "none";
      victim.actionTimer = 0;
      this.emitEvent("throw", curTx, curTy, carrier.id);
    } else {
      victim.x = curTx + 0.5;
      victim.y = curTy + 0.5;
      victim.invulnTimer = Math.max(victim.invulnTimer, 0.35);
    }
  }

  private handleSecondaryAction(p: InternalPlayer): void {
    const { vx, vy } = dirToVec(p.dir);
    const curTx = Math.floor(p.x);
    const curTy = Math.floor(p.y);
    const frontTx = curTx + vx;
    const frontTy = curTy + vy;
    const standingStill = !p.moving && p.input.dx === 0 && p.input.dy === 0;

    // 0a. If currently holding another player overhead, THROW them 3 tiles forward like a bomb!
    if (p.carryingPlayerId) {
      this.releaseCarriedPlayer(p, true);
      return;
    }

    // 0b. If currently carrying a grabbed bomb overhead, THROW it 3 tiles forward!
    if (p.carryingBomb && p.carriedBomb) {
      const cb = p.carriedBomb;
      p.carryingBomb = false;
      p.carriedBomb = null;
      const fuse = cb.trigger ? TRIGGER_FUSE_SECONDS : BASE_FUSE_SECONDS;
      this.bombs.push({
        id: crypto.randomUUID().slice(0, 8),
        ownerId: cb.ownerId,
        x: curTx + 0.5,
        y: curTy + 0.5,
        tx: curTx,
        ty: curTy,
        range: cb.range,
        fuse,
        maxFuse: fuse,
        trigger: cb.trigger,
        jelly: cb.jelly,
        sliding: false,
        vx: 0,
        vy: 0,
        flying: true,
        flyProgress: 0,
        bounceCount: 0,
        passThroughIds: new Set(),
        flyStartX: p.x,
        flyStartY: p.y,
        flyTargetTx: (curTx + vx * 3 + GRID_COLS * 3) % GRID_COLS,
        flyTargetTy: (curTy + vy * 3 + GRID_ROWS * 3) % GRID_ROWS,
        flyDirX: vx,
        flyDirY: vy,
        createdAtTick: this.tickCount,
      });
      this.emitEvent("throw", curTx, curTy, p.id);
      return;
    }

    // 1. Grab / Hold ONLY triggers when standing completely still!
    // Can pick up bombs (underfoot if also holding Punch, or underfoot/in front) OR pick up rival players overhead!
    if (p.canGrab && standingStill) {
      const grabBombIdx = this.bombs.findIndex((b) => {
        if (b.flying) return false;
        if (b.tx === curTx && b.ty === curTy) return true;
        return !p.canPunch && b.tx === frontTx && b.ty === frontTy;
      });
      if (grabBombIdx !== -1) {
        const gb = this.bombs.splice(grabBombIdx, 1)[0];
        p.carryingBomb = true;
        p.carriedBomb = { ownerId: gb.ownerId, range: gb.range, trigger: gb.trigger, jelly: gb.jelly };
        this.emitEvent("grab", gb.tx, gb.ty, p.id);
        return;
      }

      // Pick up a rival player right next to or overlapping you and hold them overhead!
      let grabPlayer: InternalPlayer | undefined;
      for (const other of this.players.values()) {
        if (other.id === p.id || !other.alive || other.flying || other.carriedById) continue;
        const otx = Math.floor(other.x);
        const oty = Math.floor(other.y);
        if ((otx === curTx && oty === curTy) || (otx === frontTx && oty === frontTy)) {
          grabPlayer = other;
          break;
        }
        const relX = other.x - p.x;
        const relY = other.y - p.y;
        const along = relX * vx + relY * vy;
        const perp = Math.abs(relX * vy - relY * vx);
        if (along >= -0.25 && along <= 1.25 && perp <= 0.65) {
          grabPlayer = other;
          break;
        }
      }
      if (grabPlayer) {
        // If the victim was holding someone else, release them safely first
        if (grabPlayer.carryingPlayerId) this.releaseCarriedPlayer(grabPlayer, false);
        p.carryingPlayerId = grabPlayer.id;
        grabPlayer.carriedById = p.id;
        grabPlayer.x = p.x;
        grabPlayer.y = p.y;
        grabPlayer.moving = false;
        grabPlayer.cornered = false;
        grabPlayer.actionAnim = "none";
        grabPlayer.actionTimer = 0;
        this.emitEvent("grab", Math.floor(grabPlayer.x), Math.floor(grabPlayer.y), p.id);
        return;
      }
    }

    // Pre-check punch targets (adjacent bomb or adjacent rival player) so Punch & Trigger don't collide
    const punchBomb = p.canPunch
      ? (this.bombs.find((b) => !b.flying && b.tx === frontTx && b.ty === frontTy) ??
        (!p.canGrab ? this.bombs.find((b) => !b.flying && b.tx === curTx && b.ty === curTy) : undefined))
      : undefined;

    let punchPlayer: InternalPlayer | undefined;
    if (p.canPunch && !punchBomb) {
      for (const other of this.players.values()) {
        if (other.id === p.id || !other.alive || other.flying || other.carriedById) continue;
        const otx = Math.floor(other.x);
        const oty = Math.floor(other.y);
        if ((otx === frontTx && oty === frontTy) || (otx === curTx && oty === curTy)) {
          punchPlayer = other;
          break;
        }
        const relX = other.x - p.x;
        const relY = other.y - p.y;
        const along = relX * vx + relY * vy;
        const perp = Math.abs(relX * vy - relY * vx);
        if (along > 0 && along <= 1.35 && perp <= 0.65) {
          punchPlayer = other;
          break;
        }
      }
    }

    // 2. Revolver Cylinder Spin on X (when carrying Gun and not punching an actual target right in front!)
    if (p.hasGun && !punchBomb && !punchPlayer) {
      this.spinGunCylinder(p);
      return;
    }

    // 3. Punch: ALWAYS triggers punch animation even on whiff! (Remote Trigger is on dedicated C key!)
    // Can punch bombs OR rival players 3 tiles forward (players fly & bounce non-lethally like bombs!)
    if (p.canPunch) {
      p.actionAnim = "punch";
      p.actionTimer = 0.22;

      if (punchBomb) {
        punchBomb.sliding = false;
        punchBomb.vx = 0;
        punchBomb.vy = 0;
        punchBomb.flying = true;
        punchBomb.flyProgress = 0;
        punchBomb.bounceCount = 0;
        punchBomb.flyStartX = punchBomb.x;
        punchBomb.flyStartY = punchBomb.y;
        punchBomb.flyDirX = vx;
        punchBomb.flyDirY = vy;
        punchBomb.flyTargetTx = (punchBomb.tx + vx * 3 + GRID_COLS * 3) % GRID_COLS;
        punchBomb.flyTargetTy = (punchBomb.ty + vy * 3 + GRID_ROWS * 3) % GRID_ROWS;
        punchBomb.passThroughIds.clear();
        this.emitEvent("punch", punchBomb.tx, punchBomb.ty, p.id);
        return;
      }

      if (punchPlayer) {
        if (punchPlayer.carryingPlayerId) this.releaseCarriedPlayer(punchPlayer, false);
        const otx = Math.floor(punchPlayer.x);
        const oty = Math.floor(punchPlayer.y);
        punchPlayer.flying = true;
        punchPlayer.flyProgress = 0;
        punchPlayer.flyStartX = punchPlayer.x;
        punchPlayer.flyStartY = punchPlayer.y;
        punchPlayer.flyDirX = vx;
        punchPlayer.flyDirY = vy;
        punchPlayer.flyTargetTx = (otx + vx * 3 + GRID_COLS * 3) % GRID_COLS;
        punchPlayer.flyTargetTy = (oty + vy * 3 + GRID_ROWS * 3) % GRID_ROWS;
        punchPlayer.moving = false;
        punchPlayer.actionAnim = "none";
        punchPlayer.actionTimer = 0;
        this.emitEvent("punch", otx, oty, p.id);
        return;
      }

      // Empty air whiff: still show punch animation and play punch swoosh!
      for (const b of this.bombs) {
        if (b.ownerId === p.id && b.sliding) {
          b.sliding = false;
          b.vx = 0;
          b.vy = 0;
          b.x = b.tx + 0.5;
          b.y = b.ty + 0.5;
          this.emitEvent("bomb_stop", b.tx, b.ty, p.id);
        }
      }
      this.emitEvent("punch", curTx, curTy, p.id);
      return;
    }

    // 4. Stop any sliding bomb owned by this player (Line Bomb / Spooger is triggered by double-tap Bomb!)
    for (const b of this.bombs) {
      if (b.ownerId === p.id && b.sliding) {
        b.sliding = false;
        b.vx = 0;
        b.vy = 0;
        b.x = b.tx + 0.5;
        b.y = b.ty + 0.5;
        this.emitEvent("bomb_stop", b.tx, b.ty, p.id);
      }
    }
  }

  private updateBombs(dt: number): void {
    const toDetonate: InternalBomb[] = [];

    for (const b of this.bombs) {
      if (b.flying) {
        // Initial 3-tile Punch/Throw arc vs crisp 1-tile obstacle bounce hops!
        const flySpeed = b.bounceCount === 0 ? 3.1 : 5.6;
        b.flyProgress += dt * flySpeed;

        if (b.flyProgress >= 1) {
          const hitTx = b.flyTargetTx;
          const hitTy = b.flyTargetTy;
          const hitObstacle =
            this.grid[tileIndex(hitTx, hitTy)] !== TILE_EMPTY ||
            this.bombs.some((other) => other !== b && !other.flying && other.tx === hitTx && other.ty === hitTy) ||
            [...this.players.values()].some(
              (pl) => pl.alive && !pl.flying && !pl.carriedById && Math.floor(pl.x) === hitTx && Math.floor(pl.y) === hitTy
            );

          if (hitObstacle && b.bounceCount < 15) {
            // Visible bounce hop off the obstacle to the next tile!
            b.flyStartX = hitTx + 0.5;
            b.flyStartY = hitTy + 0.5;
            b.flyTargetTx = (hitTx + b.flyDirX + GRID_COLS) % GRID_COLS;
            b.flyTargetTy = (hitTy + b.flyDirY + GRID_ROWS) % GRID_ROWS;
            b.flyProgress = 0;
            b.bounceCount++;
            b.tx = hitTx;
            b.ty = hitTy;
            b.x = hitTx + 0.5;
            b.y = hitTy + 0.5;
            this.emitEvent("bomb_bounce", hitTx, hitTy, b.ownerId);
            continue;
          }

          // Clear tile reached — land cleanly!
          b.flying = false;
          b.flyProgress = 0;
          b.bounceCount = 0;
          b.tx = hitTx;
          b.ty = hitTy;
          b.x = hitTx + 0.5;
          b.y = hitTy + 0.5;
        } else {
          // Interpolate visually across arc (with clean edge wrap-around when crossing arena border)
          const targetX = b.flyTargetTx + 0.5;
          const targetY = b.flyTargetTy + 0.5;
          if (Math.abs(targetX - b.flyStartX) > 4 || Math.abs(targetY - b.flyStartY) > 4) {
            const span = b.bounceCount === 0 ? 3 : 1;
            const rawX = b.flyStartX + b.flyDirX * span * b.flyProgress;
            const rawY = b.flyStartY + b.flyDirY * span * b.flyProgress;
            b.x = ((rawX % GRID_COLS) + GRID_COLS) % GRID_COLS;
            b.y = ((rawY % GRID_ROWS) + GRID_ROWS) % GRID_ROWS;
          } else {
            b.x = b.flyStartX + (targetX - b.flyStartX) * b.flyProgress;
            b.y = b.flyStartY + (targetY - b.flyStartY) * b.flyProgress;
          }
        }
        continue;
      }

      if (b.sliding) {
        const nextX = b.x + b.vx * dt;
        const nextY = b.y + b.vy * dt;
        const dirX = Math.sign(b.vx);
        const dirY = Math.sign(b.vy);
        const lookTx = Math.floor(nextX + dirX * 0.45);
        const lookTy = Math.floor(nextY + dirY * 0.45);
        const curTx = Math.floor(b.x);
        const curTy = Math.floor(b.y);

        if ((lookTx !== curTx || lookTy !== curTy) && !this.canBombSlideInto(lookTx, lookTy)) {
          if (b.jelly) {
            // Bounce!
            b.vx = -b.vx;
            b.vy = -b.vy;
            b.x = curTx + 0.5;
            b.y = curTy + 0.5;
            this.emitEvent("jelly_bounce", curTx, curTy);
          } else {
            b.sliding = false;
            b.vx = 0;
            b.vy = 0;
            b.tx = curTx;
            b.ty = curTy;
            b.x = curTx + 0.5;
            b.y = curTy + 0.5;
            this.emitEvent("bomb_stop", curTx, curTy);
          }
        } else {
          b.x = nextX;
          b.y = nextY;
          b.tx = Math.floor(b.x);
          b.ty = Math.floor(b.y);
          // Destroy exposed powerup if sliding bomb runs over it
          this.powerups = this.powerups.filter((pu) => pu.tx !== b.tx || pu.ty !== b.ty);
        }
      }

      b.fuse -= dt;
      if (b.fuse <= 0) {
        toDetonate.push(b);
      }
    }

    for (const b of toDetonate) {
      if (this.bombs.includes(b)) {
        this.detonateBomb(b);
      }
    }
  }

  private detonateBomb(bomb: InternalBomb): void {
    const queue: InternalBomb[] = [bomb];
    const detonated = new Set<string>();

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (detonated.has(current.id)) continue;
      detonated.add(current.id);

      const idx = this.bombs.indexOf(current);
      if (idx !== -1) this.bombs.splice(idx, 1);

      this.emitEvent("explosion", current.tx, current.ty, current.ownerId);
      this.spawnFlame(current.tx, current.ty, "center", current.ownerId);

      const dirs: Array<{ dx: number; dy: number; mid: FlameSnapshot["kind"]; end: FlameSnapshot["kind"] }> = [
        { dx: 0, dy: -1, mid: "vert", end: "end_up" },
        { dx: 0, dy: 1, mid: "vert", end: "end_down" },
        { dx: -1, dy: 0, mid: "horiz", end: "end_left" },
        { dx: 1, dy: 0, mid: "horiz", end: "end_right" },
      ];

      for (const d of dirs) {
        for (let step = 1; step <= current.range; step++) {
          const tx = current.tx + d.dx * step;
          const ty = current.ty + d.dy * step;
          if (!inBounds(tx, ty)) break;

          const tile = this.grid[tileIndex(tx, ty)];
          if (tile === TILE_WALL || tile === TILE_SUDDEN_DEATH) break;

          if (tile === TILE_BRICK) {
            this.grid[tileIndex(tx, ty)] = TILE_EMPTY;
            this.brickHits.delete(tileIndex(tx, ty));
            this.spawnFlame(tx, ty, d.end, current.ownerId);
            this.maybeSpawnPowerup(tx, ty);
            break;
          }

          // Destroy previously exposed powerups (not ones freshly revealed this tick)
          const existingPuIdx = this.powerups.findIndex(
            (pu) => pu.tx === tx && pu.ty === ty && pu.spawnedAtTick < this.tickCount
          );
          if (existingPuIdx !== -1) {
            this.powerups.splice(existingPuIdx, 1);
          }

          this.spawnFlame(tx, ty, step === current.range ? d.end : d.mid, current.ownerId);

          // Chain-react any bomb sitting in the blast path!
          const hitBomb = this.bombs.find((b) => !b.flying && b.tx === tx && b.ty === ty && !detonated.has(b.id));
          if (hitBomb) {
            queue.push(hitBomb);
          }
        }
      }
    }
  }

  private spawnFlame(tx: number, ty: number, kind: FlameSnapshot["kind"], ownerId: string): void {
    const existing = this.flames.find((f) => f.tx === tx && f.ty === ty);
    if (existing) {
      existing.timer = FLAME_DURATION;
      if (kind === "center") existing.kind = "center";
    } else {
      this.flames.push({ tx, ty, timer: FLAME_DURATION, kind, ownerId });
    }
  }

  private maybeSpawnPowerup(tx: number, ty: number): void {
    if (Math.random() > 0.38) return;
    let totalWeight = 0;
    for (const key of ALL_POWERUP_TYPES) {
      totalWeight += Math.max(0, this.config.powerupWeights[key] ?? 0);
    }
    if (totalWeight <= 0) return;

    let roll = Math.random() * totalWeight;
    let chosen: PowerupType = "bomb";
    for (const key of ALL_POWERUP_TYPES) {
      const w = Math.max(0, this.config.powerupWeights[key] ?? 0);
      if (w <= 0) continue;
      roll -= w;
      if (roll <= 0) {
        chosen = key;
        break;
      }
    }
    this.powerups.push({
      id: crypto.randomUUID().slice(0, 8),
      tx,
      ty,
      type: chosen,
      age: 0,
      spawnedAtTick: this.tickCount,
    });
  }

  private applyPowerup(p: InternalPlayer, pu: InternalPowerup): void {
    switch (pu.type) {
      case "bomb":
        p.maxBombs = Math.min(8, p.maxBombs + 1);
        break;
      case "flame":
        p.flameRange = Math.min(8, p.flameRange + 1);
        break;
      case "goldflame":
        p.flameRange = 10;
        break;
      case "skate":
        p.speedLevel = Math.min(4, p.speedLevel + 1); // VALUELST.RES #554: max 4 skates
        break;
      case "kick":
        p.canKick = true;
        break;
      case "punch":
        p.canPunch = true;
        break;
      case "grab":
        p.canGrab = true;
        break;
      case "trigger":
        p.hasTrigger = true;
        break;
      case "spooger":
        p.hasSpooger = true;
        break;
      case "jelly":
        p.hasJelly = true;
        break;
      case "gun":
        if (p.hasGun && p.gunCount === 1) {
          this.equipRevolver(p, 2);
        } else {
          this.equipRevolver(p, 1);
        }
        break;
      case "uzi":
        this.equipUzi(p);
        break;
      case "disease": {
        // Authentic 9 Atomic Bomberman diseases including instant Swap!
        if (Math.random() < 0.14) {
          const others = [...this.players.values()].filter((o) => o.id !== p.id && o.alive);
          if (others.length > 0) {
            const target = others[Math.floor(Math.random() * others.length)];
            const tx = p.x;
            const ty = p.y;
            p.x = target.x;
            p.y = target.y;
            target.x = tx;
            target.y = ty;
            this.emitEvent("disease", Math.floor(p.x), Math.floor(p.y), p.id, `${p.name} SWAPPED places with ${target.name}!`);
            return;
          }
        }
        const diseases: DiseaseType[] = [
          "reverse",
          "poops",
          "molasses",
          "crack",
          "constipation",
          "short_flame",
          "short_fuse",
          "invisible",
        ];
        p.disease = diseases[Math.floor(Math.random() * diseases.length)];
        p.diseaseTimer = 12.0;
        this.emitEvent("disease", pu.tx, pu.ty, p.id, `${p.name} caught ${p.disease.replace("_", " ").toUpperCase()}!`);
        return;
      }
    }
    this.emitEvent("powerup", pu.tx, pu.ty, p.id, pu.type);
  }

  private updateFlames(dt: number): void {
    for (let i = this.flames.length - 1; i >= 0; i--) {
      const f = this.flames[i];
      f.timer -= dt;
      if (f.timer <= 0) {
        this.flames.splice(i, 1);
        continue;
      }

      // Only lethal during active flame burst (flying & overhead-carried players soar safely above fire!)
      if (f.timer > FLAME_LETHAL_MIN_TIMER) {
        for (const p of this.players.values()) {
          if (!p.alive || p.flying || p.carriedById || p.invulnTimer > 0 || p.godMode) continue;
          if (Math.floor(p.x) === f.tx && Math.floor(p.y) === f.ty) {
            p.alive = false;
            p.deathAnim = Math.floor(Math.random() * 24);
            this.releaseCarriedPlayer(p, false);
            const killer = this.players.get(f.ownerId);
            if (killer && killer.id !== p.id) {
              killer.kills++;
              this.emitEvent("kill", f.tx, f.ty, p.id, `${killer.name} blasted ${p.name}!`);
            } else {
              this.emitEvent("kill", f.tx, f.ty, p.id, `${p.name} blew themselves up!`);
            }
          }
        }
      }

      // Trigger any bomb that slid into a live flame
      const hitBomb = this.bombs.find((b) => !b.flying && b.tx === f.tx && b.ty === f.ty);
      if (hitBomb) {
        this.detonateBomb(hitBomb);
      }
    }
  }

  private finishRound(survivors: InternalPlayer[]): void {
    if (survivors.length === 1) {
      const winner = survivors[0];
      winner.wins++;
      this.roundWinnerId = winner.id;
      this.roundWinnerName = winner.name;

      if (winner.wins >= this.config.winsToWin) {
        this.phase = "match_over";
        this.matchWinnerId = winner.id;
        this.matchWinnerName = winner.name;
        this.emitEvent("match_win", undefined, undefined, winner.id, `${winner.name} IS THE ATOMIC CHAMPION!`);
      } else {
        this.phase = "round_over";
        this.roundOverTimer = ROUND_OVER_AUTO_NEXT;
        this.emitEvent("round_win", undefined, undefined, winner.id, `${winner.name} wins Round ${this.roundNumber}!`);
      }
    } else {
      this.phase = "round_over";
      this.roundOverTimer = ROUND_OVER_AUTO_NEXT;
      this.roundWinnerId = null;
      this.roundWinnerName = null;
      this.emitEvent("round_draw", undefined, undefined, undefined, "DRAW GAME!");
    }

    this.broadcastState();
    this.ctx.waitUntil(this.syncLobbyDirectory());
  }

  // =========================================================================
  // SMART BOMBERMAN AI (Danger-Map + BFS Escape Validation + Powerup Hunting)
  // =========================================================================
  private computeDangerMap(extraBomb?: { tx: number; ty: number; range: number }): Uint8Array {
    const danger = new Uint8Array(GRID_COLS * GRID_ROWS);
    for (const f of this.flames) {
      danger[tileIndex(f.tx, f.ty)] = 2;
    }

    const allBombs: Array<{ tx: number; ty: number; range: number }> = this.bombs
      .filter((b) => !b.flying)
      .map((b) => ({ tx: b.tx, ty: b.ty, range: b.range }));
    if (extraBomb) allBombs.push(extraBomb);

    for (const b of allBombs) {
      if (inBounds(b.tx, b.ty)) danger[tileIndex(b.tx, b.ty)] = 1;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        for (let s = 1; s <= b.range; s++) {
          const nx = b.tx + dx * s;
          const ny = b.ty + dy * s;
          if (!inBounds(nx, ny)) break;
          const tile = this.grid[tileIndex(nx, ny)];
          if (tile === TILE_WALL || tile === TILE_SUDDEN_DEATH) break;
          danger[tileIndex(nx, ny)] = 1;
          if (tile === TILE_BRICK) break;
        }
      }
    }
    return danger;
  }

  private findSafePath(
    startTx: number,
    startTy: number,
    danger: Uint8Array,
    treatBombAt?: { tx: number; ty: number },
    goalFn?: (tx: number, ty: number) => boolean
  ): Array<{ tx: number; ty: number }> | null {
    const visited = new Uint8Array(GRID_COLS * GRID_ROWS);
    const parent = new Int16Array(GRID_COLS * GRID_ROWS).fill(-1);
    const queue: number[] = [];
    const startIdx = tileIndex(startTx, startTy);
    visited[startIdx] = 1;
    queue.push(startIdx);

    let head = 0;
    while (head < queue.length) {
      const curr = queue[head++];
      const cx = curr % GRID_COLS;
      const cy = Math.floor(curr / GRID_COLS);

      const isGoal = goalFn ? goalFn(cx, cy) : danger[curr] === 0;
      if (isGoal && (curr !== startIdx || !goalFn)) {
        const path: Array<{ tx: number; ty: number }> = [];
        let node = curr;
        while (node !== startIdx && node !== -1) {
          path.push({ tx: node % GRID_COLS, ty: Math.floor(node / GRID_COLS) });
          node = parent[node];
        }
        path.reverse();
        return path;
      }

      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (const [dx, dy] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!inBounds(nx, ny)) continue;
        const nIdx = tileIndex(nx, ny);
        if (visited[nIdx]) continue;
        if (this.grid[nIdx] !== TILE_EMPTY) continue;
        if (danger[nIdx] === 2) continue; // live flame
        const blockedByBomb =
          (treatBombAt && treatBombAt.tx === nx && treatBombAt.ty === ny) ||
          this.bombs.some((b) => !b.flying && b.tx === nx && b.ty === ny);
        if (blockedByBomb) continue;

        visited[nIdx] = 1;
        parent[nIdx] = curr;
        queue.push(nIdx);
      }
    }
    return null;
  }

  private updateBotAI(bot: InternalPlayer, dt: number): void {
    const curTx = Math.floor(bot.x);
    const curTy = Math.floor(bot.y);
    const danger = this.computeDangerMap();
    const inDanger = danger[tileIndex(curTx, curTy)] > 0;

    bot.input.bomb = false;
    bot.input.bombEdge = false;
    bot.input.action = false;
    bot.input.actionEdge = false;
    bot.input.detonate = false;
    bot.input.detonateEdge = false;
    bot.input.roulette = false;
    bot.input.rouletteEdge = false;
    bot.input.slap = false;
    bot.input.slapEdge = false;

    // Trigger remote bombs if owner is safe and rival or brick is in blast
    if (bot.hasTrigger && !bot.hasGun && !inDanger) {
      const myTrigger = this.bombs.find((b) => b.ownerId === bot.id && b.trigger);
      if (myTrigger) {
        const bombDanger = this.computeDangerMap();
        if (bombDanger[tileIndex(curTx, curTy)] === 0) {
          bot.input.detonateEdge = true;
        }
      }
    }

    bot.botThinkTimer -= dt;
    if (inDanger || bot.botThinkTimer <= 0 || !bot.botTarget || (bot.botTarget.tx === curTx && bot.botTarget.ty === curTy)) {
      bot.botThinkTimer = inDanger ? 0.12 : 0.3;
      bot.botTarget = null;

      if (inDanger) {
        // Priority 1: Escape to nearest safe tile!
        const escape = this.findSafePath(curTx, curTy, danger);
        if (escape && escape.length > 0) {
          bot.botTarget = escape[0];
        }
      } else {
        // Priority 2: Grab safe power-up (avoiding skull disease)
        const puPath = this.findSafePath(curTx, curTy, danger, undefined, (tx, ty) => {
          return (
            danger[tileIndex(tx, ty)] === 0 &&
            this.powerups.some((pu) => pu.tx === tx && pu.ty === ty && pu.type !== "disease")
          );
        });
        if (puPath && puPath.length > 0 && puPath.length <= 7) {
          bot.botTarget = puPath[0];
        } else {
          // Priority 3: Check if we should place a bomb right here (adjacent brick or nearby rival)
          const ownedCount = this.bombs.filter((b) => b.ownerId === bot.id).length;
          const canBomb = ownedCount < bot.maxBombs && bot.disease !== "constipation";
          let goodTarget = false;

          if (canBomb) {
            for (const [dx, dy] of [
              [1, 0],
              [-1, 0],
              [0, 1],
              [0, -1],
            ]) {
              for (let s = 1; s <= Math.min(bot.flameRange, 3); s++) {
                const nx = curTx + dx * s;
                const ny = curTy + dy * s;
                if (!inBounds(nx, ny)) break;
                const t = this.grid[tileIndex(nx, ny)];
                if (t === TILE_WALL || t === TILE_SUDDEN_DEATH) break;
                if (t === TILE_BRICK) {
                  goodTarget = true;
                  break;
                }
                for (const other of this.players.values()) {
                  if (other.id !== bot.id && other.alive && Math.floor(other.x) === nx && Math.floor(other.y) === ny) {
                    goodTarget = true;
                    break;
                  }
                }
                if (goodTarget) break;
              }
              if (goodTarget) break;
            }
          }

          if (goodTarget) {
            // Confirm we have a guaranteed escape route before placing!
            const futureDanger = this.computeDangerMap({ tx: curTx, ty: curTy, range: bot.flameRange });
            const escape = this.findSafePath(curTx, curTy, futureDanger, { tx: curTx, ty: curTy });
            if (escape && escape.length > 0) {
              bot.input.bombEdge = true;
              bot.botTarget = escape[0];
            }
          }

          // Priority 4: Move toward nearest rival or brick along safe tiles
          if (!bot.botTarget) {
            const huntPath = this.findSafePath(curTx, curTy, danger, undefined, (tx, ty) => {
              if (danger[tileIndex(tx, ty)] !== 0) return false;
              for (const [dx, dy] of [
                [1, 0],
                [-1, 0],
                [0, 1],
                [0, -1],
              ]) {
                const nx = tx + dx;
                const ny = ty + dy;
                if (inBounds(nx, ny) && this.grid[tileIndex(nx, ny)] === TILE_BRICK) return true;
              }
              for (const other of this.players.values()) {
                if (other.id !== bot.id && other.alive && Math.abs(Math.floor(other.x) - tx) + Math.abs(Math.floor(other.y) - ty) <= 2) {
                  return true;
                }
              }
              return false;
            });
            if (huntPath && huntPath.length > 0) {
              // Step only into safe tile
              const nextStep = huntPath[0];
              if (danger[tileIndex(nextStep.tx, nextStep.ty)] === 0) {
                bot.botTarget = nextStep;
              }
            }
          }
        }
      }
    }

    if (bot.botTarget) {
      const targetX = bot.botTarget.tx + 0.5;
      const targetY = bot.botTarget.ty + 0.5;
      const diffX = targetX - bot.x;
      const diffY = targetY - bot.y;
      let moveDx = 0;
      let moveDy = 0;
      if (Math.abs(diffX) > Math.abs(diffY)) {
        moveDx = Math.abs(diffX) > 0.08 ? Math.sign(diffX) : 0;
      } else {
        moveDy = Math.abs(diffY) > 0.08 ? Math.sign(diffY) : 0;
      }
      // Undo reverse disease perception slightly (bots still get confused by reverse!)
      bot.input.dx = moveDx;
      bot.input.dy = moveDy;
    } else {
      bot.input.dx = 0;
      bot.input.dy = 0;
    }
  }

  private buildSnapshot(): RoomSnapshot {
    return {
      roomCode: this.roomCode,
      phase: this.phase,
      roundNumber: this.roundNumber,
      countdown: Number(this.countdown.toFixed(2)),
      timeRemaining: Number(this.timeRemaining.toFixed(1)),
      suddenDeath: this.suddenDeath,
      config: { ...this.config, powerupWeights: { ...this.config.powerupWeights } },
      grid: this.grid,
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        isBot: p.isBot,
        isHost: p.isHost,
        ready: p.ready,
        connected: p.connected,
        alive: p.alive,
        x: Number(p.x.toFixed(3)),
        y: Number(p.y.toFixed(3)),
        dir: p.dir,
        moving: p.moving,
        cornered: p.cornered,
        cornerAnim: p.cornerAnim,
        actionAnim: p.actionAnim,
        actionTimer: Number(p.actionTimer.toFixed(2)),
        carryingBomb: p.carryingBomb,
        carryingPlayerId: p.carryingPlayerId,
        carriedById: p.carriedById,
        flying: p.flying,
        flyProgress: Number(p.flyProgress.toFixed(2)),
        deathAnim: p.deathAnim,
        godMode: p.godMode,
        turboSpeed: p.turboSpeed,
        wins: p.wins,
        kills: p.kills,
        maxBombs: p.maxBombs,
        flameRange: p.flameRange,
        speedLevel: p.speedLevel,
        canKick: p.canKick,
        canPunch: p.canPunch,
        canGrab: p.canGrab,
        hasTrigger: p.hasTrigger,
        hasSpooger: p.hasSpooger,
        hasJelly: p.hasJelly,
        hasGun: p.hasGun,
        gunCount: p.gunCount,
        gunChambers: p.gunChambers.slice(),
        gunIndex: p.gunIndex,
        gunSpun: p.gunSpun,
        gunSpinTimer: Number(p.gunSpinTimer.toFixed(2)),
        reloadCheckActive: p.reloadCheckActive,
        reloadCheckPos: Number(p.reloadCheckPos.toFixed(3)),
        reloadCheckZoneStart: p.reloadCheckZoneStart,
        reloadCheckZoneEnd: p.reloadCheckZoneEnd,
        hasUzi: p.hasUzi,
        uziAmmo: p.uziAmmo,
        uziMags: p.uziMags,
        uziReloadTimer: Number(p.uziReloadTimer.toFixed(2)),
        uziHits: p.uziHits,
        disease: p.disease,
        diseaseTimer: Number(p.diseaseTimer.toFixed(1)),
        invulnTimer: Number(p.invulnTimer.toFixed(2)),
      })),
      bombs: this.bombs.map((b) => ({
        id: b.id,
        ownerId: b.ownerId,
        x: Number(b.x.toFixed(3)),
        y: Number(b.y.toFixed(3)),
        tx: b.tx,
        ty: b.ty,
        range: b.range,
        fuse: Number(b.fuse.toFixed(2)),
        maxFuse: b.maxFuse,
        trigger: b.trigger,
        jelly: b.jelly,
        sliding: b.sliding,
        vx: b.vx,
        vy: b.vy,
        flying: b.flying,
        flyProgress: Number(b.flyProgress.toFixed(2)),
        bounceCount: b.bounceCount,
      })),
      bullets: this.bullets.map((bl) => ({
        id: bl.id,
        ownerId: bl.ownerId,
        weapon: bl.weapon,
        x: Number(bl.x.toFixed(3)),
        y: Number(bl.y.toFixed(3)),
        vx: bl.vx,
        vy: bl.vy,
      })),
      brickCracks: [...this.brickHits.entries()].map(([idx, hits]) => ({
        tx: idx % GRID_COLS,
        ty: Math.floor(idx / GRID_COLS),
        hits,
      })),
      duelTimer: Number(this.duelTimer.toFixed(2)),
      duelStarterName: this.duelStarterName,
      flames: this.flames.map((f) => ({
        tx: f.tx,
        ty: f.ty,
        timer: Number(f.timer.toFixed(2)),
        kind: f.kind,
      })),
      powerups: this.powerups.map((pu) => ({
        id: pu.id,
        tx: pu.tx,
        ty: pu.ty,
        type: pu.type,
        age: Number(pu.age.toFixed(2)),
      })),
      roundWinnerId: this.roundWinnerId,
      roundWinnerName: this.roundWinnerName,
      matchWinnerId: this.matchWinnerId,
      matchWinnerName: this.matchWinnerName,
      serverTime: Date.now(),
    };
  }

  private emitEvent(kind: GameEventKind, tx?: number, ty?: number, playerId?: string, text?: string): void {
    this.broadcast({ type: "event", kind, tx, ty, playerId, text });
  }

  private broadcastState(): void {
    this.broadcast({ type: "state", state: this.buildSnapshot() });
  }

  private broadcast(msg: ServerMessage): void {
    const payload = JSON.stringify(msg);
    for (const [id, ws] of this.sockets) {
      try {
        ws.send(payload);
      } catch {
        this.sockets.delete(id);
      }
    }
  }

  private sendToSocket(ws: WebSocket, msg: ServerMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // ignore
    }
  }

  private async syncLobbyDirectory(): Promise<void> {
    try {
      const lobby = this.env.ROOM_LOBBY.getByName("global-lobby");
      const humans = this.getHumanCount();
      if (!this.config.isPublic || humans === 0) {
        await lobby.removeRoom(this.roomCode);
        return;
      }
      const host = [...this.players.values()].find((p) => p.isHost) ?? [...this.players.values()][0];
      await lobby.upsertRoom({
        roomCode: this.roomCode,
        hostName: host?.name ?? "Host",
        schemeId: this.config.schemeId,
        themeId: this.config.themeId,
        phase: this.phase,
        humanCount: humans,
        botCount: this.getBotCount(),
        maxPlayers: MAX_PLAYERS,
        updatedAt: Date.now(),
      });
    } catch {
      // non-fatal directory sync error
    }
  }
}
