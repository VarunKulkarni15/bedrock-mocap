import { Player } from "@minecraft/server";
import { ActionFormData, ModalFormData } from "@minecraft/server-ui";
import {
  getLastRecording,
  isRecording,
  saveLastRecording
} from "./recorder.js";
import {
  applyLiveCloneAppearance,
  getActiveClones,
  getPlaybackMode,
  getPlaybackStatus,
  pausePlayback,
  playTarget,
  resumePlayback,
  scrubToTick,
  setPlaybackMode,
  setSpeed,
  stopPlayback
} from "./player.js";
import {
  addTrackToScene,
  createScene,
  listScenes,
  loadScene,
  makeTrack,
  removeTrackFromScene,
  saveScene
} from "./scenes.js";
import {
  discardStudioDraft,
  finalizeStudioDraft,
  getStudioDraft,
  removeDraftClone,
  saveCurrentStudioClone,
  startFreshStudioClone1,
  startNextStudioClone,
  startSingleTakeRecording,
  stopSoloTake,
  updateDraftClone,
  updateDraftCloneInPlace
} from "./studio.js";
import { listRecordings, listSingleRecordings, loadRecording, saveRecording } from "./storage.js";

export async function openDirectorMenu(player: Player): Promise<void> {
  const status = getPlaybackStatus();
  const recActive = isRecording();
  const unsaved = getLastRecording();
  const draft = getStudioDraft();
  const mode = getPlaybackMode();

  const headerLines = [
    recActive
      ? draft.recordingClone
        ? `§c● §fStudio Recording Clone #${draft.tracks.length + 1}`
        : "§c● §fRecording Solo Take §7(20Hz)"
      : draft.active
        ? `§d◆ §fStudio Draft Open §7(${draft.tracks.length} clone(s) ready)`
        : "§b○ §fRecorder Idle",
    status
      ? `§b▶ §f${status.label} §7(${status.cursor}/${status.maxEndTick}t, ${status.speed}x${status.paused ? ", §ePAUSED§7" : ""})`
      : "§7■ §fPlayback Idle",
    `§7Engine: §e${mode === "simulated" ? "Real Player (SimulatedPlayer)" : "Mannequin (Skins 0-9)"}`
  ];

  const form = new ActionFormData()
    .title("mcp:Mocap Director")
    .body(headerLines.join("\n"));

  const actions: Array<() => Promise<void> | void> = [];

  if (recActive) {
    if (draft.recordingClone) {
      form.button(
        `Stop & Save Clone #${draft.tracks.length + 1}`,
        "textures/items/clone_tool"
      );
      actions.push(() => openSaveStudioCloneModal(player));
    } else {
      form.button("Stop Single Take", "textures/items/record_tool");
      actions.push(() => openStopSingleTakeFlow(player));
    }
  } else if (draft.active) {
    form.button(
      `Record Next Clone #${draft.tracks.length + 1} (Play Clones Live)`,
      "textures/items/record_tool"
    );
    actions.push(() => launchNextStudioClone(player));

    if (draft.tracks.length > 0) {
      form.button(
        `Finish & Save Studio (${draft.tracks.length} Clones)`,
        "textures/items/clone_tool"
      );
      actions.push(() => openFinalizeStudioModal(player));

      form.button("Edit / Remove Draft Clones", "textures/items/director_remote");
      actions.push(() => openDraftCloneManager(player));
    }

    form.button("Discard Studio Draft", "textures/items/record_tool");
    actions.push(() => {
      discardStudioDraft();
      player.sendMessage("§e[Studio] Discarded current Studio Draft.");
    });
  } else {
    form.button("Start Recording (Single or Studio)", "textures/items/record_tool");
    actions.push(() => openRecordModeMenu(player));
  }

  if (unsaved && !draft.active && !recActive) {
    form.button(`Save Last Single Take (${unsaved.frames.length}t)`, "textures/items/clone_tool");
    actions.push(() => openSaveRecordingModal(player));
  }

  if (status) {
    form.button("Quick-Edit Active Clone (Name & Skin)", "textures/items/edit_tool");
    actions.push(() => openQuickEditCloneFlow(player));

    form.button(
      status.paused ? "Resume Playback" : "Freeze / Pause Mid-Pose",
      "textures/items/playback_tool"
    );
    actions.push(() => {
      if (status.paused) {
        resumePlayback();
        player.sendMessage("§a[Mocap] Resumed playback.");
      } else {
        pausePlayback();
        player.sendMessage("§e[Mocap] Frozen mid-pose.");
      }
    });

    form.button("Speed & Timeline Scrub", "textures/items/director_remote");
    actions.push(() => openPlaybackControlsModal(player));

    form.button("Stop & Restore Blocks", "textures/items/record_tool");
    actions.push(() => {
      stopPlayback();
      player.sendMessage("§c[Mocap] Stopped playback and restored blocks.");
    });
  } else if (!recActive) {
    form.button("Play Multi-Clone Studios", "textures/items/clone_tool");
    actions.push(() => openStudioPicker(player));

    form.button("Play Single Recordings", "textures/items/playback_tool");
    actions.push(() => openSinglePicker(player));
  }

  form.button("Manage Saved Studios (Edit Clones)", "textures/items/director_remote");
  actions.push(() => openSavedStudioManager(player));

  form.button("Edit Saved Single Takes (Name & Skin)", "textures/items/edit_tool");
  actions.push(() => openSavedSingleTakeEditor(player));

  form.button(
    mode === "simulated" ? "Switch to Mannequin Mode (Skins)" : "Switch to Real Player Mode",
    "textures/items/director_remote"
  );
  actions.push(() => {
    const next = mode === "simulated" ? "mannequin" : "simulated";
    setPlaybackMode(next);
    player.sendMessage(
      `§b[Mocap] Switched mode to §e${next === "simulated" ? "Real Player (SimulatedPlayer)" : "Mannequin (Custom Skins 0-9)"}§b.`
    );
  });

  form.button("Manual Scene Builder", "textures/items/director_remote");
  actions.push(() => openSceneBuilder(player));

  form.button("Subscribe @NotVictno (YouTube QR)", "textures/ui/mocap/yt_pfp");
  actions.push(() => openYouTubeQRModal(player));

  const res = await form.show(player);
  if (res.canceled || res.selection === undefined) return;
  await actions[res.selection]?.();
}

