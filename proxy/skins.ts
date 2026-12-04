import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";

export interface BedrockImageBuffer {
  width: number;
  height: number;
  data: Buffer;
}

export interface SkinDataPayload {
  skin_id: string;
  play_fab_id: string;
  skin_resource_patch: string;
  skin_data: BedrockImageBuffer;
  animations: unknown[];
  cape_data: BedrockImageBuffer;
  geometry_data: string;
  geometry_data_version: string;
  animation_data: string;
  cape_id: string;
  full_skin_id: string;
  arm_size: "wide" | "slim";
  skin_color: string;
  persona_pieces: unknown[];
  piece_tint_colors: unknown[];
  is_verified: boolean;
  premium: boolean;
  persona: boolean;
  cape_on_classic: boolean;
  is_primary_user: boolean;
  override: boolean;
}

const PROJECT_ROOT = process.cwd();
const SKIN_DIR = path.join(PROJECT_ROOT, "RP", "textures", "entity", "mocap");
const CAPE_DIR = path.join(SKIN_DIR, "capes");

const EMPTY_CAPE_IMAGE: BedrockImageBuffer = {
  width: 0,
  height: 0,
  data: Buffer.alloc(0)
};

function readPngBuffer(filePath: string): BedrockImageBuffer | undefined {
  if (!fs.existsSync(filePath)) return undefined;
  try {
    const parsed = PNG.sync.read(fs.readFileSync(filePath));
    return {
      width: parsed.width,
      height: parsed.height,
      data: Buffer.from(parsed.data)
    };
  } catch {
    return undefined;
  }
}

export function resolveCapeImage(capeId: number): BedrockImageBuffer {
  if (capeId <= 0) return EMPTY_CAPE_IMAGE;
  const filePath =
    capeId <= 23
      ? path.join(CAPE_DIR, `cape_${capeId}.png`)
      : path.join(CAPE_DIR, "custom", `custom_cape_${capeId - 23}.png`);
  return readPngBuffer(filePath) ?? EMPTY_CAPE_IMAGE;
}

export function resolveSkinImage(skinIndex: number): BedrockImageBuffer {
  const safe = Math.max(0, Math.min(23, Math.floor(skinIndex)));
  const filePath =
    safe <= 15
      ? path.join(SKIN_DIR, `skin_${safe}.png`)
      : path.join(SKIN_DIR, "custom", `custom_${safe - 15}.png`);
  const img = readPngBuffer(filePath);
  if (img) return img;
  // Fallback solid 64x64 RGBA buffer
  return {
    width: 64,
    height: 64,
    data: Buffer.alloc(64 * 64 * 4, 200)
  };
}

export function buildSkinPayload(
  uuid: string,
  skinIndex: number,
  isSlim = false,
  capeId = 0
): SkinDataPayload {
  const skinImg = resolveSkinImage(skinIndex);
  const capeImg = resolveCapeImage(capeId);
  const geoName = isSlim ? "geometry.humanoid.customSlim" : "geometry.humanoid.custom";
  const skinId = `mocap_skin_${skinIndex}_${capeId}_${uuid.slice(0, 8)}`;

  return {
    skin_id: skinId,
    play_fab_id: "",
    skin_resource_patch: JSON.stringify({
      geometry: {
        default: geoName,
        ...(capeId > 0 ? { cape: "geometry.cape" } : {})
      }
    }),
    skin_data: skinImg,
    animations: [],
    cape_data: capeImg,
    geometry_data: "",
    geometry_data_version: "",
    animation_data: "",
    cape_id: capeId > 0 ? `mocap_cape_${capeId}` : "",
    full_skin_id: skinId,
    arm_size: isSlim ? "slim" : "wide",
    skin_color: "#0",
    persona_pieces: [],
    piece_tint_colors: [],
    is_verified: true,
    premium: false,
    persona: false,
    cape_on_classic: capeId > 0,
    is_primary_user: false,
    override: true
  };
}

export class SkinCacheManager {
  public skinCache = new Map<string, SkinDataPayload>();
  private activeGhostUuids = new Set<string>();

  public capturePacket(name: string, params: any): void {
    if (name === "player_list" && params?.records?.type === "add") {
      for (const rec of params.records.records ?? []) {
        if (rec?.uuid && rec?.skin_data) {
          this.skinCache.set(String(rec.uuid), rec.skin_data);
        }
      }
    } else if (name === "player_skin" && params?.uuid && params?.skin) {
      this.skinCache.set(String(params.uuid), params.skin);
    }
  }

  public getOrBuildSkin(
    uuid: string,
    skinIndex = 0,
    isSlim = false,
    capeId = 0
  ): SkinDataPayload {
    const cached = this.skinCache.get(uuid);
    if (cached && skinIndex < 0) return cached;
    const built = buildSkinPayload(uuid, skinIndex, isSlim, capeId);
    this.skinCache.set(uuid, built);
    return built;
  }

  /**
   * Emits PlayerListPacket (add) + PlayerSkinPacket BEFORE AddPlayerPacket so neither
   * vanilla Bedrock nor Flarial Replay Mod ever renders an invisible skin or drops capes.
   */
  public spawnPlayerGhost(
    client: any,
    opts: {
      uuid: string;
      runtimeEntityId: bigint | number;
      username: string;
      position: { x: number; y: number; z: number };
      pitch: number;
      yaw: number;
      headYaw: number;
      skinIndex?: number;
      isSlim?: boolean;
      capeId?: number;
    }
  ): void {
    const skin = this.getOrBuildSkin(
      opts.uuid,
      opts.skinIndex ?? 0,
      Boolean(opts.isSlim),
      opts.capeId ?? 0
    );

    client.write("player_list", {
      records: {
        type: "add",
        records: [
          {
            uuid: opts.uuid,
            entity_unique_id: opts.runtimeEntityId,
            username: opts.username,
            xbox_user_id: "",
            platform_chat_id: "",
            build_platform: 7,
            skin_data: skin,
            is_teacher: false,
            is_host: false,
            is_subclient: false
          }
        ]
      }
    });

    client.write("player_skin", {
      uuid: opts.uuid,
      skin,
      new_skin_name: skin.skin_id,
      old_skin_name: "",
      is_verified: true
    });

    client.write("add_player", {
      uuid: opts.uuid,
      username: opts.username,
      runtime_id: opts.runtimeEntityId,
      platform_chat_id: "",
      position: opts.position,
      velocity: { x: 0, y: 0, z: 0 },
      pitch: opts.pitch,
      yaw: opts.yaw,
      head_yaw: opts.headYaw,
      held_item: { network_id: 0 },
      gamemode: 1,
      metadata: [],
      properties: { ints: [], floats: [] },
      unique_id: opts.runtimeEntityId,
      permission_level: 1,
      command_permission: 0,
      abilities: [],
      links: [],
      device_id: "",
      build_platform: 7
    });

    this.activeGhostUuids.add(opts.uuid);
  }

  public despawnPlayerGhost(
    client: any,
    uuid: string,
    runtimeEntityId: bigint | number
  ): void {
    try {
      client.write("remove_entity", { entity_id_self: runtimeEntityId });
    } catch { }
    if (this.activeGhostUuids.has(uuid)) {
      try {
        client.write("player_list", {
          records: {
            type: "remove",
            records: [{ uuid }]
          }
        });
      } catch { }
      this.activeGhostUuids.delete(uuid);
    }
  }
}
