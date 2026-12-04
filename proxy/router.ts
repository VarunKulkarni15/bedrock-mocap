import { pathToFileURL } from "node:url";
import bedrock from "bedrock-protocol";
import { WorldManager } from "../tools/world-manager.js";
import type { ScannedWorld } from "../tools/world-scanner.js";
import { SkinCacheManager } from "./skins.js";
import { ProxyPacketRecorder } from "./recorder.js";

const PROXY_BIND_HOST = "0.0.0.0";
const PROXY_HOST = "127.0.0.1";
const PROXY_PORT = 19132;

const NO_FORWARD_CLIENT_TO_BDS = new Set([
  "request_chunk_radius",
  "request_network_settings",
  "login",
  "client_to_server_handshake",
  "resource_pack_client_response",
  "client_cache_status"
]);
const NO_FORWARD_BDS_ALWAYS = new Set([
  "network_settings",
  "server_to_client_handshake",
  "resource_packs_info",
  "resource_pack_stack",
  "resource_pack_data_info",
  "resource_pack_chunk_data"
]);
const NO_FORWARD_BDS_ON_RESWAP = new Set(["start_game", "item_registry", "biome_definition_list", "available_entity_identifiers"]);

interface ClientSession {
  downstream: any;
  upstream?: any;
  username: string;
  trackedEntityIds: Set<bigint | number>;
  swapping: boolean;
  hasInitialSpawn: boolean;
}

const skinManager = new SkinCacheManager();
const packetRecorder = new ProxyPacketRecorder();
const sessions = new Set<ClientSession>();

function sendClientChat(downstream: any, message: string): void {
  try {
    downstream.write("text", {
      type: "raw",
      needs_translation: false,
      message,
      xuid: "",
      platform_chat_id: ""
    });
  } catch { }
}

function flushClientWorld(session: ClientSession): void {
  for (const id of session.trackedEntityIds) {
    try {
      session.downstream.write("remove_entity", { entity_id_self: id });
    } catch { }
  }
  session.trackedEntityIds.clear();

  // Overworld (0) -> Nether (1) -> Overworld (0) forces clean client chunk flush without "Locating Server"
  try {
    session.downstream.write("change_dimension", {
      dimension: 1,
      position: { x: 0, y: 64, z: 0 },
      respawn: false
    });
    session.downstream.write("change_dimension", {
      dimension: 0,
      position: { x: 0, y: 64, z: 0 },
      respawn: false
    });
  } catch { }
}

function attachUpstream(session: ClientSession, world: ScannedWorld): void {
  if (session.upstream) {
    try {
      session.upstream.close();
    } catch { }
    session.upstream = undefined;
  }

  const isReswap = session.hasInitialSpawn;
  const upstream = bedrock.createClient({
    host: PROXY_HOST,
    port: world.port,
    username: session.username,
    offline: true
  });
  session.upstream = upstream;

  upstream.on("packet", (pkt: { data: { name: string; params: any } }) => {
    const { name, params } = pkt.data;
    skinManager.capturePacket(name, params);
    packetRecorder.recordPacket(name, params);

    if (name === "add_entity" || name === "add_player") {
      const eid = params?.runtime_id ?? params?.entity_id_self;
      if (eid !== undefined) session.trackedEntityIds.add(eid);
    } else if (name === "remove_entity") {
      if (params?.entity_id_self !== undefined) {
        session.trackedEntityIds.delete(params.entity_id_self);
      }
    }

    if (NO_FORWARD_BDS_ALWAYS.has(name)) {
      return;
    }

    if (name === "play_status" && params?.status === "login_success") {
      return;
    }

    if (isReswap && NO_FORWARD_BDS_ON_RESWAP.has(name)) {
      return;
    }

    if (name === "start_game") {
      session.hasInitialSpawn = true;
    }

    try {
      session.downstream.write(name, params);
    } catch { }
  });

  upstream.on("spawn", () => {
    console.log(`[Proxy->BDS #${world.index}] Upstream spawned for ${session.username}`);
  });

  upstream.on("kick", (reason: any) => {
    console.warn(`[Proxy->BDS #${world.index}] Kicked:`, reason);
  });

  upstream.on("error", (err: Error) => {
    console.error(`[Proxy->BDS #${world.index}]`, err.message);
  });
}

