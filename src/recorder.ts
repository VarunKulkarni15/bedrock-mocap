import {
  BlockPermutation,
  Entity,
  EntityColorComponent,
  EntityComponentTypes,
  EntityEquippableComponent,
  EntityItemComponent,
  EntityOnFireComponent,
  EntityVariantComponent,
  EquipmentSlot,
  ItemComponentTypes,
  ItemEnchantableComponent,
  ItemStack,
  Player,
  system,
  world
} from "@minecraft/server";
import type {
  BlockChange,
  BlockHitEvent,
  CritHitEvent,
  EquipmentSnapshot,
  ExplosionEvent,
  ItemDropEvent,
  ItemUseEvent,
  MobDeathEvent,
  MobHitEvent,
  MobSnapshot,
  MocapFrame,
  MocapRecording,
  ProjectileEvent,
  SerializedEnchant,
  SerializedItem,
  Vec3
} from "./types.js";
import { saveRecording } from "./storage.js";

interface ActiveRecorder {
  playerId: string;
  dimensionId: string;
  runId: number;
  tick: number;
  idleTick: number;
  frames: MocapFrame[];
  blockChanges: BlockChange[];
  explosions: ExplosionEvent[];
  blockHits: BlockHitEvent[];
  mobHits: MobHitEvent[];
  mobDeaths: MobDeathEvent[];
  critHits: CritHitEvent[];
  projectiles: ProjectileEvent[];
  itemDrops: ItemDropEvent[];
  itemUseEvents: ItemUseEvent[];
  attackTicks: number[];
  recentBreakPositions: Array<{ tick: number; pos: Vec3 }>;
  spawnedEntityIds: Set<string>;
  pendingPlaceBefore: Map<string, { blockId: string; states: Record<string, boolean | number | string> }>;
  lastPos: Vec3;
  prevYaw: number;
  yawDelta: number;
  strafe: number;
  wasOnGround: boolean;
  lastVelY: number;
  landTicksRemaining: number;
  bodyYaw: number;
  limbSwing: number;
  limbSwingAmount: number;
  swingTicksRemaining: number;
  actionState: number;
  hurtTicksRemaining: number;
  miningBlockKey: string;
  miningBlockId: string;
  miningSwingsLeft: number;
}

const SLOTS: Array<[keyof EquipmentSnapshot, EquipmentSlot]> = [
  ["mainhand", EquipmentSlot.Mainhand],
  ["offhand", EquipmentSlot.Offhand],
  ["head", EquipmentSlot.Head],
  ["chest", EquipmentSlot.Chest],
  ["legs", EquipmentSlot.Legs],
  ["feet", EquipmentSlot.Feet]
];

const EXCLUDED_MOB_TYPES = [
  "minecraft:player",
  "mocap:actor",
  "minecraft:item",
  "minecraft:xp_orb",
  "minecraft:tnt",
  "minecraft:falling_block",
  "minecraft:arrow",
  "minecraft:snowball",
  "minecraft:egg",
  "minecraft:ender_pearl",
  "minecraft:thrown_trident",
  "minecraft:splash_potion",
  "minecraft:lingering_potion",
  "minecraft:xp_bottle",
  "minecraft:wind_charge_projectile",
  "minecraft:breeze_wind_charge_projectile"
];

const SWING_DURATION_TICKS = 6;
const MOB_SCAN_RADIUS = 24;
const MAX_MOBS_PER_FRAME = 24;

let active: ActiveRecorder | undefined;
let lastCompleted: MocapRecording | undefined;
let hooksRegistered = false;
let suppressExplosionForPlayback: ((dimensionId: string) => boolean) | undefined;

export function setPlaybackExplosionSuppressor(fn: (dimensionId: string) => boolean): void {
  suppressExplosionForPlayback = fn;
  ensureHooks();
}

function posKey(pos: Vec3): string {
  return `${Math.floor(pos.x)},${Math.floor(pos.y)},${Math.floor(pos.z)}`;
}

