import {
  BlockPermutation,
  Dimension,
  EnchantmentTypes,
  Entity,
  EntityColorComponent,
  EntityComponentTypes,
  EntityDamageCause,
  EntityEquippableComponent,
  EntityHealthComponent,
  EntityInventoryComponent,
  EntityProjectileComponent,
  EntityVariantComponent,
  EquipmentSlot,
  GameMode,
  ItemComponentTypes,
  ItemEnchantableComponent,
  ItemStack,
  system,
  world
} from "@minecraft/server";
import {
  LookDuration,
  SimulatedPlayer,
  spawnSimulatedPlayer
} from "@minecraft/server-gametest";
import type {
  BlockChange,
  EquipmentSnapshot,
  MobSnapshot,
  MocapFrame,
  MocapRecording,
  MocapScene,
  MocapTrack,
  SerializedItem,
  Vec2,
  Vec3
} from "./types.js";
import { loadRecording, loadScene, saveRecording, saveScene } from "./storage.js";
import { restoreBlocks, setPlaybackExplosionSuppressor } from "./recorder.js";

interface ActiveTrack {
  track: MocapTrack;
  recording: MocapRecording;
  simPlayer?: SimulatedPlayer;
  entity?: Entity;
  isSimulated: boolean;
  firstApplied: boolean;
  hadFirstMobSync: boolean;
  lastAppliedBlockIdx: number;
  lastAppliedHitIdx: number;
  lastAppliedMobHitIdx: number;
  lastAppliedMobDeathIdx: number;
  lastAppliedCritIdx: number;
  lastAppliedProjIdx: number;
  lastAppliedDropIdx: number;
  lastAppliedUseIdx: number;
  lastAppliedAttackIdx: number;
  lastAppliedExplosionIdx: number;
  appliedBlockChanges: BlockChange[];
  lastEquipHash: string;
  mobEntities: Map<string, Entity>;
  mobEquipHashes: Map<string, string>;
  deadMobIds: Set<string>;
  hiddenRealMobIds: Set<string>;
  tempEntities: Entity[];
  dropCleanupSpots: Vec3[];
  eatSoundTick: number;
  stepSoundTick: number;
  swimSoundTick: number;
  wasHurt: boolean;
  lastArmorHash: string;
  smoothPitch?: number;
  smoothYaw?: number;
  lastSwingPlayTick: number;
  wasMoving?: boolean;
}

interface PlaybackState {
  label: string;
  dimensionId: string;
  tracks: ActiveTrack[];
  cursor: number;
  maxEndTick: number;
  speed: number;
  paused: boolean;
  runId: number;
}

const SLOTS: Array<[keyof EquipmentSnapshot, EquipmentSlot, string]> = [
  ["mainhand", EquipmentSlot.Mainhand, "slot.weapon.mainhand"],
  ["offhand", EquipmentSlot.Offhand, "slot.weapon.offhand"],
  ["head", EquipmentSlot.Head, "slot.armor.head"],
  ["chest", EquipmentSlot.Chest, "slot.armor.chest"],
  ["legs", EquipmentSlot.Legs, "slot.armor.legs"],
  ["feet", EquipmentSlot.Feet, "slot.armor.feet"]
];

const NON_LIVING_MOB_TYPES = new Set([
  "minecraft:armor_stand",
  "minecraft:fishing_hook",
  "minecraft:boat",
  "minecraft:chest_boat",
  "minecraft:minecart",
  "minecraft:chest_minecart",
  "minecraft:hopper_minecart",
  "minecraft:tnt_minecart"
]);

export type PlaybackMode = "simulated" | "mannequin";

let playback: PlaybackState | undefined;
// Default to Real Player (SimulatedPlayer) so clones get TRUE player models with
// native animations (hit/break/place/eat/swim + third-party packs) - not the floaty
// mannequin. Playback smoothness is handled by the velocity-matching controller below.
// Mannequin remains available via the Director toggle (shows custom skins/capes but
// uses simpler animations). NOTE: custom skins on Real Player clones need server-side
// PlayerSkin injection (Endstone) - the old player.entity.json override conflicts with
// native F5 animations on 1.26.65 (see HANDOFF.md section 5).
let playbackMode: PlaybackMode = "mannequin";
let warnedBetaFallback = false;
let playerHooksInitialized = false;

function ensurePlayerPlaybackHooks(): void {
  if (playerHooksInitialized) return;
  playerHooksInitialized = true;

  setPlaybackExplosionSuppressor((dimId) => Boolean(playback && !playback.paused && playback.dimensionId === dimId));

  // Allow players to hit clones safely (visible hurt flash + knockback without killing clones mid-scene)
  world.afterEvents.entityHurt.subscribe((ev) => {
    const hurt = ev.hurtEntity;
    if (!hurt || !hurt.isValid) return;
    if (hurt.typeId === "minecraft:player" && hurt.hasTag("mocap_sim")) {
      system.runTimeout(() => {
        if (!hurt.isValid) return;
        try {
          const hp = hurt.getComponent(EntityComponentTypes.Health) as EntityHealthComponent | undefined;
          hp?.resetToMaxValue();
        } catch {
          // Ignore heal error
        }
      }, 2);
    }
  });
}

export function getPlaybackMode(): PlaybackMode {
  return playbackMode;
}

export function setPlaybackMode(mode: PlaybackMode): void {
  playbackMode = mode;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  const diff = ((b - a + 540) % 360) - 180;
  return a + diff * t;
}

function blockSoundFor(blockId: string, kind: "dig" | "hit" | "step"): string {
  const id = blockId.toLowerCase();
  if (/(log|wood|plank|fence|door|trapdoor|chest|barrel|ladder|sign|slab|stairs|bamboo|bookshelf|crafting_table)/.test(id)) {
    return `${kind}.wood`;
  }
  if (/(grass|leaves|vine|moss|azalea|sapling|fern|flower|crop|wheat|hay)/.test(id)) {
    return `${kind}.grass`;
  }
  if (/(sand|concrete_powder|soul_sand|soul_soil)/.test(id)) {
    return `${kind}.sand`;
  }
  if (/(dirt|gravel|mud|clay|farmland|podzol|mycelium)/.test(id)) {
    return `${kind}.gravel`;
  }
  if (/(wool|carpet|bed|sponge)/.test(id)) {
    return `${kind}.cloth`;
  }
  if (/(snow|ice)/.test(id)) {
    return kind === "hit" ? "hit.snow" : kind === "step" ? "step.snow" : "dig.snow";
  }
  if (/(glass|lantern|sea_lantern|glowstone)/.test(id)) {
    return kind === "hit" ? "hit.stone" : "step.stone";
  }
  return `${kind}.stone`;
}

function playStepSoundUnder(dim: Dimension, pos: Vec3, volume = 0.25): void {
  try {
    const blk = dim.getBlock({ x: Math.floor(pos.x), y: Math.floor(pos.y - 0.2), z: Math.floor(pos.z) });
    if (blk && blk.typeId !== "minecraft:air") {
      dim.playSound(blockSoundFor(blk.typeId, "step"), pos, { volume });
    }
  } catch {
    // Ignore unloaded chunk
  }
}

function sampleFrame(frames: MocapFrame[], localTick: number): MocapFrame {
  const clamped = Math.max(0, Math.min(frames.length - 1, localTick));
  const i0 = Math.floor(clamped);
  const i1 = Math.min(frames.length - 1, i0 + 1);
  const t = clamped - i0;
  const f0 = frames[i0];
  if (i0 === i1 || t < 0.0001) return f0;
  const f1 = frames[i1];

  return {
    pos: {
      x: lerp(f0.pos.x, f1.pos.x, t),
      y: lerp(f0.pos.y, f1.pos.y, t),
      z: lerp(f0.pos.z, f1.pos.z, t)
    },
    rot: {
      x: lerp(f0.rot.x, f1.rot.x, t),
      y: lerpAngle(f0.rot.y, f1.rot.y, t)
    },
    velocity: f0.velocity
      ? {
          x: lerp(f0.velocity.x, f1.velocity?.x ?? f0.velocity.x, t),
          y: lerp(f0.velocity.y, f1.velocity?.y ?? f0.velocity.y, t),
          z: lerp(f0.velocity.z, f1.velocity?.z ?? f0.velocity.z, t)
        }
      : undefined,
    bodyYaw: lerpAngle(f0.bodyYaw ?? f0.rot.y, f1.bodyYaw ?? f1.rot.y, t),
    headYawOffset: lerp(f0.headYawOffset ?? 0, f1.headYawOffset ?? 0, t),
    yawDelta: lerp(f0.yawDelta ?? 0, f1.yawDelta ?? 0, t),
    strafe: lerp(f0.strafe ?? 0, f1.strafe ?? 0, t),
    landImpact: lerp(f0.landImpact ?? 0, f1.landImpact ?? 0, t),
    idleTick: lerp(f0.idleTick ?? i0, f1.idleTick ?? i1, t),
    limbSwing: lerp(f0.limbSwing, f1.limbSwing, t),
    limbSwingAmount: lerp(f0.limbSwingAmount, f1.limbSwingAmount, t),
    swingProgress:
      f1.swingProgress >= f0.swingProgress
        ? lerp(f0.swingProgress, f1.swingProgress, t)
        : f0.swingProgress,
    flags: f0.flags,
    equipment: f0.equipment,
    mobs: f0.mobs
  };
}

function buildItemStack(spec?: SerializedItem, count = 1): ItemStack | undefined {
  if (!spec) return undefined;
  try {
    const stack = new ItemStack(spec.typeId, count);
    if (spec.glint || (spec.ench && spec.ench.length > 0)) {
      const ench = stack.getComponent(ItemComponentTypes.Enchantable) as
        | ItemEnchantableComponent
        | undefined;
      if (ench) {
        let added = false;
        for (const e of spec.ench ?? []) {
          try {
            const et = EnchantmentTypes.get(e.id);
            if (et) {
              ench.addEnchantment({ type: et, level: Math.max(1, e.lvl) });
              added = true;
            }
          } catch {
            // Incompatible enchant fallback
          }
        }
        if (!added && spec.glint) {
          const unbreaking = EnchantmentTypes.get("unbreaking");
          if (unbreaking) {
            try {
              ench.addEnchantment({ type: unbreaking, level: 1 });
            } catch {
              // Ignore non-unbreaking item
            }
          }
        }
      }
    }
    return stack;
  } catch {
    return undefined;
  }
}