export function launchNextStudioClone(player: Player): void {
  const res = startNextStudioClone(player, 0);
  if (res.ok) {
    player.sendMessage(
      `§c● [Studio] Clone #${res.cloneNumber} recording started! Previous clone(s) are playing live — click Save Clone Tool when done.`
    );
  } else {
    player.sendMessage("§c[Studio] Could not start next clone recording.");
  }
}

export async function openRecordModeMenu(player: Player): Promise<void> {
  const form = new ActionFormData()
    .title("mcp:Start Recording")
    .body("§fChoose Single Take (one player) or Multi-Clone Studio (isolated multi-clone workspace).");

  form.button("Single Take (One Player)", "textures/items/record_tool");
  form.button("Multi-Clone Studio (Start Clone #1)", "textures/items/clone_tool");

  const res = await form.show(player);
  if (res.canceled || res.selection === undefined) return;

  if (res.selection === 0) {
    if (startSingleTakeRecording(player)) {
      player.sendMessage("§c● [Single] Recording started (20Hz). Click Record Tool or Save Clone Tool when done.");
    }
  } else {
    const id = startFreshStudioClone1(player);
    if (id) {
      player.sendMessage(
        "§c● [Studio] Clone #1 recording started! Act out your moves, then click the Save Clone Tool (disk icon) when done."
      );
    }
  }
}

