import fs from "node:fs";
import path from "node:path";
import { enableBetaApisHint, injectPacksIntoWorld } from "./world-scanner.js";

function copyDir(src: string, dst: string): void {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

const [, , sourceDir, worldId] = process.argv;
if (!sourceDir || !worldId) {
  console.error("Usage: tsx tools/stage-endstone-world.ts <sourceDir> <worldId>");
  process.exit(1);
}

const targetWorld = path.join(
  process.cwd(),
  "endstone_server",
  "bedrock_server",
  "worlds",
  worldId
);
if (!fs.existsSync(path.join(targetWorld, "level.dat"))) {
  copyDir(sourceDir, targetWorld);
}
injectPacksIntoWorld(targetWorld);
enableBetaApisHint(targetWorld);
console.log(`[EndstoneStage] Staged '${worldId}' with BedrockMocap + Beta APIs + Cheats.`);
