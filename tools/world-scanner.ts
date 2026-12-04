import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";
import AdmZip from "adm-zip";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import nbt from "prismarine-nbt";

export interface ScannedWorld {
  index: number;
  id: string;
  name: string;
  sourceDir: string;
  iconPath: string;
  port: number;
  mtimeMs: number;
}

export const BP_PACK_UUID = "7f3c92b1-4a8e-4c12-9e50-112233445501";
export const BP_PACK_VERSION = [0, 9, 4];
export const RP_PACK_UUID = "8a4d03c2-5b9f-4d23-8f61-223344556601";
export const RP_PACK_VERSION = [0, 9, 4];

const PROJECT_ROOT = process.cwd();
const WORLDS_POOL_DIR = path.join(PROJECT_ROOT, "worlds_pool");
const EXTRACTED_POOL_DIR = path.join(WORLDS_POOL_DIR, ".extracted");
const RP_WORLD_ICONS_DIR = path.join(PROJECT_ROOT, "RP", "textures", "ui", "worlds");
const GENERATED_SRC_PATH = path.join(PROJECT_ROOT, "src", "generated_worlds.ts");
const GENERATED_BP_PATH = path.join(PROJECT_ROOT, "BP", "scripts", "generated_worlds.ts");

function getComMojangWorldRoots(): string[] {
  const roots: string[] = [];
  const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");

  const gdkUsers = path.join(appData, "Minecraft Bedrock", "Users");
  if (fs.existsSync(gdkUsers)) {
    for (const userEntry of fs.readdirSync(gdkUsers, { withFileTypes: true })) {
      if (!userEntry.isDirectory()) continue;
      const candidate = path.join(gdkUsers, userEntry.name, "games", "com.mojang", "minecraftWorlds");
      if (fs.existsSync(candidate)) roots.push(candidate);
    }
  }

  const uwpCandidate = path.join(
    localAppData,
    "Packages",
    "Microsoft.MinecraftUWP_8wekyb3d8bbwe",
    "LocalState",
    "games",
    "com.mojang",
    "minecraftWorlds"
  );
  if (fs.existsSync(uwpCandidate)) roots.push(uwpCandidate);

  return Array.from(new Set(roots));
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "") || "world";
}

function writeFallbackIconPng(outPngPath: string): void {
  const png = new PNG({ width: 64, height: 36 });
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const idx = (png.width * y + x) << 2;
      png.data[idx] = 46;
      png.data[idx + 1] = 125;
      png.data[idx + 2] = 50;
      png.data[idx + 3] = 255;
    }
  }
  fs.writeFileSync(outPngPath, PNG.sync.write(png));
}

function convertWorldIconToPng(worldDir: string, outPngPath: string): void {
  fs.mkdirSync(path.dirname(outPngPath), { recursive: true });
  const jpegPath = path.join(worldDir, "world_icon.jpeg");
  const jpgPath = path.join(worldDir, "world_icon.jpg");
  const pngPath = path.join(worldDir, "world_icon.png");

  if (fs.existsSync(pngPath)) {
    fs.copyFileSync(pngPath, outPngPath);
    return;
  }

  const srcJpg = fs.existsSync(jpegPath) ? jpegPath : fs.existsSync(jpgPath) ? jpgPath : undefined;
  if (!srcJpg) {
    writeFallbackIconPng(outPngPath);
    return;
  }

  try {
    const raw = fs.readFileSync(srcJpg);
    const decoded = jpeg.decode(raw, { useTArray: true });
    const png = new PNG({ width: decoded.width, height: decoded.height });
    png.data = Buffer.from(decoded.data);
    fs.writeFileSync(outPngPath, PNG.sync.write(png));
  } catch {
    writeFallbackIconPng(outPngPath);
  }
}