export async function openStopSingleTakeFlow(player: Player): Promise<void> {
  const ticks = stopSoloTake();
  player.sendMessage(`§e[Single] Stopped recording (${ticks} ticks).`);
  await openSaveRecordingModal(player);
}

export async function openSaveStudioCloneModal(player: Player): Promise<void> {
  const draft = getStudioDraft();
  const nextNum = draft.tracks.length + 1;

  const form = new ModalFormData()
    .title(`mcp:Save Clone #${nextNum}`)
    .textField("§fClone NameTag", `Clone ${nextNum}`, { defaultValue: `Clone ${nextNum}` })
    .slider("§fSkin ID (0=Your Skin, 1=Steve, 2-9=Presets)", 0, 9, {
      valueStep: 1,
      defaultValue: (nextNum - 1) % 10
    })
    .toggle("§bStay Frozen Forever After Finishing?", { defaultValue: true })
    .toggle("§aFinish & Save Whole Studio Now?", { defaultValue: false });

  const res = await form.show(player);
  if (res.canceled || !res.formValues) {
    const out = saveCurrentStudioClone(`Clone ${nextNum}`, (nextNum - 1) % 10, true);
    player.sendMessage(
      `§a[Studio] Clone #${out.cloneNumber} saved! Click Record Tool for Clone #${out.cloneNumber + 1}, or Save Clone Tool to finish Studio.`
    );
    return;
  }

  const tag = String(res.formValues[0] ?? `Clone ${nextNum}`).trim() || `Clone ${nextNum}`;
  const skin = Number(res.formValues[1] ?? 0);
  const forever = Boolean(res.formValues[2]);
  const finishNow = Boolean(res.formValues[3]);

  const out = saveCurrentStudioClone(tag, skin, forever);
  if (finishNow) {
    await openFinalizeStudioModal(player);
    return;
  }

  player.sendMessage(
    `§a[Studio] Saved Clone #${out.cloneNumber} ('${tag}'${forever ? ", Stay Forever ON" : ""})! Click §cRecord Tool§a for Clone #${out.cloneNumber + 1}, or click §eSave Clone Tool§a again to finish the Studio.`
  );
}

export async function openStudioDraftMenu(player: Player): Promise<void> {
  const draft = getStudioDraft();
  if (!draft.active || draft.tracks.length === 0) {
    player.sendMessage("§e[Studio] No clones recorded in draft yet.");
    return;
  }

  const form = new ActionFormData()
    .title("mcp:Studio Draft Ready")
    .body(`§d${draft.tracks.length} clone(s)§f recorded in this Studio.\nRecord more with Record Tool, or finish & save the Studio.`);

  form.button(`Finish & Save Whole Studio (${draft.tracks.length} Clones)`, "textures/items/clone_tool");
  form.button(`Record Clone #${draft.tracks.length + 1} Now`, "textures/items/record_tool");
  form.button("Edit / Remove Draft Clones", "textures/items/director_remote");
  form.button("Discard Studio Draft", "textures/items/record_tool");

  const res = await form.show(player);
  if (res.canceled || res.selection === undefined) return;

  if (res.selection === 0) await openFinalizeStudioModal(player);
  else if (res.selection === 1) launchNextStudioClone(player);
  else if (res.selection === 2) await openDraftCloneManager(player);
  else {
    discardStudioDraft();
    player.sendMessage("§e[Studio] Draft discarded cleanly.");
  }
}

async function openFinalizeStudioModal(player: Player): Promise<void> {
  const draft = getStudioDraft();
  if (draft.tracks.length === 0) return;

  const defaultName = `studio_${Date.now() % 10000}`;
  const form = new ModalFormData()
    .title("mcp:Save Multi-Clone Studio")
    .textField("§fStudio Scene Name", "studio_name", { defaultValue: defaultName });

  const res = await form.show(player);
  if (res.canceled || !res.formValues) return;
  const name = String(res.formValues[0] ?? defaultName).trim() || defaultName;

  const saved = finalizeStudioDraft(name);
  player.sendMessage(
    `§a[Studio] Saved '.${saved.name}' with ${saved.count} clone(s)! Open Play Multi-Clone Studios anytime to watch.`
  );
}

