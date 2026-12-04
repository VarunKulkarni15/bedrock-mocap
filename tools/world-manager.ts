import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import {
  enableBetaApisHint,
  injectPacksIntoWorld,
  scanWorlds,
  type ScannedWorld,
  writeServerProperties
} from "./world-scanner.js";

export interface ManagedBdsProcess {
  world: ScannedWorld;
  proc?: ChildProcessWithoutNullStreams;
  ready: boolean;
  stopping: boolean;
  readyPromise: Promise<void>;
}

export interface WorldSwitchCallbacks {
  onStatusMessage?: (text: string) => void;
  onBeforeSwap?: (fromWorld: ScannedWorld, toWorld: ScannedWorld) => Promise<void> | void;
  onAfterSwap?: (toWorld: ScannedWorld) => Promise<void> | void;
}

const PROJECT_ROOT = process.cwd();
const BDS_INSTANCES_DIR = path.join(PROJECT_ROOT, "bds_instances");
const DEFAULT_BDS_EXE = path.join(PROJECT_ROOT, "bds", "bedrock_server.exe");

function copyDirRecursive(src: string, dst: string): void {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

export class WorldManager {
  public worlds: ScannedWorld[] = [];
  public activeIndex = 0;
  private running = new Map<number, ManagedBdsProcess>();
  private switchGeneration = 0;
  private bdsBinaryPath: string;
  private ipcServer?: http.Server;
  private callbacks: WorldSwitchCallbacks;

  constructor(callbacks: WorldSwitchCallbacks = {}) {
    this.callbacks = callbacks;
    this.bdsBinaryPath = process.env.BEDROCK_SERVER_PATH || DEFAULT_BDS_EXE;
  }

  public init(): ScannedWorld[] {
    this.worlds = scanWorlds({ injectSourcePacks: false });
    if (this.worlds.length === 0) {
      console.warn("[WorldManager] No worlds found in com.mojang or ./worlds_pool.");
    } else {
      console.log(`[WorldManager] Indexed ${this.worlds.length} world(s).`);
    }
    return this.worlds;
  }

  public hasBdsBinary(): boolean {
    return fs.existsSync(this.bdsBinaryPath);
  }

  public getWorld(index: number): ScannedWorld | undefined {
    return this.worlds[index];
  }

  public getActiveWorld(): ScannedWorld | undefined {
    return this.worlds[this.activeIndex];
  }

  public getWindowIndices(centerIndex: number): number[] {
    const out: number[] = [];
    for (const i of [centerIndex - 1, centerIndex, centerIndex + 1]) {
      if (i >= 0 && i < this.worlds.length) out.push(i);
    }
    return out;
  }

  public getWorldBadge(index: number): "[CURRENT]" | "[READY]" | "[ON DISK]" {
    if (index === this.activeIndex) return "[CURRENT]";
    const proc = this.running.get(index);
    if (proc?.ready && !proc.stopping) return "[READY]";
    return "[ON DISK]";
  }

  private stageWorldInstance(world: ScannedWorld): string {
    const instDir = path.join(BDS_INSTANCES_DIR, `world_${world.index}`);
    const bdsRoot = path.dirname(this.bdsBinaryPath);
    fs.mkdirSync(instDir, { recursive: true });

    // Link shared read-only BDS runtime directories into the isolated world instance
    for (const dirName of ["definitions", "config", "data", "world_templates"]) {
      const src = path.join(bdsRoot, dirName);
      const dst = path.join(instDir, dirName);
      if (fs.existsSync(src) && !fs.existsSync(dst)) {
        try {
          fs.symlinkSync(src, dst, "junction");
        } catch {
          copyDirRecursive(src, dst);
        }
      }
    }
    for (const fileName of ["packetlimitconfig.json", "profanity_filter.wlist"]) {
      const src = path.join(bdsRoot, fileName);
      const dst = path.join(instDir, fileName);
      if (fs.existsSync(src) && !fs.existsSync(dst)) {
        fs.copyFileSync(src, dst);
      }
    }
    for (const packDir of ["behavior_packs", "resource_packs"]) {
      const bdsPackRoot = path.join(bdsRoot, packDir);
      const instPackRoot = path.join(instDir, packDir);
      fs.mkdirSync(instPackRoot, { recursive: true });
      if (fs.existsSync(bdsPackRoot)) {
        for (const entry of fs.readdirSync(bdsPackRoot, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const src = path.join(bdsPackRoot, entry.name);
          const dst = path.join(instPackRoot, entry.name);
          if (!fs.existsSync(dst)) {
            try {
              fs.symlinkSync(src, dst, "junction");
            } catch {
              copyDirRecursive(src, dst);
            }
          }
        }
      }
    }

    const allowlistPath = path.join(instDir, "allowlist.json");
    fs.writeFileSync(allowlistPath, "[]\n");
    const permsPath = path.join(instDir, "permissions.json");
    if (!fs.existsSync(permsPath)) fs.writeFileSync(permsPath, "[]\n");

    // Link/copy bedrock_server.exe (and any root .dlls) into instDir so BDS reads instDir/server.properties!
    if (fs.existsSync(this.bdsBinaryPath)) {
      const exeName = path.basename(this.bdsBinaryPath);
      const instExe = path.join(instDir, exeName);
      if (!fs.existsSync(instExe)) {
        try {
          fs.linkSync(this.bdsBinaryPath, instExe);
        } catch {
          fs.copyFileSync(this.bdsBinaryPath, instExe);
        }
      }
      for (const entry of fs.readdirSync(bdsRoot, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.toLowerCase().endsWith(".dll")) {
          const srcDll = path.join(bdsRoot, entry.name);
          const dstDll = path.join(instDir, entry.name);
          if (!fs.existsSync(dstDll)) {
            try {
              fs.linkSync(srcDll, dstDll);
            } catch {
              fs.copyFileSync(srcDll, dstDll);
            }
          }
        }
      }
    }

    const worldDst = path.join(instDir, "worlds", world.id);
    if (!fs.existsSync(path.join(worldDst, "level.dat"))) {
      copyDirRecursive(world.sourceDir, worldDst);
    }
    injectPacksIntoWorld(worldDst);
    enableBetaApisHint(worldDst);

    // Sync latest BedrockMocap BP & RP into isolated BDS instance
    copyDirRecursive(
      path.join(PROJECT_ROOT, "BP"),
      path.join(instDir, "behavior_packs", "BedrockMocap_BP")
    );
    copyDirRecursive(
      path.join(PROJECT_ROOT, "RP"),
      path.join(instDir, "resource_packs", "BedrockMocap_RP")
    );
    writeServerProperties(instDir, world.id, world.port);
    return instDir;
  }

  public bootWorld(index: number): ManagedBdsProcess | undefined {
    const world = this.worlds[index];
    if (!world) return undefined;

    const existing = this.running.get(index);
    if (existing && !existing.stopping) return existing;

    const instDir = this.stageWorldInstance(world);

    if (!this.hasBdsBinary()) {
      const virtualProc: ManagedBdsProcess = {
        world,
        ready: true,
        stopping: false,
        readyPromise: Promise.resolve()
      };
      this.running.set(index, virtualProc);
      console.log(
        `[WorldManager] Staged world #${index} '${world.name}' (port ${world.port}). Place bedrock_server.exe in ./bds/ to spawn live BDS.`
      );
      return virtualProc;
    }

    let resolveReady!: () => void;
    const readyPromise = new Promise<void>((res) => {
      resolveReady = res;
    });

    const instExe = path.join(instDir, path.basename(this.bdsBinaryPath));
    const proc = spawn(instExe, [], {
      cwd: instDir,
      stdio: ["pipe", "pipe", "pipe"]
    });

    const entry: ManagedBdsProcess = {
      world,
      proc,
      ready: false,
      stopping: false,
      readyPromise
    };
    this.running.set(index, entry);

    const onLine = (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      if (text.includes("ERROR") || text.includes("Error")) {
        console.log(`[BDS #${index}] ${text.trim()}`);
      }
      if (!entry.ready && text.includes("Server started")) {
        entry.ready = true;
        console.log(`[BDS #${index} '${world.name}'] Server started on port ${world.port}`);
        resolveReady();
      }
    };
    proc.stdout.on("data", onLine);
    proc.stderr.on("data", onLine);
    proc.on("exit", () => {
      entry.ready = false;
      this.running.delete(index);
    });

    return entry;
  }

  public stopWorld(index: number): void {
    const entry = this.running.get(index);
    if (!entry || entry.stopping) return;
    entry.stopping = true;
    entry.ready = false;
    if (entry.proc && !entry.proc.killed) {
      try {
        entry.proc.stdin.write("stop\n");
      } catch {
        entry.proc.kill();
      }
      setTimeout(() => {
        if (entry.proc && !entry.proc.killed) {
          try {
            entry.proc.kill();
          } catch { }
        }
        this.running.delete(index);
      }, 4000);
    } else {
      this.running.delete(index);
    }
  }

  public async startup(): Promise<void> {
    if (this.worlds.length === 0) return;
    this.activeIndex = 0;
    const w0 = this.bootWorld(0);
    if (w0) await w0.readyPromise;
    if (this.worlds.length > 1) {
      void this.bootWorld(1);
    }
  }

  public async switchToWorld(targetIndex: number): Promise<{ ok: boolean; message: string }> {
    const target = this.worlds[targetIndex];
    if (!target) {
      return { ok: false, message: `World #${targetIndex} not found.` };
    }
    if (targetIndex === this.activeIndex) {
      this.callbacks.onStatusMessage?.("You are already in this world!");
      return { ok: false, message: "You are already in this world!" };
    }

    const gen = ++this.switchGeneration;
    const fromWorld = this.worlds[this.activeIndex];
    const isSequential = Math.abs(targetIndex - this.activeIndex) === 1;

    if (!isSequential) {
      this.callbacks.onStatusMessage?.(`Loading ${target.name}...`);
    }

    const targetProc = this.bootWorld(targetIndex);
    if (!targetProc) {
      return { ok: false, message: `Could not boot world #${targetIndex}.` };
    }

    await targetProc.readyPromise;
    if (gen !== this.switchGeneration) {
      return { ok: false, message: "Cancelled by newer world switch request." };
    }

    if (fromWorld) {
      await this.callbacks.onBeforeSwap?.(fromWorld, target);
    }
    if (gen !== this.switchGeneration) {
      return { ok: false, message: "Cancelled by newer world switch request." };
    }

    this.activeIndex = targetIndex;
    await this.callbacks.onAfterSwap?.(target);

    // Enforce 3-World Sliding Window [targetIndex - 1, targetIndex, targetIndex + 1]
    const keepSet = new Set(this.getWindowIndices(targetIndex));
    for (const runningIdx of Array.from(this.running.keys())) {
      if (!keepSet.has(runningIdx)) {
        this.stopWorld(runningIdx);
      }
    }
    for (const neighborIdx of keepSet) {
      if (neighborIdx !== targetIndex && !this.running.has(neighborIdx)) {
        void this.bootWorld(neighborIdx);
      }
    }

    return { ok: true, message: `Switched to '${target.name}' (#${targetIndex})` };
  }

  public startIpcServer(port = 19131): void {
    if (this.ipcServer) return;
    this.ipcServer = http.createServer(async (req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (req.method === "GET" && req.url === "/worlds") {
        const list = this.worlds.map((w) => ({
          index: w.index,
          id: w.id,
          name: w.name,
          iconPath: w.iconPath,
          port: w.port,
          badge: this.getWorldBadge(w.index)
        }));
        res.end(JSON.stringify({ activeIndex: this.activeIndex, worlds: list }));
        return;
      }
      if (req.method === "GET" && req.url === "/status") {
        res.end(
          JSON.stringify({
            activeIndex: this.activeIndex,
            activeWorld: this.getActiveWorld()?.name ?? null,
            runningIndices: Array.from(this.running.keys()),
            hasBdsBinary: this.hasBdsBinary()
          })
        );
        return;
      }
      if (req.method === "POST" && req.url === "/switch") {
        let body = "";
        req.on("data", (c) => {
          body += c.toString("utf8");
        });
        req.on("end", async () => {
          try {
            const parsed = JSON.parse(body || "{}") as { index?: number };
            const out = await this.switchToWorld(Number(parsed.index ?? -1));
            res.end(JSON.stringify(out));
          } catch (err) {
            res.statusCode = 400;
            res.end(JSON.stringify({ ok: false, message: String(err) }));
          }
        });
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: "Not found" }));
    });
    this.ipcServer.listen(port, "127.0.0.1", () => {
      console.log(`[WorldManager] IPC listening on http://127.0.0.1:${port}`);
    });
  }

  public shutdownAll(): void {
    this.ipcServer?.close();
    for (const idx of Array.from(this.running.keys())) {
      this.stopWorld(idx);
    }
  }
}
