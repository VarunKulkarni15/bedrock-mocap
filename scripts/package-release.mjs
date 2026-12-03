import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const root = process.cwd();
const outDir = path.join(root, "release");
fs.mkdirSync(outDir, { recursive: true });

const stageDir = path.join(outDir, "_stage");
fs.rmSync(stageDir, { recursive: true, force: true });
fs.mkdirSync(path.join(stageDir, "BedrockMocap_BP"), { recursive: true });
fs.mkdirSync(path.join(stageDir, "BedrockMocap_RP"), { recursive: true });

fs.cpSync(path.join(root, "BP"), path.join(stageDir, "BedrockMocap_BP"), { recursive: true });
fs.cpSync(path.join(root, "RP"), path.join(stageDir, "BedrockMocap_RP"), { recursive: true });

const outFile = path.join(outDir, "BedrockMocap_Beta_v0.9.4.mcaddon");
const tmpZip = path.join(outDir, "BedrockMocap_Beta_v0.9.4.zip");
if (fs.existsSync(outFile)) fs.unlinkSync(outFile);
if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip);

execSync(
  `powershell -NoProfile -Command "Compress-Archive -Path '${path.join(stageDir, "*")}' -DestinationPath '${tmpZip}' -Force"`,
  { stdio: "inherit" }
);
fs.renameSync(tmpZip, outFile);
fs.rmSync(stageDir, { recursive: true, force: true });

console.log(`Packaged release -> ${outFile}`);