async function openDraftCloneManager(player: Player): Promise<void> {
  const draft = getStudioDraft();
  if (draft.tracks.length === 0) return;

  const form = new ActionFormData()
    .title("mcp:Edit Draft Clones")
    .body("§fPick a clone in this draft to rename, change Skin, toggle Stay Forever, or delete.");
  for (let i = 0; i < draft.tracks.length; i++) {
    const t = draft.tracks[i];
    form.button(
      `#${i + 1} ${t.actorName} (${t.holdFinalPose ? "Forever" : "Normal"}, skin ${t.skinId})`,
      "textures/items/clone_tool"
    );
  }
  const r = await form.show(player);
  if (r.canceled || r.selection === undefined) return;
  const idx = r.selection;
  const tr = draft.tracks[idx];
  if (!tr) return;

  const modal = new ModalFormData()
    .title(`mcp:Draft Clone #${idx + 1}`)
    .textField("§fClone NameTag", "Clone", { defaultValue: tr.actorName })
    .slider("§fSkin ID (0=Your Skin, 1=Steve, 2-9)", 0, 9, { valueStep: 1, defaultValue: tr.skinId })
    .toggle("§bStay Frozen Forever After Finishing?", { defaultValue: Boolean(tr.holdFinalPose) })
    .toggle("§cDelete Clone From Draft", { defaultValue: false });

  const mres = await modal.show(player);
  if (mres.canceled || !mres.formValues) return;

  if (Boolean(mres.formValues[3])) {
    removeDraftClone(idx);
    player.sendMessage(`§e[Studio] Removed Clone #${idx + 1} from draft.`);
  } else {
    updateDraftClone(
      idx,
      String(mres.formValues[0] ?? tr.actorName),
      Number(mres.formValues[1] ?? tr.skinId),
      Boolean(mres.formValues[2])
    );
    player.sendMessage(`§a[Studio] Updated Draft Clone #${idx + 1}.`);
  }
}

async function openSaveRecordingModal(player: Player): Promise<void> {
  const form = new ModalFormData()
    .title("mcp:Save Single Take")
    .textField("§fRecording & Character NameTag", "take_name", {
      defaultValue: `take_${Date.now() % 10000}`
    });

  const res = await form.show(player);
  if (res.canceled || !res.formValues) return;
  const name = String(res.formValues[0] ?? "").trim();
  if (!name) return;

  const saved = saveLastRecording(name, false);
  player.sendMessage(
    saved
      ? `§a[Single] Saved '${saved.name}' (${saved.frames.length} ticks).`
      : "§c[Single] No recording to save."
  );
}

export async function openStudioPicker(player: Player): Promise<void> {
  const scenes = listScenes();
  if (scenes.length === 0) {
    player.sendMessage("§e[Studio] No saved Studios yet. Use Record Tool -> Multi-Clone Studio!");
    return;
  }

  const form = new ActionFormData()
    .title("mcp:Play Multi-Clone Studios")
    .body("§fMulti-Clone Studio scenes saved separately from single takes.");
  for (const s of scenes) {
    const sc = loadScene(s);
    form.button(`.${s} (${sc?.tracks.length ?? 0} clones)`, "textures/items/clone_tool");
  }

  const res = await form.show(player);
  if (res.canceled || res.selection === undefined) return;
  const out = playTarget(`.${scenes[res.selection]}`);
  player.sendMessage(`§b[Studio] ${out.message}`);
}

