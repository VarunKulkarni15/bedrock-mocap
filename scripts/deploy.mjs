import fs from "node:fs";
import path from "node:path";

const comMojang = path.join(
  process.env.APPDATA || "",
  "Minecraft Bedrock",
  "Users",
  "Shared",
  "games",
  "com.mojang"
);

const bpDest = path.join(comMojang, "development_behavior_packs", "BedrockMocap_BP");
const rpDest = path.join(comMojang, "development_resource_packs", "BedrockMocap_RP");

for (const [src, dst] of [["BP", bpDest], ["RP", rpDest]]) {
  fs.rmSync(dst, { recursive: true, force: true });
  fs.cpSync(src, dst, { recursive: true });
  console.log(`Deployed ${src} -> ${dst}`);
}
