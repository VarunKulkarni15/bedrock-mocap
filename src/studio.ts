import { Player } from "@minecraft/server";
import type { EquipmentSnapshot, MocapFrame, MocapRecording, MocapTrack } from "./types.js";
import { captureEquipment, saveLastRecording, startRecording, stopRecording } from "./recorder.js";
import { playDraftTracks, stopPlayback } from "./player.js";
import { makeTrack } from "./scenes.js";
import { deleteRecording, saveRecording, saveScene } from "./storage.js";

export interface StudioDraft {
  active: boolean;
  draftId: string;
  tracks: MocapTrack[];
  recordingClone: boolean;
  activeDelayTick: number;
}

const draft: StudioDraft = {
  active: false,
  draftId: "",
  tracks: [],
  recordingClone: false,
  activeDelayTick: 0
};

export function getStudioDraft(): StudioDraft {
  return {
    active: draft.active,
    draftId: draft.draftId,
    tracks: [...draft.tracks],
    recordingClone: draft.recordingClone,
    activeDelayTick: draft.activeDelayTick
  };
}

export function startSingleTakeRecording(player: Player): boolean {
  draft.recordingClone = false;
  return startRecording(player);
}

export function startFreshStudioClone1(player: Player): string | undefined {
  stopPlayback();
  draft.active = true;
  draft.draftId = `s${Date.now() % 100000}`;
  draft.tracks = [];
  draft.activeDelayTick = 0;
  draft.recordingClone = true;
  if (!startRecording(player)) {
    draft.active = false;
    draft.recordingClone = false;
    return undefined;
  }
  return draft.draftId;
}

export function startNextStudioClone(player: Player, delayTick = 0): { ok: boolean; cloneNumber: number } {
  if (!draft.active) return { ok: false, cloneNumber: 0 };
  const tick = Math.max(0, Math.floor(delayTick));
  draft.activeDelayTick = tick;
  draft.recordingClone = true;

  if (draft.tracks.length > 0) {
    playDraftTracks(draft.tracks, ".studio_draft");
  }
  if (!startRecording(player)) {
    draft.recordingClone = false;
    return { ok: false, cloneNumber: draft.tracks.length + 1 };
  }
  return { ok: true, cloneNumber: draft.tracks.length + 1 };
}

export function saveCurrentStudioClone(
  actorName: string,
  skinId: number,
  holdFinalPose: boolean,
  isSlim = false,
  capeId = 0
): { cloneNumber: number; clipName: string } {
  const rec = stopRecording();
  stopPlayback();

  const cloneNumber = draft.tracks.length + 1;
  const clipName = `__st_${draft.draftId}_c${cloneNumber}`;
  const cleanName = actorName.trim() || `Clone ${cloneNumber}`;

  if (rec) {
    saveLastRecording(clipName, true);
    draft.tracks.push(
      makeTrack(clipName, draft.activeDelayTick, { x: 0, y: 0, z: 0 }, cleanName, skinId, holdFinalPose, isSlim, capeId)
    );
  }

  draft.recordingClone = false;
  draft.activeDelayTick = 0;

  // Keep saved clones visible in-world paused so user sees exact staging
  if (draft.tracks.length > 0) {
    const previewTick = holdFinalPose ? 999999 : 0;
    playDraftTracks(draft.tracks, ".studio_draft", previewTick);
  }

  return { cloneNumber, clipName };
}