async function handleIpcLine(
  session: ClientSession,
  rawMsg: string,
  worldManager: WorldManager
): Promise<boolean> {
  if (!rawMsg.startsWith("[MOCAP_IPC]:")) return false;
  const jsonPart = rawMsg.slice("[MOCAP_IPC]:".length);
  try {
    const cmd = JSON.parse(jsonPart) as { action?: string; index?: number; name?: string };
    if (cmd.action === "switch_world" && typeof cmd.index === "number") {
      const res = await worldManager.switchToWorld(cmd.index);
      sendClientChat(session.downstream, res.ok ? `§a[Proxy] ${res.message}` : `§e[Proxy] ${res.message}`);
    } else if (cmd.action === "rec_start") {
      const out = packetRecorder.start(cmd.name || `session_${Date.now()}`);
      sendClientChat(session.downstream, `§c[Proxy] Streaming .mcreplay -> ${out}`);
    } else if (cmd.action === "rec_stop") {
      const out = packetRecorder.stop();
      sendClientChat(session.downstream, out ? `§a[Proxy] Saved replay -> ${out}` : "§e[Proxy] No active replay.");
    }
  } catch (err) {
    sendClientChat(session.downstream, `§c[Proxy] IPC error: ${String(err)}`);
  }
  return true;
}

export async function startMocapProxy(): Promise<void> {
  const worldManager = new WorldManager({
    onStatusMessage: (text) => {
      for (const s of sessions) sendClientChat(s.downstream, `§b[Mocap] ${text}`);
    },
    onBeforeSwap: async () => {
      for (const s of sessions) {
        s.swapping = true;
        flushClientWorld(s);
      }
    },
    onAfterSwap: async (toWorld) => {
      for (const s of sessions) {
        attachUpstream(s, toWorld);
        s.swapping = false;
      }
    }
  });

  worldManager.init();
  worldManager.startIpcServer(19131);
  await worldManager.startup();

  const server = bedrock.createServer({
    host: PROXY_BIND_HOST,
    port: PROXY_PORT,
    transport: "nethernet",
    offline: true,
    motd: {
      levelName: "Bedrock Mocap Studio",
      motd: "Bedrock Motion Capture Studio (Local)"
    }
  });

  server.on("connect", (client: any) => {
    const username = client.profile?.name || `Director_${Math.floor(Math.random() * 1000)}`;
    console.log(`[Proxy] Incoming client connection: ${username}`);
    const session: ClientSession = {
      downstream: client,
      username,
      trackedEntityIds: new Set(),
      swapping: false,
      hasInitialSpawn: false
    };
    sessions.add(session);

    client.on("error", (err: Error) => {
      console.error(`[Proxy] Downstream error (${session.username}):`, err.message);
    });

    client.on("join", () => {
      if (client.profile?.name) session.username = client.profile.name;
      console.log(`[Proxy] Client joined: ${session.username}`);
      const activeWorld = worldManager.getActiveWorld();
      if (!activeWorld) {
        sendClientChat(client, "§c[Proxy] No worlds discovered! Add a world to ./worlds_pool or com.mojang.");
        return;
      }
      if (!worldManager.hasBdsBinary()) {
        sendClientChat(
          client,
          "§e[Proxy] BDS binary not found at ./bds/bedrock_server.exe — running in world-staging mode."
        );
        return;
      }
      attachUpstream(session, activeWorld);
    });

    client.on("packet", async (pkt: { data: { name: string; params: any } }) => {
      const { name, params } = pkt.data;
      if (name === "text" && typeof params?.message === "string") {
        if (await handleIpcLine(session, params.message, worldManager)) return;
      }
      if (NO_FORWARD_CLIENT_TO_BDS.has(name)) {
        return;
      }
      if (!session.swapping && session.upstream) {
        try {
          session.upstream.write(name, params);
        } catch { }
      }
    });

    client.on("close", () => {
      sessions.delete(session);
      try {
        session.upstream?.close();
      } catch { }
    });
  });

  console.log(`[Proxy] Bedrock Mocap Studio Proxy listening on ${PROXY_HOST}:${PROXY_PORT}`);

  process.on("SIGINT", () => {
    packetRecorder.stop();
    worldManager.shutdownAll();
    process.exit(0);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void startMocapProxy();
}