export function injectPacksIntoWorld(worldDir: string): void {
  const bpListPath = path.join(worldDir, "world_behavior_packs.json");
  const rpListPath = path.join(worldDir, "world_resource_packs.json");

  const upsertPack = (filePath: string, packId: string, version: number[]) => {
    let entries: Array<{ pack_id: string; version: number[] }> = [];
    if (fs.existsSync(filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
        if (Array.isArray(parsed)) entries = parsed;
      } catch {
        entries = [];
      }
    }
    const filtered = entries.filter((e) => e?.pack_id !== packId);
    filtered.unshift({ pack_id: packId, version });
    fs.writeFileSync(filePath, JSON.stringify(filtered, null, 2));
  };

  upsertPack(bpListPath, BP_PACK_UUID, BP_PACK_VERSION);
  upsertPack(rpListPath, RP_PACK_UUID, RP_PACK_VERSION);
}

export function enableBetaApisHint(worldDir: string): void {
  const levelDatPath = path.join(worldDir, "level.dat");
  if (!fs.existsSync(levelDatPath)) return;
  try {
    const buf = fs.readFileSync(levelDatPath);
    if (buf.length <= 8) return;
    const headerVersion = buf.readUInt32LE(0);
    const payload = buf.subarray(8);
    const parsed = nbt.parseUncompressed(payload, "little");
    const rootVal = parsed?.value;
    if (!rootVal || typeof rootVal !== "object") return;

    if (!rootVal.experiments || rootVal.experiments.type !== "compound") {
      rootVal.experiments = { type: "compound", value: {} };
    }
    rootVal.experiments.value.gametest = { type: "byte", value: 1 };
    rootVal.experiments.value.experiments_ever_used = { type: "byte", value: 1 };
    rootVal.experiments.value.saved_with_toggled_experiments = { type: "byte", value: 1 };
    rootVal.MultiplayerGame = { type: "byte", value: 1 };
    rootVal.LANBroadcast = { type: "byte", value: 1 };
    rootVal.cheatsEnabled = { type: "byte", value: 1 };
    rootVal.commandsEnabled = { type: "byte", value: 1 };

    const outPayload: Buffer = nbt.writeUncompressed(parsed, "little");
    const header = Buffer.alloc(8);
    header.writeUInt32LE(headerVersion, 0);
    header.writeUInt32LE(outPayload.length, 4);
    fs.writeFileSync(levelDatPath, Buffer.concat([header, outPayload]));
  } catch (err) {
    console.warn(`[WorldScanner] Could not patch level.dat Beta APIs in ${worldDir}:`, err);
  }
}

function extractMcworldIfNeeded(archivePath: string): string | undefined {
  try {
    const base = sanitizeId(path.basename(archivePath, path.extname(archivePath)));
    const targetDir = path.join(EXTRACTED_POOL_DIR, base);
    const stat = fs.statSync(archivePath);
    const stampFile = path.join(targetDir, ".archive_mtime");
    if (fs.existsSync(stampFile) && fs.readFileSync(stampFile, "utf8") === String(stat.mtimeMs)) {
      return targetDir;
    }
    fs.mkdirSync(targetDir, { recursive: true });
    const zip = new AdmZip(archivePath);
    zip.extractAllTo(targetDir, true);
    fs.writeFileSync(stampFile, String(stat.mtimeMs));
    return targetDir;
  } catch {
    return undefined;
  }
}

function getWorldMtime(worldDir: string): number {
  const levelDat = path.join(worldDir, "level.dat");
  try {
    if (fs.existsSync(levelDat)) return fs.statSync(levelDat).mtimeMs;
    return fs.statSync(worldDir).mtimeMs;
  } catch {
    return 0;
  }
}

export function writeServerProperties(
  instanceDir: string,
  levelName: string,
  port: number
): void {
  fs.mkdirSync(instanceDir, { recursive: true });
  const props = [
    `server-name=BedrockMocap-${levelName}`,
    "gamemode=creative",
    "difficulty=peaceful",
    "allow-cheats=true",
    "max-players=10",
    "online-mode=false",
    "allow-list=false",
    "white-list=false",
    "transport=nethernet",
    "enable-lan-visibility=true",
    `server-port=${port}`,
    `server-portv6=${port + 1000}`,
    "view-distance=14",
    "tick-distance=6",
    `level-name=${levelName}`,
    "default-player-permission-level=operator",
    "texturepack-required=false"
  ].join("\n");
  fs.writeFileSync(path.join(instanceDir, "server.properties"), props + "\n");
}