function serializeItem(stack?: ItemStack): SerializedItem | undefined {
  if (!stack) return undefined;
  let glint = false;
  const enchList: SerializedEnchant[] = [];
  try {
    const ench = stack.getComponent(ItemComponentTypes.Enchantable) as
      | ItemEnchantableComponent
      | undefined;
    if (ench) {
      for (const e of ench.getEnchantments()) {
        enchList.push({ id: e.type.id, lvl: e.level });
      }
      glint = enchList.length > 0;
    }
  } catch {
    glint = false;
  }
  return enchList.length > 0 ? { typeId: stack.typeId, glint, ench: enchList } : { typeId: stack.typeId, glint };
}

export function captureEquipment(ent: Entity): EquipmentSnapshot {
  const out: EquipmentSnapshot = {};
  try {
    const eq = ent.getComponent(EntityComponentTypes.Equippable) as
      | EntityEquippableComponent
      | undefined;
    if (!eq) return out;
    for (const [key, slot] of SLOTS) {
      out[key] = serializeItem(eq.getEquipment(slot));
    }
  } catch {
    // Ignore non-equippable entity
  }
  return out;
}

function hasAnyEquipment(eq: EquipmentSnapshot): boolean {
  return Boolean(eq.mainhand || eq.offhand || eq.head || eq.chest || eq.legs || eq.feet);
}

function captureNearbyMobs(player: Player, center: Vec3): MobSnapshot[] {
  const out: MobSnapshot[] = [];
  try {
    const entities = player.dimension.getEntities({
      location: center,
      maxDistance: MOB_SCAN_RADIUS,
      excludeTypes: EXCLUDED_MOB_TYPES
    });
    entities.sort((a, b) => {
      const pa = a.location;
      const pb = b.location;
      const da = (pa.x - center.x) ** 2 + (pa.y - center.y) ** 2 + (pa.z - center.z) ** 2;
      const db = (pb.x - center.x) ** 2 + (pb.y - center.y) ** 2 + (pb.z - center.z) ** 2;
      return da - db;
    });
    for (const ent of entities) {
      if (out.length >= MAX_MOBS_PER_FRAME) break;
      if (!ent.isValid || ent.hasTag("mocap_mob") || ent.hasTag("mocap_temp") || ent.hasTag("mocap_sim")) continue;
      const p = ent.location;
      const r = ent.getRotation();
      const snap: MobSnapshot = {
        id: ent.id,
        typeId: ent.typeId,
        pos: { x: Number(p.x.toFixed(3)), y: Number(p.y.toFixed(3)), z: Number(p.z.toFixed(3)) },
        rot: { x: Number(r.x.toFixed(1)), y: Number(r.y.toFixed(1)) }
      };
      if (ent.nameTag) snap.nameTag = ent.nameTag;
      try {
        if (ent.getComponent(EntityComponentTypes.IsBaby)) {
          snap.isBaby = true;
        }
        const col = ent.getComponent(EntityComponentTypes.Color) as EntityColorComponent | undefined;
        if (col !== undefined) snap.color = col.value;
        const vr = ent.getComponent(EntityComponentTypes.Variant) as EntityVariantComponent | undefined;
        if (vr !== undefined) snap.variant = vr.value;
        if (ent.getComponent(EntityComponentTypes.IsSheared)) snap.isSheared = true;
        const eq = captureEquipment(ent);
        if (hasAnyEquipment(eq)) snap.equipment = eq;
      } catch {
        // Optional trait components
      }
      out.push(snap);
    }
  } catch {
    // Ignore unloaded edge
  }
  return out;
}

function classifyUseAction(stack?: ItemStack): number {
  if (!stack) return 1;
  const id = stack.typeId.toLowerCase();
  if (id.includes("shield")) return 3;
  if (id.includes("bow") || id.includes("trident") || id.includes("spear") || id.includes("spyglass") || id.includes("goat_horn")) {
    return 2;
  }
  return 1;
}

function triggerSwing(playerId: string): void {
  if (active && active.playerId === playerId) {
    active.swingTicksRemaining = SWING_DURATION_TICKS;
    if (active.attackTicks[active.attackTicks.length - 1] !== active.tick) {
      active.attackTicks.push(active.tick);
    }
  }
}