function applyEquipmentToEntity(entity: Entity, eqSnap: EquipmentSnapshot): void {
  const eq = entity.getComponent(EntityComponentTypes.Equippable) as
    | EntityEquippableComponent
    | undefined;
  const isPlayerEnt = entity.typeId === "minecraft:player";

  if (isPlayerEnt) {
    const sim = entity as unknown as SimulatedPlayer;
    try {
      const mhStack = buildItemStack(eqSnap.mainhand);
      const inv = entity.getComponent(EntityComponentTypes.Inventory) as
        | EntityInventoryComponent
        | undefined;
      if (inv?.container) {
        inv.container.setItem(0, mhStack);
        const mhId = eqSnap.mainhand?.typeId ?? "";
        if ((mhId.includes("bow") || mhId.includes("crossbow")) && inv.container.getItem(9)?.typeId !== "minecraft:arrow") {
          inv.container.setItem(9, new ItemStack("minecraft:arrow", 64));
        }
      } else if (mhStack) {
        try {
          sim.setItem(mhStack, 0, true);
        } catch { }
      }
      if (eq) {
        try {
          eq.setEquipment(EquipmentSlot.Mainhand, mhStack);
        } catch { }
      }
      // Toggle selectedSlotIndex 1 -> 0 so Bedrock server emits a fresh MobEquipmentPacket to Flarial Replay
      sim.selectedSlotIndex = 1;
      system.run(() => {
        if (!entity.isValid) return;
        try {
          (entity as unknown as SimulatedPlayer).selectedSlotIndex = 0;
        } catch { }
      });
    } catch {
      // Ignore hotbar slot set error
    }
  }

  for (const [key, slot, cmdSlot] of SLOTS) {
    if (isPlayerEnt && key === "mainhand") continue;
    const spec = eqSnap[key];
    let setOk = false;
    if (eq) {
      try {
        setOk = eq.setEquipment(slot, buildItemStack(spec));
      } catch {
        setOk = false;
      }
    }
    if (!setOk) {
      try {
        const itemId = spec ? spec.typeId : "air";
        entity.runCommand(`replaceitem entity @s ${cmdSlot} 0 ${itemId} 1`);
      } catch {
        // Ignore slot error
      }
    }
    // Re-send offhand packet 1 tick later so Flarial Replay catches offhand MobEquipmentPacket after spawn
    if (key === "offhand" && spec) {
      system.run(() => {
        if (!entity.isValid) return;
        try {
          const e2 = entity.getComponent(EntityComponentTypes.Equippable) as
            | EntityEquippableComponent
            | undefined;
          if (!e2?.setEquipment(EquipmentSlot.Offhand, buildItemStack(spec))) {
            entity.runCommand(`replaceitem entity @s slot.weapon.offhand 0 ${spec.typeId} 1`);
          }
        } catch { }
      });
    }
  }
}

function syncEquipment(entity: Entity, track: ActiveTrack, eqSnap: EquipmentSnapshot, dim: Dimension, pos: Vec3): void {
  const hash = JSON.stringify(eqSnap);
  if (hash === track.lastEquipHash) return;
  track.lastEquipHash = hash;
  applyEquipmentToEntity(entity, eqSnap);

  const armorHash = JSON.stringify([eqSnap.head, eqSnap.chest, eqSnap.legs, eqSnap.feet]);
  if (track.lastArmorHash && armorHash !== track.lastArmorHash) {
    try { dim.playSound("armor.equip_generic", pos, { volume: 0.65 }); } catch { }
  }
  track.lastArmorHash = armorHash;
}

function spawnAccurateMob(dim: Dimension, m: MobSnapshot, pos: Vec3): Entity {
  let mobEnt = dim.spawnEntity(m.typeId, pos);
  if (m.variant !== undefined) {
    for (let attempt = 0; attempt < 15; attempt++) {
      try {
        const curVar = (mobEnt.getComponent(EntityComponentTypes.Variant) as EntityVariantComponent | undefined)?.value;
        if (curVar === m.variant) break;
        mobEnt.remove();
        mobEnt = dim.spawnEntity(m.typeId, pos);
      } catch {
        break;
      }
    }
  }
  mobEnt.addTag("mocap_mob");
  if (m.nameTag) mobEnt.nameTag = m.nameTag;

  if (!NON_LIVING_MOB_TYPES.has(m.typeId)) {
    try {
      mobEnt.triggerEvent(m.isBaby ? "minecraft:entity_born" : "minecraft:ageable_grow_up");
    } catch {
      // Not ageable
    }
  }

  if (m.color !== undefined) {
    try {
      const col = mobEnt.getComponent(EntityComponentTypes.Color) as EntityColorComponent | undefined;
      if (col) col.value = m.color;
    } catch {
      // Ignore non-colorable
    }
  }
  if (m.isSheared) {
    try {
      mobEnt.triggerEvent("minecraft:on_sheared");
    } catch {
      // Ignore
    }
  }
  return mobEnt;
}

function syncNearbyMobs(active: ActiveTrack, mobs: MobSnapshot[] | undefined, dim: Dimension): void {
  const list = mobs ?? [];
  const off = active.track.offset;
  const seen = new Set<string>();

  for (const m of list) {
    if (active.deadMobIds.has(m.id)) continue;
    if (active.isSimulated && m.typeId === "minecraft:fishing_hook" && active.simPlayer?.isValid) {
      try {
        const realHooks = dim.getEntities({
          type: "minecraft:fishing_hook",
          location: active.simPlayer.location,
          maxDistance: 24
        });
        if (realHooks.some((h) => !h.hasTag("mocap_mob"))) continue;
      } catch { }
    }

    seen.add(m.id);
    const pos: Vec3 = {
      x: m.pos.x + off.x,
      y: m.pos.y + off.y,
      z: m.pos.z + off.z
    };
    let mobEnt = active.mobEntities.get(m.id);
    if (!mobEnt || !mobEnt.isValid) {
      try {
        mobEnt = spawnAccurateMob(dim, m, pos);
        active.mobEntities.set(m.id, mobEnt);
        active.mobEquipHashes.delete(m.id);
        if (!active.hiddenRealMobIds.has(m.id)) {
          try {
            const realMob = world.getEntity(m.id);
            if (realMob && realMob.isValid && !realMob.hasTag("mocap_mob")) {
              realMob.addEffect("invisibility", 20000000, { amplifier: 1, showParticles: false });
              active.hiddenRealMobIds.add(m.id);
            }
          } catch { }
        }
        if (active.hadFirstMobSync) {
          if (m.typeId === "minecraft:armor_stand") {
            try { dim.playSound("mob.armor_stand.place", pos, { volume: 0.8 }); } catch { }
          } else if (m.typeId === "minecraft:fishing_hook") {
            try { dim.playSound("random.bow", pos, { volume: 0.6 }); } catch { }
          }
        }
      } catch {
        continue;
      }
    }
    if (m.equipment) {
      const h = JSON.stringify(m.equipment);
      if (h !== active.mobEquipHashes.get(m.id)) {
        active.mobEquipHashes.set(m.id, h);
        applyEquipmentToEntity(mobEnt, m.equipment);
      }
    }
    try {
      const mc = mobEnt.location;
      const mdx = pos.x - mc.x;
      const mdy = pos.y - mc.y;
      const mdz = pos.z - mc.z;
      const mDist = Math.hypot(mdx, mdy, mdz);
      if (mDist > 2.0) {
        mobEnt.clearVelocity();
        mobEnt.teleport(pos, { rotation: m.rot });
      } else if (mDist > 0.025) {
        try {
          mobEnt.clearVelocity();
          mobEnt.applyImpulse({
            x: mdx * 0.9,
            y: Math.abs(mdy) > 0.06 ? Math.max(-0.35, Math.min(0.45, mdy * 0.65)) : 0,
            z: mdz * 0.9
          });
          mobEnt.setRotation(m.rot);
        } catch {
          mobEnt.teleport(pos, { rotation: m.rot });
        }
      } else {
        mobEnt.setRotation(m.rot);
      }
    } catch {
      // Ignore unloaded edge
    }
  }

  active.hadFirstMobSync = true;

  for (const [id, ent] of active.mobEntities.entries()) {
    if (!seen.has(id)) {
      if (ent.isValid) {
        try {
          if (ent.typeId === "minecraft:armor_stand") {
            try { dim.playSound("mob.armor_stand.break", ent.location, { volume: 0.8 }); } catch { }
          } else if (ent.typeId === "minecraft:fishing_hook") {
            try { dim.playSound("random.pop", ent.location, { volume: 0.6 }); } catch { }
          }
          ent.remove();
        } catch {
          // Ignore
        }
      }
      active.mobEntities.delete(id);
      active.mobEquipHashes.delete(id);
    }
  }
}

function triggerSimSwingAnimation(sim: SimulatedPlayer, active: ActiveTrack, tickKey: number, doSimAttack = false): void {
  if (tickKey - active.lastSwingPlayTick < 4) return;
  active.lastSwingPlayTick = tickKey;
  if (doSimAttack) {
    try { sim.attack(); } catch { }
  }
  try {
    sim.playAnimation("animation.player.attack.rotations", { blendOutTime: 0.12 });
    sim.playAnimation("animation.player.attack.positions", { blendOutTime: 0.12 });
  } catch {
    try {
      sim.runCommand("playanimation @s animation.player.attack.rotations");
    } catch {
      // Ignore animation fallback error
    }
  }
}

