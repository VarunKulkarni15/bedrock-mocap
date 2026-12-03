import { system, world } from "@minecraft/server";
import { getLastRecording, isRecording } from "./recorder.js";
import { findActiveCloneByEntityId, togglePause } from "./player.js";
import { registerCommands } from "./commands.js";
import { getStudioDraft } from "./studio.js";
import {
  launchNextStudioClone,
  openDirectorMenu,
  openDraftRecordChoiceMenu,
  openPlayPicker,
  openQuickEditCloneFlow,
  openRecordModeMenu,
  openSaveStudioCloneModal,
  openStopSingleTakeFlow,
  openStudioDraftMenu
} from "./ui.js";

registerCommands();

const editDebounce = new Map<string, number>();

world.afterEvents.playerInteractWithEntity.subscribe((ev) => {
  const player = ev.player;
  if (player.typeId !== "minecraft:player" || player.hasTag("mocap_sim")) return;
  if (ev.itemStack?.typeId !== "mocap:edit_tool") return;
  editDebounce.set(player.id, system.currentTick);
  const trackIdx = findActiveCloneByEntityId(ev.target.id);
  void openQuickEditCloneFlow(player, trackIdx);
});

world.afterEvents.itemUse.subscribe((ev) => {
  const player = ev.source;
  if (player.typeId !== "minecraft:player" || player.hasTag("mocap_sim")) return;
  const typeId = ev.itemStack.typeId;

  if (typeId === "mocap:director_remote") {
    void openDirectorMenu(player);
    return;
  }

  if (typeId === "mocap:record_tool") {
    const draft = getStudioDraft();
    if (isRecording()) {
      if (draft.recordingClone) {
        void openSaveStudioCloneModal(player);
      } else {
        void openStopSingleTakeFlow(player);
      }
      return;
    }

    if (draft.active && draft.tracks.length > 0) {
      void openDraftRecordChoiceMenu(player);
      return;
    }

    void openRecordModeMenu(player);
    return;
  }

  if (typeId === "mocap:clone_tool") {
    const draft = getStudioDraft();
    if (isRecording()) {
      if (draft.recordingClone) {
        void openSaveStudioCloneModal(player);
      } else {
        void openStopSingleTakeFlow(player);
      }
      return;
    }

    if (draft.active && draft.tracks.length > 0) {
      void openStudioDraftMenu(player);
      return;
    }

    if (getLastRecording()) {
      void openDirectorMenu(player);
      return;
    }

    player.sendMessage(
      "§e[Studio] Opening Record / Summon NPC menu — pick Multi-Clone Studio or Summon Static Player!"
    );
    void openRecordModeMenu(player);
    return;
  }

  if (typeId === "mocap:edit_tool") {
    const prev = editDebounce.get(player.id) ?? -100;
    if (system.currentTick - prev < 4) return;
    editDebounce.set(player.id, system.currentTick);
    void openQuickEditCloneFlow(player);
    return;
  }

  if (typeId === "mocap:playback_tool") {
    const res = togglePause();
    if (res.active) {
      player.onScreenDisplay.setActionBar(
        res.paused ? "§eMocap: Paused (Frozen)" : "§aMocap: Resumed"
      );
    } else {
      void openPlayPicker(player);
    }
  }
});
