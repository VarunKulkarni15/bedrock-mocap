import {
  CommandPermissionLevel,
  CustomCommandOrigin,
  CustomCommandParamType,
  CustomCommandResult,
  CustomCommandStatus,
  EntityComponentTypes,
  EntityInventoryComponent,
  ItemStack,
  Player,
  system
} from "@minecraft/server";
import {
  getLastRecording,
  isRecording,
  saveLastRecording,
  startRecording,
  stopRecording
} from "./recorder.js";
import {
  getPlaybackStatus,
  pausePlayback,
  playTarget,
  resumePlayback,
  scrubToTick,
  setSpeed,
  stopPlayback
} from "./player.js";
import {
  addTrackToScene,
  createScene,
  listScenes,
  loadScene,
  makeTrack
} from "./scenes.js";
import { deleteRecording, listRecordings } from "./storage.js";
import { toggleDirectorHide } from "./worldSelector.js";

function ok(message: string): CustomCommandResult {
  return { status: CustomCommandStatus.Success, message };
}

function fail(message: string): CustomCommandResult {
  return { status: CustomCommandStatus.Failure, message };
}

function actorPlayer(origin: CustomCommandOrigin): Player | undefined {
  const ent = origin.sourceEntity;
  return ent && ent.typeId === "minecraft:player" ? (ent as Player) : undefined;
}

function giveMocapKit(p: Player): void {
  const inv = p.getComponent(EntityComponentTypes.Inventory) as
    | EntityInventoryComponent
    | undefined;
  const container = inv?.container;
  if (!container) return;
  container.setItem(0, new ItemStack("mocap:record_tool", 1));
  container.setItem(1, new ItemStack("mocap:clone_tool", 1));
  container.setItem(2, new ItemStack("mocap:director_remote", 1));
  container.setItem(3, new ItemStack("mocap:playback_tool", 1));
  container.setItem(4, new ItemStack("mocap:edit_tool", 1));
  container.setItem(5, new ItemStack("mocap:world_selector", 1));
  p.sendMessage(
    "§e[Mocap Note] Put §bBedrock Mocap [RP]§e ABOVE other packs for all 24 SimulatedPlayer skins. Using Actions & Stuff? Merge its .mcpack in §bdocs/index.html§e to keep BOTH animations + custom skins!"
  );
}

