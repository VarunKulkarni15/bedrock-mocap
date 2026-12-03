import { world } from "@minecraft/server";
import type { MocapRecording, MocapScene } from "./types.js";

const CHUNK_SIZE = 30000;
const REC_INDEX_KEY = "mocap:rec_index";
const SCENE_INDEX_KEY = "mocap:scene_index";

function readIndex(key: string): string[] {
  const raw = world.getDynamicProperty(key);
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function writeIndex(key: string, names: string[]): void {
  const unique = Array.from(new Set(names));
  world.setDynamicProperty(key, JSON.stringify(unique));
}

function setChunkedJson(prefix: string, name: string, data: unknown): void {
  const countKey = `${prefix}:${name}:count`;
  const oldCount = Number(world.getDynamicProperty(countKey) ?? 0);
  const serialized = JSON.stringify(data);
  const totalChunks = Math.max(1, Math.ceil(serialized.length / CHUNK_SIZE));

  for (let i = 0; i < totalChunks; i++) {
    const slice = serialized.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
    world.setDynamicProperty(`${prefix}:${name}:c${i}`, slice);
  }
  for (let i = totalChunks; i < oldCount; i++) {
    world.setDynamicProperty(`${prefix}:${name}:c${i}`, undefined);
  }
  world.setDynamicProperty(countKey, totalChunks);
}

function getChunkedJson<T>(prefix: string, name: string): T | undefined {
  const count = world.getDynamicProperty(`${prefix}:${name}:count`);
  if (typeof count !== "number" || count <= 0) return undefined;

  let full = "";
  for (let i = 0; i < count; i++) {
    const chunk = world.getDynamicProperty(`${prefix}:${name}:c${i}`);
    if (typeof chunk !== "string") return undefined;
    full += chunk;
  }
  try {
    return JSON.parse(full) as T;
  } catch {
    return undefined;
  }
}

function deleteChunked(prefix: string, name: string): void {
  const countKey = `${prefix}:${name}:count`;
  const count = Number(world.getDynamicProperty(countKey) ?? 0);
  for (let i = 0; i < count; i++) {
    world.setDynamicProperty(`${prefix}:${name}:c${i}`, undefined);
  }
  world.setDynamicProperty(countKey, undefined);
}

export function saveRecording(rec: MocapRecording): void {
  setChunkedJson("mocap:rec", rec.name, rec);
  const names = readIndex(REC_INDEX_KEY);
  names.push(rec.name);
  writeIndex(REC_INDEX_KEY, names);
}

export function loadRecording(name: string): MocapRecording | undefined {
  return getChunkedJson<MocapRecording>("mocap:rec", name);
}

export function deleteRecording(name: string): boolean {
  const names = readIndex(REC_INDEX_KEY);
  if (!names.includes(name)) return false;
  deleteChunked("mocap:rec", name);
  writeIndex(
    REC_INDEX_KEY,
    names.filter((n) => n !== name)
  );
  return true;
}

export function listRecordings(): string[] {
  return readIndex(REC_INDEX_KEY);
}

export function listSingleRecordings(): string[] {
  return readIndex(REC_INDEX_KEY).filter((n) => {
    const r = loadRecording(n);
    return Boolean(r && !r.isStudioClip);
  });
}

export function saveScene(scene: MocapScene): void {
  setChunkedJson("mocap:scene", scene.name, scene);
  const names = readIndex(SCENE_INDEX_KEY);
  names.push(scene.name);
  writeIndex(SCENE_INDEX_KEY, names);
}

export function loadScene(name: string): MocapScene | undefined {
  return getChunkedJson<MocapScene>("mocap:scene", name);
}

export function deleteScene(name: string): boolean {
  const names = readIndex(SCENE_INDEX_KEY);
  if (!names.includes(name)) return false;
  deleteChunked("mocap:scene", name);
  writeIndex(
    SCENE_INDEX_KEY,
    names.filter((n) => n !== name)
  );
  return true;
}

export function listScenes(): string[] {
  return readIndex(SCENE_INDEX_KEY);
}
