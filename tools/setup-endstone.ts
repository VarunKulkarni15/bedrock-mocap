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

const bdsRoot = path.join(process.cwd(), "endstone_server", "bedrock_server");
copyDir(path.join(process.cwd(), "BP"), path.join(bdsRoot, "behavior_packs", "BedrockMocap_BP"));
copyDir(path.join(process.cwd(), "RP"), path.join(bdsRoot, "resource_packs", "BedrockMocap_RP"));

const worldsRoot = path.join(bdsRoot, "worlds");
let count = 0;
if (fs.existsSync(worldsRoot)) {
  for (const entry of fs.readdirSync(worldsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const wDir = path.join(worldsRoot, entry.name);
    if (!fs.existsSync(path.join(wDir, "level.dat"))) continue;
    injectPacksIntoWorld(wDir);
    enableBetaApisHint(wDir);
    count++;
  }
}
console.log(`[EndstoneSetup] Synced BP/RP and injected packs + Beta APIs + Cheats into ${count} Endstone world(s).`);