export async function openSinglePicker(player: Player): Promise<void> {
  const singles = listSingleRecordings();
  if (singles.length === 0) {
    player.sendMessage("§e[Single] No saved Single Takes yet.");
    return;
  }

  const form = new ActionFormData()
    .title("mcp:Play Single Recordings")
    .body("§fSolo recordings (separate from Multi-Clone Studios).");
  for (const r of singles) {
    form.button(r, "textures/items/playback_tool");
  }

  const res = await form.show(player);
  if (res.canceled || res.selection === undefined) return;
  const out = playTarget(singles[res.selection]);
  player.sendMessage(`§b[Single] ${out.message}`);
}

export async function openPlayPicker(player: Player): Promise<void> {
  const singles = listSingleRecordings();
  const scenes = listScenes();

  if (scenes.length === 0 && singles.length === 0) {
    player.sendMessage("§e[Mocap] No saved recordings or Studios yet.");
    return;
  }

  const form = new ActionFormData()
    .title("mcp:Select Playback")
    .body("§fPick a Multi-Clone Studio or a Single Recording.");

  const targets: string[] = [];
  for (const s of scenes) {
    const sc = loadScene(s);
    targets.push(`.${s}`);
    form.button(`[Studio] .${s} (${sc?.tracks.length ?? 0} clones)`, "textures/items/clone_tool");
  }
  for (const r of singles) {
    targets.push(r);
    form.button(`[Single] ${r}`, "textures/items/playback_tool");
  }

  const res = await form.show(player);
  if (res.canceled || res.selection === undefined) return;
  const out = playTarget(targets[res.selection]);
  player.sendMessage(`§b[Mocap] ${out.message}`);
}

async function openPlaybackControlsModal(player: Player): Promise<void> {
  const status = getPlaybackStatus();
  if (!status) return;

  const speeds = [0.25, 0.5, 1.0, 1.5, 2.0];
  const defSpeedIdx = Math.max(0, speeds.indexOf(status.speed));

  const form = new ModalFormData()
    .title("mcp:Timeline Scrub & Speed")
    .slider("§fTimeline Tick (Clones move live)", 0, Math.max(1, status.maxEndTick - 1), {
      valueStep: 1,
      defaultValue: status.cursor
    })
    .dropdown("§fSpeed Multiplier", ["0.25x", "0.5x", "1.0x", "1.5x", "2.0x"], {
      defaultValueIndex: defSpeedIdx
    });

  const res = await form.show(player);
  if (res.canceled || !res.formValues) return;

  const targetTick = Number(res.formValues[0] ?? status.cursor);
  const speedIdx = Number(res.formValues[1] ?? 2);
  setSpeed(speeds[speedIdx] ?? 1.0);
  scrubToTick(targetTick);
  player.sendMessage(`§b[Mocap] Scrubbed to tick ${targetTick}.`);
}

async function openSavedStudioManager(player: Player): Promise<void> {
  const scenes = listScenes();
  if (scenes.length === 0) {
    player.sendMessage("§e[Studio] No saved Studios yet.");
    return;
  }

  const pick = new ActionFormData()
    .title("mcp:Manage Saved Studios")
    .body("§fPick a Studio to edit its Clones (NameTag, Skin, Stay Forever, Delay, or Delete).");
  for (const s of scenes) pick.button(`.${s}`, "textures/items/clone_tool");
  const r = await pick.show(player);
  if (r.canceled || r.selection === undefined) return;
  const sceneName = scenes[r.selection];
  const scene = loadScene(sceneName);
  if (!scene || scene.tracks.length === 0) {
    player.sendMessage(`§e[Studio] '.${sceneName}' has no clones.`);
    return;
  }

  const form = new ActionFormData()
    .title(`mcp:Clones in .${scene.name}`)
    .body("§fClick a clone to edit its NameTag, Skin, Stay Forever, Delay, or delete.");
  for (let i = 0; i < scene.tracks.length; i++) {
    const tr = scene.tracks[i];
    form.button(
      `#${i + 1} ${tr.actorName || tr.recordingName} (${tr.holdFinalPose ? "Forever" : "Normal"}, t+${tr.startDelayTicks})`,
      "textures/items/clone_tool"
    );
  }

  const res = await form.show(player);
  if (res.canceled || res.selection === undefined) return;
  await openEditSavedCloneModal(player, scene.name, res.selection);
}

