import { ItemStack, Player } from "@minecraft/server";
import { ActionFormData, ModalFormData } from "@minecraft/server-ui";
import type { EquipmentSnapshot, SerializedItem } from "./types.js";
import {
  captureEquipment,
  getLastRecording,
  isRecording,
  saveLastRecording
} from "./recorder.js";
import {
  applyLiveCloneAppearance,
  applyLiveCloneEquipment,
  getActiveCloneEquipment,
  getActiveClonePoseInfo,
  getActiveClones,
  getPlaybackMode,
  getPlaybackStatus,
  pausePlayback,
  playTarget,
  resumePlayback,
  scrubToTick,
  setPlaybackMode,
  setSpeed,
  stopPlayback,
  toggleActiveTrackHidden,
  updateActiveClonePose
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
  clearAllStaticNpcs,
  discardStudioDraft,
  finalizeStudioDraft,
  getStaticNpcs,
  getStudioDraft,
  removeDraftClone,
  removeStaticNpc,
  saveCurrentStudioClone,
  startFreshStudioClone1,
  startNextStudioClone,
  startSingleTakeRecording,
  stopSoloTake,
  summonStaticStudioClone,
  toggleDraftCloneHidden,
  toggleStaticNpcHidden,
  updateDraftCloneInPlace,
  updateStaticNpcInPlace
} from "./studio.js";
import {
  clearAllSingleRecordings,
  clearAllStudios,
  deleteRecording,
  deleteScene,
  getRecordingMeta,
  getSceneTrackCount,
  listRecordings,
  listSingleRecordings,
  loadRecording,
  renameRecording,
  renameScene,
  saveRecording
} from "./storage.js";
import { isDirectorHidden, openWorldSelectorMenu, toggleDirectorHide } from "./worldSelector.js";

export interface SkinEntry {
  id: number;
  name: string;
  tag: string;
  slim: boolean;
}

export const SKIN_CATALOG: SkinEntry[] = [
  { id: 0, name: "NotVictno (Default)", tag: "Slim / Your Skin", slim: true },
  { id: 1, name: "IgnacioBlades", tag: "NameMC Wide", slim: false },
  { id: 2, name: "Steve", tag: "Classic Wide", slim: false },
  { id: 3, name: "Alex", tag: "Classic Slim", slim: true },
  { id: 4, name: "ClownPierce", tag: "Creator Wide", slim: false },
  { id: 5, name: "FlameFrags", tag: "Creator Slim", slim: true },
  { id: 6, name: "Sharpness", tag: "Creator Wide", slim: false },
  { id: 7, name: "MrBeast Gaming", tag: "Creator Wide", slim: false },
  { id: 8, name: "PatarHD", tag: "Creator Wide", slim: false },
  { id: 9, name: "IcyNutella", tag: "Slim", slim: true },
  { id: 10, name: "Technoblade", tag: "Creator Wide", slim: false },
  { id: 11, name: "SammyGreen", tag: "Sweat Slim", slim: true },
  { id: 12, name: "Marlowww", tag: "Girl Slim", slim: true },
  { id: 13, name: "Laby Dark Sweat", tag: "Laby Slim", slim: true },
  { id: 14, name: "Laby Zip Sweat", tag: "Laby Slim", slim: true },
  { id: 15, name: "Laby Girl", tag: "Girl Slim", slim: true },
  { id: 16, name: "Custom 1 (Snow)", tag: "custom_1.png", slim: true },
  { id: 17, name: "Custom 2 (Cross)", tag: "custom_2.png", slim: true },
  { id: 18, name: "Custom 3 (Purpled)", tag: "custom_3.png", slim: true },
  { id: 19, name: "Custom 4 (Astelic)", tag: "custom_4.png", slim: true },
  { id: 20, name: "Custom 5 (Niki)", tag: "custom_5.png", slim: true },
  { id: 21, name: "Custom 6 (Coat Girl)", tag: "custom_6.png", slim: true },
  { id: 22, name: "Custom 7 (Sapnap)", tag: "custom_7.png", slim: true },
  { id: 23, name: "Custom 8 (Dream)", tag: "custom_8.png", slim: true }
];

function skinDefaultSlim(id: number): boolean {
  return SKIN_CATALOG[id]?.slim ?? false;
}

function skinName(id: number): string {
  return SKIN_CATALOG[id]?.name ?? `Skin #${id}`;
}

function skinCardIcon(id: number): string {
  const safe = Math.max(0, Math.min(23, Math.floor(id)));
  return `textures/ui/mocap/skins/card_${safe}`;
}

export interface CapeEntry {
  id: number;
  name: string;
  tag: string;
}

export const CAPE_CATALOG: CapeEntry[] = [
  { id: 0, name: "No Cape (Default)", tag: "None" },
  { id: 1, name: "Blue Steel Shield", tag: "HD Shield" },
  { id: 2, name: "Minecraft Experience", tag: "HD Experience" },
  { id: 3, name: "Migrator", tag: "Official" },
  { id: 4, name: "15th Anniversary", tag: "Official" },
  { id: 5, name: "Cherry Blossom", tag: "Official" },
  { id: 6, name: "Common", tag: "Official" },
  { id: 7, name: "Pan", tag: "Official" },
  { id: 8, name: "Founder's", tag: "Official" },
  { id: 9, name: "Vanilla", tag: "Official" },
  { id: 10, name: "Menace", tag: "Official" },
  { id: 11, name: "Home", tag: "Official" },
  { id: 12, name: "Copper", tag: "Official" },
  { id: 13, name: "Purple Heart", tag: "Official" },
  { id: 14, name: "Follower's", tag: "Official" },
  { id: 15, name: "Mojang Office", tag: "Official" },
  { id: 16, name: "MCC 15th Year", tag: "Official" },
  { id: 17, name: "Aurora", tag: "Official" },
  { id: 18, name: "MineCon 2016", tag: "Classic" },
  { id: 19, name: "MineCon 2015", tag: "Classic" },
  { id: 20, name: "MineCon 2013", tag: "Classic" },
  { id: 21, name: "MineCon 2012", tag: "Classic" },
  { id: 22, name: "MineCon 2011", tag: "Classic" },
  { id: 23, name: "Mojang Studios", tag: "Official" },
  { id: 24, name: "Custom Cape 1", tag: "custom_cape_1.png" },
  { id: 25, name: "Custom Cape 2", tag: "custom_cape_2.png" },
  { id: 26, name: "Custom Cape 3", tag: "custom_cape_3.png" },
  { id: 27, name: "Custom Cape 4", tag: "custom_cape_4.png" },
  { id: 28, name: "Custom Cape 5", tag: "custom_cape_5.png" },
  { id: 29, name: "Custom Cape 6", tag: "custom_cape_6.png" },
  { id: 30, name: "Custom Cape 7", tag: "custom_cape_7.png" },
  { id: 31, name: "Custom Cape 8", tag: "custom_cape_8.png" }
];

function capeName(id: number): string {
  return CAPE_CATALOG[id]?.name ?? `Cape #${id}`;
}

function capeCardIcon(id: number): string {
  const safe = Math.max(0, Math.min(31, Math.floor(id)));
  return `textures/ui/mocap/capes/card_${safe}`;
}

export async function openCapeCardPicker(
  player: Player,
  subtitle: string,
  currentCapeId: number
): Promise<number | undefined> {
  const form = new ActionFormData()
    .title("mcp:Pick Cape Card")
    .body(
      `§f${subtitle}\n§7Only applies to this clone! Slots 24-31 load from §bcustom_cape_1..8.png§7 (see §eHOW_TO_CUSTOM_CAPES.txt§7 or our web Skin & Cape Studio).`
    );

  for (const c of CAPE_CATALOG) {
    const activeMark = c.id === currentCapeId ? " §a[Selected]" : "";
    form.button(`${c.name} §7[${c.tag}]${activeMark}`, capeCardIcon(c.id));
  }

  const res = await form.show(player);
  if (res.canceled || res.selection === undefined) return undefined;
  return CAPE_CATALOG[res.selection]?.id ?? 0;
}

