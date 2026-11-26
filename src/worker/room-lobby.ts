import { DurableObject } from "cloudflare:workers";
import type { PublicRoomSummary, RoomPhase } from "../shared/protocol";

const ROOM_TTL_MS = 10 * 60 * 1000; // expire stale rooms after 10 min without heartbeat

export class RoomLobby extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS rooms (
          room_code TEXT PRIMARY KEY,
          host_name TEXT NOT NULL,
          scheme_id TEXT NOT NULL,
          theme_id INTEGER NOT NULL,
          phase TEXT NOT NULL,
          human_count INTEGER NOT NULL,
          bot_count INTEGER NOT NULL,
          max_players INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `);
    });
  }

  async upsertRoom(summary: PublicRoomSummary): Promise<void> {
    if (summary.humanCount <= 0) {
      this.ctx.storage.sql.exec("DELETE FROM rooms WHERE room_code = ?", summary.roomCode);
      return;
    }
    this.ctx.storage.sql.exec(
      `INSERT INTO rooms (room_code, host_name, scheme_id, theme_id, phase, human_count, bot_count, max_players, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(room_code) DO UPDATE SET
         host_name = excluded.host_name,
         scheme_id = excluded.scheme_id,
         theme_id = excluded.theme_id,
         phase = excluded.phase,
         human_count = excluded.human_count,
         bot_count = excluded.bot_count,
         max_players = excluded.max_players,
         updated_at = excluded.updated_at`,
      summary.roomCode,
      summary.hostName,
      summary.schemeId,
      summary.themeId,
      summary.phase,
      summary.humanCount,
      summary.botCount,
      summary.maxPlayers,
      Date.now()
    );
  }

  async removeRoom(roomCode: string): Promise<void> {
    this.ctx.storage.sql.exec("DELETE FROM rooms WHERE room_code = ?", roomCode);
  }

  async listRooms(): Promise<PublicRoomSummary[]> {
    const cutoff = Date.now() - ROOM_TTL_MS;
    this.ctx.storage.sql.exec("DELETE FROM rooms WHERE updated_at < ?", cutoff);
    const rows = this.ctx.storage.sql
      .exec<{
        room_code: string;
        host_name: string;
        scheme_id: string;
        theme_id: number;
        phase: RoomPhase;
        human_count: number;
        bot_count: number;
        max_players: number;
        updated_at: number;
      }>(
        "SELECT room_code, host_name, scheme_id, theme_id, phase, human_count, bot_count, max_players, updated_at FROM rooms ORDER BY updated_at DESC LIMIT 30"
      )
      .toArray();

    return rows.map((r) => ({
      roomCode: r.room_code,
      hostName: r.host_name,
      schemeId: r.scheme_id,
      themeId: r.theme_id,
      phase: r.phase,
      humanCount: r.human_count,
      botCount: r.bot_count,
      maxPlayers: r.max_players,
      updatedAt: r.updated_at,
    }));
  }
}
