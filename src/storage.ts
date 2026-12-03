import { world } from "@minecraft/server";
import type { MocapRecording, MocapScene } from "./types.js";

const CHUNK_SIZE = 30000;
const REC_INDEX_KEY = "mocap:rec_index";
const REC_META_KEY = "mocap:rec_meta";
const SCENE_INDEX_KEY = "mocap:scene_index";
const SCENE_META_KEY = "mocap:scene_meta";

export interface RecordingMeta {
  isStudioClip: boolean;
  actorName: string;
  skinId: number;
  isSlim: boolean;
  capeId?: number;
  holdFinalPose: boolean;
  ticks: number;
}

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

function readMetaMap<T>(key: string): Record<string, T> {
  const raw = world.getDynamicProperty(key);
  if (typeof raw !== "string" || !raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, T>) : {};
  } catch {
    return {};
  }
}

function writeMetaMap<T>(key: string, map: Record<string, T>): void {
  world.setDynamicProperty(key, JSON.stringify(map));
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

  const metaMap = readMetaMap<RecordingMeta>(REC_META_KEY);
  metaMap[rec.name] = {
    isStudioClip: Boolean(rec.isStudioClip),
    actorName: rec.actorName || rec.name,
    skinId: rec.skinId ?? 0,
    isSlim: Boolean(rec.isSlim),
    capeId: rec.capeId ?? 0,
    holdFinalPose: Boolean(rec.holdFinalPose),
    ticks: rec.frames.length
  };
  writeMetaMap(REC_META_KEY, metaMap);
}

export function loadRecording(name: string): MocapRecording | undefined {
  return getChunkedJson<MocapRecording>("mocap:rec", name);
}

export function getRecordingMeta(name: string): RecordingMeta | undefined {
  const metaMap = readMetaMap<RecordingMeta>(REC_META_KEY);
  if (metaMap[name]) return metaMap[name];
  const r = loadRecording(name);
  if (!r) return undefined;
  const meta: RecordingMeta = {
    isStudioClip: Boolean(r.isStudioClip),
    actorName: r.actorName || r.name,
    skinId: r.skinId ?? 0,
    isSlim: Boolean(r.isSlim),
    capeId: r.capeId ?? 0,
    holdFinalPose: Boolean(r.holdFinalPose),
    ticks: r.frames.length
  };
  metaMap[name] = meta;
  writeMetaMap(REC_META_KEY, metaMap);
  return meta;
}

export function deleteRecording(name: string): boolean {
  const names = readIndex(REC_INDEX_KEY);
  if (!names.includes(name)) return false;
  deleteChunked("mocap:rec", name);
  writeIndex(
    REC_INDEX_KEY,
    names.filter((n) => n !== name)
  );
  const metaMap = readMetaMap<RecordingMeta>(REC_META_KEY);
  delete metaMap[name];
  writeMetaMap(REC_META_KEY, metaMap);
  return true;
}

export function renameRecording(oldName: string, newName: string): boolean {
  const clean = newName.trim();
  if (!clean || clean === oldName) return false;
  const rec = loadRecording(oldName);
  if (!rec) return false;

  const oldActor = rec.actorName;
  deleteChunked("mocap:rec", oldName);
  const names = readIndex(REC_INDEX_KEY).filter((n) => n !== oldName);
  writeIndex(REC_INDEX_KEY, names);
  const metaMap = readMetaMap<RecordingMeta>(REC_META_KEY);
  delete metaMap[oldName];
  writeMetaMap(REC_META_KEY, metaMap);

  rec.name = clean;
  if (!oldActor || oldActor === oldName) rec.actorName = clean;
  saveRecording(rec);

  for (const sName of listScenes()) {
    const sc = loadScene(sName);
    if (!sc) continue;
    let changed = false;
    for (const tr of sc.tracks) {
      if (tr.recordingName === oldName) {
        tr.recordingName = clean;
        changed = true;
      }
    }
    if (changed) saveScene(sc);
  }
  return true;
}

export function listRecordings(): string[] {
  return readIndex(REC_INDEX_KEY);
}

export function listSingleRecordings(): string[] {
  const names = readIndex(REC_INDEX_KEY);
  const metaMap = readMetaMap<RecordingMeta>(REC_META_KEY);
  let dirty = false;
  const singles: string[] = [];

  for (const n of names) {
    let m = metaMap[n];
    if (!m) {
      const r = loadRecording(n);
      if (!r) continue;
      m = {
        isStudioClip: Boolean(r.isStudioClip),
        actorName: r.actorName || r.name,
        skinId: r.skinId ?? 0,
        isSlim: Boolean(r.isSlim),
        capeId: r.capeId ?? 0,
        holdFinalPose: Boolean(r.holdFinalPose),
        ticks: r.frames.length
      };
      metaMap[n] = m;
      dirty = true;
    }
    if (!m.isStudioClip) singles.push(n);
  }
  if (dirty) writeMetaMap(REC_META_KEY, metaMap);
  return singles;
}

export function saveScene(scene: MocapScene): void {
  setChunkedJson("mocap:scene", scene.name, scene);
  const names = readIndex(SCENE_INDEX_KEY);
  names.push(scene.name);
  writeIndex(SCENE_INDEX_KEY, names);

  const sMeta = readMetaMap<number>(SCENE_META_KEY);
  sMeta[scene.name] = scene.tracks.length;
  writeMetaMap(SCENE_META_KEY, sMeta);
}

export function loadScene(name: string): MocapScene | undefined {
  return getChunkedJson<MocapScene>("mocap:scene", name);
}

export function getSceneTrackCount(name: string): number {
  const sMeta = readMetaMap<number>(SCENE_META_KEY);
  if (typeof sMeta[name] === "number") return sMeta[name];
  const sc = loadScene(name);
  const len = sc?.tracks.length ?? 0;
  sMeta[name] = len;
  writeMetaMap(SCENE_META_KEY, sMeta);
  return len;
}

export function deleteScene(name: string): boolean {
  const names = readIndex(SCENE_INDEX_KEY);
  if (!names.includes(name)) return false;
  deleteChunked("mocap:scene", name);
  writeIndex(
    SCENE_INDEX_KEY,
    names.filter((n) => n !== name)
  );
  const sMeta = readMetaMap<number>(SCENE_META_KEY);
  delete sMeta[name];
  writeMetaMap(SCENE_META_KEY, sMeta);
  return true;
}

export function renameScene(oldName: string, newName: string): boolean {
  const clean = newName.trim();
  if (!clean || clean === oldName) return false;
  const sc = loadScene(oldName);
  if (!sc) return false;
  deleteScene(oldName);
  sc.name = clean;
  saveScene(sc);
  return true;
}

export function listScenes(): string[] {
  return readIndex(SCENE_INDEX_KEY);
}

export function clearAllSingleRecordings(): number {
  const singles = listSingleRecordings();
  let removed = 0;
  for (const name of singles) {
    if (deleteRecording(name)) removed++;
  }
  return removed;
}

export function clearAllStudios(): { scenes: number; clips: number } {
  const scenes = listScenes();
  let sceneCount = 0;
  for (const s of scenes) {
    if (deleteScene(s)) sceneCount++;
  }
  const allRecs = listRecordings();
  let clipCount = 0;
  for (const r of allRecs) {
    const meta = getRecordingMeta(r);
    if (meta?.isStudioClip || r.startsWith("__st_") || r.startsWith("__npc_")) {
      if (deleteRecording(r)) clipCount++;
    }
  }
  return { scenes: sceneCount, clips: clipCount };
}