async function openEditSavedCloneModal(
  player: Player,
  sceneName: string,
  trackIdx: number
): Promise<void> {
  const scene = loadScene(sceneName);
  const tr = scene?.tracks[trackIdx];
  if (!scene || !tr) return;

  const form = new ModalFormData()
    .title(`mcp:Edit Clone #${trackIdx + 1}`)
    .textField("§fClone NameTag", "Clone", { defaultValue: tr.actorName || tr.recordingName })
    .slider("§fSkin ID (0=Your Skin, 1=Steve, 2-9)", 0, 9, { valueStep: 1, defaultValue: tr.skinId })
    .toggle("§bStay Frozen Forever After Finishing?", { defaultValue: Boolean(tr.holdFinalPose) })
    .textField("§fStart Delay (ticks)", "0", { defaultValue: String(tr.startDelayTicks) })
    .textField("§fX Offset", "0", { defaultValue: String(tr.offset.x) })
    .textField("§fY Offset", "0", { defaultValue: String(tr.offset.y) })
    .textField("§fZ Offset", "0", { defaultValue: String(tr.offset.z) })
    .toggle("§cDelete This Clone", { defaultValue: false });

  const res = await form.show(player);
  if (res.canceled || !res.formValues) return;

  if (Boolean(res.formValues[7])) {
    removeTrackFromScene(sceneName, trackIdx);
    player.sendMessage(`§e[Studio] Removed Clone #${trackIdx + 1} from '.${sceneName}'.`);
    return;
  }

  tr.actorName = String(res.formValues[0] ?? "").trim() || tr.recordingName;
  tr.skinId = Math.max(0, Math.min(9, Number(res.formValues[1] ?? 0)));
  tr.holdFinalPose = Boolean(res.formValues[2]);
  tr.startDelayTicks = Math.max(0, Math.floor(Number(res.formValues[3] ?? 0) || 0));
  tr.offset = {
    x: Number(res.formValues[4] ?? 0) || 0,
    y: Number(res.formValues[5] ?? 0) || 0,
    z: Number(res.formValues[6] ?? 0) || 0
  };
  saveScene(scene);
  player.sendMessage(`§a[Studio] Updated Clone #${trackIdx + 1} ('${tr.actorName}') in '.${sceneName}'.`);
}

async function openSceneBuilder(player: Player): Promise<void> {
  const recs = listRecordings();
  if (recs.length === 0) {
    player.sendMessage("§e[Mocap] Record at least one clip first.");
    return;
  }

  const scenes = listScenes();
  const sceneChoice = ["<New Studio>", ...scenes];

  const form = new ModalFormData()
    .title("mcp:Manual Scene Builder")
    .dropdown("§fExisting Studio", sceneChoice, { defaultValueIndex: 0 })
    .textField("§bNew Studio Name", "studio_scene")
    .dropdown("§fClip", recs, { defaultValueIndex: 0 })
    .textField("§fClone NameTag", "Clone")
    .slider("§fSkin ID (0=Your Skin, 1=Steve, 2-9)", 0, 9, { valueStep: 1, defaultValue: 0 })
    .toggle("§bStay Frozen Forever?", { defaultValue: true })
    .textField("§fStart Delay (ticks)", "0", { defaultValue: "0" });

  const res = await form.show(player);
  if (res.canceled || !res.formValues) return;

  const scenePickIdx = Number(res.formValues[0] ?? 0);
  const newSceneName = String(res.formValues[1] ?? "").trim();
  const sceneName = scenePickIdx === 0 ? newSceneName : sceneChoice[scenePickIdx];
  if (!sceneName) return;

  const recName = recs[Number(res.formValues[2] ?? 0)];
  const actorName = String(res.formValues[3] ?? "").trim() || recName;
  const skinId = Number(res.formValues[4] ?? 0);
  const forever = Boolean(res.formValues[5]);
  const delay = Number(res.formValues[6] ?? 0) || 0;

  createScene(sceneName);
  const updated = addTrackToScene(
    sceneName,
    makeTrack(recName, delay, { x: 0, y: 0, z: 0 }, actorName, skinId, forever)
  );
  player.sendMessage(`§a[Studio] Added '${actorName}' to '.${updated.name}'.`);
}