function stopMining(): void {
  if (!active) return;
  active.miningBlockKey = "";
  active.miningBlockId = "";
  active.miningSwingsLeft = 0;
}

function ensureHooks(): void {
  if (hooksRegistered) return;
  hooksRegistered = true;

  world.afterEvents.entityHitEntity.subscribe((ev) => {
    if (ev.damagingEntity?.typeId === "minecraft:player") {
      triggerSwing(ev.damagingEntity.id);
      if (active && active.playerId === ev.damagingEntity.id && ev.hitEntity?.isValid) {
        active.mobHits.push({ tick: active.tick, mobId: ev.hitEntity.id });
        try {
          const vel = ev.damagingEntity.getVelocity();
          if (vel.y < -0.1) {
            const hp = ev.hitEntity.location;
            active.critHits.push({
              tick: active.tick,
              pos: { x: Number(hp.x.toFixed(2)), y: Number((hp.y + 1.0).toFixed(2)), z: Number(hp.z.toFixed(2)) }
            });
          }
        } catch {
          // Ignore velocity failure
        }
      }
    }
  });

  world.afterEvents.entityHurt.subscribe((ev) => {
    if (active && ev.hurtEntity?.id === active.playerId) {
      active.hurtTicksRemaining = 10;
    }
  });

  world.afterEvents.entityDie.subscribe((ev) => {
    if (active && ev.deadEntity) {
      active.mobDeaths.push({ tick: active.tick, mobId: ev.deadEntity.id });
    }
  });

  world.afterEvents.entitySpawn.subscribe((ev) => {
    if (!active) return;
    const ent = ev.entity;
    if (!ent || !ent.isValid) return;
    if (ent.typeId === "minecraft:player" || ent.typeId === "mocap:actor" || ent.typeId === "minecraft:xp_orb") {
      return;
    }
    const p = world.getEntity(active.playerId) as Player | undefined;
    if (!p || !p.isValid || ent.dimension.id !== active.dimensionId) return;

    const ep = ent.location;
    const pp = p.location;
    const dist = Math.hypot(ep.x - pp.x, ep.y - pp.y, ep.z - pp.z);
    if (dist > MOB_SCAN_RADIUS) return;

    active.spawnedEntityIds.add(ent.id);

    const isProjectile =
      ent.typeId !== "minecraft:fishing_hook" &&
      (Boolean(ent.getComponent(EntityComponentTypes.Projectile)) ||
        ent.typeId.includes("wind_charge") ||
        ent.typeId === "minecraft:fireworks_rocket");

    if (isProjectile && dist <= 2.6) {
      let v = { x: 0, y: 0, z: 0 };
      try {
        v = ent.getVelocity();
      } catch {
        // Ignore
      }
      const vd = p.getViewDirection();
      const vLen = Math.hypot(v.x, v.y, v.z);
      if (vLen < 0.05) {
        v = { x: vd.x * 1.5, y: vd.y * 1.5, z: vd.z * 1.5 };
      } else {
        const dot = (v.x * vd.x + v.y * vd.y + v.z * vd.z) / vLen;
        if (dot < 0.2) return;
      }
      active.projectiles.push({
        tick: active.tick,
        typeId: ent.typeId,
        pos: {
          x: Number(pp.x.toFixed(3)),
          y: Number((pp.y + 1.52).toFixed(3)),
          z: Number(pp.z.toFixed(3))
        },
        vel: { x: Number(v.x.toFixed(3)), y: Number(v.y.toFixed(3)), z: Number(v.z.toFixed(3)) }
      });
      return;
    }

    if (ent.typeId === "minecraft:item" && dist <= 24.0) {
      const fromBreak = active.recentBreakPositions.some(
        (b) => active!.tick - b.tick <= 2 && Math.hypot(ep.x - b.pos.x, ep.y - b.pos.y, ep.z - b.pos.z) < 2.2
      );
      if (fromBreak) return;
      try {
        const itemComp = ent.getComponent(EntityComponentTypes.Item) as EntityItemComponent | undefined;
        if (!itemComp) return;
        const st = itemComp.itemStack;
        const fromMobDeath = active.mobDeaths.some(
          (md) => active!.tick - md.tick <= 4
        );
        if (fromMobDeath || dist > 4.5) {
          let evVel = { x: 0, y: 0.15, z: 0 };
          try {
            const v = ent.getVelocity();
            evVel = {
              x: Number(v.x.toFixed(3)),
              y: Number(v.y.toFixed(3)),
              z: Number(v.z.toFixed(3))
            };
          } catch { }
          active.itemDrops.push({
            tick: active.tick,
            itemId: st.typeId,
            count: st.amount,
            pos: {
              x: Number(ep.x.toFixed(3)),
              y: Number(ep.y.toFixed(3)),
              z: Number(ep.z.toFixed(3))
            },
            vel: evVel
          });
          return;
        }
        triggerSwing(active.playerId);
        const vd = p.getViewDirection();
        const dropVel: Vec3 = {
          x: Number((vd.x * 0.32).toFixed(3)),
          y: Number((vd.y * 0.32 + 0.1).toFixed(3)),
          z: Number((vd.z * 0.32).toFixed(3))
        };
        active.itemDrops.push({
          tick: active.tick,
          itemId: st.typeId,
          count: st.amount,
          pos: {
            x: Number((pp.x + vd.x * 0.2).toFixed(3)),
            y: Number((pp.y + 1.32 + vd.y * 0.2).toFixed(3)),
            z: Number((pp.z + vd.z * 0.2).toFixed(3))
          },
          vel: dropVel
        });
      } catch {
        // Ignore invalid item stack
      }
    }
  });

  world.afterEvents.entityHitBlock.subscribe((ev) => {
    if (ev.damagingEntity?.typeId === "minecraft:player") {
      triggerSwing(ev.damagingEntity.id);
      if (active && active.playerId === ev.damagingEntity.id) {
        const l = ev.hitBlock.location;
        active.blockHits.push({
          tick: active.tick,
          pos: { x: l.x, y: l.y, z: l.z },
          blockId: ev.hitBlock.typeId
        });
        active.miningBlockKey = posKey(l);
        active.miningBlockId = ev.hitBlock.typeId;
        active.miningSwingsLeft = 3;
      }
    }
  });

  try {
    (world.afterEvents as unknown as {
      playerSwingStart?: {
        subscribe: (cb: (ev: { player?: Player }) => void) => void;
      };
    }).playerSwingStart?.subscribe((ev) => {
      const p = ev?.player;
      if (p && p.typeId === "minecraft:player" && !p.hasTag("mocap_sim")) {
        triggerSwing(p.id);
        if (active && active.playerId === p.id && !active.attackTicks.includes(active.tick)) {
          active.attackTicks.push(active.tick);
        }
      }
    });
  } catch {
    // Ignore on older engine versions without playerSwingStart
  }

  world.afterEvents.itemUse.subscribe((ev) => {
    if (ev.source.typeId === "minecraft:player" && !ev.source.hasTag("mocap_sim")) {
      if (active && ev.source.id === active.playerId && !ev.itemStack.typeId.startsWith("mocap:")) {
        active.itemUseEvents.push({
          tick: active.tick,
          kind: "use",
          item: serializeItem(ev.itemStack)
        });
      }
    }
  });

  world.afterEvents.itemStartUse.subscribe((ev) => {
    if (active && ev.source.id === active.playerId && !ev.itemStack.typeId.startsWith("mocap:")) {
      active.actionState = classifyUseAction(ev.itemStack);
      const last = active.itemUseEvents[active.itemUseEvents.length - 1];
      if (last && last.tick === active.tick && last.kind === "use") {
        active.itemUseEvents.pop();
      }
      active.itemUseEvents.push({
        tick: active.tick,
        kind: "start",
        item: serializeItem(ev.itemStack)
      });
    }
  });

  world.afterEvents.itemStopUse.subscribe((ev) => {
    if (active && ev.source.id === active.playerId) {
      active.actionState = 0;
      active.itemUseEvents.push({ tick: active.tick, kind: "stop" });
    }
  });

  world.afterEvents.itemCompleteUse.subscribe((ev) => {
    if (active && ev.source.id === active.playerId) {
      active.actionState = 0;
      active.itemUseEvents.push({ tick: active.tick, kind: "stop" });
    }
  });

  world.afterEvents.itemReleaseUse.subscribe((ev) => {
    if (active && ev.source.id === active.playerId) {
      active.actionState = 0;
      active.itemUseEvents.push({ tick: active.tick, kind: "release" });
    }
  });

  world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
    if (!active || ev.player.id !== active.playerId) return;
    const faceOffsets: Record<string, Vec3> = {
      Down: { x: 0, y: -1, z: 0 },
      Up: { x: 0, y: 1, z: 0 },
      North: { x: 0, y: 0, z: -1 },
      South: { x: 0, y: 0, z: 1 },
      West: { x: -1, y: 0, z: 0 },
      East: { x: 1, y: 0, z: 0 }
    };
    const d = faceOffsets[ev.blockFace] ?? { x: 0, y: 1, z: 0 };
    const targetPos: Vec3 = {
      x: ev.block.location.x + d.x,
      y: ev.block.location.y + d.y,
      z: ev.block.location.z + d.z
    };
    try {
      const targetBlock = ev.block.dimension.getBlock(targetPos);
      if (targetBlock) {
        const perm = targetBlock.permutation;
        active.pendingPlaceBefore.set(posKey(targetPos), {
          blockId: perm.type.id,
          states: perm.getAllStates()
        });
      }
    } catch {
      // Unloaded edge
    }
  });

  world.afterEvents.playerBreakBlock.subscribe((ev) => {
    if (!active || ev.player.id !== active.playerId) return;
    stopMining();
    triggerSwing(ev.player.id);
    const loc = ev.block.location;
    active.recentBreakPositions.push({ tick: active.tick, pos: { x: loc.x + 0.5, y: loc.y + 0.5, z: loc.z + 0.5 } });
    if (active.recentBreakPositions.length > 24) active.recentBreakPositions.shift();
    const before = ev.brokenBlockPermutation;
    const after = ev.block.permutation;
    active.blockChanges.push({
      tick: active.tick,
      pos: { x: loc.x, y: loc.y, z: loc.z },
      beforeBlockId: before.type.id,
      beforeStates: before.getAllStates(),
      afterBlockId: after.type.id,
      afterStates: after.getAllStates()
    });
  });

  world.afterEvents.playerPlaceBlock.subscribe((ev) => {
    if (!active || ev.player.id !== active.playerId) return;
    triggerSwing(ev.player.id);
    const loc = ev.block.location;
    const key = posKey(loc);
    const beforeSnap = active.pendingPlaceBefore.get(key) ?? {
      blockId: "minecraft:air",
      states: {}
    };
    active.pendingPlaceBefore.delete(key);
    const after = ev.block.permutation;
    active.blockChanges.push({
      tick: active.tick,
      pos: { x: loc.x, y: loc.y, z: loc.z },
      beforeBlockId: beforeSnap.blockId,
      beforeStates: beforeSnap.states,
      afterBlockId: after.type.id,
      afterStates: after.getAllStates()
    });
  });

  world.beforeEvents.explosion.subscribe((ev) => {
    const dimId = ev.dimension.id;
    const srcType = ev.source?.typeId ?? "";
    const isWindCharge = srcType.includes("wind_charge");

    if (active && active.dimensionId === dimId) {
      if (isWindCharge) return;
      const recRef = active;
      const tickAt = recRef.tick;
      const impacted = ev.getImpactedBlocks();
      const snapshots: Array<{
        loc: Vec3;
        beforeBlockId: string;
        beforeStates: Record<string, string | number | boolean>;
      }> = [];
      for (const blk of impacted) {
        try {
          const perm = blk.permutation;
          if (perm.type.id === "minecraft:air") continue;
          const loc = blk.location;
          snapshots.push({
            loc: { x: loc.x, y: loc.y, z: loc.z },
            beforeBlockId: perm.type.id,
            beforeStates: perm.getAllStates()
          });
        } catch {
          // Ignore unloaded edge
        }
      }
      if (snapshots.length > 0) {
        system.runTimeout(() => {
          let sumX = 0;
          let sumY = 0;
          let sumZ = 0;
          let count = 0;
          for (const snap of snapshots) {
            try {
              const blk = ev.dimension.getBlock(snap.loc);
              const afterId = blk?.typeId ?? "minecraft:air";
              if (afterId === snap.beforeBlockId) continue;
              const afterStates = blk ? blk.permutation.getAllStates() : {};
              sumX += snap.loc.x + 0.5;
              sumY += snap.loc.y + 0.5;
              sumZ += snap.loc.z + 0.5;
              count++;
              recRef.recentBreakPositions.push({
                tick: tickAt,
                pos: { x: snap.loc.x + 0.5, y: snap.loc.y + 0.5, z: snap.loc.z + 0.5 }
              });
              if (recRef.recentBreakPositions.length > 64) recRef.recentBreakPositions.shift();
              recRef.blockChanges.push({
                tick: tickAt,
                pos: snap.loc,
                beforeBlockId: snap.beforeBlockId,
                beforeStates: snap.beforeStates,
                afterBlockId: afterId,
                afterStates
              });
            } catch {
              // Ignore unloaded edge
            }
          }
          if (count > 0) {
            recRef.explosions.push({
              tick: tickAt,
              pos: {
                x: Number((sumX / count).toFixed(2)),
                y: Number((sumY / count).toFixed(2)),
                z: Number((sumZ / count).toFixed(2))
              }
            });
          }
        }, 1);
      }
      return;
    }

    if (!isWindCharge && suppressExplosionForPlayback?.(dimId)) {
      ev.setImpactedBlocks([]);
    }
  });
}

