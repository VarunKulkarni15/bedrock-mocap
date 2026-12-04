import fs from "node:fs";
import path from "node:path";

const RECORDINGS_DIR = path.join(process.cwd(), "recordings");

const RECORDABLE_PACKETS = new Set([
  "move_player",
  "animate",
  "entity_event",
  "mob_equipment",
  "mob_armor_equipment",
  "update_block",
  "add_entity",
  "add_player",
  "move_entity",
  "move_entity_delta",
  "remove_entity",
  "player_skin",
  "player_list"
]);

export class ProxyPacketRecorder {
  private stream?: fs.WriteStream;
  private seenChunks = new Set<string>();
  private startMs = 0;
  public active = false;
  public filePath = "";

  public start(sessionName: string): string {
    if (this.active) this.stop();
    fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
    const safe = sessionName.replace(/[^a-zA-Z0-9_-]/g, "_") || `replay_${Date.now()}`;
    this.filePath = path.join(RECORDINGS_DIR, `${safe}.mcreplay`);
    this.stream = fs.createWriteStream(this.filePath, { flags: "w" });
    this.seenChunks.clear();
    this.startMs = Date.now();
    this.active = true;

    const header = JSON.stringify({ format: "mcreplay-v1", startedAt: this.startMs }) + "\n";
    this.stream.write(header);
    return this.filePath;
  }

  public recordPacket(name: string, params: any): void {
    if (!this.active || !this.stream) return;

    if (name === "level_chunk") {
      const key = `${params?.x ?? 0},${params?.z ?? 0}`;
      if (this.seenChunks.has(key)) return;
      this.seenChunks.add(key);
      this.writeFrame("chunk_snapshot", { x: params?.x ?? 0, z: params?.z ?? 0 });
      return;
    }

    if (!RECORDABLE_PACKETS.has(name)) return;
    this.writeFrame(name, params);
  }

  private writeFrame(name: string, params: unknown): void {
    if (!this.stream) return;
    const dt = Date.now() - this.startMs;
    const safeJson = JSON.stringify(
      { t: dt, n: name, p: params },
      (_k, v) => (typeof v === "bigint" ? v.toString() : v)
    );
    this.stream.write(safeJson + "\n");
  }

  public stop(): string | undefined {
    if (!this.active) return undefined;
    this.active = false;
    this.stream?.end();
    this.stream = undefined;
    this.seenChunks.clear();
    return this.filePath;
  }
}