export async function openYouTubeQRModal(player: Player): Promise<void> {
  const form = new ActionFormData()
    .title("mcp:Subscribe @NotVictno")
    .body(
      "§fMinecraft Bedrock prevents in-game popups from opening external browser URLs directly.\n§eScan the QR code below with your phone camera to visit §bhttps://www.youtube.com/@NotVictno§e!"
    )
    .button("Close", "textures/ui/mocap/yt_pfp");

  await form.show(player);
}

export async function openQuickEditCloneFlow(player: Player, forcedIdx?: number): Promise<void> {
  const status = getPlaybackStatus();
  const active = getActiveClones(player.location);

  if (status && active.length > 0) {
    if (forcedIdx !== undefined && active[forcedIdx]) {
      await openQuickEditActiveCloneModal(player, forcedIdx);
      return;
    }
    if (active.length === 1) {
      await openQuickEditActiveCloneModal(player, active[0].index);
      return;
    }

    const sorted = [...active].sort(
      (a, b) => (a.distanceSq ?? Number.MAX_SAFE_INTEGER) - (b.distanceSq ?? Number.MAX_SAFE_INTEGER)
    );
    const picker = new ActionFormData()
      .title("mcp:Pick Clone to Edit")
      .body(`§fSelect a clone in §e${status.label}§f to edit NameTag, Skin, and Stay Forever (saves directly over the existing recording).`);

    for (const c of sorted) {
      picker.button(
        `#${c.index + 1} ${c.actorName} (Skin ${c.skinId}${c.holdFinalPose ? ", Forever" : ""})`,
        "textures/items/edit_tool"
      );
    }

    const r = await picker.show(player);
    if (r.canceled || r.selection === undefined) return;
    const chosen = sorted[r.selection];
    if (chosen) await openQuickEditActiveCloneModal(player, chosen.index);
    return;
  }

  const draft = getStudioDraft();
  if (draft.active && draft.tracks.length > 0) {
    await openDraftCloneManager(player);
    return;
  }

  const form = new ActionFormData()
    .title("mcp:Edit Saved Clips & Studios")
    .body("§fNo clones are currently spawned. Edit saved Multi-Clone Studios or Single Takes in place:");
  form.button("Edit Saved Studios (Name & Skin)", "textures/items/clone_tool");
  form.button("Edit Saved Single Takes (Name & Skin)", "textures/items/edit_tool");

  const res = await form.show(player);
  if (res.canceled || res.selection === undefined) return;
  if (res.selection === 0) await openSavedStudioManager(player);
  else await openSavedSingleTakeEditor(player);
}

