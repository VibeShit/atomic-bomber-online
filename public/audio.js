// Authentic 1997 Atomic Bomberman Audio Engine (Original .RSS Music & SFX + Live Volume Controls)

const STORAGE_KEY = "ab_audio_options_v1";

export const MUSIC_CATALOG = [
  { id: "auto", label: "Auto (Match Arena Stage)" },
  { id: "grnacres", label: "Green Acres (Classic)" },
  { id: "battle", label: "Medieval Battle" },
  { id: "hockey", label: "Hockey Rink" },
  { id: "pyramid", label: "Ancient Pyramid" },
  { id: "mineshft", label: "Mine Shaft" },
  { id: "ocean", label: "Beach & Ocean" },
  { id: "gieger", label: "Alien Hive (Geiger)" },
  { id: "haunted", label: "Haunted Cemetery" },
  { id: "generic", label: "Volcanic / Generic" },
  { id: "swamp", label: "Deep Forest Swamp" },
  { id: "sewer", label: "Toxic Sewer" },
  { id: "menu", label: "Menu / Lobby Theme" },
  { id: "title", label: "Title Screen Theme" },
];

const SFX_POOLS = {
  menu_hover: ["letter1", "letter2"],
  menu_click: ["menuexit"],
  bomb_place: ["bmdrop2", "bmdrop3"],
  explosion: ["expl6", "explo1", "explode2", "explode3", "explode4"],
  kick: ["kbomb1", "kbomb2", "kicker3"],
  punch: ["kbomb1", "kbomb2"],
  grab: ["grab1"],
  throw: ["bmbthrw1"],
  bonk: ["bombhit1", "bombhit2"],
  bomb_stop: ["bombstop"],
  jelly_bounce: ["bombboun"],
  block_slam: ["sqrdrop2", "sqrdrop4", "clikplat"],
  sudden_death: ["hurry", "hurytuf"],
  powerup: ["get1", "get2", "coolpop"],
  powerup_cheer: ["woohoo1", "allrite", "schwing"],
  disease: ["disease1", "disease2", "disease3", "ohno1"],
  poops: ["poops1", "poops2", "poops3", "poops4", "poops5"],
  kill_scream: ["scream1", "die1"],
  kill_taunt: ["cribrown", "cul8r", "gotahurt", "gotcha", "roasted", "toeasy", "youblow", "eatdust", "tastpain"],
  round_win: ["youwin1", "theman", "proud"],
  title_voice: ["gen8a"],
};

export class AuthenticAudio {
  constructor() {
    this.ctx = null;
    this.sfxGain = null;
    this.bufferCache = new Map();
    this.loadingPromises = new Map();

    // Music streaming element
    this.musicEl = new Audio();
    this.musicEl.loop = true;
    this.musicEl.preload = "auto";
    this.currentTrackId = null;
    this.pendingTrackId = null;
    this.unlocked = false;

    const saved = this._loadSettings();
    this.musicVolume = saved.musicVolume;
    this.sfxVolume = saved.sfxVolume;
    this.musicMuted = saved.musicMuted;
    this.sfxMuted = saved.sfxMuted;
    this.musicOverride = saved.musicOverride;

    this._applyMusicVolume();
  }