function lookTargetFromRot(pos: Vec3, rot: Vec2, sneaking: boolean): Vec3 {
  const pitchRad = (rot.x * Math.PI) / 180;
  const yawRad = (rot.y * Math.PI) / 180;
  const lx = -Math.sin(yawRad) * Math.cos(pitchRad);
  const ly = -Math.sin(pitchRad);
  const lz = Math.cos(yawRad) * Math.cos(pitchRad);
  const eyeY = pos.y + (sneaking ? 1.27 : 1.62);
  return { x: pos.x + lx * 8.0, y: eyeY + ly * 8.0, z: pos.z + lz * 8.0 };
}

function requestEndstoneCloneSkin(
  actorName: string,
  skinId: number,
  isSlim: boolean,
  capeId: number
): void {
  try {
    const realPlayer = world.getPlayers().find(
      (p) => !p.hasTag("mocap_sim") && p.hasTag("mocap_endstone")
    );
    if (!realPlayer) return;
    realPlayer.sendMessage(
      `[MOCAP_IPC]:${JSON.stringify({
        action: "skin_clone",
        name: actorName,
        skin: Math.max(0, Math.min(23, Math.floor(skinId))),
        slim: Boolean(isSlim),
        cape: Math.max(0, Math.min(31, Math.floor(capeId)))
      })}`
    );
  } catch {
    // Endstone is optional; single-player keeps default skins.
  }
}

