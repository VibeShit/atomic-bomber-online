const target = process.argv[2] || "http://127.0.0.1:8787";
const wsTarget = target.replace(/^http/, "ws");

async function run() {
  const health = await (await fetch(`${target}/api/health`)).json();
  console.log("HEALTH:", health);
  if (!health.ok) throw new Error("Health check failed");

  const assetRes = await fetch(`${target}/assets/fields/field0.png`);
  console.log("ASSET field0.png:", assetRes.status, assetRes.headers.get("content-type"));
  if (assetRes.status !== 200) throw new Error("Static asset fetch failed");

  const { roomCode } = await (await fetch(`${target}/api/rooms`, { method: "POST" })).json();
  console.log("CREATED ROOM:", roomCode);

  const ws1 = new WebSocket(`${wsTarget}/ws/${roomCode}`);
  let latestState = null;
  const events = [];

  ws1.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.type === "welcome" || m.type === "state") latestState = m.state;
    if (m.type === "event") events.push(m.kind);
  });

  await new Promise((res, rej) => {
    ws1.addEventListener("open", res);
    ws1.addEventListener("error", rej);
  });

  const ws2 = new WebSocket(`${wsTarget}/ws/${roomCode}`);
  await new Promise((res, rej) => {
    ws2.addEventListener("open", res);
    ws2.addEventListener("error", rej);
  });

  ws1.send(JSON.stringify({ type: "join", name: "Alice" }));
  ws2.send(JSON.stringify({ type: "join", name: "Bob" }));
  await new Promise((r) => setTimeout(r, 350));

  const rooms = await (await fetch(`${target}/api/rooms`)).json();
  console.log("PUBLIC ROOMS DIRECTORY:", JSON.stringify(rooms.rooms));
  if (!rooms.rooms.some((r) => r.roomCode === roomCode)) {
    throw new Error("Room not listed in RoomLobby DO");
  }

  ws1.send(JSON.stringify({ type: "add_bot" }));
  ws1.send(JSON.stringify({ type: "start" }));
  await new Promise((r) => setTimeout(r, 3400));

  console.log("PHASE AFTER COUNTDOWN:", latestState?.phase, "PLAYERS:", latestState?.players?.length);
  if (latestState?.phase !== "playing") {
    throw new Error("Expected playing phase, got " + latestState?.phase);
  }

  // Place a bomb and move
  ws1.send(JSON.stringify({ type: "input", dx: 1, dy: 0, bomb: true, action: false }));
  await new Promise((r) => setTimeout(r, 400));
  console.log("BOMBS ACTIVE:", latestState?.bombs?.length, "EVENTS:", events);
  if (!latestState?.bombs?.length && !events.includes("bomb_place")) {
    throw new Error("Bomb placement did not register!");
  }

  // Wait for explosion (2.4s fuse)
  await new Promise((r) => setTimeout(r, 2400));
  console.log("EVENTS AFTER FUSE:", events);
  if (!events.includes("explosion")) {
    throw new Error("Bomb did not explode after fuse!");
  }

  ws1.close();
  ws2.close();
  await new Promise((r) => setTimeout(r, 300));
  console.log("E2E TEST PASSED!");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