export function restoreBlocks(dimensionId: string, changes: BlockChange[]): void {
  if (changes.length === 0) return;
  const dim = world.getDimension(dimensionId);
  for (let i = changes.length - 1; i >= 0; i--) {
    const ch = changes[i];
    try {
      const blk = dim.getBlock(ch.pos);
      if (!blk) continue;
      const perm = BlockPermutation.resolve(ch.beforeBlockId, ch.beforeStates);
      blk.setPermutation(perm);
    } catch {
      // Skip out-of-bounds or unloaded chunks cleanly
    }
  }
}

export function isRecording(): boolean {
  return active !== undefined;
}

export function getLastRecording(): MocapRecording | undefined {
  return lastCompleted;
}

export function startRecording(player: Player): boolean {
  if (active) return false;
  ensureHooks();

  const loc = player.location;
  const initRot = player.getRotation();
  const state: ActiveRecorder = {
    playerId: player.id,
    dimensionId: player.dimension.id,
    runId: 0,
    tick: 0,
    idleTick: 0,
    frames: [],
    blockChanges: [],
    explosions: [],
    blockHits: [],
    mobHits: [],
    mobDeaths: [],
    critHits: [],
    projectiles: [],
    itemDrops: [],
    itemUseEvents: [],
    attackTicks: [],
    recentBreakPositions: [],
    spawnedEntityIds: new Set(),
    pendingPlaceBefore: new Map(),
    lastPos: { x: loc.x, y: loc.y, z: loc.z },
    prevYaw: initRot.y,
    yawDelta: 0,
    strafe: 0,
    wasOnGround: player.isOnGround,
    lastVelY: 0,
    landTicksRemaining: 0,
    bodyYaw: initRot.y,
    limbSwing: 0,
    limbSwingAmount: 0,
    swingTicksRemaining: 0,
    actionState: 0,
    hurtTicksRemaining: 0,
    miningBlockKey: "",
    miningBlockId: "",
    miningSwingsLeft: 0
  };

  state.runId = system.runInterval(() => {
    if (!active) return;
    const p = world.getEntity(active.playerId) as Player | undefined;
    if (!p) {
      stopRecording();
      return;
    }

    const pos = p.location;
    const rot = p.getRotation();
    const dx = pos.x - active.lastPos.x;
    const dz = pos.z - active.lastPos.z;
    const dist = Math.hypot(dx, dz);
    active.lastPos = { x: pos.x, y: pos.y, z: pos.z };

    // Continuous mining check while player holds left-click on same block
    if (active.miningSwingsLeft > 0 && active.swingTicksRemaining === 0) {
      try {
        const hit = p.getBlockFromViewDirection({ maxDistance: 6 });
        if (hit && posKey(hit.block.location) === active.miningBlockKey) {
          active.miningSwingsLeft--;
          active.swingTicksRemaining = SWING_DURATION_TICKS;
          const bl = hit.block.location;
          active.blockHits.push({
            tick: active.tick,
            pos: { x: bl.x, y: bl.y, z: bl.z },
            blockId: hit.block.typeId
          });
        } else {
          stopMining();
        }
      } catch {
        stopMining();
      }
    }

    // Angular velocity & torso twist
    const rawYawDelta = ((rot.y - active.prevYaw + 540) % 360) - 180;
    active.prevYaw = rot.y;
    active.yawDelta = Math.max(-45, Math.min(45, active.yawDelta + (rawYawDelta - active.yawDelta) * 0.45));

    // Strafe banking (-1 left, +1 right)
    const rad = (rot.y * Math.PI) / 180;
    const rightDot = dx * -Math.cos(rad) + dz * -Math.sin(rad);
    const rawStrafe = dist > 0.01 ? Math.max(-1, Math.min(1, rightDot / Math.max(0.05, dist))) : 0;
    active.strafe += (rawStrafe - active.strafe) * 0.35;

    // Landing impact squat (4 ticks decay)
    let curVel: Vec3 = { x: 0, y: 0, z: 0 };
    try {
      curVel = p.getVelocity();
    } catch {
      curVel = { x: 0, y: 0, z: 0 };
    }
    const curVelY = curVel.y;
    if (!active.wasOnGround && p.isOnGround && active.lastVelY < -0.15) {
      active.landTicksRemaining = 4;
    }
    active.wasOnGround = p.isOnGround;
    active.lastVelY = curVelY;
    const landImpact = active.landTicksRemaining > 0 ? active.landTicksRemaining / 4 : 0;
    if (active.landTicksRemaining > 0) active.landTicksRemaining--;

    // Smooth head-vs-body turn lag matching vanilla player clamped torso tracking
    let yawDiff = ((rot.y - active.bodyYaw + 540) % 360) - 180;
    const followRate = dist > 0.02 ? 0.35 : 0.08;
    active.bodyYaw += yawDiff * followRate;
    yawDiff = ((rot.y - active.bodyYaw + 540) % 360) - 180;
    if (yawDiff > 48) {
      active.bodyYaw = rot.y - 48;
      yawDiff = 48;
    } else if (yawDiff < -48) {
      active.bodyYaw = rot.y + 48;
      yawDiff = -48;
    }

    // Natural 1:1 block stride matching vanilla query.modified_distance_moved * 38.17
    let targetAmount = Math.min(1.0, dist * 4.2);
    if (dist < 0.002) targetAmount = 0.0;
    active.limbSwingAmount += (targetAmount - active.limbSwingAmount) * 0.4;
    if (active.limbSwingAmount < 0.002) {
      active.limbSwingAmount = 0.0;
      active.limbSwing = 0.0;
    } else {
      active.limbSwing += dist;
    }

    let swingProgress = 0.0;
    if (active.swingTicksRemaining > 0) {
      swingProgress = 1.0 - (active.swingTicksRemaining - 1) / SWING_DURATION_TICKS;
      active.swingTicksRemaining--;
    }

    const isHurt = active.hurtTicksRemaining > 0;
    if (active.hurtTicksRemaining > 0) {
      active.hurtTicksRemaining--;
    }

    const eqSnap = captureEquipment(p);
    let effectiveAction = active.actionState;
    const hasOffShield = eqSnap.offhand?.typeId === "minecraft:shield";
    const hasMainShield = eqSnap.mainhand?.typeId === "minecraft:shield";
    if (effectiveAction === 3 || (p.isSneaking && (hasOffShield || hasMainShield))) {
      effectiveAction = hasOffShield ? 3 : hasMainShield ? 4 : 0;
    } else if (effectiveAction === 0 && eqSnap.mainhand?.typeId === "minecraft:fishing_rod") {
      effectiveAction = 5;
    }

    const onFireComp = p.getComponent(EntityComponentTypes.OnFire) as
      | EntityOnFireComponent
      | undefined;

    active.frames.push({
      pos: { x: Number(pos.x.toFixed(4)), y: Number(pos.y.toFixed(4)), z: Number(pos.z.toFixed(4)) },
      rot: { x: Number(rot.x.toFixed(2)), y: Number(rot.y.toFixed(2)) },
      velocity: {
        x: Number(curVel.x.toFixed(4)),
        y: Number(curVel.y.toFixed(4)),
        z: Number(curVel.z.toFixed(4))
      },
      bodyYaw: Number(active.bodyYaw.toFixed(2)),
      headYawOffset: Number(yawDiff.toFixed(2)),
      yawDelta: Number(active.yawDelta.toFixed(2)),
      strafe: Number(active.strafe.toFixed(3)),
      landImpact: Number(landImpact.toFixed(3)),
      idleTick: active.idleTick,
      limbSwing: Number(active.limbSwing.toFixed(4)),
      limbSwingAmount: Number(active.limbSwingAmount.toFixed(4)),
      swingProgress: Number(swingProgress.toFixed(4)),
      flags: {
        isSneaking: p.isSneaking,
        isSprinting: p.isSprinting,
        isSwimming: p.isSwimming,
        isFlying: p.isFlying,
        isRiding: Boolean(p.getComponent(EntityComponentTypes.Riding)),
        isGliding: Boolean(p.isGliding),
        isOnGround: p.isOnGround,
        isOnFire: Boolean(onFireComp),
        actionState: effectiveAction,
        isHurt
      },
      equipment: eqSnap,
      mobs: captureNearbyMobs(p, pos)
    });

    active.idleTick++;
    active.tick++;
  }, 1);

  active = state;
  return true;
}