function spawnActorForTrack(active: ActiveTrack, worldPos: Vec3, dim: Dimension): boolean {
  const name = active.track.actorName || active.recording.name;
  if (playbackMode === "simulated") {
    try {
      const sim = spawnSimulatedPlayer(
        { dimension: dim, x: worldPos.x, y: worldPos.y, z: worldPos.z },
        name,
        GameMode.Creative
      );
      sim.addTag("mocap_sim");
      sim.nameTag = name;
      try {
        sim.setProperty("mocap:skin_id", Math.max(0, Math.min(23, Math.floor(active.track.skinId))));
        sim.setProperty("mocap:is_slim", Boolean(active.track.isSlim));
        sim.setProperty("mocap:cape_id", Math.max(0, Math.min(31, Math.floor(active.track.capeId ?? 0))));
        sim.selectedSlotIndex = 0;
        sim.setItem(new ItemStack("minecraft:arrow", 64), 9, false);
      } catch {
        // Ignore optional slot/property setup
      }
      active.simPlayer = sim;
      active.entity = sim;
      active.isSimulated = true;
      active.lastEquipHash = "";
      active.firstApplied = false;
      requestEndstoneCloneSkin(sim.name, active.track.skinId, Boolean(active.track.isSlim), active.track.capeId ?? 0);
      return true;
    } catch {
      if (!warnedBetaFallback) {
        warnedBetaFallback = true;
        world.sendMessage(
          "§e[Mocap] Enable 'Beta APIs' in World Settings -> Experiments for real SimulatedPlayer clones. Using Mannequin fallback."
        );
      }
    }
  }
  try {
    const ent = dim.spawnEntity("mocap:actor", worldPos);
    ent.nameTag = name;
    ent.setProperty("mocap:skin_id", active.track.skinId);
    ent.setProperty("mocap:is_slim", Boolean(active.track.isSlim));
    ent.setProperty("mocap:cape_id", Math.max(0, Math.min(31, Math.floor(active.track.capeId ?? 0))));
    active.simPlayer = undefined;
    active.entity = ent;
    active.isSimulated = false;
    active.lastEquipHash = "";
    active.firstApplied = false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Smooth, velocity-matching steering for a SimulatedPlayer clone.
 *
 * Instead of shoving the clone with per-tick position error impulses (which fight the
 * engine's own walk physics and cause the "rubber-band / low-ping" jitter), we converge
 * the clone's *velocity* onto the recorded trajectory:
 *   - Grounded  -> native `move()` paced to the recorded speed (engine handles friction).
 *   - Airborne  -> keep the recorded ballistic arc so parkour gaps are cleared, not snapped.
 *   - Swimming  -> steer toward the recorded line with gentle buoyancy.
 *   - Flying    -> match recorded 3D velocity directly.
 * `active.wasMoving` gives stop/start hysteresis so the clone never micro-stutters.
 */
function steerSimulatedPlayer(
  sim: SimulatedPlayer,
  active: ActiveTrack,
  worldPos: Vec3,
  steerPos: Vec3,
  recordedVel: Vec3 | undefined,
  frame: MocapFrame
): void {
  const cur = sim.location;
  const inWater = Boolean(frame.flags.isSwimming) || sim.isInWater;

  // Recorded per-tick velocity (blocks/tick). Script-API velocity is also blocks/tick,
  // so we can converge onto the recorded motion directly rather than guessing gains.
  const rvx = recordedVel ? recordedVel.x : 0;
  const rvy = recordedVel ? recordedVel.y : 0;
  const rvz = recordedVel ? recordedVel.z : 0;
  const rHoriz = Math.hypot(rvx, rvz);

  const stepX = steerPos.x - cur.x;
  const stepZ = steerPos.z - cur.z;
  const stepHoriz = Math.hypot(stepX, stepZ);
  const errX = worldPos.x - cur.x;
  const errY = worldPos.y - cur.y;
  const errZ = worldPos.z - cur.z;
  const horizErr = Math.hypot(errX, errZ);
  const curVel = sim.getVelocity();
  const recordedOnGround = frame.flags.isOnGround ?? sim.isOnGround;

  // Creative flight: match full 3D recorded velocity.
  if (frame.flags.isFlying) {
    sim.fly();
    sim.applyImpulse({
      x: (rvx - curVel.x) * 0.55,
      y: (rvy - curVel.y) * 0.55,
      z: (rvz - curVel.z) * 0.55
    });
    active.wasMoving = rHoriz > 0.02;
    return;
  }
  sim.stopFlying();

  // Swimming: walk toward the recorded line; buoyancy only nudges the vertical error.
  if (inWater) {
    if (rHoriz > 0.02 && stepHoriz > 0.015) {
      sim.move(stepX / stepHoriz, stepZ / stepHoriz, frame.flags.isSwimming ? 1.0 : 0.8);
    }
    sim.applyImpulse({
      x: (rvx - curVel.x) * 0.4 + errX * 0.05,
      y: (errY > 0.1 ? 0.02 : errY < -0.1 ? -0.02 : 0) - curVel.y * 0.3,
      z: (rvz - curVel.z) * 0.4 + errZ * 0.05
    });
    active.wasMoving = rHoriz > 0.02;
    return;
  }

  // Airborne: preserve the recorded ballistic arc (parkour) by converging horizontal
  // velocity onto the recording; leave gravity alone unless we drift far off the height.
  if (!recordedOnGround) {
    const vyCorr = Math.abs(errY) > 0.3 ? (rvy - curVel.y) * 0.35 : 0;
    sim.applyImpulse({
      x: (rvx - curVel.x) * 0.5,
      y: vyCorr,
      z: (rvz - curVel.z) * 0.5
    });
    active.wasMoving = rHoriz > 0.02;
    return;
  }

  // Grounded.
  const moving = rHoriz > 0.025 || horizErr > 0.25;
  if (moving) {
    // Jump only when the recording genuinely rises ahead (stairs / ledges / jumps).
    if (rvy > 0.11 && rHoriz > 0.02 && recordedOnGround) sim.jump();
    if (stepHoriz > 0.02) {
      // Sprint/sneak scalars are applied by the engine internally, so pass full input for them.
      let pace = 1.0;
      if (!frame.flags.isSprinting && !frame.flags.isSneaking) {
        pace = Math.max(0.45, Math.min(1.0, rHoriz / 0.22));
      }
      sim.move(stepX / stepHoriz, stepZ / stepHoriz, pace);
    }
    // Light horizontal correction only when we have slipped off the recorded line.
    if (horizErr > 0.5) {
      sim.applyImpulse({
        x: (rvx - curVel.x) * 0.2 + errX * 0.1,
        y: 0,
        z: (rvz - curVel.z) * 0.2 + errZ * 0.1
      });
    }
    active.wasMoving = true;
  } else {
    // Issue stopMoving only once so we never stop/start across adjacent ticks.
    if (active.wasMoving) {
      sim.stopMoving();
      active.wasMoving = false;
    }
    if (horizErr > 0.5) {
      sim.applyImpulse({ x: errX * 0.15 - curVel.x * 0.3, y: 0, z: errZ * 0.15 - curVel.z * 0.3 });
    }
  }
}

function applyActorFrame(
  active: ActiveTrack,
  frame: MocapFrame,
  dim: Dimension,
  paused: boolean,
  forceSnap = false,
  steerPos?: Vec3,
  recordedVel?: Vec3
): void {
  const off = active.track.offset;
  const worldPos: Vec3 = {
    x: frame.pos.x + off.x,
    y: frame.pos.y + off.y,
    z: frame.pos.z + off.z
  };
  const targetVelPos: Vec3 = steerPos
    ? { x: steerPos.x + off.x, y: steerPos.y + off.y, z: steerPos.z + off.z }
    : worldPos;
  const rot: Vec2 = { x: frame.rot.x, y: frame.rot.y };

  if (!active.entity || !active.entity.isValid) {
    if (!spawnActorForTrack(active, worldPos, dim)) return;
  }

  const ent = active.entity!;
  const cur = ent.location;
  const dx = targetVelPos.x - cur.x;
  const dy = targetVelPos.y - cur.y;
  const dz = targetVelPos.z - cur.z;
  const dist = Math.hypot(worldPos.x - cur.x, worldPos.y - cur.y, worldPos.z - cur.z);

  if (active.isSimulated && active.simPlayer?.isValid) {
    const sim = active.simPlayer;
    sim.isSneaking = frame.flags.isSneaking;
    sim.isSprinting = frame.flags.isSprinting;
    try {
      if (frame.flags.isSwimming) sim.swim();
      else sim.stopSwimming();
    } catch {
      // Ignore swim toggle error
    }

    let targetRot = rot;
    if (!paused && !forceSnap && active.firstApplied) {
      if (active.smoothPitch === undefined || active.smoothYaw === undefined) {
        active.smoothPitch = rot.x;
        active.smoothYaw = rot.y;
      } else {
        active.smoothPitch = lerp(active.smoothPitch, rot.x, 0.72);
        active.smoothYaw = lerpAngle(active.smoothYaw, rot.y, 0.72);
      }
      targetRot = { x: active.smoothPitch, y: active.smoothYaw };
    } else {
      active.smoothPitch = rot.x;
      active.smoothYaw = rot.y;
    }

    const lookPt = lookTargetFromRot(sim.location, targetRot, frame.flags.isSneaking);
    const inWater = Boolean(frame.flags.isSwimming) || sim.isInWater;

    if (paused || forceSnap || !active.firstApplied || dist > 6.0) {
      try {
        if (paused && !frame.flags.isFlying && !sim.isOnGround && !inWater) sim.fly();
        else if (!paused && !frame.flags.isFlying) sim.stopFlying();
        sim.stopMoving();
        sim.clearVelocity();
      } catch { }
      sim.teleport(worldPos, { rotation: rot });
      try {
        sim.setRotation(rot);
        sim.lookAtLocation(lookPt, LookDuration.Instant);
      } catch { }
      active.firstApplied = true;
    } else {
      try {
        steerSimulatedPlayer(sim, active, worldPos, targetVelPos, recordedVel, frame);
      } catch {
        sim.teleport(worldPos, { rotation: rot });
      }

      try {
        sim.setRotation(targetRot);
      } catch {
        // Ignore look error
      }

      if (frame.swingProgress > 0.01 && Math.floor(frame.idleTick ?? 0) >= 0) {
        triggerSimSwingAnimation(sim, active, Math.floor(playback?.cursor ?? 0));
      }
    }

    const isHurt = Boolean(frame.flags.isHurt);
    if (isHurt && !active.wasHurt) {
      const blocking = frame.flags.actionState === 3 || frame.flags.actionState === 4;
      if (blocking) {
        try { dim.playSound("item.shield.block", worldPos, { volume: 0.75 }); } catch { }
      }
      try {
        sim.applyDamage(0.01, { cause: EntityDamageCause.override });
      } catch {
        // Ignore hurt flash error
      }
    }
    active.wasHurt = isHurt;

    if (!paused) {
      if (frame.limbSwingAmount > 0.25 && (frame.flags.isOnGround ?? sim.isOnGround) && !frame.flags.isSwimming) {
        active.stepSoundTick++;
        const stepInterval = frame.flags.isSprinting ? 5 : 7;
        if (active.stepSoundTick >= stepInterval) {
          active.stepSoundTick = 0;
          playStepSoundUnder(dim, worldPos, frame.flags.isSneaking ? 0.12 : 0.28);
        }
      } else {
        active.stepSoundTick = 0;
      }
      if (frame.landImpact === 1.0) {
        playStepSoundUnder(dim, worldPos, 0.45);
      }
      if (frame.flags.isSwimming) {
        active.swimSoundTick++;
        if (active.swimSoundTick % 8 === 1) {
          try { dim.playSound("random.swim", worldPos, { volume: 0.35 }); } catch { }
        }
      } else {
        active.swimSoundTick = 0;
      }
      if (frame.flags.actionState === 1) {
        active.eatSoundTick++;
        if (active.eatSoundTick % 4 === 1) {
          const mhId = frame.equipment.mainhand?.typeId ?? "";
          const isDrink = /(potion|milk|honey)/.test(mhId);
          try { dim.playSound(isDrink ? "random.drink" : "random.eat", worldPos, { volume: 0.65 }); } catch { }
        }
      } else {
        active.eatSoundTick = 0;
      }
    }

    if (!paused && frame.swingProgress > 0) {
      triggerSimSwingAnimation(sim, active, system.currentTick, true);
    }

    syncEquipment(sim, active, frame.equipment, dim, worldPos);
    syncNearbyMobs(active, frame.mobs, dim);
    return;
  }

  // Fallback mocap:actor branch when Beta APIs / SimulatedPlayer unavailable
  const bodyYaw = frame.bodyYaw ?? rot.y;
  if (paused || forceSnap || !active.firstApplied || dist > 1.5) {
    try { ent.clearVelocity(); } catch { }
    ent.teleport(worldPos, { rotation: { x: 0, y: bodyYaw } });
    active.firstApplied = true;
  } else {
    try {
      ent.clearVelocity();
      ent.applyImpulse({ x: dx, y: dy, z: dz });
      ent.setRotation({ x: 0, y: bodyYaw });
    } catch {
      ent.teleport(worldPos, { rotation: { x: 0, y: bodyYaw } });
    }
  }

  const headYawOffset = frame.headYawOffset ?? 0;
  const actionState = frame.flags.actionState ?? (frame.flags.isUsingItem ? 1 : 0);
  const isHurt = Boolean(frame.flags.isHurt);

  ent.setProperty("mocap:head_pitch", Math.max(-90, Math.min(90, rot.x)));
  ent.setProperty("mocap:head_yaw_offset", Math.max(-60, Math.min(60, headYawOffset)));
  ent.setProperty("mocap:yaw_delta", Math.max(-45, Math.min(45, frame.yawDelta ?? 0)));
  ent.setProperty("mocap:strafe", Math.max(-1, Math.min(1, frame.strafe ?? 0)));
  ent.setProperty("mocap:land_impact", Math.max(0, Math.min(1, frame.landImpact ?? 0)));
  ent.setProperty("mocap:idle_tick", frame.idleTick ?? 0);
  ent.setProperty("mocap:is_paused", paused);
  ent.setProperty("mocap:limb_swing", frame.limbSwing);
  ent.setProperty("mocap:limb_amount", frame.limbSwingAmount);
  ent.setProperty("mocap:swing_progress", Math.max(0, Math.min(1, frame.swingProgress ?? 0)));
  ent.setProperty("mocap:action_state", Math.max(0, Math.min(5, actionState)));
  ent.setProperty("mocap:is_sneaking", frame.flags.isSneaking);
  ent.setProperty("mocap:is_sprinting", frame.flags.isSprinting);
  ent.setProperty("mocap:is_swimming", frame.flags.isSwimming);
  ent.setProperty("mocap:is_riding", Boolean(frame.flags.isRiding));
  ent.setProperty("mocap:is_gliding", Boolean(frame.flags.isGliding));
  ent.setProperty("mocap:is_hurt", isHurt);

  if (isHurt && !active.wasHurt) {
    try {
      ent.applyDamage(1, { cause: EntityDamageCause.override });
    } catch {
      // Ignore override damage failure
    }
  }
  active.wasHurt = isHurt;

  syncEquipment(ent, active, frame.equipment, dim, worldPos);
  syncNearbyMobs(active, frame.mobs, dim);

  if (actionState === 1) {
    active.eatSoundTick++;
    if (active.eatSoundTick % 4 === 1) {
      try {
        dim.playSound("random.eat", worldPos, { volume: 0.7 });
      } catch {
        // Ignore
      }
    }
  } else {
    active.eatSoundTick = 0;
  }
}

function skipHiddenEventsUpTo(active: ActiveTrack, localTick: number): void {
  const intTick = Math.floor(localTick);
  const blocks = active.recording.blockChanges ?? [];
  while (active.lastAppliedBlockIdx + 1 < blocks.length && blocks[active.lastAppliedBlockIdx + 1].tick <= intTick) {
    active.lastAppliedBlockIdx++;
  }
  const uses = active.recording.itemUseEvents ?? [];
  while (active.lastAppliedUseIdx + 1 < uses.length && uses[active.lastAppliedUseIdx + 1].tick <= intTick) {
    active.lastAppliedUseIdx++;
  }
  const attacks = active.recording.attackTicks ?? [];
  while (active.lastAppliedAttackIdx + 1 < attacks.length && attacks[active.lastAppliedAttackIdx + 1] <= intTick) {
    active.lastAppliedAttackIdx++;
  }
  const hits = active.recording.blockHits ?? [];
  while (active.lastAppliedHitIdx + 1 < hits.length && hits[active.lastAppliedHitIdx + 1].tick <= intTick) {
    active.lastAppliedHitIdx++;
  }
  const projs = active.recording.projectiles ?? [];
  while (active.lastAppliedProjIdx + 1 < projs.length && projs[active.lastAppliedProjIdx + 1].tick <= intTick) {
    active.lastAppliedProjIdx++;
  }
  const drops = active.recording.itemDrops ?? [];
  while (active.lastAppliedDropIdx + 1 < drops.length && drops[active.lastAppliedDropIdx + 1].tick <= intTick) {
    active.lastAppliedDropIdx++;
  }
}

function applyBlockAndMobEventsUpTo(active: ActiveTrack, localTick: number, dim: Dimension): void {
  if (active.track.hidden) {
    skipHiddenEventsUpTo(active, localTick);
    return;
  }
  const off = active.track.offset;
  const intTick = Math.floor(localTick);
  const sim = active.isSimulated && active.simPlayer?.isValid ? active.simPlayer : undefined;

  if (sim) {
    const curFrame = sampleFrame(active.recording.frames, localTick);
    const curRot: Vec2 = { x: curFrame.rot.x, y: curFrame.rot.y };
    const snapLook = (): void => {
      try {
        sim.setRotation(curRot);
        sim.lookAtLocation(
          lookTargetFromRot(sim.location, curRot, curFrame.flags.isSneaking),
          LookDuration.Instant
        );
      } catch { }
    };

    const attacks = active.recording.attackTicks ?? [];
    while (
      active.lastAppliedAttackIdx + 1 < attacks.length &&
      attacks[active.lastAppliedAttackIdx + 1] <= intTick
    ) {
      active.lastAppliedAttackIdx++;
      try {
        sim.attack();
        triggerSimSwingAnimation(sim, active, Math.floor(playback?.cursor ?? intTick));
        dim.playSound("game.player.attack.weak", sim.location, { volume: 0.45 });
      } catch {
        // Ignore cooldown/swing error
      }
    }

    const uses = active.recording.itemUseEvents ?? [];
    while (
      active.lastAppliedUseIdx + 1 < uses.length &&
      uses[active.lastAppliedUseIdx + 1].tick <= intTick
    ) {
      active.lastAppliedUseIdx++;
      const ue = uses[active.lastAppliedUseIdx];
      try {
        if (ue.kind === "stop" || ue.kind === "release") {
          snapLook();
          const released = sim.stopUsingItem();
          if (released?.typeId.includes("bow") || released?.typeId.includes("crossbow")) {
            try { dim.playSound("random.bow", sim.location, { volume: 0.75 }); } catch { }
          }
        } else if (ue.item) {
          snapLook();
          const st = buildItemStack(ue.item);
          if (st) {
            const inv = sim.getComponent(EntityComponentTypes.Inventory) as
              | EntityInventoryComponent
              | undefined;
            if (inv?.container) {
              if (inv.container.getItem(0)?.typeId !== st.typeId) {
                inv.container.setItem(0, st);
              }
              sim.selectedSlotIndex = 0;
              if (ue.item.typeId.includes("bow") || ue.item.typeId.includes("crossbow")) {
                if (inv.container.getItem(9)?.typeId !== "minecraft:arrow") {
                  inv.container.setItem(9, new ItemStack("minecraft:arrow", 64));
                }
              }
            }
            const used = sim.useItemInSlot(0);
            if (!used) sim.useItem(st);
            if (ue.item.typeId.includes("wind_charge")) {
              try { dim.playSound("wind_charge.throw", sim.location, { volume: 0.7 }); } catch { }
            } else if (ue.item.typeId.includes("fishing_rod")) {
              try { dim.playSound("random.bow", sim.location, { volume: 0.55, pitch: 0.9 }); } catch { }
            } else if (ue.kind === "use" && /(ender_pearl|snowball|egg|potion)/.test(ue.item.typeId)) {
              try { dim.playSound("random.bow", sim.location, { volume: 0.55 }); } catch { }
            }
          }
        }
      } catch {
        // Ignore item use mismatch
      }
    }
  }

  const mobHits = active.recording.mobHits ?? [];
  while (
    active.lastAppliedMobHitIdx + 1 < mobHits.length &&
    mobHits[active.lastAppliedMobHitIdx + 1].tick <= intTick
  ) {
    active.lastAppliedMobHitIdx++;
    const mh = mobHits[active.lastAppliedMobHitIdx];
    const targetMob = active.mobEntities.get(mh.mobId);
    if (targetMob && targetMob.isValid) {
      if (targetMob.typeId === "minecraft:armor_stand") {
        try { dim.playSound("mob.armor_stand.hit", targetMob.location, { volume: 0.8 }); } catch { }
      }
      try {
        if (active.entity?.isValid) {
          targetMob.applyDamage(1, {
            cause: EntityDamageCause.entityAttack,
            damagingEntity: active.entity
          });
        } else {
          targetMob.applyDamage(1, { cause: EntityDamageCause.override });
        }
      } catch {
        try {
          targetMob.applyDamage(1);
        } catch {
          // Ignore
        }
      }
    }
  }

  const mobDeaths = active.recording.mobDeaths ?? [];
  while (
    active.lastAppliedMobDeathIdx + 1 < mobDeaths.length &&
    mobDeaths[active.lastAppliedMobDeathIdx + 1].tick <= intTick
  ) {
    active.lastAppliedMobDeathIdx++;
    const md = mobDeaths[active.lastAppliedMobDeathIdx];
    const targetMob = active.mobEntities.get(md.mobId);
    active.deadMobIds.add(md.mobId);
    if (targetMob && targetMob.isValid) {
      const mp = targetMob.location;
      active.mobEntities.delete(md.mobId);
      active.mobEquipHashes.delete(md.mobId);
      try {
        targetMob.kill();
      } catch {
        try { targetMob.applyDamage(9999, { cause: EntityDamageCause.override }); } catch { }
      }
      system.runTimeout(() => {
        try {
          dim.runCommand(`kill @e[type=item,x=${mp.x.toFixed(1)},y=${mp.y.toFixed(1)},z=${mp.z.toFixed(1)},r=3]`);
        } catch {
          // Ignore cleanup
        }
      }, 21);
    }
  }

  const crits = active.recording.critHits ?? [];
  while (
    active.lastAppliedCritIdx + 1 < crits.length &&
    crits[active.lastAppliedCritIdx + 1].tick <= intTick
  ) {
    active.lastAppliedCritIdx++;
    const cr = crits[active.lastAppliedCritIdx];
    const cp: Vec3 = {
      x: cr.pos.x + off.x,
      y: cr.pos.y + off.y,
      z: cr.pos.z + off.z
    };
    try {
      dim.spawnParticle("minecraft:critical_hit_emitter", cp);
      dim.playSound("game.player.attack.strong", cp, { volume: 0.8 });
    } catch {
      // Ignore
    }
  }

  const projs = active.recording.projectiles ?? [];
  while (
    active.lastAppliedProjIdx + 1 < projs.length &&
    projs[active.lastAppliedProjIdx + 1].tick <= intTick
  ) {
    active.lastAppliedProjIdx++;
    const pr = projs[active.lastAppliedProjIdx];
    const originLoc = sim ? sim.location : active.entity?.isValid ? active.entity.location : undefined;
    if (sim && originLoc) {
      try {
        const nearby = dim.getEntities({ type: pr.typeId, location: originLoc, maxDistance: 10.0 });
        if (nearby.length > 0) continue;
      } catch { }
    }
    const basePos = originLoc
      ? {
        x: originLoc.x,
        y: originLoc.y + 1.52,
        z: originLoc.z
      }
      : {
        x: pr.pos.x + off.x,
        y: pr.pos.y + off.y,
        z: pr.pos.z + off.z
      };
    const vLen = Math.hypot(pr.vel.x, pr.vel.y, pr.vel.z) || 1;
    const pp: Vec3 = {
      x: basePos.x + (pr.vel.x / vLen) * 0.55,
      y: basePos.y + (pr.vel.y / vLen) * 0.55,
      z: basePos.z + (pr.vel.z / vLen) * 0.55
    };
    try {
      const pEnt = dim.spawnEntity(pr.typeId, pp);
      pEnt.addTag("mocap_temp");
      active.tempEntities.push(pEnt);
      const projComp = pEnt.getComponent(EntityComponentTypes.Projectile) as EntityProjectileComponent | undefined;
      if (projComp) {
        projComp.shoot(pr.vel);
      } else {
        pEnt.applyImpulse(pr.vel);
      }
      if (pr.typeId.includes("wind_charge")) {
        try { dim.playSound("wind_charge.throw", pp, { volume: 0.7 }); } catch { }
      } else {
        try { dim.playSound("random.bow", pp, { volume: 0.7 }); } catch { }
      }
    } catch {
      // Ignore projectile error
    }
  }

  const drops = active.recording.itemDrops ?? [];
  while (
    active.lastAppliedDropIdx + 1 < drops.length &&
    drops[active.lastAppliedDropIdx + 1].tick <= intTick
  ) {
    active.lastAppliedDropIdx++;
    const dr = drops[active.lastAppliedDropIdx];
    if (sim) {
      try {
        const curFrame = sampleFrame(active.recording.frames, localTick);
        sim.setRotation(curFrame.rot);
        sim.lookAtLocation(
          lookTargetFromRot(sim.location, curFrame.rot, curFrame.flags.isSneaking),
          LookDuration.Instant
        );
        const inv = sim.getComponent(EntityComponentTypes.Inventory) as
          | EntityInventoryComponent
          | undefined;
        inv?.container?.setItem(0, new ItemStack(dr.itemId, dr.count));
        sim.selectedSlotIndex = 0;
        sim.dropSelectedItem();
        try { dim.playSound("random.pop2", sim.location, { volume: 0.5 }); } catch { }
        active.lastEquipHash = "";
        active.dropCleanupSpots.push({ ...sim.location });
        const simLocNow = { ...sim.location };
        system.runTimeout(() => {
          try {
            const spawned = dim.getEntities({ type: "minecraft:item", location: simLocNow, maxDistance: 3.0 });
            for (const s of spawned) {
              if (!s.hasTag("mocap_temp")) {
                s.addTag("mocap_temp");
                active.tempEntities.push(s);
              }
            }
          } catch { }
        }, 1);
      } catch {
        // Ignore sim drop failure
      }
    } else {
      const dp: Vec3 = active.entity?.isValid
        ? {
          x: active.entity.location.x,
          y: active.entity.location.y + 1.32,
          z: active.entity.location.z
        }
        : {
          x: dr.pos.x + off.x,
          y: dr.pos.y + off.y,
          z: dr.pos.z + off.z
        };
      try {
        const dropEnt = dim.spawnItem(new ItemStack(dr.itemId, dr.count), dp);
        dropEnt.addTag("mocap_temp");
        active.tempEntities.push(dropEnt);
        try { dropEnt.applyImpulse(dr.vel); } catch { }
        try { dim.playSound("random.pop2", dp, { volume: 0.5 }); } catch { }
      } catch {
        // Ignore drop error
      }
    }
  }

  const hits = active.recording.blockHits ?? [];
  while (
    active.lastAppliedHitIdx + 1 < hits.length &&
    hits[active.lastAppliedHitIdx + 1].tick <= intTick
  ) {
    active.lastAppliedHitIdx++;
    const hit = hits[active.lastAppliedHitIdx];
    const hp: Vec3 = {
      x: hit.pos.x + Math.round(off.x) + 0.5,
      y: hit.pos.y + Math.round(off.y) + 0.5,
      z: hit.pos.z + Math.round(off.z) + 0.5
    };
    try {
      const snd = blockSoundFor(hit.blockId ?? "minecraft:stone", "hit");
      dim.playSound(snd, hp, { volume: 0.5 });
    } catch {
      // Ignore
    }
  }

  const changes = active.recording.blockChanges;
  while (
    active.lastAppliedBlockIdx + 1 < changes.length &&
    changes[active.lastAppliedBlockIdx + 1].tick <= intTick
  ) {
    active.lastAppliedBlockIdx++;
    const ch = changes[active.lastAppliedBlockIdx];
    const tx = ch.pos.x + Math.round(off.x);
    const ty = ch.pos.y + Math.round(off.y);
    const tz = ch.pos.z + Math.round(off.z);
    const targetPos: Vec3 = { x: tx, y: ty, z: tz };
    try {
      const blk = dim.getBlock(targetPos);
      if (!blk) continue;
      if (ch.afterBlockId === "minecraft:air") {
        try {
          dim.runCommand(`setblock ${tx} ${ty} ${tz} air destroy`);
          dim.runCommand(`kill @e[type=item,x=${tx},y=${ty},z=${tz},r=3]`);
        } catch {
          blk.setPermutation(BlockPermutation.resolve(ch.afterBlockId));
        }
      } else {
        blk.setPermutation(BlockPermutation.resolve(ch.afterBlockId, ch.afterStates));
        try {
          const placeSnd = blockSoundFor(ch.afterBlockId, "dig");
          dim.playSound(placeSnd, { x: tx + 0.5, y: ty + 0.5, z: tz + 0.5 }, { volume: 0.85 });
        } catch {
          // Ignore
        }
      }
      active.appliedBlockChanges.push({ ...ch, pos: targetPos });
    } catch {
      // Unloaded chunk
    }
  }

  const explosions = active.recording.explosions ?? [];
  while (
    active.lastAppliedExplosionIdx + 1 < explosions.length &&
    explosions[active.lastAppliedExplosionIdx + 1].tick <= intTick
  ) {
    active.lastAppliedExplosionIdx++;
    const ex = explosions[active.lastAppliedExplosionIdx];
    const ep: Vec3 = {
      x: ex.pos.x + off.x,
      y: ex.pos.y + off.y,
      z: ex.pos.z + off.z
    };
    try {
      dim.runCommand(`kill @e[type=tnt,x=${ep.x.toFixed(1)},y=${ep.y.toFixed(1)},z=${ep.z.toFixed(1)},r=12]`);
      dim.spawnParticle("minecraft:huge_explosion_emitter", ep);
      dim.playSound("random.explode", ep, { volume: 2.0 });
    } catch {
      // Ignore explosion effect error
    }
  }
}

function cleanupTrackMobs(tr: ActiveTrack, dim?: Dimension): void {
  for (const ent of tr.mobEntities.values()) {
    if (ent.isValid) {
      try {
        ent.remove();
      } catch {
        // Ignore
      }
    }
  }
  tr.mobEntities.clear();
  tr.mobEquipHashes.clear();
  for (const realId of tr.hiddenRealMobIds) {
    try {
      const realMob = world.getEntity(realId);
      if (realMob && realMob.isValid) {
        realMob.removeEffect("invisibility");
      }
    } catch { }
  }
  tr.hiddenRealMobIds.clear();
  for (const ent of tr.tempEntities) {
    if (ent.isValid) {
      try {
        ent.remove();
      } catch {
        // Ignore
      }
    }
  }
  tr.tempEntities = [];
  if (dim && tr.dropCleanupSpots.length > 0) {
    for (const sp of tr.dropCleanupSpots) {
      try {
        dim.runCommand(`kill @e[type=item,x=${sp.x.toFixed(1)},y=${sp.y.toFixed(1)},z=${sp.z.toFixed(1)},r=6]`);
      } catch {
        // Ignore
      }
    }
  }
  if (dim) {
    try {
      for (const leftover of dim.getEntities({ tags: ["mocap_mob"] })) {
        try {
          leftover.remove();
        } catch {
          // Ignore
        }
      }
    } catch {
      // Ignore unloaded dimension
    }
    for (const ex of tr.recording.explosions ?? []) {
      const ep = { x: ex.pos.x + tr.track.offset.x, y: ex.pos.y + tr.track.offset.y, z: ex.pos.z + tr.track.offset.z };
      try {
        dim.runCommand(`kill @e[type=tnt,x=${ep.x.toFixed(1)},y=${ep.y.toFixed(1)},z=${ep.z.toFixed(1)},r=16]`);
        dim.runCommand(`kill @e[type=item,x=${ep.x.toFixed(1)},y=${ep.y.toFixed(1)},z=${ep.z.toFixed(1)},r=10]`);
      } catch { }
    }
    const actorPos = tr.simPlayer?.isValid ? tr.simPlayer.location : tr.entity?.isValid ? tr.entity.location : undefined;
    if (actorPos) {
      try {
        dim.runCommand(`kill @e[type=tnt,x=${actorPos.x.toFixed(1)},y=${actorPos.y.toFixed(1)},z=${actorPos.z.toFixed(1)},r=16]`);
      } catch { }
    }
  }
  tr.dropCleanupSpots = [];
}

function removeTrackActor(tr: ActiveTrack): void {
  if (tr.simPlayer?.isValid) {
    try { tr.simPlayer.stopUsingItem(); } catch { }
    try { tr.simPlayer.stopMoving(); } catch { }
    try { tr.simPlayer.disconnect(); } catch { }
  } else if (tr.entity?.isValid) {
    try { tr.entity.remove(); } catch { }
  }
  tr.simPlayer = undefined;
  tr.entity = undefined;
}

function syncPauseState(): void {
  if (!playback) return;
  for (const tr of playback.tracks) {
    if (tr.isSimulated && tr.simPlayer?.isValid) {
      try {
        if (playback.paused) {
          if (!tr.simPlayer.isOnGround) tr.simPlayer.fly();
          tr.simPlayer.stopMoving();
          tr.simPlayer.clearVelocity();
        } else {
          tr.simPlayer.stopFlying();
        }
      } catch {
        // Ignore
      }
    } else if (tr.entity?.isValid) {
      try {
        if (playback.paused) tr.entity.clearVelocity();
        tr.entity.setProperty("mocap:is_paused", playback.paused);
      } catch {
        // Ignore
      }
    }
  }
}

function makeActiveTrack(track: MocapTrack, recording: MocapRecording): ActiveTrack {
  return {
    track,
    recording,
    isSimulated: false,
    firstApplied: false,
    hadFirstMobSync: false,
    lastAppliedBlockIdx: -1,
    lastAppliedHitIdx: -1,
    lastAppliedMobHitIdx: -1,
    lastAppliedMobDeathIdx: -1,
    lastAppliedCritIdx: -1,
    lastAppliedProjIdx: -1,
    lastAppliedDropIdx: -1,
    lastAppliedUseIdx: -1,
    lastAppliedAttackIdx: -1,
    lastAppliedExplosionIdx: -1,
    appliedBlockChanges: [],
    lastEquipHash: "",
    mobEntities: new Map(),
    mobEquipHashes: new Map(),
    deadMobIds: new Set(),
    hiddenRealMobIds: new Set(),
    tempEntities: [],
    dropCleanupSpots: [],
    eatSoundTick: 0,
    stepSoundTick: 0,
    swimSoundTick: 0,
    wasHurt: false,
    lastArmorHash: "",
    lastSwingPlayTick: -10
  };
}

function startEngine(label: string, dimensionId: string, activeTracks: ActiveTrack[]): void {
  ensurePlayerPlaybackHooks();
  stopPlayback();

  let maxEnd = 0;
  for (const t of activeTracks) {
    const end = t.track.startDelayTicks + t.recording.frames.length;
    if (end > maxEnd) maxEnd = end;
  }

  const state: PlaybackState = {
    label,
    dimensionId,
    tracks: activeTracks,
    cursor: 0,
    maxEndTick: maxEnd,
    speed: 1.0,
    paused: false,
    runId: 0
  };

  state.runId = system.runInterval(() => {
    if (!playback || playback.paused) return;
    const dim = world.getDimension(playback.dimensionId);

    for (let ti = 0; ti < playback.tracks.length; ti++) {
      const tr = playback.tracks[ti];
      if (tr.track.hidden) {
        removeTrackActor(tr);
        cleanupTrackMobs(tr, dim);
        const hTick = playback.cursor - tr.track.startDelayTicks;
        if (hTick >= 0) skipHiddenEventsUpTo(tr, hTick);
        continue;
      }
      const localTick = playback.cursor - tr.track.startDelayTicks;
      if (localTick < 0) continue;

      if (tr.track.hidden) {
        removeTrackActor(tr);
        cleanupTrackMobs(tr, dim);
        continue;
      }
      if (localTick >= tr.recording.frames.length) {
        if (tr.track.holdFinalPose) {
          const lastFrame = tr.recording.frames[tr.recording.frames.length - 1];
          applyActorFrame(tr, lastFrame, dim, true, false);
        } else {
          removeTrackActor(tr);
          cleanupTrackMobs(tr, dim);
        }
        continue;
      }

      const framesLen = tr.recording.frames.length;
      const frame = sampleFrame(tr.recording.frames, localTick);
      // Predictive steering: sample a stable point a few ticks ahead so the heading never
      // wobbles tick-to-tick, and derive the recorded per-tick velocity from it so the
      // controller can pace the clone to the exact recorded speed.
      const wantAhead = Math.max(4, Math.min(10, Math.round(6 * playback.speed)));
      const ahead = Math.max(1, Math.min(wantAhead, framesLen - 1 - Math.floor(localTick)));
      const steerFrame = sampleFrame(tr.recording.frames, localTick + ahead);
      const recordedVel: Vec3 = frame.velocity
        ? { ...frame.velocity }
        : {
            x: (steerFrame.pos.x - frame.pos.x) / ahead,
            y: (steerFrame.pos.y - frame.pos.y) / ahead,
            z: (steerFrame.pos.z - frame.pos.z) / ahead
          };
      // Only sync nearby world mobs from the first active track to avoid N-clone duplication/lag
      const frameForApply = ti === 0 ? frame : { ...frame, mobs: undefined };
      applyActorFrame(tr, frameForApply, dim, false, false, frame.pos, recordedVel);
      applyBlockAndMobEventsUpTo(tr, localTick, dim);
    }

    playback.cursor += playback.speed;
    if (playback.cursor >= playback.maxEndTick) {
      const anyHoldForever = playback.tracks.some(
        (t) => !t.track.recordingName.startsWith("__static_") && Boolean(t.track.holdFinalPose)
      );
      if (anyHoldForever) {
        playback.cursor = playback.maxEndTick;
        playback.paused = true;
        for (const tr of playback.tracks) {
          if (!tr.track.hidden && tr.track.holdFinalPose) {
            const lf = tr.recording.frames[tr.recording.frames.length - 1];
            if (lf) applyActorFrame(tr, lf, dim, true, false);
          } else {
            removeTrackActor(tr);
            cleanupTrackMobs(tr, dim);
          }
        }
      } else {
        stopPlayback();
      }
    }
  }, 1);

  playback = state;
}

export function playDraftTracks(
  draftTracks: MocapTrack[],
  label = ".studio_draft",
  pauseTick?: number
): { ok: boolean; message: string } {
  if (draftTracks.length === 0) {
    return { ok: false, message: "No clones in Studio draft yet." };
  }
  const activeTracks: ActiveTrack[] = [];
  let dimId = "minecraft:overworld";
  for (const tr of draftTracks) {
    const rec = loadRecording(tr.recordingName);
    if (!rec || rec.frames.length === 0) continue;
    dimId = rec.dimensionId;
    activeTracks.push(makeActiveTrack(tr, rec));
  }
  if (activeTracks.length === 0) {
    return { ok: false, message: "Draft has no valid recordings." };
  }
  startEngine(label, dimId, activeTracks);
  if (pauseTick !== undefined) {
    pausePlayback();
    scrubToTick(pauseTick);
  }
  return { ok: true, message: `Loaded ${activeTracks.length} clone(s).` };
}

export function playTarget(target: string): { ok: boolean; message: string } {
  if (target.startsWith(".")) {
    const sceneName = target.slice(1);
    const scene: MocapScene | undefined = loadScene(sceneName);
    if (!scene || scene.tracks.length === 0) {
      return { ok: false, message: `Scene '${sceneName}' not found or has no tracks.` };
    }
    const tracks: ActiveTrack[] = [];
    let dimId = "minecraft:overworld";
    for (const tr of scene.tracks) {
      const rec = loadRecording(tr.recordingName);
      if (!rec || rec.frames.length === 0) continue;
      dimId = rec.dimensionId;
      tracks.push(makeActiveTrack(tr, rec));
    }
    if (tracks.length === 0) {
      return { ok: false, message: `Scene '${sceneName}' has no valid recordings.` };
    }
    startEngine(`.${sceneName}`, dimId, tracks);
    return { ok: true, message: `Playing scene '.${sceneName}' (${tracks.length} actor(s)).` };
  }

  const rec = loadRecording(target);
  if (!rec || rec.frames.length === 0) {
    return { ok: false, message: `Recording '${target}' not found or empty.` };
  }
  const track: MocapTrack = {
    recordingName: rec.name,
    startDelayTicks: 0,
    offset: { x: 0, y: 0, z: 0 },
    actorName: rec.actorName || rec.name,
    skinId: rec.skinId ?? 0,
    isSlim: Boolean(rec.isSlim),
    capeId: rec.capeId ?? 0,
    holdFinalPose: Boolean(rec.holdFinalPose)
  };
  startEngine(rec.name, rec.dimensionId, [makeActiveTrack(track, rec)]);
  return { ok: true, message: `Playing recording '${rec.name}' (${rec.frames.length} ticks).` };
}

export function pauseAtTick(target: string, tick: number): { ok: boolean; message: string } {
  const res = playTarget(target);
  if (!res.ok) return res;
  pausePlayback();
  scrubToTick(tick);
  return { ok: true, message: `Loaded '${target}' paused at tick ${Math.floor(tick)}.` };
}

export function startOverdubPlayback(target: string, startTick: number): boolean {
  if (playback && playback.label === target) {
    if (Math.floor(playback.cursor) !== Math.floor(startTick)) {
      scrubToTick(startTick);
    }
    resumePlayback();
    return true;
  }
  const res = playTarget(target);
  if (!res.ok) return false;
  scrubToTick(startTick);
  resumePlayback();
  return true;
}

export function pausePlayback(): boolean {
  if (!playback) return false;
  playback.paused = true;
  syncPauseState();
  return true;
}

export function resumePlayback(): boolean {
  if (!playback) return false;
  playback.paused = false;
  syncPauseState();
  return true;
}

export function togglePause(): { active: boolean; paused: boolean } {
  if (!playback) return { active: false, paused: false };
  playback.paused = !playback.paused;
  syncPauseState();
  return { active: true, paused: playback.paused };
}

export function setSpeed(multiplier: number): boolean {
  if (!playback) return false;
  playback.speed = Math.max(0.1, Math.min(5.0, multiplier));
  return true;
}

export function scrubToTick(tick: number): boolean {
  if (!playback) return false;
  const dim = world.getDimension(playback.dimensionId);
  playback.cursor = Math.max(0, Math.min(playback.maxEndTick - 1, tick));

  for (const tr of playback.tracks) {
    if (tr.appliedBlockChanges.length > 0) {
      restoreBlocks(playback.dimensionId, tr.appliedBlockChanges);
      tr.appliedBlockChanges = [];
    }
    cleanupTrackMobs(tr, dim);
    tr.lastAppliedBlockIdx = -1;
    tr.lastAppliedHitIdx = -1;
    tr.lastAppliedMobHitIdx = -1;
    tr.lastAppliedMobDeathIdx = -1;
    tr.lastAppliedCritIdx = -1;
    tr.lastAppliedProjIdx = -1;
    tr.lastAppliedDropIdx = -1;
    tr.lastAppliedUseIdx = -1;
    tr.lastAppliedAttackIdx = -1;
    tr.lastAppliedExplosionIdx = -1;
    tr.lastSwingPlayTick = -10;
    tr.deadMobIds.clear();
    tr.hadFirstMobSync = false;
    tr.wasHurt = false;
    if (tr.track.hidden) {
      removeTrackActor(tr);
      cleanupTrackMobs(tr, dim);
      const hTick = playback.cursor - tr.track.startDelayTicks;
      if (hTick >= 0) skipHiddenEventsUpTo(tr, hTick);
      continue;
    }
    const localTick = playback.cursor - tr.track.startDelayTicks;
    if (localTick >= 0 && localTick < tr.recording.frames.length) {
      const frame = sampleFrame(tr.recording.frames, localTick);
      applyActorFrame(tr, frame, dim, playback.paused, true);
      applyBlockAndMobEventsUpTo(tr, localTick, dim);
    } else if (localTick >= tr.recording.frames.length && tr.track.holdFinalPose && tr.recording.frames.length > 0) {
      const lastIdx = tr.recording.frames.length - 1;
      const frame = tr.recording.frames[lastIdx];
      applyActorFrame(tr, frame, dim, true, true);
      applyBlockAndMobEventsUpTo(tr, lastIdx, dim);
    } else {
      removeTrackActor(tr);
      cleanupTrackMobs(tr, dim);
    }
  }
  return true;
}

export function stopPlayback(): boolean {
  if (!playback) return false;
  system.clearRun(playback.runId);
  let dim: Dimension | undefined;
  try {
    dim = world.getDimension(playback.dimensionId);
  } catch {
    dim = undefined;
  }
  for (const tr of playback.tracks) {
    removeTrackActor(tr);
    cleanupTrackMobs(tr, dim);
    if (tr.appliedBlockChanges.length > 0) {
      restoreBlocks(playback.dimensionId, tr.appliedBlockChanges);
    }
  }
  playback = undefined;
  return true;
}

export interface ActiveCloneInfo {
  index: number;
  actorName: string;
  recordingName: string;
  skinId: number;
  isSlim: boolean;
  capeId: number;
  holdFinalPose: boolean;
  hidden: boolean;
  isSimulated: boolean;
  distanceSq?: number;
}

export function getActiveClones(nearPos?: Vec3): ActiveCloneInfo[] {
  if (!playback) return [];
  return playback.tracks.map((tr, index) => {
    let distanceSq: number | undefined;
    const ent = tr.simPlayer?.isValid ? tr.simPlayer : tr.entity?.isValid ? tr.entity : undefined;
    if (nearPos && ent) {
      const p = ent.location;
      const dx = p.x - nearPos.x;
      const dy = p.y - nearPos.y;
      const dz = p.z - nearPos.z;
      distanceSq = dx * dx + dy * dy + dz * dz;
    }
    return {
      index,
      actorName: tr.track.actorName || tr.track.recordingName,
      recordingName: tr.track.recordingName,
      skinId: tr.track.skinId,
      isSlim: Boolean(tr.track.isSlim),
      capeId: tr.track.capeId ?? 0,
      holdFinalPose: Boolean(tr.track.holdFinalPose),
      hidden: Boolean(tr.track.hidden),
      isSimulated: tr.isSimulated,
      distanceSq
    };
  });
}

export function toggleActiveTrackHidden(index: number): boolean | undefined {
  if (!playback) return undefined;
  const tr = playback.tracks[index];
  if (!tr) return undefined;
  tr.track.hidden = !tr.track.hidden;
  let dim: Dimension | undefined;
  try { dim = world.getDimension(playback.dimensionId); } catch { dim = undefined; }
  if (tr.track.hidden) {
    removeTrackActor(tr);
    cleanupTrackMobs(tr, dim);
  } else if (dim) {
    const localTick = Math.floor(playback.cursor) - tr.track.startDelayTicks;
    const fIdx = Math.max(0, Math.min(tr.recording.frames.length - 1, localTick));
    if (tr.recording.frames[fIdx]) {
      applyActorFrame(tr, tr.recording.frames[fIdx], dim, playback.paused, true);
    }
  }
  return Boolean(tr.track.hidden);
}

export function findActiveCloneByEntityId(entityId: string): number | undefined {
  if (!playback) return undefined;
  for (let i = 0; i < playback.tracks.length; i++) {
    const tr = playback.tracks[i];
    if (tr.simPlayer?.id === entityId || tr.entity?.id === entityId) return i;
  }
  return undefined;
}

export function applyLiveCloneAppearance(
  index: number,
  actorName: string,
  skinId: number,
  holdFinalPose: boolean,
  isSlim?: boolean,
  targetMode?: PlaybackMode,
  capeId?: number
): { ok: boolean; isSimulated: boolean } {
  if (!playback) return { ok: false, isSimulated: playbackMode === "simulated" };
  const tr = playback.tracks[index];
  if (!tr) return { ok: false, isSimulated: playbackMode === "simulated" };

  const cleanName = actorName.trim() || tr.track.recordingName;
  const cleanSkin = Math.max(0, Math.min(23, Math.floor(skinId)));
  if (isSlim !== undefined) tr.track.isSlim = isSlim;
  if (capeId !== undefined) tr.track.capeId = Math.max(0, Math.min(31, Math.floor(capeId)));
  const cleanCape = Math.max(0, Math.min(31, Math.floor(tr.track.capeId ?? 0)));
  tr.track.actorName = cleanName;
  tr.track.skinId = cleanSkin;
  tr.track.holdFinalPose = holdFinalPose;

  if (targetMode && targetMode !== playbackMode) {
    playbackMode = targetMode;
    for (const t of playback.tracks) removeTrackActor(t);
    scrubToTick(playback.cursor);
    return { ok: true, isSimulated: playbackMode === "simulated" };
  }

  const wantSim = playbackMode === "simulated";
  if (wantSim !== tr.isSimulated) {
    removeTrackActor(tr);
    const dim = world.getDimension(playback.dimensionId);
    const localTick = Math.floor(playback.cursor) - tr.track.startDelayTicks;
    const frameIdx =
      localTick >= tr.recording.frames.length && tr.track.holdFinalPose
        ? tr.recording.frames.length - 1
        : Math.max(0, Math.min(tr.recording.frames.length - 1, localTick));
    if (tr.recording.frames[frameIdx]) {
      applyActorFrame(tr, tr.recording.frames[frameIdx], dim, playback.paused, true);
    }
    return { ok: true, isSimulated: tr.isSimulated };
  }

  if (tr.isSimulated && tr.simPlayer?.isValid) {
    tr.simPlayer.nameTag = cleanName;
    try {
      tr.simPlayer.setProperty("mocap:skin_id", cleanSkin);
      tr.simPlayer.setProperty("mocap:is_slim", Boolean(tr.track.isSlim));
      tr.simPlayer.setProperty("mocap:cape_id", cleanCape);
    } catch {
      // Ignore property sync error
    }
    requestEndstoneCloneSkin(tr.simPlayer.name, cleanSkin, Boolean(tr.track.isSlim), cleanCape);
    return { ok: true, isSimulated: true };
  }
  if (tr.entity?.isValid) {
    tr.entity.nameTag = cleanName;
    try {
      tr.entity.setProperty("mocap:skin_id", cleanSkin);
      tr.entity.setProperty("mocap:is_slim", Boolean(tr.track.isSlim));
      tr.entity.setProperty("mocap:cape_id", cleanCape);
    } catch {
      // Ignore property sync error
    }
    return { ok: true, isSimulated: false };
  }
  return { ok: true, isSimulated: wantSim };
}

export function getActiveCloneEquipment(index: number): EquipmentSnapshot | undefined {
  const tr = playback?.tracks[index];
  if (!tr || tr.recording.frames.length === 0) return undefined;
  const localTick = Math.floor(playback!.cursor) - tr.track.startDelayTicks;
  const fIdx = Math.max(0, Math.min(tr.recording.frames.length - 1, localTick));
  return { ...(tr.recording.frames[fIdx]?.equipment ?? {}) };
}

export function getActiveClonePoseInfo(index: number): { sneaking: boolean } | undefined {
  const tr = playback?.tracks[index];
  if (!tr || tr.recording.frames.length === 0) return undefined;
  const localTick = Math.floor(playback!.cursor) - tr.track.startDelayTicks;
  const fIdx = Math.max(0, Math.min(tr.recording.frames.length - 1, localTick));
  return { sneaking: Boolean(tr.recording.frames[fIdx]?.flags.isSneaking) };
}

export function applyLiveCloneEquipment(
  label: string,
  index: number,
  nextEq: EquipmentSnapshot
): boolean {
  const cloned: EquipmentSnapshot = {
    mainhand: nextEq.mainhand ? { ...nextEq.mainhand } : undefined,
    offhand: nextEq.offhand ? { ...nextEq.offhand } : undefined,
    head: nextEq.head ? { ...nextEq.head } : undefined,
    chest: nextEq.chest ? { ...nextEq.chest } : undefined,
    legs: nextEq.legs ? { ...nextEq.legs } : undefined,
    feet: nextEq.feet ? { ...nextEq.feet } : undefined
  };

  const tr = playback?.tracks[index];
  if (tr) {
    for (const f of tr.recording.frames) {
      f.equipment = { ...cloned };
    }
    tr.lastEquipHash = "";
    const target = tr.simPlayer?.isValid ? tr.simPlayer : tr.entity?.isValid ? tr.entity : undefined;
    if (target) {
      applyEquipmentToEntity(target, cloned);
      system.runTimeout(() => {
        if (target.isValid) applyEquipmentToEntity(target, cloned);
      }, 1);
      system.runTimeout(() => {
        if (target.isValid) applyEquipmentToEntity(target, cloned);
      }, 3);
    }
  }

  const recName = tr?.track.recordingName;
  if ((label === ".studio_draft" || label === ".static_npcs") && recName) {
    const rec = loadRecording(recName);
    if (rec) {
      for (const f of rec.frames) f.equipment = { ...cloned };
      saveRecording(rec);
    }
    return true;
  }
  if (label.startsWith(".")) {
    const scene = loadScene(label.slice(1));
    const tName = recName || scene?.tracks[index]?.recordingName;
    if (tName) {
      const rec = loadRecording(tName);
      if (rec) {
        for (const f of rec.frames) f.equipment = { ...cloned };
        saveRecording(rec);
      }
    }
    return true;
  }
  const single = loadRecording(label);
  if (single) {
    for (const f of single.frames) f.equipment = { ...cloned };
    saveRecording(single);
  }
  return true;
}

export function updateActiveClonePose(
  label: string,
  index: number,
  opts: { pos?: Vec3; rot?: Vec2; sneaking?: boolean }
): boolean {
  const tr = playback?.tracks[index];
  const applyFrames = (frames: MocapFrame[]): void => {
    for (const f of frames) {
      if (opts.pos) f.pos = { x: opts.pos.x, y: opts.pos.y, z: opts.pos.z };
      if (opts.rot) {
        f.rot = { x: opts.rot.x, y: opts.rot.y };
        f.bodyYaw = opts.rot.y;
        f.headYawOffset = 0;
      }
      if (opts.sneaking !== undefined) f.flags.isSneaking = opts.sneaking;
    }
  };

  if (tr) {
    applyFrames(tr.recording.frames);
    if (opts.pos) tr.track.offset = { x: 0, y: 0, z: 0 };
    const ent = tr.simPlayer?.isValid ? tr.simPlayer : tr.entity?.isValid ? tr.entity : undefined;
    if (ent) {
      if (tr.isSimulated && tr.simPlayer?.isValid) {
        if (opts.sneaking !== undefined) tr.simPlayer.isSneaking = opts.sneaking;
        if (opts.pos || opts.rot) {
          const p = opts.pos ?? tr.simPlayer.location;
          const r = opts.rot ?? tr.simPlayer.getRotation();
          tr.simPlayer.teleport(p, { rotation: r });
          try {
            tr.simPlayer.setRotation(r);
            tr.simPlayer.lookAtLocation(lookTargetFromRot(p, r, tr.simPlayer.isSneaking), LookDuration.Instant);
          } catch { }
        }
      } else {
        if (opts.sneaking !== undefined) ent.setProperty("mocap:is_sneaking", opts.sneaking);
        if (opts.pos || opts.rot) {
          const p = opts.pos ?? ent.location;
          const r = opts.rot ?? { x: 0, y: 0 };
          ent.teleport(p, { rotation: { x: 0, y: r.y } });
          ent.setProperty("mocap:head_pitch", Math.max(-90, Math.min(90, r.x)));
          ent.setProperty("mocap:head_yaw_offset", 0);
        }
      }
    }
  }

  const recName = tr?.track.recordingName;
  if ((label === ".studio_draft" || label === ".static_npcs") && recName) {
    const rec = loadRecording(recName);
    if (rec) {
      applyFrames(rec.frames);
      saveRecording(rec);
    }
    return true;
  }
  if (label.startsWith(".")) {
    const scene = loadScene(label.slice(1));
    if (scene?.tracks[index]) {
      if (opts.pos) scene.tracks[index].offset = { x: 0, y: 0, z: 0 };
      saveScene(scene);
      const rec = loadRecording(scene.tracks[index].recordingName);
      if (rec) {
        applyFrames(rec.frames);
        saveRecording(rec);
      }
    }
    return true;
  }
  const single = loadRecording(label);
  if (single) {
    applyFrames(single.frames);
    saveRecording(single);
  }
  return true;
}

export function getPlaybackStatus():
  | { label: string; cursor: number; maxEndTick: number; speed: number; paused: boolean }
  | undefined {
  if (!playback) return undefined;
  return {
    label: playback.label,
    cursor: Math.floor(playback.cursor),
    maxEndTick: playback.maxEndTick,
    speed: playback.speed,
    paused: playback.paused
  };
}