export function registerCommands(): void {
  system.beforeEvents.startup.subscribe((ev) => {
    const reg = ev.customCommandRegistry;

    reg.registerCommand(
      {
        name: "mocap:hide",
        description: "Toggle Director Hide (invisibility + hide hotbar tools)",
        permissionLevel: CommandPermissionLevel.GameDirectors
      },
      (origin) => {
        const p = actorPlayer(origin);
        if (!p) return fail("Player required.");
        const hidden = toggleDirectorHide(p);
        return ok(hidden ? "Director Hide ON." : "Director Hide OFF.");
      }
    );

    reg.registerCommand(
      {
        name: "mocap:rec_start",
        description: "Start 20Hz motion capture recording",
        permissionLevel: CommandPermissionLevel.GameDirectors
      },
      (origin) => {
        const p = actorPlayer(origin);
        if (!p) return fail("Run this command as a player.");
        if (isRecording()) return fail("Already recording.");
        startRecording(p);
        return ok("Recording started at 20Hz.");
      }
    );

    reg.registerCommand(
      {
        name: "mocap:rec_stop",
        description: "Stop recording and restore modified blocks",
        permissionLevel: CommandPermissionLevel.GameDirectors
      },
      () => {
        const rec = stopRecording();
        if (!rec) return fail("Not currently recording.");
        return ok(
          `Stopped recording (${rec.frames.length} ticks, ${rec.blockChanges.length} block change(s) restored). Run /mocap:rec_save <name>.`
        );
      }
    );

    reg.registerCommand(
      {
        name: "mocap:rec_save",
        description: "Save the last recording",
        permissionLevel: CommandPermissionLevel.GameDirectors,
        mandatoryParameters: [{ name: "name", type: CustomCommandParamType.String }]
      },
      (_origin, name: string) => {
        if (!getLastRecording()) return fail("No unsaved recording in memory.");
        const saved = saveLastRecording(name);
        return saved ? ok(`Saved recording '${saved.name}'.`) : fail("Failed to save.");
      }
    );

    reg.registerCommand(
      {
        name: "mocap:play",
        description: "Play a recording or .scene",
        permissionLevel: CommandPermissionLevel.GameDirectors,
        mandatoryParameters: [{ name: "target", type: CustomCommandParamType.String }]
      },
      (_origin, target: string) => {
        let res: { ok: boolean; message: string } | undefined;
        system.run(() => {
          res = playTarget(target);
        });
        return res?.ok === false ? fail(res.message) : ok(`Starting '${target}'...`);
      }
    );

    reg.registerCommand(
      {
        name: "mocap:pause",
        description: "Pause playback mid-stride/mid-swing",
        permissionLevel: CommandPermissionLevel.GameDirectors
      },
      () => (pausePlayback() ? ok("Playback paused.") : fail("Nothing playing."))
    );

    reg.registerCommand(
      {
        name: "mocap:resume",
        description: "Resume paused playback",
        permissionLevel: CommandPermissionLevel.GameDirectors
      },
      () => (resumePlayback() ? ok("Playback resumed.") : fail("Nothing playing."))
    );

    reg.registerCommand(
      {
        name: "mocap:stop",
        description: "Stop playback, despawn actors, and restore blocks",
        permissionLevel: CommandPermissionLevel.GameDirectors
      },
      () => {
        system.run(() => stopPlayback());
        return ok("Stopping playback and restoring blocks.");
      }
    );

    reg.registerCommand(
      {
        name: "mocap:speed",
        description: "Set playback speed multiplier (0.1 to 5.0)",
        permissionLevel: CommandPermissionLevel.GameDirectors,
        mandatoryParameters: [{ name: "multiplier", type: CustomCommandParamType.Float }]
      },
      (_origin, mult: number) =>
        setSpeed(mult) ? ok(`Playback speed set to ${mult}x.`) : fail("Nothing playing.")
    );

    reg.registerCommand(
      {
        name: "mocap:scrub",
        description: "Scrub active playback to a specific tick",
        permissionLevel: CommandPermissionLevel.GameDirectors,
        mandatoryParameters: [{ name: "tick", type: CustomCommandParamType.Integer }]
      },
      (_origin, tick: number) => {
        if (!getPlaybackStatus()) return fail("Nothing playing.");
        system.run(() => scrubToTick(tick));
        return ok(`Scrubbed to tick ${tick}.`);
      }
    );

    reg.registerCommand(
      {
        name: "mocap:scene_create",
        description: "Create a new multi-actor scene",
        permissionLevel: CommandPermissionLevel.GameDirectors,
        mandatoryParameters: [{ name: "scene", type: CustomCommandParamType.String }]
      },
      (_origin, sceneName: string) => {
        createScene(sceneName);
        return ok(`Created scene '.${sceneName}'.`);
      }
    );

    reg.registerCommand(
      {
        name: "mocap:scene_add",
        description: "Add a recording track to a scene",
        permissionLevel: CommandPermissionLevel.GameDirectors,
        mandatoryParameters: [
          { name: "scene", type: CustomCommandParamType.String },
          { name: "recording", type: CustomCommandParamType.String }
        ],
        optionalParameters: [
          { name: "delayTicks", type: CustomCommandParamType.Integer },
          { name: "xOffset", type: CustomCommandParamType.Float },
          { name: "yOffset", type: CustomCommandParamType.Float },
          { name: "zOffset", type: CustomCommandParamType.Float },
          { name: "actorName", type: CustomCommandParamType.String },
          { name: "skinId", type: CustomCommandParamType.Integer }
        ]
      },
      (
        _origin,
        sceneName: string,
        recName: string,
        delayTicks = 0,
        xOff = 0,
        yOff = 0,
        zOff = 0,
        actorName = "",
        skinId = 0
      ) => {
        const scene = addTrackToScene(
          sceneName,
          makeTrack(
            recName,
            delayTicks,
            { x: xOff, y: yOff, z: zOff },
            actorName,
            skinId,
            false,
            false,
            0
          )
        );
        return ok(`Added '${recName}' to '.${scene.name}' (${scene.tracks.length} tracks).`);
      }
    );

    reg.registerCommand(
      {
        name: "mocap:kit",
        description: "Put the 4 mocap control items into hotbar slots 1-4",
        permissionLevel: CommandPermissionLevel.GameDirectors
      },
      (origin) => {
        const p = actorPlayer(origin);
        if (!p) return fail("Run this command as a player.");
        system.run(() => {
          giveMocapKit(p);
        });
        return ok("Equipped 5 mocap tools in hotbar slots 1-5.");
      }
    );

    reg.registerCommand(
      {
        name: "mocap:list",
        description: "List saved recordings and scenes",
        permissionLevel: CommandPermissionLevel.GameDirectors
      },
      () => {
        const recs = listRecordings();
        const scenes = listScenes();
        return ok(
          `Recordings (${recs.length}): ${recs.join(", ") || "none"} | Scenes (${scenes.length}): ${scenes.map((s) => "." + s).join(", ") || "none"}`
        );
      }
    );
  });

  system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (!ev.id.startsWith("mocap:")) return;
    const cmd = ev.id.slice("mocap:".length);
    const msg = ev.message.trim();
    const parts = msg ? msg.split(/\s+/) : [];
    const srcPlayer =
      ev.sourceEntity?.typeId === "minecraft:player"
        ? (ev.sourceEntity as Player)
        : undefined;

    if (cmd === "kit" && srcPlayer) {
      giveMocapKit(srcPlayer);
    } else if (cmd === "rec_start" && srcPlayer) {
      if (startRecording(srcPlayer)) srcPlayer.sendMessage("§c[Mocap] Recording started.");
    } else if (cmd === "rec_stop") {
      const rec = stopRecording();
      if (rec && srcPlayer) srcPlayer.sendMessage(`§e[Mocap] Stopped (${rec.frames.length} ticks).`);
    } else if (cmd === "rec_save" && parts[0]) {
      const saved = saveLastRecording(parts[0]);
      if (saved && srcPlayer) srcPlayer.sendMessage(`§a[Mocap] Saved '${saved.name}'.`);
    } else if (cmd === "play" && parts[0]) {
      const res = playTarget(parts[0]);
      srcPlayer?.sendMessage(`§b[Mocap] ${res.message}`);
    } else if (cmd === "pause") {
      pausePlayback();
    } else if (cmd === "resume") {
      resumePlayback();
    } else if (cmd === "stop") {
      stopPlayback();
    } else if (cmd === "speed" && parts[0]) {
      setSpeed(Number(parts[0]) || 1);
    } else if (cmd === "del_rec" && parts[0]) {
      deleteRecording(parts[0]);
    } else if (cmd === "scene_info" && parts[0] && srcPlayer) {
      const sc = loadScene(parts[0]);
      srcPlayer.sendMessage(sc ? JSON.stringify(sc) : "Scene not found.");
    } else if (cmd === "hide" && srcPlayer) {
      toggleDirectorHide(srcPlayer);
    }
  });
}