async function openQuickEditActiveCloneModal(player: Player, trackIdx: number): Promise<void> {
  const status = getPlaybackStatus();
  const clone = getActiveClones()[trackIdx];
  if (!status || !clone) return;

  const currentMode = getPlaybackMode();
  const modal = new ModalFormData()
    .title(`mcp:Edit ${clone.actorName}`)
    .textField("§fClone NameTag", clone.actorName, { defaultValue: clone.actorName })
    .slider("§fSkin ID (0=Your Skin, 1=Steve, 2-9)", 0, 9, {
      valueStep: 1,
      defaultValue: clone.skinId
    })
    .toggle("§bStay Frozen Forever After Finishing?", { defaultValue: clone.holdFinalPose })
    .toggle("§eMannequin Rig (Show Per-Clone Skins 0-9)", {
      defaultValue: currentMode === "mannequin"
    });

  const res = await modal.show(player);
  if (res.canceled || !res.formValues) return;

  const nextName = String(res.formValues[0] ?? clone.actorName).trim() || clone.recordingName;
  const nextSkin = Math.max(0, Math.min(9, Math.floor(Number(res.formValues[1] ?? clone.skinId))));
  const nextForever = Boolean(res.formValues[2]);
  const wantMannequin = Boolean(res.formValues[3]);

  // 1. Overwrite saved source IN PLACE (never creates a duplicate recording/studio!)
  if (status.label === ".studio_draft") {
    updateDraftCloneInPlace(trackIdx, nextName, nextSkin, nextForever);
  } else if (status.label.startsWith(".")) {
    const scene = loadScene(status.label.slice(1));
    if (scene && scene.tracks[trackIdx]) {
      scene.tracks[trackIdx].actorName = nextName;
      scene.tracks[trackIdx].skinId = nextSkin;
      scene.tracks[trackIdx].holdFinalPose = nextForever;
      saveScene(scene);
    }
  } else {
    const rec = loadRecording(status.label);
    if (rec) {
      rec.actorName = nextName;
      rec.skinId = nextSkin;
      rec.holdFinalPose = nextForever;
      saveRecording(rec);
    }
  }

  // 2. Apply live in the world immediately (even while Paused/Frozen!)
  const out = applyLiveCloneAppearance(
    trackIdx,
    nextName,
    nextSkin,
    nextForever,
    wantMannequin ? "mannequin" : "simulated"
  );

  const skinNote = out.isSimulated
    ? ` (§7Saved Skin ${nextSkin}; SimulatedPlayer uses RP steve.png unless Mannequin Rig is ON§a)`
    : ` §7[Skin ${nextSkin} live!]`;
  player.sendMessage(`§a[Mocap] Updated & saved '${nextName}' in place!${skinNote}`);
}

async function openSavedSingleTakeEditor(player: Player): Promise<void> {
  const singles = listSingleRecordings();
  if (singles.length === 0) {
    player.sendMessage("§e[Single] No saved Single Takes yet.");
    return;
  }

  const pick = new ActionFormData()
    .title("mcp:Edit Single Takes")
    .body("§fPick a Single Take to update its Character NameTag, Skin ID, and Stay Forever (overwrites in place).");
  for (const r of singles) {
    const rec = loadRecording(r);
    const label = rec?.actorName && rec.actorName !== r ? `${r} (${rec.actorName})` : r;
    pick.button(label, "textures/items/edit_tool");
  }
  const r = await pick.show(player);
  if (r.canceled || r.selection === undefined) return;
  const rec = loadRecording(singles[r.selection]);
  if (!rec) return;

  const modal = new ModalFormData()
    .title(`mcp:Edit ${rec.name}`)
    .textField("§fCharacter NameTag", rec.name, { defaultValue: rec.actorName || rec.name })
    .slider("§fSkin ID (0=Your Skin, 1=Steve, 2-9)", 0, 9, {
      valueStep: 1,
      defaultValue: rec.skinId ?? 1
    })
    .toggle("§bStay Frozen Forever After Finishing?", { defaultValue: Boolean(rec.holdFinalPose) });

  const res = await modal.show(player);
  if (res.canceled || !res.formValues) return;

  rec.actorName = String(res.formValues[0] ?? rec.name).trim() || rec.name;
  rec.skinId = Math.max(0, Math.min(9, Math.floor(Number(res.formValues[1] ?? 1))));
  rec.holdFinalPose = Boolean(res.formValues[2]);
  saveRecording(rec);
  player.sendMessage(
    `§a[Single] Saved changes to '${rec.name}' (NameTag: '${rec.actorName}', Skin ${rec.skinId}).`
  );
}
