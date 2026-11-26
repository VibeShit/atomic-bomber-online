import { ARENA_SCHEMES, ARENA_THEMES, RMP_COLOR_TRIPLETS } from "../shared/schemes";
export { GameRoom } from "./game-room";
export { RoomLobby } from "./room-lobby";

function generateRoomCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  let code = "";
  for (let i = 0; i < 4; i++) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return code;
}

function sanitizeRoomCode(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (cleaned.length < 3 || cleaned.length > 8) return null;
  return cleaned;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    // Health check
    if (path === "/api/health") {
      return Response.json({
        ok: true,
        service: "atomic-bomberman-online",
        schemes: ARENA_SCHEMES.length,
        themes: ARENA_THEMES.length,
      });
    }

    // Return metadata (schemes, themes, and exact 0.RMP..9.RMP player color triplets)
    if (path === "/api/meta") {
      return Response.json({
        schemes: ARENA_SCHEMES,
        themes: ARENA_THEMES,
        rmpColors: RMP_COLOR_TRIPLETS,
      });
    }

    // List active public rooms from RoomLobby DO
    if (path === "/api/rooms" && request.method === "GET") {
      const lobby = env.ROOM_LOBBY.getByName("global-lobby");
      const rooms = await lobby.listRooms();
      return Response.json({ rooms });
    }

    // Create a fresh room code
    if (path === "/api/rooms" && request.method === "POST") {
      const code = generateRoomCode();
      return Response.json({ roomCode: code }, { status: 201 });
    }

    // WebSocket upgrade routed deterministically to a per-room GameRoom DO
    if (path.startsWith("/ws/")) {
      const rawCode = path.slice(4);
      const roomCode = sanitizeRoomCode(rawCode);
      if (!roomCode) {
        return new Response("Invalid room code", { status: 400 });
      }
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return new Response("Expected WebSocket upgrade", { status: 426 });
      }
      const roomStub = env.GAME_ROOMS.getByName(roomCode);
      const forwardUrl = new URL(request.url);
      forwardUrl.searchParams.set("roomCode", roomCode);
      return roomStub.fetch(new Request(forwardUrl.toString(), request));
    }

    // Static assets (HTML/CSS/JS/PNG) served by Workers Assets binding
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response("Not Found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
