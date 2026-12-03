import type { MocapScene, MocapTrack, Vec3 } from "./types.js";
import { deleteScene, listScenes, loadScene, saveScene } from "./storage.js";

export function createScene(name: string): MocapScene {
  const existing = loadScene(name);
  if (existing) return existing;
  const scene: MocapScene = { name, tracks: [] };
  saveScene(scene);
  return scene;
}

export function addTrackToScene(
  sceneName: string,
  track: MocapTrack
): MocapScene {
  const scene = loadScene(sceneName) ?? { name: sceneName, tracks: [] };
  scene.tracks.push(track);
  saveScene(scene);
  return scene;
}

export function removeTrackFromScene(
  sceneName: string,
  index: number
): MocapScene | undefined {
  const scene = loadScene(sceneName);
  if (!scene || index < 0 || index >= scene.tracks.length) return undefined;
  scene.tracks.splice(index, 1);
  saveScene(scene);
  return scene;
}

export function makeTrack(
  recordingName: string,
  startDelayTicks = 0,
  offset: Vec3 = { x: 0, y: 0, z: 0 },
  actorName = "",
  skinId = 0,
  holdFinalPose = false,
  isSlim = false,
  capeId = 0
): MocapTrack {
  return {
    recordingName,
    startDelayTicks: Math.max(0, Math.floor(startDelayTicks)),
    offset,
    actorName,
    skinId: Math.max(0, Math.min(23, Math.floor(skinId))),
    isSlim,
    capeId: Math.max(0, Math.min(31, Math.floor(capeId))),
    holdFinalPose
  };
}

export { deleteScene, listScenes, loadScene, saveScene };