export async function openSkinCardPicker(
  player: Player,
  subtitle: string,
  currentSkinId: number
): Promise<number | undefined> {
  const form = new ActionFormData()
    .title("mcp:Pick Skin Card")
    .body(
      `§f${subtitle}\n§7Slots 16-23 load from §bcustom_1..8.png§7 (see §eHOW_TO_CUSTOM_SKINS.txt§7 or our web Skin & Cape Studio).`
    );

  for (const s of SKIN_CATALOG) {
    const activeMark = s.id === currentSkinId ? " §a[Selected]" : "";
    form.button(`${s.name} §7[${s.tag}]${activeMark}`, skinCardIcon(s.id));
  }

  const res = await form.show(player);
  if (res.canceled || res.selection === undefined) return undefined;
  return SKIN_CATALOG[res.selection]?.id ?? 0;
}

export async function openDirectorMenu(player: Player): Promise<void> {
  const status = getPlaybackStatus();
  const recActive = isRecording();
  const unsaved = getLastRecording();
  const draft = getStudioDraft();
  const mode = getPlaybackMode();

  const headerLines = [
    recActive
      ? draft.recordingClone
        ? `§c* §fStudio Recording Clone #${draft.tracks.length + 1}`
        : "§c* §fRecording Solo Take §7(20Hz)"
      : draft.active
        ? `§d* §fStudio Draft Open §7(${draft.tracks.length} clone(s) ready)`
        : "§b- §fRecorder Idle",
    status
      ? `§b> §f${status.label} §7(${status.cursor}/${status.maxEndTick}t, ${status.speed}x${status.paused ? ", §ePAUSED§7" : ""})`
      : "§7- §fPlayback Idle",
    `§7Default Rig: §e${mode === "simulated" ? "Real Player + Custom Skins" : "Mannequin Only"}`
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

    form.button("Summon Static Player (NPC Prop)", "textures/items/clone_tool");
    actions.push(() => openSummonStaticCloneModal(player));

    if (draft.tracks.length > 0) {
      form.button(
        `Finish & Save Studio (${draft.tracks.length} Clones)`,
        "textures/items/clone_tool"
      );
      actions.push(() => openFinalizeStudioModal(player));

      form.button("Edit / Delete Draft Clones", "textures/items/edit_tool");
      actions.push(() => openDraftCloneManager(player));
    }

    form.button("Discard Studio Draft", "textures/ui/mocap/trash");
    actions.push(() => {
      discardStudioDraft();
      player.sendMessage("§e[Studio] Discarded current Studio Draft.");
    });
  } else {
    form.button("Start Recording (Single or Studio)", "textures/items/record_tool");
    actions.push(() => openRecordModeMenu(player));

    form.button("Summon Static Player (NPC Prop)", "textures/items/clone_tool");
    actions.push(() => openSummonStaticCloneModal(player));

    const npcs = getStaticNpcs();
    if (npcs.length > 0) {
      form.button(`Edit / Remove Static NPCs (${npcs.length})`, "textures/items/edit_tool");
      actions.push(() => openStaticNpcManager(player));
    }
  }

  if (unsaved && !draft.active && !recActive) {
    form.button(`Save Last Single Take (${unsaved.frames.length}t)`, "textures/items/clone_tool");
    actions.push(() => openSaveRecordingModal(player));
  }

  if (status) {
    form.button("Quick-Edit Active Clone (Skin Cards)", "textures/items/edit_tool");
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

  form.button("Manage Studios (Edit / Rename / Delete)", "textures/items/director_remote");
  actions.push(() => openSavedStudioManager(player));

  form.button("Manage Single Takes (Skin / Rename / Delete)", "textures/items/edit_tool");
  actions.push(() => openSavedSingleTakeManager(player));

  form.button(
    mode === "simulated" ? "Force Mannequin Mode (All Clones)" : "Use Real Player Mode (Auto-Skin)",
    "textures/items/director_remote"
  );
  actions.push(() => {
    const next = mode === "simulated" ? "mannequin" : "simulated";
    setPlaybackMode(next);
    player.sendMessage(
      `§b[Mocap] Mode set to §e${next === "simulated" ? "Real Player (Auto-Skin for custom skins)" : "Mannequin Only"}§b.`
    );
  });

  form.button("World Selector (Switch BDS World via Proxy)", "textures/items/world_selector");
  actions.push(() => openWorldSelectorMenu(player));

  form.button(
    isDirectorHidden(player) ? "Director Hide: ON (Show Player & Tools)" : "Director Hide: OFF (Hide for Filming)",
    "textures/items/director_remote"
  );
  actions.push(() => {
    toggleDirectorHide(player);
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
      `§c* [Studio] Clone #${res.cloneNumber} recording started! Previous clone(s) are playing live - click Save Clone Tool when done.`
    );
  } else {
    player.sendMessage("§c[Studio] Could not start next clone recording.");
  }
}

export async function openDraftRecordChoiceMenu(player: Player): Promise<void> {
  const draft = getStudioDraft();
  if (!draft.active || draft.tracks.length === 0) {
    await openRecordModeMenu(player);
    return;
  }

  const form = new ActionFormData()
    .title("mcp:Studio Workspace Open")
    .body(`§d${draft.tracks.length} clone(s) / NPC(s)§f active in workspace.\nPick what you want to do next:`);

  form.button(`Record Next Clone #${draft.tracks.length + 1} (With Clones)`, "textures/items/record_tool");
  form.button("Summon Another Static NPC (Keep Workspace)", "textures/items/edit_tool");
  form.button(`Finish & Save Whole Studio (${draft.tracks.length})`, "textures/items/clone_tool");
  form.button("Clear Workspace & Start Single Take", "textures/items/record_tool");
  form.button("Clear Workspace & Remove All Clones/NPCs", "textures/ui/mocap/trash");

  const res = await form.show(player);
  if (res.canceled || res.selection === undefined) return;

  if (res.selection === 0) {
    launchNextStudioClone(player);
  } else if (res.selection === 1) {
    await openSummonStaticCloneModal(player);
  } else if (res.selection === 2) {
    await openFinalizeStudioModal(player);
  } else if (res.selection === 3) {
    discardStudioDraft();
    if (startSingleTakeRecording(player)) {
      player.sendMessage("§c* [Single] Cleared draft & started Single Take (20Hz)!");
    }
  } else {
    discardStudioDraft();
    player.sendMessage("§e[Studio] Cleared workspace & removed all NPCs/clones.");
  }
}

export async function openRecordModeMenu(player: Player): Promise<void> {
  const npcs = getStaticNpcs();
  const npcNote = npcs.length > 0
    ? `\n§7(${npcs.length} Static NPC(s) will stay on stage while you record.)`
    : "";
  const form = new ActionFormData()
    .title("mcp:Start Recording")
    .body(`§fChoose Single Take (one player) or Multi-Clone Studio (Clone #1).${npcNote}`);

  form.button("Single Take (One Player)", "textures/items/record_tool");
  form.button("Multi-Clone Studio (Start Clone #1)", "textures/items/clone_tool");

  const res = await form.show(player);
  if (res.canceled || res.selection === undefined) return;

  if (res.selection === 0) {
    if (startSingleTakeRecording(player)) {
      player.sendMessage("§c* [Single] Recording started (20Hz). Click Record Tool or Save Clone Tool when done.");
    }
  } else {
    const id = startFreshStudioClone1(player);
    if (id) {
      player.sendMessage(
        "§c* [Studio] Clone #1 recording started! Act out your moves, then click the Save Clone Tool when done."
      );
    }
  }
}

export async function openCloneToolMenu(player: Player): Promise<void> {
  const npcs = getStaticNpcs();
  const form = new ActionFormData()
    .title("mcp:Clones & Static NPCs")
    .body(`§fStart a Multi-Clone Studio recording, or summon & manage unlimited Static NPCs (${npcs.length} active).`);

  form.button("Start Multi-Clone Studio (Record Clone #1)", "textures/items/record_tool");
  form.button("Summon Static NPC (Unlimited Props)", "textures/items/clone_tool");
  form.button(`Edit / Remove Static NPCs (${npcs.length})`, "textures/items/edit_tool");
  form.button("Open Director Remote", "textures/items/director_remote");

  const res = await form.show(player);
  if (res.canceled || res.selection === undefined) return;

  if (res.selection === 0) {
    const id = startFreshStudioClone1(player);
    if (id) {
      player.sendMessage(
        "§c* [Studio] Clone #1 recording started! Act out your moves, then click the Save Clone Tool when done."
      );
    }
  } else if (res.selection === 1) {
    await openSummonStaticCloneModal(player);
  } else if (res.selection === 2) {
    await openStaticNpcManager(player);
  } else {
    await openDirectorMenu(player);
  }
}

export async function openStaticNpcManager(player: Player): Promise<void> {
  const npcs = getStaticNpcs();
  const form = new ActionFormData()
    .title("mcp:Static NPCs")
    .body(`§f${npcs.length} Static NPC(s) spawned. Edit skin, cape, gear, or remove anytime.`);

  if (npcs.length > 0) {
    form.button(`Clear All Static NPCs (${npcs.length})`, "textures/ui/mocap/trash");
  }
  form.button("Summon Another Static NPC", "textures/items/clone_tool");
  for (let i = 0; i < npcs.length; i++) {
    const n = npcs[i];
    const visTag = n.hidden ? "§7[HIDDEN] " : "§a[VISIBLE] ";
    form.button(`${visTag}Edit #${i + 1} ${n.actorName} (${skinName(n.skinId)})`, n.hidden ? "textures/ui/mocap/eye_closed" : skinCardIcon(n.skinId));
  }

  const res = await form.show(player);
  if (res.canceled || res.selection === undefined) return;

  if (npcs.length > 0) {
    if (res.selection === 0) {
      const okClear = await confirmDeleteModal(player, `Clear ALL ${npcs.length} Static NPC(s)?`);
      if (okClear) {
        const removed = clearAllStaticNpcs();
        player.sendMessage(`§c[NPC] Cleared ${removed} Static NPC(s).`);
      }
      return;
    }
    if (res.selection === 1) {
      await openSummonStaticCloneModal(player);
      return;
    }
    const npcIdx = res.selection - 2;
    const draft = getStudioDraft();
    await openQuickEditActiveCloneActions(player, draft.tracks.length + npcIdx);
    return;
  }

  await openSummonStaticCloneModal(player);
}

function normalizeItemSpec(raw: string): { spec?: SerializedItem; invalid?: string } {
  let clean = raw.trim().toLowerCase();
  if (!clean || clean === "air" || clean === "none" || clean === "minecraft:air") return {};
  if (clean.startsWith("minecraft ")) clean = clean.slice("minecraft ".length).trim();
  const hasNs = clean.includes(":");
  let formatted = clean.replace(/[\s-]+/g, "_");
  if (hasNs) {
    const [ns, ...rest] = formatted.split(":");
    formatted = `${ns}:${rest.join("_").replace(/^_+/, "")}`;
  } else {
    formatted = `minecraft:${formatted}`;
  }
  try {
    new ItemStack(formatted, 1);
    return { spec: { typeId: formatted, glint: false } };
  } catch {
    return { invalid: formatted };
  }
}

function shortItemName(it?: SerializedItem): string {
  return it ? it.typeId.replace("minecraft:", "") : "none";
}

export async function openSummonStaticCloneModal(player: Player): Promise<void> {
  const nextNum = getStaticNpcs().length + 1;
  const modal = new ModalFormData()
    .title("mcp:Summon Static NPC")
    .textField("§fClone / NPC NameTag", `NPC ${nextNum}`, { defaultValue: `NPC ${nextNum}` })
    .toggle("§eChoose Skin With Front-View Cards?", { defaultValue: false })
    .toggle("§dChoose Cape With Card Previews?", { defaultValue: false })
    .toggle("§bCopy My Current Armor & Held Items?", { defaultValue: true });

  const mr = await modal.show(player);
  if (mr.canceled || !mr.formValues) return;

  const tag = String(mr.formValues[0] ?? `NPC ${nextNum}`).trim() || `NPC ${nextNum}`;
  const pickSkin = Boolean(mr.formValues[1]);
  const pickCape = Boolean(mr.formValues[2]);
  const copyGear = Boolean(mr.formValues[3]);

  let chosenSkin = 0;
  if (pickSkin) {
    const picked = await openSkinCardPicker(player, `Skin for ${tag}`, 0);
    if (picked !== undefined) chosenSkin = picked;
  }
  let chosenCape = 0;
  if (pickCape) {
    const picked = await openCapeCardPicker(player, `Cape for ${tag}`, 0);
    if (picked !== undefined) chosenCape = picked;
  }

  const out = summonStaticStudioClone(
    player,
    tag,
    chosenSkin,
    skinDefaultSlim(chosenSkin),
    chosenCape,
    copyGear
  );
  player.sendMessage(
    `§a[NPC] Summoned '${tag}' (#${out.cloneNumber}). Right-click with §eEdit Clone§a tool anytime for skin, cape, weapon, or armor!`
  );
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
    .toggle("§bStay Frozen Forever After Finishing?", { defaultValue: true })
    .toggle("§eChoose Skin With Front-View Cards?", { defaultValue: false })
    .toggle("§dChoose Cape With Card Previews?", { defaultValue: false })
    .toggle("§aFinish & Save Whole Studio Now?", { defaultValue: false });

  const res = await form.show(player);
  if (res.canceled || !res.formValues) {
    const out = saveCurrentStudioClone(`Clone ${nextNum}`, 0, true);
    player.sendMessage(
      `§a[Studio] Clone #${out.cloneNumber} saved! Click Record Tool for Clone #${out.cloneNumber + 1}, or Save Clone Tool to finish Studio.`
    );
    return;
  }

  const tag = String(res.formValues[0] ?? `Clone ${nextNum}`).trim() || `Clone ${nextNum}`;
  const forever = Boolean(res.formValues[1]);
  const pickSkinNow = Boolean(res.formValues[2]);
  const pickCapeNow = Boolean(res.formValues[3]);
  const finishNow = Boolean(res.formValues[4]);

  let chosenSkin = 0;
  if (pickSkinNow) {
    const picked = await openSkinCardPicker(player, `Choose Skin for ${tag}`, 0);
    if (picked !== undefined) chosenSkin = picked;
  }

  let chosenCape = 0;
  if (pickCapeNow) {
    const pickedCape = await openCapeCardPicker(player, `Choose Cape for ${tag}`, 0);
    if (pickedCape !== undefined) chosenCape = pickedCape;
  }

  const out = saveCurrentStudioClone(tag, chosenSkin, forever, skinDefaultSlim(chosenSkin), chosenCape);
  if (finishNow) {
    await openFinalizeStudioModal(player);
    return;
  }

  const capeTag = chosenCape > 0 ? `, Cape: ${capeName(chosenCape)}` : "";
  player.sendMessage(
    `§a[Studio] Saved Clone #${out.cloneNumber} ('${tag}', ${skinName(chosenSkin)}${capeTag})! Click §cRecord Tool§a for Clone #${out.cloneNumber + 1}, or click §eSave Clone Tool§a again to finish.`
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
  form.button("Summon Static Player (NPC)", "textures/items/edit_tool");
  form.button("Edit / Delete Draft Clones", "textures/items/edit_tool");
  form.button("Discard Studio Draft", "textures/ui/mocap/trash");

  const res = await form.show(player);
  if (res.canceled || res.selection === undefined) return;

  if (res.selection === 0) await openFinalizeStudioModal(player);
  else if (res.selection === 1) launchNextStudioClone(player);
  else if (res.selection === 2) await openSummonStaticCloneModal(player);
  else if (res.selection === 3) await openDraftCloneManager(player);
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
    .body("§fPick a clone in this draft to swap Skin Cards, rename, toggle Stay Forever, or delete.");
  for (let i = 0; i < draft.tracks.length; i++) {
    const t = draft.tracks[i];
    const visTag = t.hidden ? "§7[HIDDEN] " : "§a[VISIBLE] ";
    form.button(
      `${visTag}#${i + 1} ${t.actorName} (${skinName(t.skinId)}, ${t.holdFinalPose ? "Forever" : "Normal"})`,
      t.hidden ? "textures/ui/mocap/eye_closed" : skinCardIcon(t.skinId)
    );
  }
  const r = await form.show(player);
  if (r.canceled || r.selection === undefined) return;
  const idx = r.selection;
  const tr = draft.tracks[idx];
  if (!tr) return;
  const curCape = tr.capeId ?? 0;

  const menu = new ActionFormData()
    .title(`mcp:Draft Clone #${idx + 1}`)
    .body(`§fClone: §e${tr.actorName}\n§7Skin: §b${skinName(tr.skinId)} §7(${tr.isSlim ? "Slim 3px" : "Wide 4px"})\n§7Cape: §d${capeName(curCape)}\n§7Stay Forever: ${tr.holdFinalPose ? "§aON" : "§cOFF"}`);

  menu.button("Change Skin (Front-View Cards)", skinCardIcon(tr.skinId));
  menu.button("Change Cape (32 Cards)", capeCardIcon(curCape));
  menu.button(`Toggle Slim Skin (${tr.isSlim ? "ON: Slim 3px -> Wide" : "OFF: Wide 4px -> Slim"})`, "textures/items/director_remote");
  menu.button("Rename Clone NameTag", "textures/items/edit_tool");
  menu.button(`Toggle Stay Forever (${tr.holdFinalPose ? "ON -> OFF" : "OFF -> ON"})`, "textures/items/playback_tool");
  menu.button(
    tr.hidden ? "Eye: HIDDEN (Click to Show)" : "Eye: VISIBLE (Click to Hide)",
    tr.hidden ? "textures/ui/mocap/eye_closed" : "textures/ui/mocap/eye_open"
  );
  menu.button("Delete Clone From Draft", "textures/ui/mocap/trash");

  const act = await menu.show(player);
  if (act.canceled || act.selection === undefined) return;

  if (act.selection === 0) {
    const picked = await openSkinCardPicker(player, `Choose Skin for ${tr.actorName}`, tr.skinId);
    if (picked !== undefined) {
      const nextSlim = skinDefaultSlim(picked);
      updateDraftCloneInPlace(idx, tr.actorName, picked, Boolean(tr.holdFinalPose), nextSlim, curCape);
      applyLiveCloneAppearance(idx, tr.actorName, picked, Boolean(tr.holdFinalPose), nextSlim, undefined, curCape);
      player.sendMessage(`§a[Studio] Set Clone #${idx + 1} skin to ${skinName(picked)} (${nextSlim ? "Slim" : "Wide"})!`);
    }
  } else if (act.selection === 1) {
    const pickedCape = await openCapeCardPicker(player, `Choose Cape for ${tr.actorName}`, curCape);
    if (pickedCape !== undefined) {
      updateDraftCloneInPlace(idx, tr.actorName, tr.skinId, Boolean(tr.holdFinalPose), tr.isSlim, pickedCape);
      applyLiveCloneAppearance(idx, tr.actorName, tr.skinId, Boolean(tr.holdFinalPose), tr.isSlim, undefined, pickedCape);
      player.sendMessage(`§a[Studio] Set Clone #${idx + 1} cape to ${capeName(pickedCape)}!`);
    }
  } else if (act.selection === 2) {
    const nextSlim = !tr.isSlim;
    updateDraftCloneInPlace(idx, tr.actorName, tr.skinId, Boolean(tr.holdFinalPose), nextSlim, curCape);
    applyLiveCloneAppearance(idx, tr.actorName, tr.skinId, Boolean(tr.holdFinalPose), nextSlim, undefined, curCape);
    player.sendMessage(`§a[Studio] Clone #${idx + 1} Arms: ${nextSlim ? "Slim (3px)" : "Wide (4px)"}.`);
  } else if (act.selection === 3) {
    const m = new ModalFormData()
      .title(`mcp:Rename Clone #${idx + 1}`)
      .textField("§fClone NameTag", tr.actorName, { defaultValue: tr.actorName });
    const mr = await m.show(player);
    if (!mr.canceled && mr.formValues) {
      const next = String(mr.formValues[0] ?? tr.actorName).trim() || tr.actorName;
      updateDraftCloneInPlace(idx, next, tr.skinId, Boolean(tr.holdFinalPose), tr.isSlim, curCape);
      applyLiveCloneAppearance(idx, next, tr.skinId, Boolean(tr.holdFinalPose), tr.isSlim, undefined, curCape);
      player.sendMessage(`§a[Studio] Renamed Clone #${idx + 1} to '${next}'.`);
    }
  } else if (act.selection === 4) {
    const nextForever = !tr.holdFinalPose;
    updateDraftCloneInPlace(idx, tr.actorName, tr.skinId, nextForever, tr.isSlim, curCape);
    applyLiveCloneAppearance(idx, tr.actorName, tr.skinId, nextForever, tr.isSlim, undefined, curCape);
    player.sendMessage(`§a[Studio] Clone #${idx + 1} Stay Forever: ${nextForever ? "ON" : "OFF"}.`);
  } else if (act.selection === 5) {
    const nowHidden = toggleDraftCloneHidden(idx);
    player.sendMessage(nowHidden ? `§7[Eye] Hid Clone #${idx + 1} ('${tr.actorName}').` : `§a[Eye] Showed Clone #${idx + 1} ('${tr.actorName}').`);
  } else {
    removeDraftClone(idx);
    player.sendMessage(`§e[Studio] Deleted Clone #${idx + 1} from draft.`);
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
    const count = getSceneTrackCount(s);
    form.button(`.${s} (${count} clones)`, "textures/items/clone_tool");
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
    const meta = getRecordingMeta(r);
    const label = meta && meta.actorName !== r ? `${r} (${meta.actorName})` : r;
    form.button(label, skinCardIcon(meta?.skinId ?? 0));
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
    const count = getSceneTrackCount(s);
    targets.push(`.${s}`);
    form.button(`[Studio] .${s} (${count} clones)`, "textures/items/clone_tool");
  }
  for (const r of singles) {
    const meta = getRecordingMeta(r);
    targets.push(r);
    form.button(`[Single] ${meta?.actorName || r}`, skinCardIcon(meta?.skinId ?? 0));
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
    .body("§fPick a Studio to Play, Edit Clones, Rename, Delete, or Clear All.");
  pick.button(`Clear All Studios & Cache (${scenes.length})`, "textures/ui/mocap/trash");
  for (const s of scenes) {
    pick.button(`.${s} (${getSceneTrackCount(s)} clones)`, "textures/items/clone_tool");
  }
  const r = await pick.show(player);
  if (r.canceled || r.selection === undefined) return;
  if (r.selection === 0) {
    const okClear = await confirmDeleteModal(
      player,
      `Clear ALL ${scenes.length} Studio(s) & studio cache? (Pack & Single Takes stay safe)`
    );
    if (okClear) {
      stopPlayback();
      discardStudioDraft();
      const res = clearAllStudios();
      player.sendMessage(`§c[Studio] Cleared ${res.scenes} Studio(s) and ${res.clips} cached studio clip(s).`);
    }
    return;
  }
  const sceneName = scenes[r.selection - 1];
  const scene = loadScene(sceneName);
  if (!scene) {
    player.sendMessage(`§e[Studio] '.${sceneName}' not found.`);
    return;
  }

  const menu = new ActionFormData()
    .title(`mcp:Studio .${scene.name}`)
    .body(`§f${scene.tracks.length} clone(s) in '.${scene.name}'. Choose an action or pick a clone below:`);

  menu.button(`Play Studio .${scene.name}`, "textures/items/playback_tool");
  menu.button(`Rename Studio '.${scene.name}'`, "textures/items/edit_tool");
  menu.button(`Delete Whole Studio '.${scene.name}'`, "textures/ui/mocap/trash");
  for (let i = 0; i < scene.tracks.length; i++) {
    const tr = scene.tracks[i];
    menu.button(
      `Edit #${i + 1} ${tr.actorName || tr.recordingName} (${skinName(tr.skinId)})`,
      skinCardIcon(tr.skinId)
    );
  }

  const res = await menu.show(player);
  if (res.canceled || res.selection === undefined) return;

  if (res.selection === 0) {
    const out = playTarget(`.${scene.name}`);
    player.sendMessage(`§b[Studio] ${out.message}`);
  } else if (res.selection === 1) {
    const m = new ModalFormData()
      .title("mcp:Rename Studio")
      .textField("§fNew Studio Name", scene.name, { defaultValue: scene.name });
    const mr = await m.show(player);
    if (!mr.canceled && mr.formValues) {
      const next = String(mr.formValues[0] ?? "").trim();
      if (next && renameScene(scene.name, next)) {
        player.sendMessage(`§a[Studio] Renamed '.${scene.name}' -> '.${next}'.`);
      }
    }
  } else if (res.selection === 2) {
    const okDel = await confirmDeleteModal(player, `Delete Studio '.${scene.name}'?`);
    if (okDel) {
      deleteScene(scene.name);
      player.sendMessage(`§c[Studio] Deleted Studio '.${scene.name}'.`);
    }
  } else {
    const trackIdx = res.selection - 3;
    await openEditSavedCloneAction(player, scene.name, trackIdx);
  }
}

async function openEditSavedCloneAction(
  player: Player,
  sceneName: string,
  trackIdx: number
): Promise<void> {
  const scene = loadScene(sceneName);
  const tr = scene?.tracks[trackIdx];
  if (!scene || !tr) return;
  const curCape = tr.capeId ?? 0;

  const form = new ActionFormData()
    .title(`mcp:Clone #${trackIdx + 1}`)
    .body(`§fStudio: §b.${scene.name}\n§fNameTag: §e${tr.actorName}\n§fSkin: §b${skinName(tr.skinId)}\n§fCape: §d${capeName(curCape)}\n§fStay Forever: ${tr.holdFinalPose ? "§aON" : "§cOFF"}`);

  form.button("Change Skin (Front-View Cards)", skinCardIcon(tr.skinId));
  form.button("Change Cape (32 Cards)", capeCardIcon(curCape));
  form.button(`Toggle Slim Skin (${tr.isSlim ? "ON: Slim 3px -> Wide" : "OFF: Wide 4px -> Slim"})`, "textures/items/director_remote");
  form.button("Edit NameTag, Delay & Offset", "textures/items/edit_tool");
  form.button(`Toggle Stay Forever (${tr.holdFinalPose ? "ON -> OFF" : "OFF -> ON"})`, "textures/items/playback_tool");
  form.button("Delete Clone From Studio", "textures/ui/mocap/trash");

  const res = await form.show(player);
  if (res.canceled || res.selection === undefined) return;

  if (res.selection === 0) {
    const picked = await openSkinCardPicker(player, `Skin for ${tr.actorName}`, tr.skinId);
    if (picked !== undefined) {
      tr.skinId = picked;
      tr.isSlim = skinDefaultSlim(picked);
      saveScene(scene);
      player.sendMessage(`§a[Studio] Updated #${trackIdx + 1} skin -> ${skinName(picked)} (${tr.isSlim ? "Slim" : "Wide"}).`);
    }
  } else if (res.selection === 1) {
    const pickedCape = await openCapeCardPicker(player, `Cape for ${tr.actorName}`, curCape);
    if (pickedCape !== undefined) {
      tr.capeId = pickedCape;
      saveScene(scene);
      player.sendMessage(`§a[Studio] Updated #${trackIdx + 1} cape -> ${capeName(pickedCape)}.`);
    }
  } else if (res.selection === 2) {
    tr.isSlim = !tr.isSlim;
    saveScene(scene);
    player.sendMessage(`§a[Studio] Clone #${trackIdx + 1} Arms: ${tr.isSlim ? "Slim (3px)" : "Wide (4px)"}.`);
  } else if (res.selection === 3) {
    await openEditSavedCloneModal(player, sceneName, trackIdx);
  } else if (res.selection === 4) {
    tr.holdFinalPose = !tr.holdFinalPose;
    saveScene(scene);
    player.sendMessage(`§a[Studio] Clone #${trackIdx + 1} Stay Forever: ${tr.holdFinalPose ? "ON" : "OFF"}.`);
  } else {
    const okDel = await confirmDeleteModal(player, `Delete Clone #${trackIdx + 1} ('${tr.actorName}')?`);
    if (okDel) {
      removeTrackFromScene(sceneName, trackIdx);
      player.sendMessage(`§c[Studio] Deleted Clone #${trackIdx + 1} from '.${sceneName}'.`);
    }
  }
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
    .toggle("§bStay Frozen Forever After Finishing?", { defaultValue: Boolean(tr.holdFinalPose) })
    .textField("§fStart Delay (ticks)", "0", { defaultValue: String(tr.startDelayTicks) })
    .textField("§fX Offset", "0", { defaultValue: String(tr.offset.x) })
    .textField("§fY Offset", "0", { defaultValue: String(tr.offset.y) })
    .textField("§fZ Offset", "0", { defaultValue: String(tr.offset.z) });

  const res = await form.show(player);
  if (res.canceled || !res.formValues) return;

  tr.actorName = String(res.formValues[0] ?? "").trim() || tr.recordingName;
  tr.holdFinalPose = Boolean(res.formValues[1]);
  tr.startDelayTicks = Math.max(0, Math.floor(Number(res.formValues[2] ?? 0) || 0));
  tr.offset = {
    x: Number(res.formValues[3] ?? 0) || 0,
    y: Number(res.formValues[4] ?? 0) || 0,
    z: Number(res.formValues[5] ?? 0) || 0
  };
  saveScene(scene);
  player.sendMessage(`§a[Studio] Saved changes to Clone #${trackIdx + 1} ('${tr.actorName}') in '.${sceneName}'.`);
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
  const forever = Boolean(res.formValues[4]);
  const delay = Number(res.formValues[5] ?? 0) || 0;

  createScene(sceneName);
  const updated = addTrackToScene(
    sceneName,
    makeTrack(recName, delay, { x: 0, y: 0, z: 0 }, actorName, 0, forever)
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

async function confirmDeleteModal(player: Player, prompt: string): Promise<boolean> {
  const form = new ActionFormData()
    .title("mcp:Confirm Delete")
    .body(`§c${prompt}\n§7This cannot be undone.`);
  form.button("Yes, Delete Permanently", "textures/ui/mocap/trash");
  form.button("Cancel", "textures/items/director_remote");
  const res = await form.show(player);
  return !res.canceled && res.selection === 0;
}

export async function openQuickEditCloneFlow(player: Player, forcedIdx?: number): Promise<void> {
  const status = getPlaybackStatus();
  const active = getActiveClones(player.location);

  if (status && active.length > 0) {
    if (forcedIdx !== undefined && active[forcedIdx]) {
      await openQuickEditActiveCloneActions(player, forcedIdx);
      return;
    }
    if (active.length === 1) {
      await openQuickEditActiveCloneActions(player, active[0].index);
      return;
    }

    const sorted = [...active].sort(
      (a, b) => (a.distanceSq ?? Number.MAX_SAFE_INTEGER) - (b.distanceSq ?? Number.MAX_SAFE_INTEGER)
    );
    const picker = new ActionFormData()
      .title("mcp:Pick Clone to Edit")
      .body(`§fSelect a clone in §e${status.label}§f to change Skin Card, NameTag, or Stay Forever.`);

    for (const c of sorted) {
      picker.button(
        `#${c.index + 1} ${c.actorName} (${skinName(c.skinId)})`,
        skinCardIcon(c.skinId)
      );
    }

    const r = await picker.show(player);
    if (r.canceled || r.selection === undefined) return;
    const chosen = sorted[r.selection];
    if (chosen) await openQuickEditActiveCloneActions(player, chosen.index);
    return;
  }

  const draft = getStudioDraft();
  if (draft.active && draft.tracks.length > 0) {
    await openDraftCloneManager(player);
    return;
  }

  const npcs = getStaticNpcs();
  const form = new ActionFormData()
    .title("mcp:Manage Saved Clips")
    .body("§fNo clones currently playing. Edit Static NPCs, Studios, or Single Takes:");
  form.button(`Static NPCs (${npcs.length} active - Summon / Edit / Clear)`, "textures/items/edit_tool");
  form.button("Manage Studios (Skin / Rename / Clear All)", "textures/items/clone_tool");
  form.button("Manage Single Takes (Skin / Rename / Clear All)", "textures/items/playback_tool");

  const res = await form.show(player);
  if (res.canceled || res.selection === undefined) return;
  if (res.selection === 0) await openStaticNpcManager(player);
  else if (res.selection === 1) await openSavedStudioManager(player);
  else await openSavedSingleTakeManager(player);
}

function persistActiveCloneChange(
  label: string,
  trackIdx: number,
  nextName: string,
  nextSkin: number,
  nextForever: boolean,
  nextSlim: boolean,
  nextCape: number
): void {
  if (label === ".static_npcs") {
    updateStaticNpcInPlace(trackIdx, nextName, nextSkin, nextSlim, nextCape);
  } else if (label === ".studio_draft") {
    const draft = getStudioDraft();
    if (trackIdx < draft.tracks.length) {
      updateDraftCloneInPlace(trackIdx, nextName, nextSkin, nextForever, nextSlim, nextCape);
    } else {
      updateStaticNpcInPlace(trackIdx - draft.tracks.length, nextName, nextSkin, nextSlim, nextCape);
    }
  } else if (label.startsWith(".")) {
    const scene = loadScene(label.slice(1));
    if (scene && scene.tracks[trackIdx]) {
      scene.tracks[trackIdx].actorName = nextName;
      scene.tracks[trackIdx].skinId = nextSkin;
      scene.tracks[trackIdx].isSlim = nextSlim;
      scene.tracks[trackIdx].capeId = nextCape;
      scene.tracks[trackIdx].holdFinalPose = nextForever;
      saveScene(scene);
    }
  } else {
    const rec = loadRecording(label);
    if (rec) {
      rec.actorName = nextName;
      rec.skinId = nextSkin;
      rec.isSlim = nextSlim;
      rec.capeId = nextCape;
      rec.holdFinalPose = nextForever;
      saveRecording(rec);
    }
  }
}

async function openEditCloneEquipmentMenu(
  player: Player,
  statusLabel: string,
  trackIdx: number,
  actorName: string
): Promise<void> {
  const curEq = getActiveCloneEquipment(trackIdx) ?? {};
  const menu = new ActionFormData()
    .title(`mcp:Gear - ${actorName}`)
    .body(
      `§fMainhand: §e${shortItemName(curEq.mainhand)}\n§fOffhand: §e${shortItemName(curEq.offhand)}\n§fArmor: §b${shortItemName(curEq.head)} §7/ §b${shortItemName(curEq.chest)} §7/ §b${shortItemName(curEq.legs)} §7/ §b${shortItemName(curEq.feet)}`
    );

  menu.button("Copy My Hand, Offhand & Armor", "textures/items/clone_tool");
  menu.button("Quick Weapons & Props (Sword / Bow / TNT...)", "textures/items/edit_tool");
  menu.button("Quick Armor Sets (Diamond / Netherite / Iron)", "textures/items/director_remote");
  menu.button("Type Item ID for Hand & Offhand", "textures/items/edit_tool");
  menu.button("Type Armor Item IDs", "textures/items/director_remote");
  menu.button("Clear All Items & Armor", "textures/ui/mocap/trash");

  const res = await menu.show(player);
  if (res.canceled || res.selection === undefined) return;

  if (res.selection === 0) {
    const mine = captureEquipment(player);
    applyLiveCloneEquipment(statusLabel, trackIdx, mine);
    player.sendMessage(`§a[Mocap] Copied your held items & armor onto '${actorName}'!`);
  } else if (res.selection === 1) {
    const presets: Array<[string, Partial<EquipmentSnapshot>]> = [
      ["Diamond Sword (Mainhand)", { mainhand: { typeId: "minecraft:diamond_sword", glint: false } }],
      ["Netherite Sword + Shield", { mainhand: { typeId: "minecraft:netherite_sword", glint: false }, offhand: { typeId: "minecraft:shield", glint: false } }],
      ["Netherite Axe + Totem", { mainhand: { typeId: "minecraft:netherite_axe", glint: false }, offhand: { typeId: "minecraft:totem_of_undying", glint: false } }],
      ["Bow (Mainhand)", { mainhand: { typeId: "minecraft:bow", glint: false } }],
      ["Mace (Mainhand)", { mainhand: { typeId: "minecraft:mace", glint: false } }],
      ["Trident (Mainhand)", { mainhand: { typeId: "minecraft:trident", glint: false } }],
      ["TNT + Flint and Steel", { mainhand: { typeId: "minecraft:tnt", glint: false }, offhand: { typeId: "minecraft:flint_and_steel", glint: false } }],
      ["Diamond Pickaxe (Mainhand)", { mainhand: { typeId: "minecraft:diamond_pickaxe", glint: false } }],
      ["Clear Both Hands Only", { mainhand: undefined, offhand: undefined }]
    ];
    const pForm = new ActionFormData()
      .title(`mcp:Weapons - ${actorName}`)
      .body("§fPick a preset weapon or prop to equip right onto this clone:");
    for (const [label] of presets) pForm.button(label, "textures/items/edit_tool");
    const pr = await pForm.show(player);
    if (pr.canceled || pr.selection === undefined) return;
    const chosen = presets[pr.selection];
    if (!chosen) return;
    applyLiveCloneEquipment(statusLabel, trackIdx, { ...curEq, ...chosen[1] });
    player.sendMessage(`§a[Mocap] Equipped '${chosen[0]}' on '${actorName}'!`);
  } else if (res.selection === 2) {
    const sets: Array<[string, Partial<EquipmentSnapshot>]> = [
      [
        "Full Diamond Armor",
        {
          head: { typeId: "minecraft:diamond_helmet", glint: false },
          chest: { typeId: "minecraft:diamond_chestplate", glint: false },
          legs: { typeId: "minecraft:diamond_leggings", glint: false },
          feet: { typeId: "minecraft:diamond_boots", glint: false }
        }
      ],
      [
        "Full Netherite Armor",
        {
          head: { typeId: "minecraft:netherite_helmet", glint: false },
          chest: { typeId: "minecraft:netherite_chestplate", glint: false },
          legs: { typeId: "minecraft:netherite_leggings", glint: false },
          feet: { typeId: "minecraft:netherite_boots", glint: false }
        }
      ],
      [
        "Full Iron Armor",
        {
          head: { typeId: "minecraft:iron_helmet", glint: false },
          chest: { typeId: "minecraft:iron_chestplate", glint: false },
          legs: { typeId: "minecraft:iron_leggings", glint: false },
          feet: { typeId: "minecraft:iron_boots", glint: false }
        }
      ],
      [
        "Elytra Only (Chestplate Slot)",
        {
          chest: { typeId: "minecraft:elytra", glint: false }
        }
      ],
      [
        "Remove All Armor Only",
        { head: undefined, chest: undefined, legs: undefined, feet: undefined }
      ]
    ];
    const aForm = new ActionFormData()
      .title(`mcp:Armor Sets - ${actorName}`)
      .body("§fPick an armor preset for this clone:");
    for (const [label] of sets) aForm.button(label, "textures/items/director_remote");
    const ar = await aForm.show(player);
    if (ar.canceled || ar.selection === undefined) return;
    const chosen = sets[ar.selection];
    if (!chosen) return;
    applyLiveCloneEquipment(statusLabel, trackIdx, { ...curEq, ...chosen[1] });
    player.sendMessage(`§a[Mocap] Applied '${chosen[0]}' to '${actorName}'!`);
  } else if (res.selection === 3) {
    const modal = new ModalFormData()
      .title(`mcp:Hands - ${actorName}`)
      .textField("§fMainhand Item (e.g. diamond_sword, tnt, air)", "air", {
        defaultValue: shortItemName(curEq.mainhand) === "none" ? "" : shortItemName(curEq.mainhand)
      })
      .textField("§fOffhand Item (e.g. shield, totem_of_undying, air)", "air", {
        defaultValue: shortItemName(curEq.offhand) === "none" ? "" : shortItemName(curEq.offhand)
      });
    const mr = await modal.show(player);
    if (mr.canceled || !mr.formValues) return;
    const mRes = normalizeItemSpec(String(mr.formValues[0] ?? ""));
    const oRes = normalizeItemSpec(String(mr.formValues[1] ?? ""));
    if (mRes.invalid || oRes.invalid) {
      player.sendMessage(
        `§c[Mocap] Unknown item ID: §e${mRes.invalid || oRes.invalid}§c (example: diamond_sword or bow).`
      );
      return;
    }
    applyLiveCloneEquipment(statusLabel, trackIdx, {
      ...curEq,
      mainhand: mRes.spec,
      offhand: oRes.spec
    });
    player.sendMessage(`§a[Mocap] Updated '${actorName}' hand items!`);
  } else if (res.selection === 4) {
    const modal = new ModalFormData()
      .title(`mcp:Armor - ${actorName}`)
      .textField("§fHelmet (e.g. diamond_helmet, air)", "air", {
        defaultValue: shortItemName(curEq.head) === "none" ? "" : shortItemName(curEq.head)
      })
      .textField("§fChestplate (e.g. diamond_chestplate, elytra, air)", "air", {
        defaultValue: shortItemName(curEq.chest) === "none" ? "" : shortItemName(curEq.chest)
      })
      .textField("§fLeggings (e.g. diamond_leggings, air)", "air", {
        defaultValue: shortItemName(curEq.legs) === "none" ? "" : shortItemName(curEq.legs)
      })
      .textField("§fBoots (e.g. diamond_boots, air)", "air", {
        defaultValue: shortItemName(curEq.feet) === "none" ? "" : shortItemName(curEq.feet)
      });
    const mr = await modal.show(player);
    if (mr.canceled || !mr.formValues) return;
    const hRes = normalizeItemSpec(String(mr.formValues[0] ?? ""));
    const cRes = normalizeItemSpec(String(mr.formValues[1] ?? ""));
    const lRes = normalizeItemSpec(String(mr.formValues[2] ?? ""));
    const fRes = normalizeItemSpec(String(mr.formValues[3] ?? ""));
    const bad = hRes.invalid || cRes.invalid || lRes.invalid || fRes.invalid;
    if (bad) {
      player.sendMessage(`§c[Mocap] Unknown armor ID: §e${bad}`);
      return;
    }
    applyLiveCloneEquipment(statusLabel, trackIdx, {
      ...curEq,
      head: hRes.spec,
      chest: cRes.spec,
      legs: lRes.spec,
      feet: fRes.spec
    });
    player.sendMessage(`§a[Mocap] Updated '${actorName}' armor!`);
  } else {
    applyLiveCloneEquipment(statusLabel, trackIdx, {});
    player.sendMessage(`§e[Mocap] Cleared all items & armor on '${actorName}'.`);
  }
}

async function openQuickEditActiveCloneActions(player: Player, trackIdx: number): Promise<void> {
  const status = getPlaybackStatus();
  const clone = getActiveClones()[trackIdx];
  if (!status || !clone) return;

  const curEq = getActiveCloneEquipment(trackIdx) ?? {};
  const curPose = getActiveClonePoseInfo(trackIdx);
  const rigLabel = clone.isSimulated ? "Real Player (SimulatedPlayer)" : "Custom Skin Rig (mocap:actor)";
  const menu = new ActionFormData()
    .title(`mcp:Edit ${clone.actorName}`)
    .body(
      `§fTarget: §e${status.label}\n§fRig: §d${rigLabel}\n§fNameTag: §b${clone.actorName}\n§fSkin: §a${skinName(clone.skinId)} §7(${clone.isSlim ? "Slim 3px" : "Wide 4px"})\n§fCape: §d${capeName(clone.capeId)}\n§fHand: §e${shortItemName(curEq.mainhand)} §7| Off: §e${shortItemName(curEq.offhand)}\n§fSneak: ${curPose?.sneaking ? "§aON" : "§cOFF"} §7| Forever: ${clone.holdFinalPose ? "§aON" : "§cOFF"}`
    );

  menu.button("Change Skin (24 Front-View Cards)", skinCardIcon(clone.skinId));
  menu.button("Change Cape (32 Cards)", capeCardIcon(clone.capeId));
  menu.button("Edit Held Item & Armor", "textures/items/edit_tool");
  menu.button(
    `Toggle Slim Skin (${clone.isSlim ? "ON: Slim 3px -> Wide" : "OFF: Wide 4px -> Slim"})`,
    "textures/items/director_remote"
  );
  menu.button("Move Clone Here & Face Me", "textures/items/clone_tool");
  menu.button(`Toggle Sneak Pose (${curPose?.sneaking ? "ON -> Stand" : "OFF -> Sneak"})`, "textures/items/record_tool");
  menu.button("Rename Clone NameTag", "textures/items/edit_tool");
  menu.button(
    `Toggle Stay Forever (${clone.holdFinalPose ? "ON -> OFF" : "OFF -> ON"})`,
    "textures/items/playback_tool"
  );
  menu.button(
    clone.hidden ? "Eye: HIDDEN (Click to Show)" : "Eye: VISIBLE (Click to Hide)",
    clone.hidden ? "textures/ui/mocap/eye_closed" : "textures/ui/mocap/eye_open"
  );
  if (status.label.startsWith(".")) {
    menu.button("Delete This Clone From Scene", "textures/ui/mocap/trash");
  } else {
    menu.button(`Delete Recording '${status.label}'`, "textures/ui/mocap/trash");
  }

  const pick = await menu.show(player);
  if (pick.canceled || pick.selection === undefined) return;

  if (pick.selection === 0) {
    const chosenSkin = await openSkinCardPicker(player, `Select Skin for ${clone.actorName}`, clone.skinId);
    if (chosenSkin === undefined) return;
    const nextSlim = skinDefaultSlim(chosenSkin);
    persistActiveCloneChange(status.label, trackIdx, clone.actorName, chosenSkin, clone.holdFinalPose, nextSlim, clone.capeId);
    applyLiveCloneAppearance(trackIdx, clone.actorName, chosenSkin, clone.holdFinalPose, nextSlim, undefined, clone.capeId);
    player.sendMessage(
      `§a[Mocap] Applied §b${skinName(chosenSkin)}§a (${nextSlim ? "Slim 3px" : "Wide 4px"}) to '${clone.actorName}'!`
    );
  } else if (pick.selection === 1) {
    const chosenCape = await openCapeCardPicker(player, `Select Cape for ${clone.actorName}`, clone.capeId);
    if (chosenCape === undefined) return;
    persistActiveCloneChange(status.label, trackIdx, clone.actorName, clone.skinId, clone.holdFinalPose, clone.isSlim, chosenCape);
    applyLiveCloneAppearance(trackIdx, clone.actorName, clone.skinId, clone.holdFinalPose, clone.isSlim, undefined, chosenCape);
    player.sendMessage(
      `§a[Mocap] Applied Cape §d${capeName(chosenCape)}§a to '${clone.actorName}'!`
    );
  } else if (pick.selection === 2) {
    await openEditCloneEquipmentMenu(player, status.label, trackIdx, clone.actorName);
  } else if (pick.selection === 3) {
    const nextSlim = !clone.isSlim;
    persistActiveCloneChange(status.label, trackIdx, clone.actorName, clone.skinId, clone.holdFinalPose, nextSlim, clone.capeId);
    applyLiveCloneAppearance(trackIdx, clone.actorName, clone.skinId, clone.holdFinalPose, nextSlim, undefined, clone.capeId);
    player.sendMessage(
      `§a[Mocap] Switched '${clone.actorName}' to §e${nextSlim ? "Slim Arms (3px)" : "Wide Arms (4px)"}§a & saved!`
    );
  } else if (pick.selection === 4) {
    const loc = player.location;
    const rot = player.getRotation();
    updateActiveClonePose(status.label, trackIdx, { pos: loc, rot });
    player.sendMessage(`§a[Mocap] Moved '${clone.actorName}' to your position & rotation!`);
  } else if (pick.selection === 5) {
    const nextSneak = !(curPose?.sneaking ?? false);
    updateActiveClonePose(status.label, trackIdx, { sneaking: nextSneak });
    player.sendMessage(`§a[Mocap] '${clone.actorName}' Sneak Pose: ${nextSneak ? "ON" : "OFF"}.`);
  } else if (pick.selection === 6) {
    const modal = new ModalFormData()
      .title(`mcp:Rename ${clone.actorName}`)
      .textField("§fClone NameTag", clone.actorName, { defaultValue: clone.actorName });
    const mr = await modal.show(player);
    if (mr.canceled || !mr.formValues) return;
    const nextName = String(mr.formValues[0] ?? clone.actorName).trim() || clone.recordingName;
    persistActiveCloneChange(status.label, trackIdx, nextName, clone.skinId, clone.holdFinalPose, clone.isSlim, clone.capeId);
    applyLiveCloneAppearance(trackIdx, nextName, clone.skinId, clone.holdFinalPose, clone.isSlim, undefined, clone.capeId);
    player.sendMessage(`§a[Mocap] Renamed to '${nextName}' & saved in place!`);
  } else if (pick.selection === 7) {
    const nextForever = !clone.holdFinalPose;
    persistActiveCloneChange(status.label, trackIdx, clone.actorName, clone.skinId, nextForever, clone.isSlim, clone.capeId);
    applyLiveCloneAppearance(trackIdx, clone.actorName, clone.skinId, nextForever, clone.isSlim, undefined, clone.capeId);
    player.sendMessage(`§a[Mocap] Stay Forever: ${nextForever ? "ON" : "OFF"} (saved in place).`);
  } else if (pick.selection === 8) {
    let nowHidden: boolean | undefined;
    if (status.label === ".static_npcs") {
      nowHidden = toggleStaticNpcHidden(trackIdx);
    } else if (status.label === ".studio_draft") {
      const draft = getStudioDraft();
      if (trackIdx < draft.tracks.length) {
        nowHidden = toggleDraftCloneHidden(trackIdx);
      } else {
        nowHidden = toggleStaticNpcHidden(trackIdx - draft.tracks.length);
      }
    } else {
      nowHidden = toggleActiveTrackHidden(trackIdx);
    }
    player.sendMessage(
      nowHidden ? `§7[Eye] Hid '${clone.actorName}' across playback.` : `§a[Eye] Showed '${clone.actorName}'.`
    );
  } else if (pick.selection === 9) {
    const okDel = await confirmDeleteModal(
      player,
      status.label.startsWith(".") ? `Remove clone '${clone.actorName}'?` : `Delete recording '${status.label}'?`
    );
    if (!okDel) return;
    stopPlayback();
    if (status.label === ".static_npcs") {
      removeStaticNpc(trackIdx);
    } else if (status.label === ".studio_draft") {
      const draft = getStudioDraft();
      if (trackIdx < draft.tracks.length) {
        removeDraftClone(trackIdx);
      } else {
        removeStaticNpc(trackIdx - draft.tracks.length);
      }
    } else if (status.label.startsWith(".")) {
      removeTrackFromScene(status.label.slice(1), trackIdx);
    } else {
      deleteRecording(status.label);
    }
    player.sendMessage("§c[Mocap] Deleted cleanly.");
  }
}

async function openSavedSingleTakeManager(player: Player): Promise<void> {
  const singles = listSingleRecordings();
  if (singles.length === 0) {
    player.sendMessage("§e[Single] No saved Single Takes yet.");
    return;
  }

  const pick = new ActionFormData()
    .title("mcp:Manage Single Takes")
    .body("§fPick a recording to Play, Change Skin Cards, Toggle Slim, Rename, Delete, or Clear All.");
  pick.button(`Clear All Single Recordings (${singles.length})`, "textures/ui/mocap/trash");
  for (const r of singles) {
    const meta = getRecordingMeta(r);
    const label = meta && meta.actorName !== r ? `${r} (${meta.actorName})` : r;
    pick.button(`${label} [${meta?.ticks ?? 0}t]`, skinCardIcon(meta?.skinId ?? 0));
  }
  const r = await pick.show(player);
  if (r.canceled || r.selection === undefined) return;
  if (r.selection === 0) {
    const okClear = await confirmDeleteModal(
      player,
      `Clear ALL ${singles.length} Single Recording(s)? (Studios & pack stay safe)`
    );
    if (okClear) {
      stopPlayback();
      const count = clearAllSingleRecordings();
      player.sendMessage(`§c[Single] Cleared ${count} Single Recording(s).`);
    }
    return;
  }
  const recName = singles[r.selection - 1];
  const meta = getRecordingMeta(recName);
  const currentSkin = meta?.skinId ?? 0;
  const currentCape = meta?.capeId ?? 0;
  const currentActor = meta?.actorName || recName;
  const currentSlim = Boolean(meta?.isSlim);
  const currentForever = Boolean(meta?.holdFinalPose);

  const act = new ActionFormData()
    .title(`mcp:Take ${recName}`)
    .body(
      `§fFile: §e${recName}\n§fNameTag: §b${currentActor}\n§fSkin: §a${skinName(currentSkin)} §7(${currentSlim ? "Slim 3px" : "Wide 4px"})\n§fCape: §d${capeName(currentCape)}\n§fStay Forever: ${currentForever ? "§aON" : "§cOFF"}`
    );

  act.button(`Play '${recName}'`, "textures/items/playback_tool");
  act.button("Change Skin (Front-View Cards)", skinCardIcon(currentSkin));
  act.button("Change Cape (32 Cards)", capeCardIcon(currentCape));
  act.button(
    `Toggle Slim Skin (${currentSlim ? "ON: Slim 3px -> Wide" : "OFF: Wide 4px -> Slim"})`,
    "textures/items/director_remote"
  );
  act.button("Rename File & NameTag", "textures/items/edit_tool");
  act.button(`Toggle Stay Forever (${currentForever ? "ON -> OFF" : "OFF -> ON"})`, "textures/items/playback_tool");
  act.button(`Delete '${recName}'`, "textures/ui/mocap/trash");

  const chosen = await act.show(player);
  if (chosen.canceled || chosen.selection === undefined) return;

  if (chosen.selection === 0) {
    const out = playTarget(recName);
    player.sendMessage(`§b[Single] ${out.message}`);
  } else if (chosen.selection === 1) {
    const pickedSkin = await openSkinCardPicker(player, `Skin for ${recName}`, currentSkin);
    if (pickedSkin === undefined) return;
    const rec = loadRecording(recName);
    if (!rec) return;
    rec.skinId = pickedSkin;
    rec.isSlim = skinDefaultSlim(pickedSkin);
    saveRecording(rec);
    player.sendMessage(
      `§a[Single] Saved Skin '${skinName(pickedSkin)}' (${rec.isSlim ? "Slim" : "Wide"}) into '${recName}'.`
    );
  } else if (chosen.selection === 2) {
    const pickedCape = await openCapeCardPicker(player, `Cape for ${recName}`, currentCape);
    if (pickedCape === undefined) return;
    const rec = loadRecording(recName);
    if (!rec) return;
    rec.capeId = pickedCape;
    saveRecording(rec);
    player.sendMessage(
      `§a[Single] Saved Cape '${capeName(pickedCape)}' into '${recName}'.`
    );
  } else if (chosen.selection === 3) {
    const rec = loadRecording(recName);
    if (!rec) return;
    rec.isSlim = !rec.isSlim;
    saveRecording(rec);
    player.sendMessage(`§a[Single] '${recName}' Arms: ${rec.isSlim ? "Slim (3px)" : "Wide (4px)"}.`);
  } else if (chosen.selection === 4) {
    const modal = new ModalFormData()
      .title(`mcp:Rename ${recName}`)
      .textField("§fRecording File Name", recName, { defaultValue: recName })
      .textField("§fCharacter NameTag", currentActor, { defaultValue: currentActor });
    const mr = await modal.show(player);
    if (mr.canceled || !mr.formValues) return;
    const nextFile = String(mr.formValues[0] ?? recName).trim() || recName;
    const nextTag = String(mr.formValues[1] ?? nextFile).trim() || nextFile;
    let finalName = recName;
    if (nextFile !== recName && renameRecording(recName, nextFile)) {
      finalName = nextFile;
    }
    const rec = loadRecording(finalName);
    if (rec) {
      rec.actorName = nextTag;
      saveRecording(rec);
    }
    player.sendMessage(`§a[Single] Saved rename -> '${finalName}' (NameTag: '${nextTag}').`);
  } else if (chosen.selection === 5) {
    const rec = loadRecording(recName);
    if (!rec) return;
    rec.holdFinalPose = !rec.holdFinalPose;
    saveRecording(rec);
    player.sendMessage(`§a[Single] '${recName}' Stay Forever: ${rec.holdFinalPose ? "ON" : "OFF"}.`);
  } else {
    const okDel = await confirmDeleteModal(player, `Delete Single Recording '${recName}'?`);
    if (okDel) {
      deleteRecording(recName);
      player.sendMessage(`§c[Single] Deleted '${recName}'.`);
    }
  }
}
