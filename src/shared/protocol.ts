export const GRID_COLS = 15;
export const GRID_ROWS = 11;
export const TICK_HZ = 40;
export const TICK_MS = 1000 / TICK_HZ;

export const TILE_EMPTY = 0;
export const TILE_WALL = 1;
export const TILE_BRICK = 2;
export const TILE_SUDDEN_DEATH = 3;

export type TileType = 0 | 1 | 2 | 3;

export type Direction = "up" | "down" | "left" | "right";

export type PowerupType =
  | "bomb"
  | "flame"
  | "skate"
  | "kick"
  | "punch"
  | "grab"
  | "trigger"
  | "spooger"
  | "goldflame"
  | "jelly"
  | "gun"
  | "uzi"
  | "disease";

export type DiseaseType =
  | "none"
  | "reverse"
  | "poops"
  | "molasses"
  | "crack"
  | "constipation"
  | "short_flame"
  | "short_fuse"
  | "invisible";

export type ActionAnim = "none" | "kick" | "punch" | "slap";

export const ALL_POWERUP_TYPES: PowerupType[] = [
  "bomb",
  "flame",
  "skate",
  "kick",
  "punch",
  "grab",
  "spooger",
  "trigger",
  "jelly",
  "goldflame",
  "gun",
  "uzi",
  "disease",
];

export const DEFAULT_POWERUP_WEIGHTS: Record<PowerupType, number> = {
  bomb: 26,
  flame: 26,
  skate: 20,
  kick: 11,
  punch: 8,
  grab: 8,
  spooger: 5,
  trigger: 5,
  jelly: 5,
  goldflame: 3,
  gun: 5,
  uzi: 5,
  disease: 9,
};

export type RoomPhase = "lobby" | "countdown" | "playing" | "round_over" | "match_over";

export interface PlayerColorPalette {
  id: number;
  name: string;
  body: string;
  shade: string;
  visor: string;
  accent: string;
}

export const PLAYER_COLORS: PlayerColorPalette[] = [
  { id: 0, name: "White", body: "#f8fafc", shade: "#cbd5e1", visor: "#38bdf8", accent: "#f43f5e" },
  { id: 1, name: "Black", body: "#2c2c24", shade: "#09090b", visor: "#facc15", accent: "#ef4444" },
  { id: 2, name: "Red", body: "#ef1929", shade: "#991b1b", visor: "#fef08a", accent: "#ffffff" },
  { id: 3, name: "Blue", body: "#1d4ed8", shade: "#1e3a8a", visor: "#bae6fd", accent: "#facc15" },
  { id: 4, name: "Green", body: "#22c55e", shade: "#15803d", visor: "#fef08a", accent: "#ffffff" },
  { id: 5, name: "Yellow", body: "#facc15", shade: "#a16207", visor: "#1e293b", accent: "#ef4444" },
  { id: 6, name: "Cyan", body: "#06d6e0", shade: "#0e7490", visor: "#fef9c3", accent: "#f43f5e" },
  { id: 7, name: "Magenta", body: "#e619db", shade: "#9d174d", visor: "#fce7f3", accent: "#facc15" },
  { id: 8, name: "Orange", body: "#ff7f00", shade: "#c2410c", visor: "#fef3c7", accent: "#1e293b" },
  { id: 9, name: "Purple", body: "#8819ff", shade: "#581c87", visor: "#f3e8ff", accent: "#38bdf8" },
];

export interface PlayerSnapshot {
  id: string;
  name: string;
  color: number;
  isBot: boolean;
  isHost: boolean;
  ready: boolean;
  connected: boolean;
  alive: boolean;
  x: number; // tile units (0..14), centered on tile (e.g. 0.5, 0.5)
  y: number; // tile units (0..10)
  dir: Direction;
  moving: boolean;
  cornered: boolean;
  cornerAnim: number; // 0..7 matching CORNER0..7.ANI
  actionAnim: ActionAnim;
  actionTimer: number;
  carryingBomb: boolean;
  carryingPlayerId: string | null;
  carriedById: string | null;
  flying: boolean;
  flyProgress: number; // 0..1 parabolic arc when punched or thrown!
  deathAnim: number; // 0..23 matching all 24 XPLODE1..17.ANI death sequences
  godMode: boolean;
  turboSpeed: boolean;
  wins: number;
  kills: number;
  maxBombs: number;
  flameRange: number;
  speedLevel: number;
  canKick: boolean;
  canPunch: boolean;
  canGrab: boolean;
  hasTrigger: boolean;
  hasSpooger: boolean;
  hasJelly: boolean;
  hasGun: boolean;
  gunCount: number; // 0 = none, 1 = single revolver (6 chambers), 2 = dual revolvers (12 chambers: 0..5 left, 6..11 right)
  gunChambers: boolean[]; // 6 or 12 individual chambers (true = bullet loaded)
  gunIndex: number; // 0..5 active chamber under hammer
  gunSpun: boolean; // true after cylinder spin (hides chamber positions for Russian Roulette!)
  gunSpinTimer: number; // >0 while cylinder spin animation plays
  reloadCheckActive: boolean; // true during C-key reload skillcheck
  reloadCheckPos: number; // 0..1 sliding cursor
  reloadCheckZoneStart: number; // 0..1 sweet-spot start
  reloadCheckZoneEnd: number; // 0..1 sweet-spot end
  hasUzi: boolean;
  uziAmmo: number; // 0..32 rounds in current magazine
  uziMags: number; // spare magazines remaining (starts at 1 -> 2 magazines total!)
  uziReloadTimer: number; // >0 while swapping full 32-round magazine
  uziHits: number; // 0..1 UZI hits taken (2 hits kills!)
  disease: DiseaseType;
  diseaseTimer: number;
  invulnTimer: number;
}