export function summonStaticStudioClone(
  player: Player,
  actorName: string,
  skinId: number,
  isSlim: boolean,
  capeId = 0,
  copyPlayerGear = false
): { cloneNumber: number; clipName: string } {
  stopPlayback();
  if (!draft.active) {
    draft.active = true;
    draft.draftId = `s${Date.now() % 100000}`;
    draft.tracks = [];
    draft.activeDelayTick = 0;
  }
  draft.recordingClone = false;

  const cloneNumber = draft.tracks.length + 1;
  const clipName = `__st_${draft.draftId}_c${cloneNumber}`;
  const cleanName = actorName.trim() || `NPC ${cloneNumber}`;
  const loc = player.location;
  const rot = player.getRotation();
  const eq: EquipmentSnapshot = copyPlayerGear ? captureEquipment(player) : {};

  const frame: MocapFrame = {
    pos: { x: Number(loc.x.toFixed(4)), y: Number(loc.y.toFixed(4)), z: Number(loc.z.toFixed(4)) },
    rot: { x: Number(rot.x.toFixed(2)), y: Number(rot.y.toFixed(2)) },
    bodyYaw: Number(rot.y.toFixed(2)),
    headYawOffset: 0,
    yawDelta: 0,
    strafe: 0,
    landImpact: 0,
    idleTick: 0,
    limbSwing: 0,
    limbSwingAmount: 0,
    swingProgress: 0,
    flags: {
      isSneaking: player.isSneaking,
      isSprinting: false,
      isSwimming: false,
      isFlying: player.isFlying,
      isOnFire: false,
      actionState: 0,
      isHurt: false
    },
    equipment: eq
  };

  const rec: MocapRecording = {
    name: clipName,
    dimensionId: player.dimension.id,
    isStudioClip: true,
    actorName: cleanName,
    skinId,
    isSlim,
    capeId,
    holdFinalPose: true,
    frames: [frame],
    blockChanges: []
  };
  saveRecording(rec);

  draft.tracks.push(
    makeTrack(clipName, 0, { x: 0, y: 0, z: 0 }, cleanName, skinId, true, isSlim, capeId)
  );
  playDraftTracks(draft.tracks, ".studio_draft", 0);
  return { cloneNumber, clipName };
}

export function finalizeStudioDraft(studioName: string): { name: string; count: number } {
  stopPlayback();
  const cleanName = studioName.trim() || `studio_${Date.now() % 10000}`;
  const tracks = draft.tracks.map((t) => ({ ...t }));
  saveScene({ name: cleanName, tracks });

  draft.active = false;
  draft.draftId = "";
  draft.tracks = [];
  draft.recordingClone = false;
  draft.activeDelayTick = 0;

  return { name: cleanName, count: tracks.length };
}

export function removeDraftClone(index: number): boolean {
  if (index < 0 || index >= draft.tracks.length) return false;
  const removed = draft.tracks.splice(index, 1)[0];
  if (removed) deleteRecording(removed.recordingName);
  if (draft.tracks.length > 0) {
    playDraftTracks(draft.tracks, ".studio_draft", 0);
  } else {
    stopPlayback();
    draft.active = false;
    draft.draftId = "";
    draft.recordingClone = false;
    draft.activeDelayTick = 0;
  }
  return true;
}

export function updateDraftClone(
  index: number,
  actorName: string,
  skinId: number,
  holdFinalPose: boolean,
  isSlim?: boolean,
  capeId?: number
): boolean {
  const tr = draft.tracks[index];
  if (!tr) return false;
  tr.actorName = actorName.trim() || tr.actorName;
  tr.skinId = Math.max(0, Math.min(23, Math.floor(skinId)));
  tr.holdFinalPose = holdFinalPose;
  if (isSlim !== undefined) tr.isSlim = isSlim;
  if (capeId !== undefined) tr.capeId = Math.max(0, Math.min(31, Math.floor(capeId)));
  if (draft.tracks.length > 0) {
    playDraftTracks(draft.tracks, ".studio_draft", 0);
  }
  return true;
}

export function updateDraftCloneInPlace(
  index: number,
  actorName: string,
  skinId: number,
  holdFinalPose: boolean,
  isSlim?: boolean,
  capeId?: number
): boolean {
  const tr = draft.tracks[index];
  if (!tr) return false;
  tr.actorName = actorName.trim() || tr.actorName;
  tr.skinId = Math.max(0, Math.min(23, Math.floor(skinId)));
  tr.holdFinalPose = holdFinalPose;
  if (isSlim !== undefined) tr.isSlim = isSlim;
  if (capeId !== undefined) tr.capeId = Math.max(0, Math.min(31, Math.floor(capeId)));
  return true;
}

export function discardStudioDraft(): void {
  stopPlayback();
  for (const t of draft.tracks) {
    deleteRecording(t.recordingName);
  }
  draft.active = false;
  draft.draftId = "";
  draft.tracks = [];
  draft.recordingClone = false;
  draft.activeDelayTick = 0;
}

export function stopSoloTake(): number {
  const rec = stopRecording();
  stopPlayback();
  draft.recordingClone = false;
  return rec?.frames.length ?? 0;
}