export function stopRecording(): MocapRecording | undefined {
  if (!active) return undefined;
  system.clearRun(active.runId);
  const finished: MocapRecording = {
    name: "__unsaved__",
    dimensionId: active.dimensionId,
    frames: active.frames,
    blockChanges: active.blockChanges,
    explosions: active.explosions,
    blockHits: active.blockHits,
    mobHits: active.mobHits,
    mobDeaths: active.mobDeaths,
    critHits: active.critHits,
    projectiles: active.projectiles,
    itemDrops: active.itemDrops,
    itemUseEvents: active.itemUseEvents,
    attackTicks: active.attackTicks
  };
  restoreBlocks(finished.dimensionId, finished.blockChanges);
  try {
    const dim = world.getDimension(finished.dimensionId);
    for (const ex of finished.explosions ?? []) {
      dim.runCommand(`kill @e[type=item,x=${ex.pos.x.toFixed(1)},y=${ex.pos.y.toFixed(1)},z=${ex.pos.z.toFixed(1)},r=10]`);
      dim.runCommand(`kill @e[type=tnt,x=${ex.pos.x.toFixed(1)},y=${ex.pos.y.toFixed(1)},z=${ex.pos.z.toFixed(1)},r=16]`);
    }
  } catch {
    // Ignore explosion cleanup
  }
  for (const id of active.spawnedEntityIds) {
    try {
      const ent = world.getEntity(id);
      if (ent?.isValid) ent.remove();
    } catch {
      // Ignore already gone
    }
  }
  active = undefined;
  lastCompleted = finished;
  return finished;
}

export function saveLastRecording(name: string, isStudioClip = false): MocapRecording | undefined {
  if (!lastCompleted) return undefined;
  lastCompleted.name = name;
  lastCompleted.isStudioClip = isStudioClip;
  saveRecording(lastCompleted);
  return lastCompleted;
}