export interface BombSnapshot {
  id: string;
  ownerId: string;
  x: number;
  y: number;
  tx: number;
  ty: number;
  range: number;
  fuse: number; // seconds remaining
  maxFuse: number;
  trigger: boolean;
  jelly: boolean;
  sliding: boolean;
  vx: number;
  vy: number;
  flying: boolean;
  flyProgress: number; // 0..1 arc
  bounceCount: number; // 0 = initial throw/punch arc, >=1 = obstacle bounce hops!
}

export interface BulletSnapshot {
  id: string;
  ownerId: string;
  weapon: "revolver" | "uzi";
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface BrickCrackSnapshot {
  tx: number;
  ty: number;
  hits: number; // 1..4 (5th UZI bullet destroys the brick!)
}

export interface FlameSnapshot {
  tx: number;
  ty: number;
  timer: number; // seconds remaining
  kind: "center" | "horiz" | "vert" | "end_up" | "end_down" | "end_left" | "end_right";
}

export interface PowerupSnapshot {
  id: string;
  tx: number;
  ty: number;
  type: PowerupType;
  age: number;
}

export interface RoomConfig {
  schemeId: string;
  themeId: number;
  winsToWin: number;
  roundSeconds: number;
  isPublic: boolean;
  randomMapEachRound: boolean;
  randomThemeEachRound: boolean;
  powerupWeights: Record<PowerupType, number>;
}

export interface RoomSnapshot {
  roomCode: string;
  phase: RoomPhase;
  roundNumber: number;
  countdown: number;
  timeRemaining: number;
  suddenDeath: boolean;
  config: RoomConfig;
  grid: number[]; // flat 15 * 11 TileType array
  players: PlayerSnapshot[];
  bombs: BombSnapshot[];
  bullets: BulletSnapshot[];
  brickCracks: BrickCrackSnapshot[];
  duelTimer: number; // >0 during global H-key Cowboy Duel countdown (3.8 -> 0)
  duelStarterName: string | null;
  flames: FlameSnapshot[];
  powerups: PowerupSnapshot[];
  roundWinnerId: string | null;
  roundWinnerName: string | null;
  matchWinnerId: string | null;
  matchWinnerName: string | null;
  serverTime: number;
}

export type GameEventKind =
  | "bomb_place"
  | "explosion"
  | "powerup"
  | "disease"
  | "kick"
  | "punch"
  | "grab"
  | "throw"
  | "bonk"
  | "bomb_bounce"
  | "bomb_stop"
  | "jelly_bounce"
  | "gun_shoot"
  | "gun_click"
  | "gun_reload"
  | "gun_reload_fail"
  | "gun_spin"
  | "uzi_shoot"
  | "uzi_reload"
  | "uzi_empty"
  | "bullet_hit"
  | "duel_tick"
  | "duel_draw"
  | "slap"
  | "slap_whiff"
  | "block_slam"
  | "kill"
  | "shart"
  | "nuke"
  | "sudden_death"
  | "round_start"
  | "round_win"
  | "round_draw"
  | "match_win";

export interface PublicRoomSummary {
  roomCode: string;
  hostName: string;
  schemeId: string;
  themeId: number;
  phase: RoomPhase;
  humanCount: number;
  botCount: number;
  maxPlayers: number;
  updatedAt: number;
}

export type CheatAction =
  | "god_toggle"
  | "max_power"
  | "give_item"
  | "turbo_toggle"
  | "trigger_toggle"
  | "cure_self"
  | "revive_self"
  | "nuke_arena"
  | "carpet_bomb"
  | "instant_sudden_death"
  | "powerup_rain"
  | "curse_all"
  | "scramble_all"
  | "cage_target"
  | "reverse_target"
  | "slow_target";

export type ClientMessage =
  | { type: "join"; name: string; color?: number }
  | {
      type: "input";
      dx: number;
      dy: number;
      pref?: "x" | "y";
      bomb: boolean;
      action: boolean;
      detonate?: boolean;
      roulette?: boolean;
      slap?: boolean;
      seq?: number;
    }
  | { type: "chat"; text: string }
  | { type: "ready"; ready: boolean }
  | { type: "config"; config: Partial<RoomConfig> }
  | { type: "set_color"; color: number }
  | { type: "set_name"; name: string }
  | { type: "add_bot" }
  | { type: "remove_bot"; botId?: string }
  | { type: "random_map" }
  | { type: "random_theme" }
  | { type: "start_duel" }
  | { type: "cheat"; action: CheatAction; targetId?: string; item?: PowerupType }
  | { type: "start" }
  | { type: "restart_round" }
  | { type: "next_round" }
  | { type: "rematch" }
  | { type: "ping"; t: number };

export type ServerMessage =
  | { type: "welcome"; playerId: string; roomCode: string; state: RoomSnapshot }
  | { type: "state"; state: RoomSnapshot }
  | { type: "event"; kind: GameEventKind; tx?: number; ty?: number; playerId?: string; text?: string }
  | { type: "chat"; id: string; sender: string; color: number; text: string; ts: number }
  | { type: "pong"; t: number }
  | { type: "error"; message: string };