export function scanWorlds(options?: { injectSourcePacks?: boolean }): ScannedWorld[] {
  fs.mkdirSync(WORLDS_POOL_DIR, { recursive: true });
  fs.mkdirSync(RP_WORLD_ICONS_DIR, { recursive: true });

  const candidateDirs: string[] = [];

  for (const root of getComMojangWorldRoots()) {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const dir = path.join(root, entry.name);
        if (fs.existsSync(path.join(dir, "level.dat"))) candidateDirs.push(dir);
      }
    }
  }

  for (const entry of fs.readdirSync(WORLDS_POOL_DIR, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(WORLDS_POOL_DIR, entry.name);
    if (entry.isDirectory() && fs.existsSync(path.join(full, "level.dat"))) {
      candidateDirs.push(full);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".mcworld")) {
      const extracted = extractMcworldIfNeeded(full);
      if (extracted && fs.existsSync(path.join(extracted, "level.dat"))) {
        candidateDirs.push(extracted);
      }
    }
  }

  const seenIds = new Set<string>();
  const rawList: Array<{ id: string; name: string; sourceDir: string; mtimeMs: number }> = [];

  for (const dir of candidateDirs) {
    const baseId = sanitizeId(path.basename(dir));
    if (seenIds.has(baseId)) continue;
    seenIds.add(baseId);

    let name = baseId;
    const levelNameTxt = path.join(dir, "levelname.txt");
    if (fs.existsSync(levelNameTxt)) {
      const txt = fs.readFileSync(levelNameTxt, "utf8").trim();
      if (txt) name = txt;
    }

    if (options?.injectSourcePacks) {
      injectPacksIntoWorld(dir);
      enableBetaApisHint(dir);
    }

    rawList.push({
      id: baseId,
      name,
      sourceDir: dir,
      mtimeMs: getWorldMtime(dir)
    });
  }

  rawList.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const worlds: ScannedWorld[] = rawList.map((w, index) => {
    const outPng = path.join(RP_WORLD_ICONS_DIR, `${w.id}.png`);
    convertWorldIconToPng(w.sourceDir, outPng);
    return {
      index,
      id: w.id,
      name: w.name,
      sourceDir: w.sourceDir,
      iconPath: `textures/ui/worlds/${w.id}`,
      port: 19133 + index,
      mtimeMs: w.mtimeMs
    };
  });

  const tsContent = `// Auto-generated by tools/world-scanner.ts
export interface GeneratedWorldEntry {
  index: number;
  id: string;
  name: string;
  iconPath: string;
  port: number;
}

export const GENERATED_WORLDS: GeneratedWorldEntry[] = ${JSON.stringify(
    worlds.map(({ index, id, name, iconPath, port }) => ({ index, id, name, iconPath, port })),
    null,
    2
  )};
`;

  fs.mkdirSync(path.dirname(GENERATED_SRC_PATH), { recursive: true });
  fs.mkdirSync(path.dirname(GENERATED_BP_PATH), { recursive: true });
  fs.writeFileSync(GENERATED_SRC_PATH, tsContent);
  fs.writeFileSync(GENERATED_BP_PATH, tsContent);

  const endstoneManifest = path.join(PROJECT_ROOT, "endstone_server", "worlds_manifest.json");
  fs.mkdirSync(path.dirname(endstoneManifest), { recursive: true });
  fs.writeFileSync(
    endstoneManifest,
    JSON.stringify(
      worlds.map(({ index, id, name, sourceDir }) => ({ index, id, name, sourceDir })),
      null,
      2
    )
  );

  return worlds;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const worlds = scanWorlds({ injectSourcePacks: false });
  console.log(`[WorldScanner] Discovered ${worlds.length} world(s).`);
}
