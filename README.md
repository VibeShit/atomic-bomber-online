# Atomic Bomberman Online

A 10-player real-time online multiplayer web port of **Atomic Bomberman (1997)** running on **Cloudflare Workers + Durable Objects** (`GameRoom` & `RoomLobby`) with original 1997 extracted arena maps, `.SCH` schemes, sprite sheets, color remaps, soundtrack, and SFX — plus custom multiplayer weapons, chaos abilities, and host controls.

## Features
- **Up to 10 Players Online + AI Bots** over WebSockets (`40 Hz` authoritative simulation in Cloudflare SQLite Durable Objects).
- **Authentic 1997 Assets:** All 67 `.SCH` schemes, 11 `FIELD0–10` arenas, `TILES0–10`, `XBRICK0–10`, `WALK`, `STAND`, `BOMBWALK`, `KICK`, `PUNCH`, `CORNER0–7`, all **24 death animations** (`XPLODE1–17`), `0–9.RMP` suit colors, 15 original music tracks, and 54 original SFX/taunts.
- **Classic & Custom Abilities:**
  - **Hold / Grab (`X` while standing still):** Pick up bombs **or rival players** overhead and throw them across the arena with obstacle bouncing animations.
  - **Punch (`X`):** Punch bombs or rival players across walls/bricks (non-lethal).
  - **Line Bomb (`2×Z` on same tile)**, **Kick**, **Jelly**, **Remote Trigger (`C`)**.
  - **Single & Dual-Wield Revolvers (`gun`):** 6 individual chambers per revolver (12 dual), **`C`** reload skillcheck, **`X`** cylinder spin, and **`V`** Russian Roulette.
  - **Rapid-Fire UZI SMG (`uzi`):** 32-round magazine, 2 magazines total (reverts to bombs when empty), 5 hits to break bricks (with live cracks), 2 hits to eliminate players.
  - **Slap (`B`)** & **Global Cowboy Duel Countdown (`H`)**.
- **Host Controls (`Tab` midgame or Lobby):** Change scheme, cosmetic arena (`Random Look` / `Random Cosmetic Map Every Round`), full `Random Map`, mid-match player rename, and per-power-up spawn probability / disable toggles.
- **Customizable Controls & Audio (`Esc`):** Live Music/SFX volume sliders, track picker, and full keybind remapper.

## Default Controls
| Action | Key |
| --- | --- |
| Move | Arrow Keys / WASD |
| Bomb / Shoot Gun / Hold UZI (`2×Z` Line Bomb) | `Z` |
| Hold & Throw / Punch / Spin Revolver / Stop Bomb | `X` |
| Remote Detonate / Reload Skillcheck / Full UZI Mag | `C` |
| Russian Roulette (with Revolver) | `V` |
| Slap | `B` |
| Global Cowboy Duel Countdown | `H` |
| Match Panel / Settings / Rename | `Tab` |
| Options (Audio & Keybinds) | `Esc` |

## Development & Deployment
```bash
npm install
npm run typecheck
npx wrangler dev
npx wrangler deploy
```