  _loadSettings() {
    const defaults = {
      musicVolume: 0.45,
      sfxVolume: 0.85,
      musicMuted: false,
      sfxMuted: false,
      musicOverride: "auto",
    };
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      return {
        musicVolume: typeof parsed.musicVolume === "number" ? Math.max(0, Math.min(1, parsed.musicVolume)) : defaults.musicVolume,
        sfxVolume: typeof parsed.sfxVolume === "number" ? Math.max(0, Math.min(1, parsed.sfxVolume)) : defaults.sfxVolume,
        musicMuted: Boolean(parsed.musicMuted),
        sfxMuted: Boolean(parsed.sfxMuted),
        musicOverride: typeof parsed.musicOverride === "string" ? parsed.musicOverride : "auto",
      };
    } catch {
      return defaults;
    }
  }

  _saveSettings() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          musicVolume: this.musicVolume,
          sfxVolume: this.sfxVolume,
          musicMuted: this.musicMuted,
          sfxMuted: this.sfxMuted,
          musicOverride: this.musicOverride,
        })
      );
    } catch {
      // ignore storage failures
    }
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        this.ctx = new AC();
        this.sfxGain = this.ctx.createGain();
        this.sfxGain.connect(this.ctx.destination);
        this._applySfxVolume();
      }
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    if (!this.unlocked) {
      this.unlocked = true;
      this.preloadCoreSfx();
      if (this.pendingTrackId) {
        const next = this.pendingTrackId;
        this.pendingTrackId = null;
        this.playMusic(next);
      } else if (this.currentTrackId && this.musicEl.paused && !this.musicMuted && this.musicVolume > 0) {
        this.musicEl.play().catch(() => {});
      }
    }
  }

  preloadCoreSfx() {
    const core = [
      "bmdrop2", "bmdrop3", "expl6", "explo1", "explode2", "explode3",
      "get1", "get2", "coolpop", "kbomb1", "bombstop", "bombboun",
      "hurry", "sqrdrop2", "scream1", "die1", "disease1", "youwin1",
      "poops1", "poops2", "poops3", "poops4", "poops5",
    ];
    for (const id of core) {
      this._loadBuffer(id);
    }
  }

  setMusicVolume(v) {
    this.musicVolume = Math.max(0, Math.min(1, Number(v)));
    this._applyMusicVolume();
    this._saveSettings();
  }

  setSfxVolume(v) {
    this.sfxVolume = Math.max(0, Math.min(1, Number(v)));
    this._applySfxVolume();
    this._saveSettings();
  }

  setMusicMuted(muted) {
    this.musicMuted = Boolean(muted);
    this._applyMusicVolume();
    this._saveSettings();
  }

  setSfxMuted(muted) {
    this.sfxMuted = Boolean(muted);
    this._applySfxVolume();
    this._saveSettings();
  }

  setMusicOverride(trackId) {
    this.musicOverride = trackId || "auto";
    this._saveSettings();
  }

  toggleAllMute() {
    const currentlyMuted = this.musicMuted && this.sfxMuted;
    this.musicMuted = !currentlyMuted;
    this.sfxMuted = !currentlyMuted;
    this._applyMusicVolume();
    this._applySfxVolume();
    this._saveSettings();
    return this.musicMuted && this.sfxMuted;
  }

  resetDefaults() {
    this.musicVolume = 0.45;
    this.sfxVolume = 0.85;
    this.musicMuted = false;
    this.sfxMuted = false;
    this.musicOverride = "auto";
    this._applyMusicVolume();
    this._applySfxVolume();
    this._saveSettings();
  }

  _applyMusicVolume() {
    const vol = this.musicMuted ? 0 : this.musicVolume;
    this.musicEl.volume = vol;
    if (vol === 0 && !this.musicEl.paused) {
      this.musicEl.pause();
    } else if (vol > 0 && this.unlocked && this.currentTrackId && this.musicEl.paused) {
      this.musicEl.play().catch(() => {});
    }
  }

  _applySfxVolume() {
    if (this.sfxGain) {
      this.sfxGain.gain.value = this.sfxMuted ? 0 : this.sfxVolume;
    }
  }

  playMusic(trackId, loop = true) {
    if (!trackId) return;
    const effectiveTrack =
      this.musicOverride !== "auto" && trackId !== "win" && trackId !== "draw"
        ? this.musicOverride
        : trackId;

    if (this.currentTrackId === effectiveTrack && this.musicEl.loop === loop) {
      if (this.unlocked && !this.musicMuted && this.musicVolume > 0 && this.musicEl.paused) {
        this.musicEl.play().catch(() => {});
      }
      return;
    }

    this.currentTrackId = effectiveTrack;
    this.musicEl.loop = loop;
    this.musicEl.src = `/assets/music/${effectiveTrack}.mp3`;
    this.musicEl.volume = this.musicMuted ? 0 : this.musicVolume;

    if (!this.unlocked) {
      this.pendingTrackId = effectiveTrack;
      return;
    }

    if (!this.musicMuted && this.musicVolume > 0) {
      this.musicEl.play().catch(() => {
        this.pendingTrackId = effectiveTrack;
      });
    }
  }

  async _loadBuffer(id) {
    if (this.bufferCache.has(id)) return this.bufferCache.get(id);
    if (this.loadingPromises.has(id)) return this.loadingPromises.get(id);
    if (!this.ctx) return null;

    const p = fetch(`/assets/sfx/${id}.mp3`)
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((arr) => (arr && this.ctx ? this.ctx.decodeAudioData(arr) : null))
      .then((buf) => {
        if (buf) this.bufferCache.set(id, buf);
        this.loadingPromises.delete(id);
        return buf;
      })
      .catch(() => {
        this.loadingPromises.delete(id);
        return null;
      });

    this.loadingPromises.set(id, p);
    return p;
  }

  _playSfxId(id, gainMul = 1.0, delayMs = 0) {
    if (this.sfxMuted || this.sfxVolume <= 0) return;
    if (!this.ctx) this.unlock();
    if (!this.ctx || !this.sfxGain) return;

    const trigger = (buf) => {
      if (!buf || !this.ctx || !this.sfxGain) return;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      if (gainMul !== 1.0) {
        const g = this.ctx.createGain();
        g.gain.value = gainMul;
        src.connect(g);
        g.connect(this.sfxGain);
      } else {
        src.connect(this.sfxGain);
      }
      const when = this.ctx.currentTime + delayMs / 1000;
      src.start(when);
    };

    const cached = this.bufferCache.get(id);
    if (cached) {
      trigger(cached);
    } else {
      this._loadBuffer(id).then((buf) => {
        if (buf) trigger(buf);
      });
    }
  }

  _pick(list) {
    return list[Math.floor(Math.random() * list.length)];
  }

  play(kind) {
    if (this.sfxMuted || this.sfxVolume <= 0) return;
    this.unlock();

    switch (kind) {
      case "menu_hover":
        this._playSfxId(this._pick(SFX_POOLS.menu_hover), 0.55);
        break;
      case "menu_click":
        this._playSfxId("menuexit", 0.75);
        break;
      case "bomb_place":
        this._playSfxId(this._pick(SFX_POOLS.bomb_place), 0.9);
        break;
      case "explosion":
        this._playSfxId(this._pick(SFX_POOLS.explosion), 0.95);
        break;
      case "kick":
        this._playSfxId(this._pick(SFX_POOLS.kick), 0.9);
        break;
      case "punch":
        this._playSfxId(this._pick(SFX_POOLS.punch), 0.95);
        break;
      case "grab":
        this._playSfxId("grab1", 0.9);
        break;
      case "throw":
        this._playSfxId("bmbthrw1", 0.95);
        break;
      case "bonk":
        this._playSfxId(this._pick(SFX_POOLS.bonk), 0.95);
        break;
      case "bomb_stop":
        this._playSfxId(this._pick(SFX_POOLS.bomb_stop), 0.75);
        break;
      case "jelly_bounce":
      case "bomb_bounce":
        this._playSfxId(this._pick(SFX_POOLS.jelly_bounce), 0.9);
        break;
      case "gun_shoot":
        this._synthGunShoot();
        break;
      case "gun_click":
        this._synthGunClick();
        break;
      case "gun_reload":
        this._synthGunReload();
        break;
      case "gun_reload_fail":
        this._synthReloadFail();
        break;
      case "gun_spin":
        this._synthGunSpin();
        break;
      case "uzi_shoot":
        this._synthUziShoot();
        break;
      case "uzi_reload":
        this._synthUziReload();
        break;
      case "uzi_empty":
        this._synthReloadFail();
        break;
      case "duel_tick":
        this._synthDuelTick();
        break;
      case "duel_draw":
        this._synthDuelDraw();
        break;
      case "bullet_hit":
        this._synthBulletHit();
        break;
      case "slap":
        this._synthSlap();
        break;
      case "slap_whiff":
        this._synthSlapWhiff();
        break;
      case "block_slam":
        this._playSfxId(this._pick(SFX_POOLS.block_slam), 0.65);
        break;
      case "powerup":
        this._playSfxId(this._pick(SFX_POOLS.powerup), 0.9);
        if (Math.random() < 0.35) {
          this._playSfxId(this._pick(SFX_POOLS.powerup_cheer), 0.85, 90);
        }
        break;
      case "disease":
        this._playSfxId(this._pick(SFX_POOLS.disease), 0.95);
        break;
      case "sudden_death":
        this._playSfxId(this._pick(SFX_POOLS.sudden_death), 1.0);
        break;
      case "kill":
        this._playSfxId(this._pick(SFX_POOLS.kill_scream), 0.9);
        if (Math.random() < 0.65) {
          this._playSfxId(this._pick(SFX_POOLS.kill_taunt), 0.95, 220);
        }
        break;
      case "shart":
        // Authentic 1997 POOPS1-5.RSS wet fart combo + explosion blast!
        this._playSfxId(this._pick(SFX_POOLS.poops), 1.35, 0);
        this._playSfxId(this._pick(SFX_POOLS.poops), 1.2, 85);
        this._playSfxId(this._pick(SFX_POOLS.explosion), 1.1, 145);
        this._playSfxId(this._pick(SFX_POOLS.kill_scream), 0.85, 190);
        break;
      case "nuke":
        this._playSfxId("expl6", 1.25, 0);
        this._playSfxId("explode2", 1.2, 90);
        this._playSfxId("explode4", 1.15, 190);
        this._playSfxId("hurry", 0.9, 260);
        break;
      case "round_start":
        this._playSfxId("gen8a", 0.9);
        break;
      case "round_win":
      case "match_win":
        this._playSfxId(this._pick(SFX_POOLS.round_win), 1.0);
        break;
    }
  }

  _synthGunShoot() {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    // Sharp white-noise crack
    const len = Math.floor(this.ctx.sampleRate * 0.22);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.2);
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(1400, now);
    filter.frequency.exponentialRampToValueAtTime(280, now + 0.2);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(1.1, now);
    ng.gain.exponentialRampToValueAtTime(0.01, now + 0.22);
    noise.connect(filter).connect(ng).connect(this.sfxGain);
    noise.start(now);

    // Low punchy barrel thump
    const osc = this.ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.95, now);
    og.gain.exponentialRampToValueAtTime(0.01, now + 0.15);
    osc.connect(og).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  _synthGunClick() {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = "square";
    osc.frequency.setValueAtTime(1850, now);
    osc.frequency.exponentialRampToValueAtTime(620, now + 0.035);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.45, now);
    g.gain.exponentialRampToValueAtTime(0.005, now + 0.04);
    osc.connect(g).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  _synthGunReload() {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    // Two-stage brass cartridge slide + metallic seat clink
    [
      { t: 0, f1: 920, f2: 1480, dur: 0.045, vol: 0.35 },
      { t: 0.055, f1: 2100, f2: 1200, dur: 0.05, vol: 0.45 },
    ].forEach((n) => {
      const osc = this.ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(n.f1, now + n.t);
      osc.frequency.exponentialRampToValueAtTime(n.f2, now + n.t + n.dur);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(n.vol, now + n.t);
      g.gain.exponentialRampToValueAtTime(0.005, now + n.t + n.dur);
      osc.connect(g).connect(this.sfxGain);
      osc.start(now + n.t);
      osc.stop(now + n.t + n.dur + 0.01);
    });
  }

  _synthGunSpin() {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    // Accelerating-to-decelerating ratchet clicks of a spinning revolver cylinder!
    let t = 0;
    for (let i = 0; i < 11; i++) {
      const osc = this.ctx.createOscillator();
      osc.type = "square";
      osc.frequency.setValueAtTime(1500 + (i % 2) * 350, now + t);
      osc.frequency.exponentialRampToValueAtTime(750, now + t + 0.018);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.32 * (1 - i * 0.05), now + t);
      g.gain.exponentialRampToValueAtTime(0.005, now + t + 0.02);
      osc.connect(g).connect(this.sfxGain);
      osc.start(now + t);
      osc.stop(now + t + 0.022);
      t += 0.022 + i * 0.005;
    }
  }

  _synthBulletHit() {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(1350, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.07);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.35, now);
    g.gain.exponentialRampToValueAtTime(0.005, now + 0.075);
    osc.connect(g).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  _synthReloadFail() {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    [0, 0.07].forEach((offset, idx) => {
      const osc = this.ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(idx === 0 ? 310 : 210, now + offset);
      osc.frequency.exponentialRampToValueAtTime(110, now + offset + 0.08);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.4, now + offset);
      g.gain.exponentialRampToValueAtTime(0.005, now + offset + 0.09);
      osc.connect(g).connect(this.sfxGain);
      osc.start(now + offset);
      osc.stop(now + offset + 0.1);
    });
  }

  _synthSlap() {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    // Crisp loud skin-smack transient!
    const len = Math.floor(this.ctx.sampleRate * 0.14);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const env = Math.pow(1 - i / len, 3.2);
      data[i] = (Math.random() * 2 - 1) * env;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(2200, now);
    bp.Q.setValueAtTime(1.1, now);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(1.5, now);
    ng.gain.exponentialRampToValueAtTime(0.01, now + 0.13);
    src.connect(bp).connect(ng).connect(this.sfxGain);
    src.start(now);

    // Snappy resonant cheek pop
    const osc = this.ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(540, now);
    osc.frequency.exponentialRampToValueAtTime(150, now + 0.07);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.75, now);
    og.gain.exponentialRampToValueAtTime(0.005, now + 0.08);
    osc.connect(og).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  _synthSlapWhiff() {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const len = Math.floor(this.ctx.sampleRate * 0.11);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const env = Math.sin((i / len) * Math.PI);
      data[i] = (Math.random() * 2 - 1) * env * 0.45;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const lp = this.ctx.createBiquadFilter();
    lp.type = "bandpass";
    lp.frequency.setValueAtTime(700, now);
    lp.frequency.exponentialRampToValueAtTime(1600, now + 0.1);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.4, now);
    src.connect(lp).connect(g).connect(this.sfxGain);
    src.start(now);
  }

  _synthUziShoot() {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    // Snappy compact 9mm rapid-fire pop!
    const len = Math.floor(this.ctx.sampleRate * 0.065);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.5);
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(1950, now);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.68, now);
    ng.gain.exponentialRampToValueAtTime(0.01, now + 0.06);
    noise.connect(bp).connect(ng).connect(this.sfxGain);
    noise.start(now);

    const osc = this.ctx.createOscillator();
    osc.type = "square";
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.05);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.4, now);
    og.gain.exponentialRampToValueAtTime(0.005, now + 0.055);
    osc.connect(og).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  _synthUziReload() {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    // Mag-out click -> mag-in clack -> bolt rack ch-chk!
    [
      { t: 0, f1: 680, f2: 420, dur: 0.045, vol: 0.35 },
      { t: 0.14, f1: 980, f2: 1420, dur: 0.055, vol: 0.5 },
      { t: 0.28, f1: 1650, f2: 920, dur: 0.06, vol: 0.45 },
      { t: 0.36, f1: 2150, f2: 1180, dur: 0.05, vol: 0.5 },
    ].forEach((n) => {
      const osc = this.ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(n.f1, now + n.t);
      osc.frequency.exponentialRampToValueAtTime(n.f2, now + n.t + n.dur);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(n.vol, now + n.t);
      g.gain.exponentialRampToValueAtTime(0.005, now + n.t + n.dur);
      osc.connect(g).connect(this.sfxGain);
      osc.start(now + n.t);
      osc.stop(now + n.t + n.dur + 0.01);
    });
  }

  _synthDuelTick() {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    // Deep Western high-noon church/clock-tower bell chime!
    [440, 880, 1320].forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.45 / (idx + 1), now);
      g.gain.exponentialRampToValueAtTime(0.003, now + 0.65);
      osc.connect(g).connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.68);
    });
  }

  _synthDuelDraw() {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    // Dramatic Western whip-crack + high ringing bell!
    const len = Math.floor(this.ctx.sampleRate * 0.16);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.8);
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buf;
    const hp = this.ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.setValueAtTime(1600, now);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(1.1, now);
    ng.gain.exponentialRampToValueAtTime(0.01, now + 0.15);
    noise.connect(hp).connect(ng).connect(this.sfxGain);
    noise.start(now);

    [659.25, 987.77, 1318.5].forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, now + 0.03);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.55 / (idx + 1), now + 0.03);
      g.gain.exponentialRampToValueAtTime(0.003, now + 0.85);
      osc.connect(g).connect(this.sfxGain);
      osc.start(now + 0.03);
      osc.stop(now + 0.88);
    });
  }
}
