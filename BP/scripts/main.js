// src/main.ts
import { system as system4, world as world5 } from "@minecraft/server";

// src/recorder.ts
import {
  BlockPermutation,
  BlockTypes,
  EntityComponentTypes,
  EquipmentSlot,
  ItemComponentTypes,
  system,
  world as world2
} from "@minecraft/server";

// src/storage.ts
import { world } from "@minecraft/server";
var CHUNK_SIZE = 3e4;
var REC_INDEX_KEY = "mocap:rec_index";
var REC_META_KEY = "mocap:rec_meta";
var SCENE_INDEX_KEY = "mocap:scene_index";
var SCENE_META_KEY = "mocap:scene_meta";
function readIndex(key) {
  const raw = world.getDynamicProperty(key);
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function writeIndex(key, names) {
  const unique = Array.from(new Set(names));
  world.setDynamicProperty(key, JSON.stringify(unique));
}
function readMetaMap(key) {
  const raw = world.getDynamicProperty(key);
  if (typeof raw !== "string" || !raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}
function writeMetaMap(key, map) {
  world.setDynamicProperty(key, JSON.stringify(map));
}
function setChunkedJson(prefix, name, data) {
  const countKey = `${prefix}:${name}:count`;
  const oldCount = Number(world.getDynamicProperty(countKey) ?? 0);
  const serialized = JSON.stringify(data);
  const totalChunks = Math.max(1, Math.ceil(serialized.length / CHUNK_SIZE));
  for (let i = 0; i < totalChunks; i++) {
    const slice = serialized.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
    world.setDynamicProperty(`${prefix}:${name}:c${i}`, slice);
  }
  for (let i = totalChunks; i < oldCount; i++) {
    world.setDynamicProperty(`${prefix}:${name}:c${i}`, void 0);
  }
  world.setDynamicProperty(countKey, totalChunks);
}
function getChunkedJson(prefix, name) {
  const count = world.getDynamicProperty(`${prefix}:${name}:count`);
  if (typeof count !== "number" || count <= 0) return void 0;
  let full = "";
  for (let i = 0; i < count; i++) {
    const chunk = world.getDynamicProperty(`${prefix}:${name}:c${i}`);
    if (typeof chunk !== "string") return void 0;
    full += chunk;
  }
  try {
    return JSON.parse(full);
  } catch {
    return void 0;
  }
}
function deleteChunked(prefix, name) {
  const countKey = `${prefix}:${name}:count`;
  const count = Number(world.getDynamicProperty(countKey) ?? 0);
  for (let i = 0; i < count; i++) {
    world.setDynamicProperty(`${prefix}:${name}:c${i}`, void 0);
  }
  world.setDynamicProperty(countKey, void 0);
}
function saveRecording(rec) {
  setChunkedJson("mocap:rec", rec.name, rec);
  const names = readIndex(REC_INDEX_KEY);
  names.push(rec.name);
  writeIndex(REC_INDEX_KEY, names);
  const metaMap = readMetaMap(REC_META_KEY);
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
function loadRecording(name) {
  return getChunkedJson("mocap:rec", name);
}
function getRecordingMeta(name) {
  const metaMap = readMetaMap(REC_META_KEY);
  if (metaMap[name]) return metaMap[name];
  const r = loadRecording(name);
  if (!r) return void 0;
  const meta = {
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
function deleteRecording(name) {
  const names = readIndex(REC_INDEX_KEY);
  if (!names.includes(name)) return false;
  deleteChunked("mocap:rec", name);
  writeIndex(
    REC_INDEX_KEY,
    names.filter((n) => n !== name)
  );
  const metaMap = readMetaMap(REC_META_KEY);
  delete metaMap[name];
  writeMetaMap(REC_META_KEY, metaMap);
  return true;
}
function renameRecording(oldName, newName) {
  const clean = newName.trim();
  if (!clean || clean === oldName) return false;
  const rec = loadRecording(oldName);
  if (!rec) return false;
  const oldActor = rec.actorName;
  deleteChunked("mocap:rec", oldName);
  const names = readIndex(REC_INDEX_KEY).filter((n) => n !== oldName);
  writeIndex(REC_INDEX_KEY, names);
  const metaMap = readMetaMap(REC_META_KEY);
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
function listRecordings() {
  return readIndex(REC_INDEX_KEY);
}
function listSingleRecordings() {
  const names = readIndex(REC_INDEX_KEY);
  const metaMap = readMetaMap(REC_META_KEY);
  let dirty = false;
  const singles = [];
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
function saveScene(scene) {
  setChunkedJson("mocap:scene", scene.name, scene);
  const names = readIndex(SCENE_INDEX_KEY);
  names.push(scene.name);
  writeIndex(SCENE_INDEX_KEY, names);
  const sMeta = readMetaMap(SCENE_META_KEY);
  sMeta[scene.name] = scene.tracks.length;
  writeMetaMap(SCENE_META_KEY, sMeta);
}
function loadScene(name) {
  return getChunkedJson("mocap:scene", name);
}
function getSceneTrackCount(name) {
  const sMeta = readMetaMap(SCENE_META_KEY);
  if (typeof sMeta[name] === "number") return sMeta[name];
  const sc = loadScene(name);
  const len = sc?.tracks.length ?? 0;
  sMeta[name] = len;
  writeMetaMap(SCENE_META_KEY, sMeta);
  return len;
}
function deleteScene(name) {
  const names = readIndex(SCENE_INDEX_KEY);
  if (!names.includes(name)) return false;
  deleteChunked("mocap:scene", name);
  writeIndex(
    SCENE_INDEX_KEY,
    names.filter((n) => n !== name)
  );
  const sMeta = readMetaMap(SCENE_META_KEY);
  delete sMeta[name];
  writeMetaMap(SCENE_META_KEY, sMeta);
  return true;
}
function renameScene(oldName, newName) {
  const clean = newName.trim();
  if (!clean || clean === oldName) return false;
  const sc = loadScene(oldName);
  if (!sc) return false;
  deleteScene(oldName);
  sc.name = clean;
  saveScene(sc);
  return true;
}
function listScenes() {
  return readIndex(SCENE_INDEX_KEY);
}
function clearAllSingleRecordings() {
  const singles = listSingleRecordings();
  let removed = 0;
  for (const name of singles) {
    if (deleteRecording(name)) removed++;
  }
  return removed;
}
function clearAllStudios() {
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

// src/recorder.ts
var SLOTS = [
  ["mainhand", EquipmentSlot.Mainhand],
  ["offhand", EquipmentSlot.Offhand],
  ["head", EquipmentSlot.Head],
  ["chest", EquipmentSlot.Chest],
  ["legs", EquipmentSlot.Legs],
  ["feet", EquipmentSlot.Feet]
];
var EXCLUDED_MOB_TYPES = [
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
var SWING_DURATION_TICKS = 6;
var MOB_SCAN_RADIUS = 24;
var MAX_MOBS_PER_FRAME = 24;
var active;
var lastCompleted;
var hooksRegistered = false;
var suppressExplosionForPlayback;
function setPlaybackExplosionSuppressor(fn) {
  suppressExplosionForPlayback = fn;
  ensureHooks();
}
function posKey(pos) {
  return `${Math.floor(pos.x)},${Math.floor(pos.y)},${Math.floor(pos.z)}`;
}
function serializeItem(stack) {
  if (!stack) return void 0;
  let glint = false;
  const enchList = [];
  try {
    const ench = stack.getComponent(ItemComponentTypes.Enchantable);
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
function captureEquipment(ent) {
  const out = {};
  try {
    const eq = ent.getComponent(EntityComponentTypes.Equippable);
    if (!eq) return out;
    for (const [key, slot] of SLOTS) {
      const st = eq.getEquipment(slot);
      if (st && st.typeId.startsWith("mocap:")) {
        out[key] = void 0;
      } else {
        out[key] = serializeItem(st);
      }
    }
  } catch {
  }
  return out;
}
function hasAnyEquipment(eq) {
  return Boolean(eq.mainhand || eq.offhand || eq.head || eq.chest || eq.legs || eq.feet);
}
function captureNearbyMobs(player, center) {
  const out = [];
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
      if (!ent.isValid || ent.hasTag("mocap_static_npc") || ent.typeId === "mocap:actor" || ent.hasTag("mocap_mob") || ent.hasTag("mocap_dying") || ent.hasTag("mocap_temp") || ent.hasTag("mocap_sim")) continue;
      const p = ent.location;
      const r = ent.getRotation();
      const snap = {
        id: ent.id,
        typeId: ent.typeId,
        pos: { x: Number(p.x.toFixed(3)), y: Number(p.y.toFixed(3)), z: Number(p.z.toFixed(3)) },
        rot: { x: Number(r.x.toFixed(1)), y: Number(r.y.toFixed(1)) }
      };
      if (ent.nameTag) snap.nameTag = ent.nameTag;
      try {
        if (ent.getComponent(EntityComponentTypes.IsBaby)) snap.isBaby = true;
        const col = ent.getComponent(EntityComponentTypes.Color);
        if (col !== void 0) snap.color = col.value;
        const vr = ent.getComponent(EntityComponentTypes.Variant);
        if (vr !== void 0) snap.variant = vr.value;
        const mv = ent.getComponent("minecraft:mark_variant");
        if (mv !== void 0) snap.markVariant = mv.value;
        if (ent.getComponent(EntityComponentTypes.IsSheared)) snap.isSheared = true;
        if (ent.getComponent("minecraft:is_saddled")) snap.isSaddled = true;
        if (ent.getComponent("minecraft:is_tamed")) snap.isTamed = true;
        if (ent.getComponent(EntityComponentTypes.OnFire)) snap.isOnFire = true;
        const eq = captureEquipment(ent);
        if (hasAnyEquipment(eq)) snap.equipment = eq;
      } catch {
      }
      out.push(snap);
    }
  } catch {
  }
  return out;
}
// action_state map (mocap:action_state, 0..9)
// 0 none | 1 eat/drink | 2 bow | 3 shield(off) | 4 shield(main) | 5 fishing
// 6 trident | 7 crossbow | 8 spyglass | 9 goat horn
function classifyUseAction(stack) {
  if (!stack) return 1;
  const id = stack.typeId.toLowerCase();
  if (id.includes("shield")) return 3;
  if (id === "minecraft:crossbow") return 7;
  if (id === "minecraft:bow") return 2;
  if (id.includes("trident") || id.includes("spear")) return 6;
  if (id.includes("spyglass")) return 8;
  if (id.includes("goat_horn")) return 9;
  return 1;
}
// ticks until the item is "fully drawn" (0 = no progress concept)
function useFullTicks(state) {
  if (state === 2) return 20;
  if (state === 6) return 10;
  if (state === 7) return 25;
  return 0;
}
// Fallback sprint inference from real horizontal speed (blocks/tick).
// Vanilla walk = 0.2158 b/t, sprint = 1.3x. Speed/Slowness aware, ignores riding/gliding.
function inferSprintFromSpeed(p, vel) {
  try {
    if (p.isSneaking || p.isSwimming || p.isFlying || p.isGliding || !p.isOnGround) return false;
    if (p.getComponent("minecraft:riding")) return false;
    const spd = p.getEffect("speed");
    const slow = p.getEffect("slowness");
    let walk = 0.2158;
    if (spd) walk *= 1 + 0.2 * (spd.amplifier + 1);
    if (slow) walk *= Math.max(0.05, 1 - 0.15 * (slow.amplifier + 1));
    return Math.hypot(vel.x, vel.z) > walk * 1.15;
  } catch {
    return false;
  }
}
function triggerSwing(playerId) {
  if (active && active.playerId === playerId) {
    active.swingTicksRemaining = SWING_DURATION_TICKS;
    if (active.attackTicks[active.attackTicks.length - 1] !== active.tick) {
      active.attackTicks.push(active.tick);
    }
  }
}
function stopMining() {
  if (!active) return;
  active.miningBlockKey = "";
  active.miningBlockId = "";
  active.miningSwingsLeft = 0;
}
function ensureHooks() {
  if (hooksRegistered) return;
  hooksRegistered = true;
  world2.afterEvents.entityHitEntity.subscribe((ev) => {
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
              pos: { x: Number(hp.x.toFixed(2)), y: Number((hp.y + 1).toFixed(2)), z: Number(hp.z.toFixed(2)) }
            });
          }
        } catch {
        }
      }
    }
  });
  world2.afterEvents.entityHurt.subscribe((ev) => {
    if (active && ev.hurtEntity?.id === active.playerId) {
      active.hurtTicksRemaining = 10;
    }
  });
  world2.afterEvents.entityDie.subscribe((ev) => {
    if (active && ev.deadEntity) {
      active.mobDeaths.push({ tick: active.tick, mobId: ev.deadEntity.id });
    }
  });
  world2.afterEvents.entitySpawn.subscribe((ev) => {
    if (!active) return;
    const ent = ev.entity;
    if (!ent || !ent.isValid) return;
    if (ent.typeId === "minecraft:player" || ent.typeId === "mocap:actor" || ent.typeId === "minecraft:xp_orb") {
      return;
    }
    const p = world2.getEntity(active.playerId);
    if (!p || !p.isValid || ent.dimension.id !== active.dimensionId) return;
    const ep = ent.location;
    const pp = p.location;
    const dist = Math.hypot(ep.x - pp.x, ep.y - pp.y, ep.z - pp.z);
    if (dist > MOB_SCAN_RADIUS) return;
    active.spawnedEntityIds.add(ent.id);
    const isProjectile = ent.typeId !== "minecraft:fishing_hook" && (Boolean(ent.getComponent(EntityComponentTypes.Projectile)) || ent.typeId.includes("wind_charge") || ent.typeId === "minecraft:fireworks_rocket");
    if (isProjectile && dist <= 3.5) {
      let v = { x: 0, y: 0, z: 0 };
      try {
        v = ent.getVelocity();
      } catch {
      }
      const vd = p.getViewDirection();
      const vLen = Math.hypot(v.x, v.y, v.z);
      if (vLen >= 0.05) {
        const dot = (v.x * vd.x + v.y * vd.y + v.z * vd.z) / vLen;
        if (dot < 0.15) return;
      }
      const entry = {
        tick: active.tick,
        typeId: ent.typeId,
        pos: {
          x: Number(ep.x.toFixed(4)),
          y: Number(ep.y.toFixed(4)),
          z: Number(ep.z.toFixed(4))
        },
        vel: vLen >= 0.05 ? {
          x: Number(v.x.toFixed(4)),
          y: Number(v.y.toFixed(4)),
          z: Number(v.z.toFixed(4))
        } : {
          x: Number((vd.x * 2.4).toFixed(4)),
          y: Number((vd.y * 2.4).toFixed(4)),
          z: Number((vd.z * 2.4).toFixed(4))
        }
      };
      active.projectiles.push(entry);
      if (vLen < 0.05) {
        system.runTimeout(() => {
          try {
            if (!ent.isValid) return;
            const v2 = ent.getVelocity();
            if (Math.hypot(v2.x, v2.y, v2.z) >= 0.05) {
              entry.vel = {
                x: Number(v2.x.toFixed(4)),
                y: Number(v2.y.toFixed(4)),
                z: Number(v2.z.toFixed(4))
              };
            }
          } catch {
          }
        }, 1);
      }
      return;
    }
        if (ent.typeId === "minecraft:item" && dist <= 24) {
      const fromBreak = active.recentBreakPositions.some(
        (b) => active.tick - b.tick <= 2 && Math.hypot(ep.x - b.pos.x, ep.y - b.pos.y, ep.z - b.pos.z) < 2.2
      );
      if (fromBreak) return;
      try {
        const itemComp = ent.getComponent(EntityComponentTypes.Item);
        if (!itemComp) return;
        const st = itemComp.itemStack;
        const fromMobDeath = active.mobDeaths.some(
          (md) => active.tick - md.tick <= 4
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
          } catch {
          }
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
        const dropVel = {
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
      }
    }
  });
  try {
    world2.afterEvents.playerSwingStart?.subscribe((ev) => {
      if (ev.player?.typeId === "minecraft:player" && !ev.player.hasTag("mocap_sim")) {
        triggerSwing(ev.player.id);
      }
    });
  } catch {}
  world2.afterEvents.entityHitBlock.subscribe((ev) => {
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
        active.miningSwingsLeft = 10;
      }
    }
  });
  world2.afterEvents.itemUse.subscribe((ev) => {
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
  world2.afterEvents.itemStartUse.subscribe((ev) => {
    if (active && ev.source.id === active.playerId && !ev.itemStack.typeId.startsWith("mocap:")) {
      active.actionState = classifyUseAction(ev.itemStack);
      active.useStartTick = active.tick;
      active.useItemId = ev.itemStack.typeId;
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
  world2.afterEvents.itemStopUse.subscribe((ev) => {
    if (active && ev.source.id === active.playerId) {
      active.actionState = 0;
      active.itemUseEvents.push({ tick: active.tick, kind: "stop" });
    }
  });
  world2.afterEvents.itemCompleteUse.subscribe((ev) => {
    if (active && ev.source.id === active.playerId) {
      active.actionState = 0;
      active.itemUseEvents.push({ tick: active.tick, kind: "stop" });
    }
  });
  world2.afterEvents.itemReleaseUse.subscribe((ev) => {
    if (active && ev.source.id === active.playerId) {
      active.actionState = 0;
      active.itemUseEvents.push({ tick: active.tick, kind: "release", drawTicks: active.tick - (active.useStartTick ?? active.tick) });
      if (ev.itemStack?.typeId === "minecraft:trident") triggerSwing(active.playerId);
      active.useItemId = "";
    }
  });
  world2.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
    if (!active || ev.player.id !== active.playerId) return;
    const faceOffsets = {
      Down: { x: 0, y: -1, z: 0 },
      Up: { x: 0, y: 1, z: 0 },
      North: { x: 0, y: 0, z: -1 },
      South: { x: 0, y: 0, z: 1 },
      West: { x: -1, y: 0, z: 0 },
      East: { x: 1, y: 0, z: 0 }
    };
    const d = faceOffsets[ev.blockFace] ?? { x: 0, y: 1, z: 0 };
    const targetPos = {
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
    }
  });
  world2.afterEvents.playerBreakBlock.subscribe((ev) => {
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
  world2.afterEvents.playerPlaceBlock.subscribe((ev) => {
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
  world2.beforeEvents.explosion.subscribe((ev) => {
    const dimId = ev.dimension.id;
    const srcType = ev.source?.typeId ?? "";
    const isWindCharge = srcType.includes("wind_charge");
    if (active && active.dimensionId === dimId) {
      if (isWindCharge) {
        try {
          const sp = ev.source?.location ?? world2.getEntity(active.playerId)?.location;
          if (sp) {
            active.explosions.push({
              tick: active.tick,
              kind: "wind",
              pos: {
                x: Number(sp.x.toFixed(2)),
                y: Number(sp.y.toFixed(2)),
                z: Number(sp.z.toFixed(2))
              }
            });
          }
        } catch {
        }
        return;
      }
      const recRef = active;
      const tickAt = recRef.tick;
      const impacted = ev.getImpactedBlocks();
      const snapshots = [];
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
            }
          }
          if (count > 0) {
            recRef.explosions.push({
              tick: tickAt,
              kind: "tnt",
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
function restoreBlocks(dimensionId, changes) {
  if (changes.length === 0) return;
  const dim = world2.getDimension(dimensionId);
  for (let i = changes.length - 1; i >= 0; i--) {
    const ch = changes[i];
    try {
      const blk = dim.getBlock(ch.pos);
      if (!blk) continue;
      const perm = BlockPermutation.resolve(ch.beforeBlockId, ch.beforeStates);
      blk.setPermutation(perm);
    } catch {
    }
  }
}
function isRecording() {
  return active !== void 0;
}
function getLastRecording() {
  return lastCompleted;
}
function startRecording(player) {
  if (active) return false;
  ensureHooks();
  const loc = player.location;
  const initRot = player.getRotation();
  const state = {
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
    spawnedEntityIds: /* @__PURE__ */ new Set(),
    pendingPlaceBefore: /* @__PURE__ */ new Map(),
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
    useStartTick: 0,
    useItemId: "",
    sprintHoldTicks: 0,
    sneakHoldTicks: 0,
    miningBlockKey: "",
    miningBlockId: "",
    miningSwingsLeft: 0
  };
  state.runId = system.runInterval(() => {
    if (!active) return;
    const p = world2.getEntity(active.playerId);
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
    const rawYawDelta = (rot.y - active.prevYaw + 540) % 360 - 180;
    active.prevYaw = rot.y;
    active.yawDelta = Math.max(-45, Math.min(45, active.yawDelta + (rawYawDelta - active.yawDelta) * 0.45));
    const rad = rot.y * Math.PI / 180;
    const rightDot = dx * -Math.cos(rad) + dz * -Math.sin(rad);
    const rawStrafe = dist > 0.01 ? Math.max(-1, Math.min(1, rightDot / Math.max(0.05, dist))) : 0;
    active.strafe += (rawStrafe - active.strafe) * 0.35;
    let curVel = { x: 0, y: 0, z: 0 };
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
    let yawDiff = (rot.y - active.bodyYaw + 540) % 360 - 180;
    if (dist > 0.015) {
      active.bodyYaw += yawDiff * 0.35;
      yawDiff = (rot.y - active.bodyYaw + 540) % 360 - 180;
    }
    if (yawDiff > 50) {
      active.bodyYaw = rot.y - 50;
      yawDiff = 50;
    } else if (yawDiff < -50) {
      active.bodyYaw = rot.y + 50;
      yawDiff = -50;
    }
    let targetAmount = 0;
    if (p.isFlying) {
      targetAmount = 0;
    } else if (!p.isOnGround && !p.isSwimming) {
      targetAmount = dist > 0.005 ? Math.min(0.65, dist * 2.5) : 0;
    } else if (dist > 0.004) {
      targetAmount = Math.min(1, dist * 4.0);
    }
    const amtRate = targetAmount > active.limbSwingAmount ? 0.4 : 0.5;
    active.limbSwingAmount += (targetAmount - active.limbSwingAmount) * amtRate;
    if (active.limbSwingAmount < 0.015 && targetAmount === 0) {
      active.limbSwingAmount = 0;
    } else if (active.limbSwingAmount > 0.01) {
      active.limbSwing += active.limbSwingAmount;
    }
    let swingProgress = 0;
    if (active.swingTicksRemaining > 0) {
      swingProgress = 1 - (active.swingTicksRemaining - 1) / SWING_DURATION_TICKS;
      active.swingTicksRemaining--;
    }
    const isHurt = active.hurtTicksRemaining > 0;
    if (active.hurtTicksRemaining > 0) {
      active.hurtTicksRemaining--;
    }
    const eqSnap = captureEquipment(p);
    if (active.actionState !== 0 && active.useItemId && eqSnap.mainhand?.typeId !== active.useItemId && eqSnap.offhand?.typeId !== active.useItemId) {
      active.actionState = 0;
      active.useItemId = "";
    }
    let effectiveAction = active.actionState;
    const hasOffShield = eqSnap.offhand?.typeId === "minecraft:shield";
    const hasMainShield = eqSnap.mainhand?.typeId === "minecraft:shield";
    if (effectiveAction === 3 || p.isSneaking && (hasOffShield || hasMainShield)) {
      effectiveAction = hasOffShield ? 3 : hasMainShield ? 4 : 0;
    } else if (effectiveAction === 0 && eqSnap.mainhand?.typeId === "minecraft:fishing_rod") {
      effectiveAction = 5;
    }
    const onFireComp = p.getComponent(EntityComponentTypes.OnFire);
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
      useProgress: (() => {
        const full = useFullTicks(effectiveAction);
        if (!full) return 0;
        return Number(Math.max(0, Math.min(1, (active.tick - (active.useStartTick ?? active.tick)) / full)).toFixed(3));
      })(),
      flags: (() => {
        const rawSprint = Boolean(p.isSprinting) || (customKeybindProfile && inferSprintFromSpeed(p, curVel));
        if (rawSprint) active.sprintHoldTicks = 2;
        else if (active.sprintHoldTicks > 0) active.sprintHoldTicks--;
        const effectiveSprint = Boolean(p.isSprinting) || active.sprintHoldTicks > 0;

        if (p.isSneaking) active.sneakHoldTicks = 1;
        else if (active.sneakHoldTicks > 0) active.sneakHoldTicks--;
        const effectiveSneak = Boolean(p.isSneaking) || active.sneakHoldTicks > 0;

        return {
          isSneaking: effectiveSneak,
          isSprinting: effectiveSprint,
          isSwimming: p.isSwimming,
          isInWater: Boolean(p.isInWater),
          isFlying: p.isFlying,
          isRiding: Boolean(p.getComponent(EntityComponentTypes.Riding)),
          isGliding: Boolean(p.isGliding),
          isOnGround: p.isOnGround,
          isOnFire: Boolean(onFireComp),
          actionState: effectiveAction,
          isHurt
        };
      })(),
      equipment: eqSnap,
      mobs: captureNearbyMobs(p, pos)
    });
    active.idleTick++;
    active.tick++;
  }, 1);
  active = state;
  return true;
}
function stopRecording() {
  if (!active) return void 0;
  system.clearRun(active.runId);
  const finished = {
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
    const dim = world2.getDimension(finished.dimensionId);
    for (const ex of finished.explosions ?? []) {
      dim.runCommand(`kill @e[type=item,x=${ex.pos.x.toFixed(1)},y=${ex.pos.y.toFixed(1)},z=${ex.pos.z.toFixed(1)},r=10]`);
      dim.runCommand(`kill @e[type=tnt,x=${ex.pos.x.toFixed(1)},y=${ex.pos.y.toFixed(1)},z=${ex.pos.z.toFixed(1)},r=16]`);
    }
  } catch {
  }
  for (const id of active.spawnedEntityIds) {
    try {
      const ent = world2.getEntity(id);
      if (ent?.isValid) ent.remove();
    } catch {
    }
  }
  active = void 0;
  lastCompleted = finished;
  return finished;
}
function saveLastRecording(name, isStudioClip = false) {
  if (!lastCompleted) return void 0;
  lastCompleted.name = name;
  lastCompleted.isStudioClip = isStudioClip;
  saveRecording(lastCompleted);
  return lastCompleted;
}

// src/player.ts
import {
  BlockPermutation as BlockPermutation2,
  EnchantmentTypes,
  EntityComponentTypes as EntityComponentTypes2,
  EntityDamageCause,
  EquipmentSlot as EquipmentSlot2,
  GameMode,
  ItemComponentTypes as ItemComponentTypes2,
  ItemStack as ItemStack2,
  system as system2,
  world as world3
} from "@minecraft/server";
import {
  LookDuration,
  spawnSimulatedPlayer
} from "@minecraft/server-gametest";
var SLOTS2 = [
  ["mainhand", EquipmentSlot2.Mainhand, "slot.weapon.mainhand"],
  ["offhand", EquipmentSlot2.Offhand, "slot.weapon.offhand"],
  ["head", EquipmentSlot2.Head, "slot.armor.head"],
  ["chest", EquipmentSlot2.Chest, "slot.armor.chest"],
  ["legs", EquipmentSlot2.Legs, "slot.armor.legs"],
  ["feet", EquipmentSlot2.Feet, "slot.armor.feet"]
];
var NON_LIVING_MOB_TYPES = /* @__PURE__ */ new Set([
  "minecraft:armor_stand",
  "minecraft:fishing_hook",
  "minecraft:boat",
  "minecraft:chest_boat",
  "minecraft:minecart",
  "minecraft:chest_minecart",
  "minecraft:hopper_minecart",
  "minecraft:tnt_minecart"
]);
var playback;
var playbackMode = "mannequin";
var customKeybindProfile = true;
var warnedBetaFallback = false;
var playerHooksInitialized = false;
function ensurePlayerPlaybackHooks() {
  if (playerHooksInitialized) return;
  playerHooksInitialized = true;
  setPlaybackExplosionSuppressor((dimId) => Boolean(playback && !playback.paused && playback.dimensionId === dimId));
  world3.afterEvents.entityHurt.subscribe((ev) => {
    const hurt = ev.hurtEntity;
    if (!hurt || !hurt.isValid) return;
    if (hurt.typeId === "minecraft:player" && hurt.hasTag("mocap_sim")) {
      system2.runTimeout(() => {
        if (!hurt.isValid) return;
        try {
          const hp = hurt.getComponent(EntityComponentTypes2.Health);
          hp?.resetToMaxValue();
        } catch {
        }
      }, 2);
    }
  });
}
function getPlaybackMode() {
  return playbackMode;
}
function setPlaybackMode(mode) {
  playbackMode = mode;
}
function lerp(a, b, t) {
  return a + (b - a) * t;
}
function lerpAngle(a, b, t) {
  const diff = (b - a + 540) % 360 - 180;
  return a + diff * t;
}
function blockSoundFor(blockId, kind) {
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
function playStepSoundUnder(dim, pos, volume = 0.25) {
  try {
    const blk = dim.getBlock({ x: Math.floor(pos.x), y: Math.floor(pos.y - 0.2), z: Math.floor(pos.z) });
    if (blk && blk.typeId !== "minecraft:air") {
      dim.playSound(blockSoundFor(blk.typeId, "step"), pos, { volume });
    }
  } catch {
  }
}
function sampleFrame(frames, localTick) {
  const clamped = Math.max(0, Math.min(frames.length - 1, localTick));
  const i0 = Math.floor(clamped);
  const i1 = Math.min(frames.length - 1, i0 + 1);
  const t = clamped - i0;
  const f0 = frames[i0];
  if (i0 === i1 || t < 1e-4) return f0;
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
    velocity: f0.velocity ? {
      x: lerp(f0.velocity.x, f1.velocity?.x ?? f0.velocity.x, t),
      y: lerp(f0.velocity.y, f1.velocity?.y ?? f0.velocity.y, t),
      z: lerp(f0.velocity.z, f1.velocity?.z ?? f0.velocity.z, t)
    } : void 0,
    bodyYaw: lerpAngle(f0.bodyYaw ?? f0.rot.y, f1.bodyYaw ?? f1.rot.y, t),
    headYawOffset: lerp(f0.headYawOffset ?? 0, f1.headYawOffset ?? 0, t),
    yawDelta: lerp(f0.yawDelta ?? 0, f1.yawDelta ?? 0, t),
    strafe: lerp(f0.strafe ?? 0, f1.strafe ?? 0, t),
    landImpact: lerp(f0.landImpact ?? 0, f1.landImpact ?? 0, t),
    idleTick: lerp(f0.idleTick ?? i0, f1.idleTick ?? i1, t),
    limbSwing: lerp(f0.limbSwing, f1.limbSwing, t),
    limbSwingAmount: lerp(f0.limbSwingAmount, f1.limbSwingAmount, t),
    swingProgress: f1.swingProgress >= f0.swingProgress ? lerp(f0.swingProgress, f1.swingProgress, t) : f0.swingProgress,
    flags: f0.flags,
    equipment: f0.equipment,
    mobs: f0.mobs
  };
}
function buildItemStack(spec, count = 1) {
  if (!spec) return void 0;
  try {
    const stack = new ItemStack2(spec.typeId, count);
    if (spec.glint || spec.ench && spec.ench.length > 0) {
      const ench = stack.getComponent(ItemComponentTypes2.Enchantable);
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
          }
        }
        if (!added && spec.glint) {
          const unbreaking = EnchantmentTypes.get("unbreaking");
          if (unbreaking) {
            try {
              ench.addEnchantment({ type: unbreaking, level: 1 });
            } catch {
            }
          }
        }
      }
    }
    return stack;
  } catch {
    return void 0;
  }
}
function applyEquipmentToEntity(entity, eqSnap) {
  const eq = entity.getComponent(EntityComponentTypes2.Equippable);
  const isPlayerEnt = entity.typeId === "minecraft:player";

  if (isPlayerEnt) {
    const sim = entity;
    try {
      const mhStack = buildItemStack(eqSnap.mainhand);
      const inv = entity.getComponent(EntityComponentTypes2.Inventory);
      if (inv?.container) {
        inv.container.setItem(0, mhStack);
        const mhId = eqSnap.mainhand?.typeId ?? "";
        if ((mhId.includes("bow") || mhId.includes("crossbow")) && inv.container.getItem(9)?.typeId !== "minecraft:arrow") {
          inv.container.setItem(9, new ItemStack2("minecraft:arrow", 64));
        }
      } else if (mhStack) {
        try {
          sim.setItem(mhStack, 0, true);
        } catch {
        }
      }
      if (eq) { try { eq.setEquipment(EquipmentSlot2.Mainhand, mhStack); } catch {} }
      sim.selectedSlotIndex = 1;
      system2.run(() => { if (entity.isValid) try { entity.selectedSlotIndex = 0; } catch {} });
    } catch {
    }
  }
  for (const [key, slot, cmdSlot] of SLOTS2) {
    if (isPlayerEnt && key === "mainhand") continue;
    const spec = eqSnap[key];
    let setOk = false;
    if (eq) {
      try {
        setOk = eq.setEquipment(slot, spec ? buildItemStack(spec) : void 0);
      } catch {
        setOk = false;
      }
    }
    if (!setOk) {
      try {
        if (spec) {
          entity.runCommand(`replaceitem entity @s ${cmdSlot} 0 ${spec.typeId} 1`);
        } else {
          entity.runCommand(`replaceitem entity @s ${cmdSlot} 0 air`);
        }
      } catch {
      }
    }
  }
}
function syncEquipment(entity, track, eqSnap, dim, pos) {
  const hash = JSON.stringify(eqSnap);
  const forceRetry = (track.equipResyncTicks ?? 0) > 0;
  if (forceRetry) track.equipResyncTicks--;
  if (!forceRetry && hash === track.lastEquipHash) return;
  track.lastEquipHash = hash;
  applyEquipmentToEntity(entity, eqSnap);
  const armorHash = JSON.stringify([eqSnap.head, eqSnap.chest, eqSnap.legs, eqSnap.feet]);
  if (track.lastArmorHash && armorHash !== track.lastArmorHash) {
    try {
      dim.playSound("armor.equip_generic", pos, { volume: 0.65 });
    } catch {
    }
  }
  track.lastArmorHash = armorHash;
}
function spawnAccurateMob(dim, m, pos) {
  let mobEnt = dim.spawnEntity(m.typeId, pos);
  if (m.variant !== void 0 || m.markVariant !== void 0) {
    for (let attempt = 0; attempt < 15; attempt++) {
      try {
        const curVar = mobEnt.getComponent(EntityComponentTypes2.Variant)?.value;
        const curMark = mobEnt.getComponent("minecraft:mark_variant")?.value;
        const okVar = m.variant === void 0 || curVar === m.variant;
        const okMark = m.markVariant === void 0 || curMark === m.markVariant;
        if (okVar && okMark) break;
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
    }
  }
  if (m.color !== void 0) {
    try {
      const col = mobEnt.getComponent(EntityComponentTypes2.Color);
      if (col) col.value = m.color;
    } catch {
    }
  }
  if (m.isSheared) {
    try {
      mobEnt.triggerEvent("minecraft:on_sheared");
    } catch {
    }
  }
  if (m.isSaddled) {
    try {
      mobEnt.triggerEvent("minecraft:on_saddled");
    } catch {
    }
  }
  if (m.isTamed) {
    try {
      mobEnt.triggerEvent("minecraft:on_tame");
    } catch {
    }
  }
  if (m.isOnFire) {
    try {
      mobEnt.setOnFire(3, true);
    } catch {
    }
  }
  return mobEnt;
}
function syncNearbyMobs(active2, mobs, dim) {
  const list = mobs ?? [];
  const off = active2.track.offset;
  const seen = /* @__PURE__ */ new Set();
  for (const m of list) {
    if (active2.deadMobIds.has(m.id)) continue;
    if (active2.isSimulated && m.typeId === "minecraft:fishing_hook" && active2.simPlayer?.isValid) {
      try {
        const realHooks = dim.getEntities({
          type: "minecraft:fishing_hook",
          location: active2.simPlayer.location,
          maxDistance: 24
        });
        if (realHooks.some((h) => !h.hasTag("mocap_mob"))) continue;
      } catch {
      }
    }
    seen.add(m.id);
    const pos = {
      x: m.pos.x + off.x,
      y: m.pos.y + off.y,
      z: m.pos.z + off.z
    };
    let mobEnt = active2.mobEntities.get(m.id);
    if (!mobEnt || !mobEnt.isValid) {
      try {
        mobEnt = spawnAccurateMob(dim, m, pos);
        active2.mobEntities.set(m.id, mobEnt);
        active2.mobEquipHashes.delete(m.id);
        if (!active2.hiddenRealMobIds.has(m.id)) {
          try {
            const realMob = world3.getEntity(m.id);
            if (realMob && realMob.isValid && !realMob.hasTag("mocap_mob") && !realMob.hasTag("mocap_static_npc") && realMob.typeId !== "mocap:actor") {
              realMob.addEffect("invisibility", 2e7, { amplifier: 1, showParticles: false });
              active2.hiddenRealMobIds.add(m.id);
            }
          } catch {
          }
        }
        if (active2.hadFirstMobSync) {
          if (m.typeId === "minecraft:armor_stand") {
            try {
              dim.playSound("mob.armor_stand.place", pos, { volume: 0.8 });
            } catch {
            }
          } else if (m.typeId === "minecraft:fishing_hook") {
            try {
              dim.playSound("random.bow", pos, { volume: 0.6 });
            } catch {
            }
          }
        }
      } catch {
        continue;
      }
    }
    if (m.equipment) {
      const h = JSON.stringify(m.equipment);
      if (h !== active2.mobEquipHashes.get(m.id)) {
        active2.mobEquipHashes.set(m.id, h);
        applyEquipmentToEntity(mobEnt, m.equipment);
      }
    }
    try {
      if (m.isOnFire) mobEnt.setOnFire(2, true);
      else if (mobEnt.getComponent(EntityComponentTypes2.OnFire)) mobEnt.extinguishFire(true);
      if (m.isSheared && !mobEnt.getComponent(EntityComponentTypes2.IsSheared)) {
        mobEnt.triggerEvent("minecraft:on_sheared");
      }
    } catch {
    }
    try {
      const mc = mobEnt.location;
      const mdx = pos.x - mc.x;
      const mdy = pos.y - mc.y;
      const mdz = pos.z - mc.z;
      const mDist = Math.hypot(mdx, mdy, mdz);
      if (mDist > 2.5) {
        mobEnt.clearVelocity();
        mobEnt.teleport(pos, { rotation: m.rot });
      } else if (mDist > 0.02) {
        try {
          mobEnt.clearVelocity();
          mobEnt.applyImpulse({
            x: mdx * 0.85,
            y: Math.abs(mdy) > 0.05 ? Math.max(-0.4, Math.min(0.45, mdy * 0.7)) : 0,
            z: mdz * 0.85
          });
          mobEnt.setRotation(m.rot);
        } catch {
          mobEnt.teleport(pos, { rotation: m.rot });
        }
      } else {
        mobEnt.setRotation(m.rot);
      }
    } catch {
    }
  }
  active2.hadFirstMobSync = true;
  const scheduledDeaths = active2.recording.mobDeaths ?? [];
  for (const [id, ent] of active2.mobEntities.entries()) {
    if (!seen.has(id)) {
      const willDie = scheduledDeaths.some((d) => d.mobId === id);
      if (willDie && !active2.deadMobIds.has(id)) {
        continue;
      }
      if (ent.isValid) {
        try {
          if (ent.typeId === "minecraft:armor_stand") {
            try {
              dim.playSound("mob.armor_stand.break", ent.location, { volume: 0.8 });
            } catch {
            }
          } else if (ent.typeId === "minecraft:fishing_hook") {
            try {
              dim.playSound("random.pop", ent.location, { volume: 0.6 });
            } catch {
            }
          }
          ent.remove();
        } catch {
        }
      }
      active2.mobEntities.delete(id);
      active2.mobEquipHashes.delete(id);
    }
  }
}
function triggerSimSwingAnimation(sim, active2, tickKey, doSimAttack = false) {
  if (tickKey - active2.lastSwingPlayTick < 4) return;
  active2.lastSwingPlayTick = tickKey;
  if (doSimAttack) {
    try {
      sim.attack();
    } catch {
    }
  }
  try {
    sim.playAnimation("animation.player.attack.rotations", { blendOutTime: 0.12 });
    sim.playAnimation("animation.player.attack.positions", { blendOutTime: 0.12 });
  } catch {
    try {
      sim.runCommand("playanimation @s animation.player.attack.rotations");
    } catch {
    }
  }
}
function lookTargetFromRot(pos, rot, sneaking) {
  const pitchRad = rot.x * Math.PI / 180;
  const yawRad = rot.y * Math.PI / 180;
  const lx = -Math.sin(yawRad) * Math.cos(pitchRad);
  const ly = -Math.sin(pitchRad);
  const lz = Math.cos(yawRad) * Math.cos(pitchRad);
  const eyeY = pos.y + (sneaking ? 1.27 : 1.62);
  return { x: pos.x + lx * 8, y: eyeY + ly * 8, z: pos.z + lz * 8 };
}
function requestEndstoneCloneSkin(actorName, skinId, isSlim, capeId) {
  try {
    const realPlayer = world3.getPlayers().find(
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
  }
}
function spawnActorForTrack(active2, worldPos, dim) {
  const name = active2.track.actorName || active2.recording.name;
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
        sim.setProperty("mocap:skin_id", Math.max(0, Math.min(23, Math.floor(active2.track.skinId))));
        sim.setProperty("mocap:is_slim", Boolean(active2.track.isSlim));
        sim.setProperty("mocap:cape_id", Math.max(0, Math.min(31, Math.floor(active2.track.capeId ?? 0))));
        sim.selectedSlotIndex = 0;
        sim.setItem(new ItemStack2("minecraft:arrow", 64), 9, false);
      } catch {
      }
      active2.simPlayer = sim;
      active2.entity = sim;
      active2.isSimulated = true;
      active2.lastEquipHash = "";
      active2.firstApplied = false;
      requestEndstoneCloneSkin(sim.name, active2.track.skinId, Boolean(active2.track.isSlim), active2.track.capeId ?? 0);
      return true;
    } catch {
      if (!warnedBetaFallback) {
        warnedBetaFallback = true;
        world3.sendMessage(
          "\xA7e[Mocap] Enable 'Beta APIs' in World Settings -> Experiments for real SimulatedPlayer clones. Using Mannequin fallback."
        );
      }
    }
  }
  try {
    const ent = dim.spawnEntity("mocap:actor", worldPos);
    ent.nameTag = name;
    ent.setProperty("mocap:skin_id", active2.track.skinId);
    ent.setProperty("mocap:is_slim", Boolean(active2.track.isSlim));
    ent.setProperty("mocap:cape_id", Math.max(0, Math.min(31, Math.floor(active2.track.capeId ?? 0))));
    active2.simPlayer = void 0;
    active2.entity = ent;
    active2.isSimulated = false;
    active2.lastEquipHash = "";
    active2.equipResyncTicks = 2;
    active2.firstApplied = false;
    return true;
  } catch {
    return false;
  }
}
function steerSimulatedPlayer(sim, active2, worldPos, steerPos, recordedVel, frame) {
  const cur = sim.location;
  const inWater = Boolean(frame.flags.isSwimming) || sim.isInWater;
  const rvx = recordedVel ? recordedVel.x : 0;
  const rvy = recordedVel ? recordedVel.y : 0;
  const rvz = recordedVel ? recordedVel.z : 0;
  const rHoriz = Math.hypot(rvx, rvz);

  const errX = worldPos.x - cur.x;
  const errY = worldPos.y - cur.y;
  const errZ = worldPos.z - cur.z;
  const horizErr = Math.hypot(errX, errZ);
  const curVel = sim.getVelocity();
  const recordedOnGround = frame.flags.isOnGround ?? sim.isOnGround;

  if (frame.flags.isFlying) {
    sim.fly();
    sim.applyImpulse({
      x: (rvx - curVel.x) * 0.55 + errX * 0.2,
      y: (rvy - curVel.y) * 0.55 + errY * 0.2,
      z: (rvz - curVel.z) * 0.55 + errZ * 0.2
    });
    active2.wasMoving = rHoriz > 0.02;
    return;
  }
  sim.stopFlying();

  // sim.move(westEast, northSouth, speed) expects WORLD-SPACE X and Z
  const dirX = errX + rvx;
  const dirZ = errZ + rvz;
  const dirLen = Math.hypot(dirX, dirZ);

  if (inWater) {
    if (dirLen > 0.02) {
      sim.move(dirX / dirLen, dirZ / dirLen, frame.flags.isSwimming ? 1 : 0.8);
    }
    sim.applyImpulse({
      x: (rvx - curVel.x) * 0.4 + errX * 0.15,
      y: (errY > 0.08 ? 0.04 : errY < -0.08 ? -0.04 : 0) - curVel.y * 0.25,
      z: (rvz - curVel.z) * 0.4 + errZ * 0.15
    });
    active2.wasMoving = rHoriz > 0.02;
    return;
  }

  if (rvy > 0.11 && recordedOnGround) {
    sim.jump();
  }

  if (!recordedOnGround) {
    sim.applyImpulse({
      x: (rvx - curVel.x) * 0.5 + errX * 0.2,
      y: Math.abs(errY) > 0.25 ? (rvy - curVel.y) * 0.35 : 0,
      z: (rvz - curVel.z) * 0.5 + errZ * 0.2
    });
    active2.wasMoving = rHoriz > 0.02;
    return;
  }

  const moving = rHoriz > 0.02 || horizErr > 0.12;
  if (moving) {
    if (dirLen > 0.015) {
      let pace = 1;
      if (!frame.flags.isSprinting && !frame.flags.isSneaking) {
        pace = Math.max(0.45, Math.min(1, rHoriz / 0.22));
      }
      sim.move(dirX / dirLen, dirZ / dirLen, pace);
    }
    if (horizErr > 0.15) {
      sim.applyImpulse({ x: errX * 0.18, y: 0, z: errZ * 0.18 });
    }
    active2.wasMoving = true;
  } else {
    if (active2.wasMoving) {
      sim.stopMoving();
      active2.wasMoving = false;
    }
    if (horizErr > 0.08) {
      sim.applyImpulse({ x: errX * 0.25 - curVel.x * 0.4, y: 0, z: errZ * 0.25 - curVel.z * 0.4 });
    }
  }
}
function applyActorFrame(active2, frame, dim, paused, forceSnap = false, steerPos, recordedVel) {
  const off = active2.track.offset;
  const worldPos = {
    x: frame.pos.x + off.x,
    y: frame.pos.y + off.y,
    z: frame.pos.z + off.z
  };
  const targetVelPos = steerPos ? { x: steerPos.x + off.x, y: steerPos.y + off.y, z: steerPos.z + off.z } : worldPos;
  const rot = { x: frame.rot.x, y: frame.rot.y };
  if (!active2.entity || !active2.entity.isValid) {
    if (!spawnActorForTrack(active2, worldPos, dim)) return;
  }
  const ent = active2.entity;
  const cur = ent.location;
  const dx = targetVelPos.x - cur.x;
  const dy = targetVelPos.y - cur.y;
  const dz = targetVelPos.z - cur.z;
  const dist = Math.hypot(worldPos.x - cur.x, worldPos.y - cur.y, worldPos.z - cur.z);
  if (active2.isSimulated && active2.simPlayer?.isValid) {
    const sim = active2.simPlayer;
    sim.isSneaking = frame.flags.isSneaking;
    sim.isSprinting = frame.flags.isSprinting;
    try {
      if (frame.flags.isSwimming) sim.swim();
      else sim.stopSwimming();
    } catch {
    }
    let targetRot = rot;
    if (!paused && !forceSnap && active2.firstApplied) {
      if (active2.smoothPitch === void 0 || active2.smoothYaw === void 0) {
        active2.smoothPitch = rot.x;
        active2.smoothYaw = rot.y;
      } else {
        active2.smoothPitch = lerp(active2.smoothPitch, rot.x, 0.72);
        active2.smoothYaw = lerpAngle(active2.smoothYaw, rot.y, 0.72);
      }
      targetRot = { x: active2.smoothPitch, y: active2.smoothYaw };
    } else {
      active2.smoothPitch = rot.x;
      active2.smoothYaw = rot.y;
    }
    const lookPt = lookTargetFromRot(sim.location, targetRot, frame.flags.isSneaking);
    const inWater = Boolean(frame.flags.isSwimming) || sim.isInWater;
    if (paused || forceSnap || !active2.firstApplied || dist > 6) {
      try {
        if (paused && !frame.flags.isFlying && !sim.isOnGround && !inWater) sim.fly();
        else if (!paused && !frame.flags.isFlying) sim.stopFlying();
        sim.stopMoving();
        sim.clearVelocity();
      } catch {
      }
      sim.teleport(worldPos, { rotation: rot });
      try {
        sim.setRotation(rot);
        sim.lookAtLocation(lookPt, LookDuration.Instant);
      } catch {
      }
      active2.firstApplied = true;
    } else {
      try {
        steerSimulatedPlayer(sim, active2, worldPos, targetVelPos, recordedVel, frame);
      } catch {
        sim.teleport(worldPos, { rotation: rot });
      }
      try {
        sim.setRotation(targetRot);
        sim.lookAtLocation(lookPt, LookDuration.Instant);
      } catch {
      }
      if (frame.swingProgress > 0.01 && Math.floor(frame.idleTick ?? 0) >= 0) {
        triggerSimSwingAnimation(sim, active2, Math.floor(playback?.cursor ?? 0));
      }
    }
    const isHurt2 = Boolean(frame.flags.isHurt);
    if (isHurt2 && !active2.wasHurt) {
      const blocking = frame.flags.actionState === 3 || frame.flags.actionState === 4;
      if (blocking) {
        try {
          dim.playSound("item.shield.block", worldPos, { volume: 0.75 });
        } catch {
        }
      }
      try {
        sim.applyDamage(0.01, { cause: EntityDamageCause.override });
      } catch {
      }
    }
    active2.wasHurt = isHurt2;
    if (!paused) {
      if (frame.limbSwingAmount > 0.25 && (frame.flags.isOnGround ?? sim.isOnGround) && !frame.flags.isSwimming) {
        active2.stepSoundTick++;
        const stepInterval = frame.flags.isSprinting ? 5 : 7;
        if (active2.stepSoundTick >= stepInterval) {
          active2.stepSoundTick = 0;
          playStepSoundUnder(dim, worldPos, frame.flags.isSneaking ? 0.12 : 0.28);
        }
      } else {
        active2.stepSoundTick = 0;
      }
      if (frame.landImpact === 1) {
        playStepSoundUnder(dim, worldPos, 0.45);
      }
      if (frame.flags.isSwimming) {
        active2.swimSoundTick++;
        if (active2.swimSoundTick % 8 === 1) {
          try {
            dim.playSound("random.swim", worldPos, { volume: 0.35 });
          } catch {
          }
        }
      } else {
        active2.swimSoundTick = 0;
      }
      if (frame.flags.actionState === 1) {
        active2.eatSoundTick++;
        if (active2.eatSoundTick % 4 === 1) {
          const mhId = frame.equipment.mainhand?.typeId ?? "";
          const isDrink = /(potion|milk|honey)/.test(mhId);
          try {
            dim.playSound(isDrink ? "random.drink" : "random.eat", worldPos, { volume: 0.65 });
          } catch {
          }
        }
      } else {
        active2.eatSoundTick = 0;
      }
    }
    if (!paused && frame.swingProgress > 0) {
      triggerSimSwingAnimation(sim, active2, system2.currentTick, true);
    }
    syncEquipment(sim, active2, frame.equipment, dim, worldPos);
    syncNearbyMobs(active2, frame.mobs, dim);
    return;
  }
  const bodyYaw = frame.bodyYaw ?? rot.y;
  const mx = worldPos.x - cur.x;
  const my = worldPos.y - cur.y;
  const mz = worldPos.z - cur.z;
  const exactDist = Math.hypot(mx, my, mz);
  const ffX = targetVelPos.x - worldPos.x;
  const ffY = targetVelPos.y - worldPos.y;
  const ffZ = targetVelPos.z - worldPos.z;
  const stepMoving = Math.hypot(ffX, ffY, ffZ) > 0.002;
  if (paused || forceSnap || !active2.firstApplied || exactDist > 3.0) {
    try {
      ent.clearVelocity();
    } catch {
    }
    ent.teleport(worldPos, { rotation: { x: 0, y: bodyYaw } });
    active2.firstApplied = true;
  } else if (!stepMoving && exactDist < 0.04) {
    try {
      ent.clearVelocity();
    } catch {
    }
    if (exactDist > 0.002) {
      ent.teleport(worldPos, { rotation: { x: 0, y: bodyYaw } });
    } else {
      try {
        ent.setRotation({ x: 0, y: bodyYaw });
      } catch {
      }
    }
  } else {
    try {
      ent.clearVelocity();
      ent.applyImpulse({
        x: ffX + mx * 0.78,
        y: ffY + my * 0.78,
        z: ffZ + mz * 0.78
      });
      ent.setRotation({ x: 0, y: bodyYaw });
    } catch {
      ent.teleport(worldPos, { rotation: { x: 0, y: bodyYaw } });
    }
  }
  const headYawOffset = frame.headYawOffset ?? 0;
  const actionState = frame.flags.actionState ?? (frame.flags.isUsingItem ? 1 : 0);
  const isHurt = Boolean(frame.flags.isHurt);
  ent.setProperty("mocap:head_pitch", Math.max(-90, Math.min(90, rot.x)));
  ent.setProperty("mocap:head_yaw_offset", Math.max(-75, Math.min(75, headYawOffset)));
  ent.setProperty("mocap:yaw_delta", Math.max(-45, Math.min(45, frame.yawDelta ?? 0)));
  ent.setProperty("mocap:strafe", Math.max(-1, Math.min(1, frame.strafe ?? 0)));
  ent.setProperty("mocap:land_impact", Math.max(0, Math.min(1, frame.landImpact ?? 0)));
  ent.setProperty("mocap:idle_tick", frame.idleTick ?? 0);
  ent.setProperty("mocap:is_paused", paused);
  ent.setProperty("mocap:limb_swing", frame.limbSwing);
  ent.setProperty("mocap:limb_amount", frame.limbSwingAmount);
  ent.setProperty("mocap:swing_progress", frame.swingProgress);
  ent.setProperty("mocap:action_state", Math.max(0, Math.min(9, actionState)));
  ent.setProperty("mocap:use_progress", Math.max(0, Math.min(1, frame.useProgress ?? (actionState === 2 ? 1 : 0))));
  ent.setProperty("mocap:is_sneaking", frame.flags.isSneaking);
  ent.setProperty("mocap:is_sprinting", frame.flags.isSprinting);
  ent.setProperty("mocap:is_swimming", frame.flags.isSwimming);
  ent.setProperty("mocap:is_in_water", Boolean(frame.flags.isInWater));
  ent.setProperty("mocap:is_flying", Boolean(frame.flags.isFlying));
  ent.setProperty("mocap:is_hurt", isHurt);
  if (isHurt && !active2.wasHurt) {
    const blocking = actionState === 3 || actionState === 4;
    if (blocking) {
      try {
        dim.playSound("item.shield.block", worldPos, { volume: 0.75 });
      } catch {
      }
    }
    try {
      ent.applyDamage(1, { cause: EntityDamageCause.override });
    } catch {
    }
  }
  active2.wasHurt = isHurt;
  if (!paused) {
    if (frame.limbSwingAmount > 0.25 && (frame.flags.isOnGround ?? true) && !frame.flags.isSwimming && !frame.flags.isFlying) {
      active2.stepSoundTick++;
      const stepInterval = frame.flags.isSprinting ? 5 : 7;
      if (active2.stepSoundTick >= stepInterval) {
        active2.stepSoundTick = 0;
        playStepSoundUnder(dim, worldPos, frame.flags.isSneaking ? 0.12 : 0.28);
      }
    } else {
      active2.stepSoundTick = 0;
    }
    if (frame.landImpact === 1) {
      playStepSoundUnder(dim, worldPos, 0.45);
    }
    if (frame.flags.isSwimming) {
      active2.swimSoundTick++;
      if (active2.swimSoundTick % 8 === 1) {
        try {
          dim.playSound("random.swim", worldPos, { volume: 0.35 });
        } catch {
        }
      }
    } else {
      active2.swimSoundTick = 0;
    }
    if (actionState === 1) {
      active2.eatSoundTick++;
      if (active2.eatSoundTick % 4 === 1) {
        const mhId = frame.equipment.mainhand?.typeId ?? "";
        const isDrink = /(potion|milk|honey)/.test(mhId);
        try {
          dim.playSound(isDrink ? "random.drink" : "random.eat", worldPos, { volume: 0.65 });
        } catch {
        }
      }
    } else {
      active2.eatSoundTick = 0;
    }
  }
  syncEquipment(ent, active2, frame.equipment, dim, worldPos);
  syncNearbyMobs(active2, frame.mobs, dim);
}
function applyBlockAndMobEventsUpTo(active2, localTick, dim) {
  const off = active2.track.offset;
  const intTick = Math.floor(localTick);
  const sim = active2.isSimulated && active2.simPlayer?.isValid ? active2.simPlayer : void 0;
  if (sim) {
    const curFrame = sampleFrame(active2.recording.frames, localTick);
    const curRot = { x: curFrame.rot.x, y: curFrame.rot.y };
    const snapLook = () => {
      try {
        sim.setRotation(curRot);
        sim.lookAtLocation(
          lookTargetFromRot(sim.location, curRot, curFrame.flags.isSneaking),
          LookDuration.Instant
        );
      } catch {
      }
    };
    const attacks = active2.recording.attackTicks ?? [];
    while (active2.lastAppliedAttackIdx + 1 < attacks.length && attacks[active2.lastAppliedAttackIdx + 1] <= intTick) {
      active2.lastAppliedAttackIdx++;
      try {
        sim.attack();
        triggerSimSwingAnimation(sim, active2, Math.floor(playback?.cursor ?? intTick));
        dim.playSound("game.player.attack.weak", sim.location, { volume: 0.45 });
      } catch {
      }
    }
    const uses = active2.recording.itemUseEvents ?? [];
    while (active2.lastAppliedUseIdx + 1 < uses.length && uses[active2.lastAppliedUseIdx + 1].tick <= intTick) {
      active2.lastAppliedUseIdx++;
      const ue = uses[active2.lastAppliedUseIdx];
      try {
        if (ue.kind === "stop" || ue.kind === "release") {
          snapLook();
          const released = sim.stopUsingItem();
          if (released?.typeId.includes("bow") || released?.typeId.includes("crossbow")) {
            try {
              dim.playSound("random.bow", sim.location, { volume: 0.75 });
            } catch {
            }
          }
        } else if (ue.item) {
          snapLook();
          const st = buildItemStack(ue.item);
          if (st) {
            const inv = sim.getComponent(EntityComponentTypes2.Inventory);
            if (inv?.container) {
              if (inv.container.getItem(0)?.typeId !== st.typeId) {
                inv.container.setItem(0, st);
              }
              sim.selectedSlotIndex = 0;
              if (ue.item.typeId.includes("bow") || ue.item.typeId.includes("crossbow")) {
                if (inv.container.getItem(9)?.typeId !== "minecraft:arrow") {
                  inv.container.setItem(9, new ItemStack2("minecraft:arrow", 64));
                }
              }
            }
            const USABLE_ITEM_RE = /(bow|crossbow|trident|shield|potion|milk|honey|fishing_rod|ender_pearl|snowball|egg|wind_charge|spyglass|goat_horn|apple|beef|porkchop|chicken|mutton|rabbit|cod|salmon|bread|carrot|potato|beetroot|melon|berry|cookie|cake|pie|stew|soup|kelp|chorus_fruit)/i;
            if (USABLE_ITEM_RE.test(ue.item.typeId)) {
              const used = sim.useItemInSlot(0);
              if (!used) sim.useItem(st);
            }
            if (ue.item.typeId.includes("wind_charge")) {
              try {
                dim.playSound("wind_charge.throw", sim.location, { volume: 0.7 });
              } catch {
              }
            } else if (ue.item.typeId.includes("fishing_rod")) {
              try {
                dim.playSound("random.bow", sim.location, { volume: 0.55, pitch: 0.9 });
              } catch {
              }
            } else if (ue.kind === "use" && /(ender_pearl|snowball|egg|potion)/.test(ue.item.typeId)) {
              try {
                dim.playSound("random.bow", sim.location, { volume: 0.55 });
              } catch {
              }
            }
          }
        }
      } catch {
      }
    }
  }
  const mobHits = active2.recording.mobHits ?? [];
  while (active2.lastAppliedMobHitIdx + 1 < mobHits.length && mobHits[active2.lastAppliedMobHitIdx + 1].tick <= intTick) {
    active2.lastAppliedMobHitIdx++;
    const mh = mobHits[active2.lastAppliedMobHitIdx];
    const targetMob = active2.mobEntities.get(mh.mobId);
    if (targetMob && targetMob.isValid) {
      if (targetMob.typeId === "minecraft:armor_stand") {
        try {
          dim.playSound("mob.armor_stand.hit", targetMob.location, { volume: 0.8 });
        } catch {
        }
      }
      try {
        const hp = targetMob.getComponent(EntityComponentTypes2.Health);
        if (hp && hp.currentValue <= 2) hp.resetToMaxValue();
      } catch {
      }
      try {
        if (active2.entity?.isValid) {
          targetMob.applyDamage(1, {
            cause: EntityDamageCause.entityAttack,
            damagingEntity: active2.entity
          });
        } else {
          targetMob.applyDamage(1, { cause: EntityDamageCause.override });
        }
      } catch {
        try {
          targetMob.applyDamage(1);
        } catch {
        }
      }
    }
  }
  const mobDeaths = active2.recording.mobDeaths ?? [];
  while (active2.lastAppliedMobDeathIdx + 1 < mobDeaths.length && mobDeaths[active2.lastAppliedMobDeathIdx + 1].tick <= intTick) {
    active2.lastAppliedMobDeathIdx++;
    const md = mobDeaths[active2.lastAppliedMobDeathIdx];
    const targetMob = active2.mobEntities.get(md.mobId);
    active2.deadMobIds.add(md.mobId);
    if (targetMob && targetMob.isValid) {
      const mp = { ...targetMob.location };
      active2.mobEntities.delete(md.mobId);
      active2.mobEquipHashes.delete(md.mobId);
      try {
        targetMob.removeTag("mocap_mob");
        targetMob.addTag("mocap_dying");
      } catch {
      }
      try {
        if (active2.entity?.isValid) {
          targetMob.applyDamage(9999, {
            cause: EntityDamageCause.entityAttack,
            damagingEntity: active2.entity
          });
        } else {
          targetMob.applyDamage(9999, { cause: EntityDamageCause.override });
        }
      } catch {
        try {
          targetMob.kill();
        } catch {
        }
      }
      system2.runTimeout(() => {
        try {
          dim.runCommand(`kill @e[type=item,x=${mp.x.toFixed(1)},y=${mp.y.toFixed(1)},z=${mp.z.toFixed(1)},r=4]`);
          dim.runCommand(`kill @e[type=xp_orb,x=${mp.x.toFixed(1)},y=${mp.y.toFixed(1)},z=${mp.z.toFixed(1)},r=4]`);
        } catch {
        }
      }, 22);
    }
  }
    const crits = active2.recording.critHits ?? [];
  while (active2.lastAppliedCritIdx + 1 < crits.length && crits[active2.lastAppliedCritIdx + 1].tick <= intTick) {
    active2.lastAppliedCritIdx++;
    const cr = crits[active2.lastAppliedCritIdx];
    const cp = {
      x: cr.pos.x + off.x,
      y: cr.pos.y + off.y,
      z: cr.pos.z + off.z
    };
    try {
      dim.spawnParticle("minecraft:critical_hit_emitter", cp);
      dim.playSound("game.player.attack.strong", cp, { volume: 0.8 });
    } catch {
    }
  }
  const projs = active2.recording.projectiles ?? [];
  while (active2.lastAppliedProjIdx + 1 < projs.length && projs[active2.lastAppliedProjIdx + 1].tick <= intTick) {
    active2.lastAppliedProjIdx++;
    const pr = projs[active2.lastAppliedProjIdx];
    const originLoc = sim ? sim.location : active2.entity?.isValid ? active2.entity.location : void 0;
    if (sim && originLoc) {
      try {
        const nearby = dim.getEntities({ type: pr.typeId, location: originLoc, maxDistance: 10 });
        if (nearby.length > 0) continue;
      } catch {
      }
    }
    const pp = {
      x: pr.pos.x + off.x,
      y: pr.pos.y + off.y,
      z: pr.pos.z + off.z
    };
    try {
      const pEnt = dim.spawnEntity(pr.typeId, pp);
      pEnt.addTag("mocap_temp");
      active2.tempEntities.push(pEnt);
      const projComp = pEnt.getComponent(EntityComponentTypes2.Projectile);
      if (projComp) {
        try {
          if (active2.entity?.isValid) projComp.owner = active2.entity;
        } catch {
        }
        projComp.shoot(pr.vel, { uncertainty: 0 });
      } else {
        pEnt.applyImpulse(pr.vel);
      }
      if (pr.typeId.includes("wind_charge")) {
        try {
          dim.playSound("wind_charge.throw", pp, { volume: 0.75 });
        } catch {
        }
      } else if (pr.typeId.includes("trident")) {
        try {
          dim.playSound("item.trident.throw", pp, { volume: 0.75 });
        } catch {
        }
      } else {
        try {
          dim.playSound("random.bow", pp, { volume: 0.75 });
        } catch {
        }
      }
    } catch {
    }
  }
    const drops = active2.recording.itemDrops ?? [];
  while (active2.lastAppliedDropIdx + 1 < drops.length && drops[active2.lastAppliedDropIdx + 1].tick <= intTick) {
    active2.lastAppliedDropIdx++;
    const dr = drops[active2.lastAppliedDropIdx];
    if (sim) {
      try {
        const curFrame = sampleFrame(active2.recording.frames, localTick);
        sim.setRotation(curFrame.rot);
        sim.lookAtLocation(
          lookTargetFromRot(sim.location, curFrame.rot, curFrame.flags.isSneaking),
          LookDuration.Instant
        );
        const inv = sim.getComponent(EntityComponentTypes2.Inventory);
        inv?.container?.setItem(0, new ItemStack2(dr.itemId, dr.count));
        sim.selectedSlotIndex = 0;
        sim.dropSelectedItem();
        try {
          dim.playSound("random.pop2", sim.location, { volume: 0.5 });
        } catch {
        }
        active2.lastEquipHash = "";
        active2.dropCleanupSpots.push({ ...sim.location });
        const simLocNow = { ...sim.location };
        system2.runTimeout(() => {
          try {
            const spawned = dim.getEntities({ type: "minecraft:item", location: simLocNow, maxDistance: 3 });
            for (const s of spawned) {
              if (!s.hasTag("mocap_temp")) {
                s.addTag("mocap_temp");
                active2.tempEntities.push(s);
              }
            }
          } catch {
          }
        }, 1);
      } catch {
      }
    } else {
      const dp = active2.entity?.isValid ? {
        x: active2.entity.location.x,
        y: active2.entity.location.y + 1.32,
        z: active2.entity.location.z
      } : {
        x: dr.pos.x + off.x,
        y: dr.pos.y + off.y,
        z: dr.pos.z + off.z
      };
      try {
        const dropEnt = dim.spawnItem(new ItemStack2(dr.itemId, dr.count), dp);
        dropEnt.addTag("mocap_temp");
        active2.tempEntities.push(dropEnt);
        try {
          dropEnt.applyImpulse(dr.vel);
        } catch {
        }
        try {
          dim.playSound("random.pop2", dp, { volume: 0.5 });
        } catch {
        }
      } catch {
      }
    }
  }
  const hits = active2.recording.blockHits ?? [];
  while (active2.lastAppliedHitIdx + 1 < hits.length && hits[active2.lastAppliedHitIdx + 1].tick <= intTick) {
    active2.lastAppliedHitIdx++;
    const hit = hits[active2.lastAppliedHitIdx];
    const hp = {
      x: hit.pos.x + Math.round(off.x) + 0.5,
      y: hit.pos.y + Math.round(off.y) + 0.5,
      z: hit.pos.z + Math.round(off.z) + 0.5
    };
    try {
      const snd = blockSoundFor(hit.blockId ?? "minecraft:stone", "hit");
      dim.playSound(snd, hp, { volume: 0.5 });
    } catch {
    }
  }
  const changes = active2.recording.blockChanges;
  while (active2.lastAppliedBlockIdx + 1 < changes.length && changes[active2.lastAppliedBlockIdx + 1].tick <= intTick) {
    active2.lastAppliedBlockIdx++;
    const ch = changes[active2.lastAppliedBlockIdx];
    const tx = ch.pos.x + Math.round(off.x);
    const ty = ch.pos.y + Math.round(off.y);
    const tz = ch.pos.z + Math.round(off.z);
    const targetPos = { x: tx, y: ty, z: tz };
    try {
      const blk = dim.getBlock(targetPos);
      if (!blk) continue;
      if (ch.afterBlockId === "minecraft:air") {
        try {
          dim.runCommand(`setblock ${tx} ${ty} ${tz} air destroy`);
          system2.runTimeout(() => {
            try {
              dim.runCommand(`kill @e[type=item,x=${tx},y=${ty},z=${tz},r=3]`);
            } catch {
            }
          }, 18);
        } catch {
          blk.setPermutation(BlockPermutation2.resolve(ch.afterBlockId));
        }
      } else {
        blk.setPermutation(BlockPermutation2.resolve(ch.afterBlockId, ch.afterStates));
        try {
          const placeSnd = blockSoundFor(ch.afterBlockId, "dig");
          dim.playSound(placeSnd, { x: tx + 0.5, y: ty + 0.5, z: tz + 0.5 }, { volume: 0.85 });
        } catch {
        }
      }
      active2.appliedBlockChanges.push({ ...ch, pos: targetPos });
    } catch {
    }
  }
  const explosions = active2.recording.explosions ?? [];
  while (active2.lastAppliedExplosionIdx + 1 < explosions.length && explosions[active2.lastAppliedExplosionIdx + 1].tick <= intTick) {
    active2.lastAppliedExplosionIdx++;
    const ex = explosions[active2.lastAppliedExplosionIdx];
    const ep = {
      x: ex.pos.x + off.x,
      y: ex.pos.y + off.y,
      z: ex.pos.z + off.z
    };
    try {
      if (ex.kind === "wind") {
        dim.spawnParticle("minecraft:wind_explosion_emitter", ep);
        dim.playSound("wind_charge.burst", ep, { volume: 1.2 });
        dim.runCommand(`kill @e[type=wind_charge_projectile,tag=mocap_temp,x=${ep.x.toFixed(1)},y=${ep.y.toFixed(1)},z=${ep.z.toFixed(1)},r=6]`);
      } else {
        dim.runCommand(`kill @e[type=tnt,x=${ep.x.toFixed(1)},y=${ep.y.toFixed(1)},z=${ep.z.toFixed(1)},r=12]`);
        dim.spawnParticle("minecraft:huge_explosion_emitter", ep);
        dim.playSound("random.explode", ep, { volume: 2 });
      }
    } catch {
    }
  }
}
function cleanupTrackMobs(tr, dim) {
  for (const ent of tr.mobEntities.values()) {
    if (ent.isValid) {
      try {
        ent.remove();
      } catch {
      }
    }
  }
  tr.mobEntities.clear();
  tr.mobEquipHashes.clear();
  for (const realId of tr.hiddenRealMobIds) {
    try {
      const realMob = world3.getEntity(realId);
      if (realMob && realMob.isValid) {
        realMob.removeEffect("invisibility");
      }
    } catch {
    }
  }
  tr.hiddenRealMobIds.clear();
  for (const ent of tr.tempEntities) {
    if (ent.isValid) {
      try {
        ent.remove();
      } catch {
      }
    }
  }
  tr.tempEntities = [];
  if (dim && tr.dropCleanupSpots.length > 0) {
    for (const sp of tr.dropCleanupSpots) {
      try {
        dim.runCommand(`kill @e[type=item,x=${sp.x.toFixed(1)},y=${sp.y.toFixed(1)},z=${sp.z.toFixed(1)},r=6]`);
      } catch {
      }
    }
  }
  if (dim) {
    try {
      for (const leftover of dim.getEntities({ tags: ["mocap_mob"] })) {
        try {
          leftover.remove();
        } catch {
        }
      }
    } catch {
    }
    for (const ex of tr.recording.explosions ?? []) {
      const ep = { x: ex.pos.x + tr.track.offset.x, y: ex.pos.y + tr.track.offset.y, z: ex.pos.z + tr.track.offset.z };
      try {
        dim.runCommand(`kill @e[type=tnt,x=${ep.x.toFixed(1)},y=${ep.y.toFixed(1)},z=${ep.z.toFixed(1)},r=16]`);
        dim.runCommand(`kill @e[type=item,x=${ep.x.toFixed(1)},y=${ep.y.toFixed(1)},z=${ep.z.toFixed(1)},r=10]`);
      } catch {
      }
    }
    const actorPos = tr.simPlayer?.isValid ? tr.simPlayer.location : tr.entity?.isValid ? tr.entity.location : void 0;
    if (actorPos) {
      try {
        dim.runCommand(`kill @e[type=tnt,x=${actorPos.x.toFixed(1)},y=${actorPos.y.toFixed(1)},z=${actorPos.z.toFixed(1)},r=16]`);
      } catch {
      }
    }
  }
  tr.dropCleanupSpots = [];
}
function removeTrackActor(tr) {
  if (tr.simPlayer?.isValid) {
    try {
      tr.simPlayer.stopUsingItem();
    } catch {
    }
    try {
      tr.simPlayer.stopMoving();
    } catch {
    }
    try {
      tr.simPlayer.disconnect();
    } catch {
    }
  } else if (tr.entity?.isValid) {
    try {
      tr.entity.remove();
    } catch {
    }
  }
  tr.simPlayer = void 0;
  tr.entity = void 0;
}
function syncPauseState() {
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
      }
    } else if (tr.entity?.isValid) {
      try {
        if (playback.paused) tr.entity.clearVelocity();
        tr.entity.setProperty("mocap:is_paused", playback.paused);
      } catch {
      }
    }
  }
}
function makeActiveTrack(track, recording) {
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
    mobEntities: /* @__PURE__ */ new Map(),
    mobEquipHashes: /* @__PURE__ */ new Map(),
    deadMobIds: /* @__PURE__ */ new Set(),
    hiddenRealMobIds: /* @__PURE__ */ new Set(),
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
function startEngine(label, dimensionId, activeTracks) {
  ensurePlayerPlaybackHooks();
  stopPlayback();
  let maxEnd = 0;
  for (const t of activeTracks) {
    const end = t.track.startDelayTicks + t.recording.frames.length;
    if (end > maxEnd) maxEnd = end;
  }
  const state = {
    label,
    dimensionId,
    tracks: activeTracks,
    cursor: 0,
    maxEndTick: maxEnd,
    speed: 1,
    paused: false,
    runId: 0
  };
  state.runId = system2.runInterval(() => {
    if (!playback) return;
    if (playback.paused) {
      const pDim = world3.getDimension(playback.dimensionId);
      for (const tr of playback.tracks) {
        if ((tr.equipResyncTicks ?? 0) > 0 && tr.entity?.isValid) {
          const lt = Math.max(0, Math.min(tr.recording.frames.length - 1, Math.floor(playback.cursor) - tr.track.startDelayTicks));
          const fr = tr.recording.frames[lt];
          if (fr) syncEquipment(tr.entity, tr, fr.equipment, pDim, tr.entity.location);
        }
      }
      return;
    }
    const dim = world3.getDimension(playback.dimensionId);
    for (let ti = 0; ti < playback.tracks.length; ti++) {
      const tr = playback.tracks[ti];
      const localTick = playback.cursor - tr.track.startDelayTicks;
      if (localTick < 0) continue;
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
      const ahead = Math.min(playback.speed, Math.max(0, framesLen - 1 - localTick));
      const steerFrame = sampleFrame(tr.recording.frames, localTick + ahead);
      const recordedVel = frame.velocity ? { ...frame.velocity } : {
        x: (steerFrame.pos.x - frame.pos.x) / ahead,
        y: (steerFrame.pos.y - frame.pos.y) / ahead,
        z: (steerFrame.pos.z - frame.pos.z) / ahead
      };
      const frameForApply = ti === 0 ? frame : { ...frame, mobs: void 0 };
      applyActorFrame(tr, frameForApply, dim, false, false, steerFrame.pos, recordedVel);
      applyBlockAndMobEventsUpTo(tr, localTick, dim);
    }
    playback.cursor += playback.speed;
    if (playback.cursor >= playback.maxEndTick) {
      const anyHoldForever = playback.tracks.some((t) => Boolean(t.track.holdFinalPose));
      if (anyHoldForever) {
        playback.cursor = playback.maxEndTick;
        playback.paused = true;
        for (const tr of playback.tracks) {
          if (tr.track.holdFinalPose) {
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
function playDraftTracks(draftTracks, label = ".studio_draft", pauseTick) {
  if (draftTracks.length === 0) {
    return { ok: false, message: "No clones in Studio draft yet." };
  }
  const activeTracks = [];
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
  if (pauseTick !== void 0) {
    pausePlayback();
    scrubToTick(pauseTick);
  }
  return { ok: true, message: `Loaded ${activeTracks.length} clone(s).` };
}
function playTarget(target) {
  if (target.startsWith(".")) {
    const sceneName = target.slice(1);
    const scene = loadScene(sceneName);
    if (!scene || scene.tracks.length === 0) {
      return { ok: false, message: `Scene '${sceneName}' not found or has no tracks.` };
    }
    const tracks = [];
    let dimId = "minecraft:overworld";
    for (const tr of scene.tracks) {
      const rec2 = loadRecording(tr.recordingName);
      if (!rec2 || rec2.frames.length === 0) continue;
      dimId = rec2.dimensionId;
      tracks.push(makeActiveTrack(tr, rec2));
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
  const track = {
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
function pausePlayback() {
  if (!playback) return false;
  playback.paused = true;
  syncPauseState();
  return true;
}
function resumePlayback() {
  if (!playback) return false;
  playback.paused = false;
  syncPauseState();
  return true;
}
function togglePause() {
  if (!playback) return { active: false, paused: false };
  playback.paused = !playback.paused;
  syncPauseState();
  return { active: true, paused: playback.paused };
}
function setSpeed(multiplier) {
  if (!playback) return false;
  playback.speed = Math.max(0.1, Math.min(5, multiplier));
  return true;
}
function scrubToTick(tick) {
  if (!playback) return false;
  const dim = world3.getDimension(playback.dimensionId);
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
function stopPlayback() {
  if (!playback) return false;
  system2.clearRun(playback.runId);
  let dim;
  try {
    dim = world3.getDimension(playback.dimensionId);
  } catch {
    dim = void 0;
  }
  for (const tr of playback.tracks) {
    removeTrackActor(tr);
    cleanupTrackMobs(tr, dim);
    if (tr.appliedBlockChanges.length > 0) {
      restoreBlocks(playback.dimensionId, tr.appliedBlockChanges);
    }
  }
  playback = void 0;
  return true;
}
function getActiveClones(nearPos) {
  if (!playback) return [];
  return playback.tracks.map((tr, index) => {
    let distanceSq;
    const ent = tr.simPlayer?.isValid ? tr.simPlayer : tr.entity?.isValid ? tr.entity : void 0;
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
      isSimulated: tr.isSimulated,
      distanceSq
    };
  });
}
function findActiveCloneByEntityId(entityId) {
  if (!playback) return void 0;
  for (let i = 0; i < playback.tracks.length; i++) {
    const tr = playback.tracks[i];
    if (tr.simPlayer?.id === entityId || tr.entity?.id === entityId) return i;
  }
  return void 0;
}
function applyLiveCloneAppearance(index, actorName, skinId, holdFinalPose, isSlim, targetMode, capeId) {
  if (!playback) return { ok: false, isSimulated: playbackMode === "simulated" };
  const tr = playback.tracks[index];
  if (!tr) return { ok: false, isSimulated: playbackMode === "simulated" };
  const cleanName = actorName.trim() || tr.track.recordingName;
  const cleanSkin = Math.max(0, Math.min(23, Math.floor(skinId)));
  if (isSlim !== void 0) tr.track.isSlim = isSlim;
  if (capeId !== void 0) tr.track.capeId = Math.max(0, Math.min(31, Math.floor(capeId)));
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
    const dim = world3.getDimension(playback.dimensionId);
    const localTick = Math.floor(playback.cursor) - tr.track.startDelayTicks;
    const frameIdx = localTick >= tr.recording.frames.length && tr.track.holdFinalPose ? tr.recording.frames.length - 1 : Math.max(0, Math.min(tr.recording.frames.length - 1, localTick));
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
    }
    return { ok: true, isSimulated: false };
  }
  return { ok: true, isSimulated: wantSim };
}
function getActiveCloneEquipment(index) {
  const tr = playback?.tracks[index];
  if (!tr || tr.recording.frames.length === 0) return void 0;
  const localTick = Math.floor(playback.cursor) - tr.track.startDelayTicks;
  const fIdx = Math.max(0, Math.min(tr.recording.frames.length - 1, localTick));
  return { ...tr.recording.frames[fIdx]?.equipment ?? {} };
}
function getActiveClonePoseInfo(index) {
  const tr = playback?.tracks[index];
  if (!tr || tr.recording.frames.length === 0) return void 0;
  const localTick = Math.floor(playback.cursor) - tr.track.startDelayTicks;
  const fIdx = Math.max(0, Math.min(tr.recording.frames.length - 1, localTick));
  return { sneaking: Boolean(tr.recording.frames[fIdx]?.flags.isSneaking) };
}
function applyLiveCloneEquipment(label, index, nextEq) {
  const cloned = {
    mainhand: nextEq.mainhand ? { ...nextEq.mainhand } : void 0,
    offhand: nextEq.offhand ? { ...nextEq.offhand } : void 0,
    head: nextEq.head ? { ...nextEq.head } : void 0,
    chest: nextEq.chest ? { ...nextEq.chest } : void 0,
    legs: nextEq.legs ? { ...nextEq.legs } : void 0,
    feet: nextEq.feet ? { ...nextEq.feet } : void 0
  };
  const tr = playback?.tracks[index];
  if (tr) {
    for (const f of tr.recording.frames) {
      f.equipment = { ...cloned };
    }
    tr.lastEquipHash = "";
    const target = tr.simPlayer?.isValid ? tr.simPlayer : tr.entity?.isValid ? tr.entity : void 0;
    if (target) {
      applyEquipmentToEntity(target, cloned);
    }
  }
  const recName = tr?.track.recordingName;
  if (label === ".studio_draft" && recName) {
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
function updateActiveClonePose(label, index, opts) {
  const tr = playback?.tracks[index];
  const applyFrames = (frames) => {
    for (const f of frames) {
      if (opts.pos) f.pos = { x: opts.pos.x, y: opts.pos.y, z: opts.pos.z };
      if (opts.rot) {
        f.rot = { x: opts.rot.x, y: opts.rot.y };
        f.bodyYaw = opts.rot.y;
        f.headYawOffset = 0;
      }
      if (opts.sneaking !== void 0) f.flags.isSneaking = opts.sneaking;
    }
  };
  if (tr) {
    applyFrames(tr.recording.frames);
    if (opts.pos) tr.track.offset = { x: 0, y: 0, z: 0 };
    const ent = tr.simPlayer?.isValid ? tr.simPlayer : tr.entity?.isValid ? tr.entity : void 0;
    if (ent) {
      if (tr.isSimulated && tr.simPlayer?.isValid) {
        if (opts.sneaking !== void 0) tr.simPlayer.isSneaking = opts.sneaking;
        if (opts.pos || opts.rot) {
          const p = opts.pos ?? tr.simPlayer.location;
          const r = opts.rot ?? tr.simPlayer.getRotation();
          tr.simPlayer.teleport(p, { rotation: r });
          try {
            tr.simPlayer.setRotation(r);
            tr.simPlayer.lookAtLocation(lookTargetFromRot(p, r, tr.simPlayer.isSneaking), LookDuration.Instant);
          } catch {
          }
        }
      } else {
        if (opts.sneaking !== void 0) ent.setProperty("mocap:is_sneaking", opts.sneaking);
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
  if (label === ".studio_draft" && recName) {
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
function getPlaybackStatus() {
  if (!playback) return void 0;
  return {
    label: playback.label,
    cursor: Math.floor(playback.cursor),
    maxEndTick: playback.maxEndTick,
    speed: playback.speed,
    paused: playback.paused
  };
}

// src/commands.ts
import {
  CommandPermissionLevel,
  CustomCommandParamType,
  CustomCommandStatus,
  EntityComponentTypes as EntityComponentTypes4,
  ItemStack as ItemStack4,
  system as system3
} from "@minecraft/server";

// src/scenes.ts
function createScene(name) {
  const existing = loadScene(name);
  if (existing) return existing;
  const scene = { name, tracks: [] };
  saveScene(scene);
  return scene;
}
function addTrackToScene(sceneName, track) {
  const scene = loadScene(sceneName) ?? { name: sceneName, tracks: [] };
  scene.tracks.push(track);
  saveScene(scene);
  return scene;
}
function removeTrackFromScene(sceneName, index) {
  const scene = loadScene(sceneName);
  if (!scene || index < 0 || index >= scene.tracks.length) return void 0;
  scene.tracks.splice(index, 1);
  saveScene(scene);
  return scene;
}
function makeTrack(recordingName, startDelayTicks = 0, offset = { x: 0, y: 0, z: 0 }, actorName = "", skinId = 0, holdFinalPose = false, isSlim = false, capeId = 0) {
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

// src/worldSelector.ts
import {
  EntityComponentTypes as EntityComponentTypes3,
  ItemStack as ItemStack3,
  world as world4
} from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";

// src/generated_worlds.ts
var GENERATED_WORLDS = [
  {
    "index": 0,
    "id": "z5JxEe4Ncvk",
    "name": "Fisherman",
    "iconPath": "textures/ui/worlds/z5JxEe4Ncvk",
    "port": 19133
  },
  {
    "index": 1,
    "id": "MmnS6Dpkll8",
    "name": "My World",
    "iconPath": "textures/ui/worlds/MmnS6Dpkll8",
    "port": 19134
  },
  {
    "index": 2,
    "id": "5XfmhoyywUI",
    "name": "map 6",
    "iconPath": "textures/ui/worlds/5XfmhoyywUI",
    "port": 19135
  },
  {
    "index": 3,
    "id": "73MSyTAREEo",
    "name": "My World (3)",
    "iconPath": "textures/ui/worlds/73MSyTAREEo",
    "port": 19136
  },
  {
    "index": 4,
    "id": "5MctEuikldk",
    "name": "My World",
    "iconPath": "textures/ui/worlds/5MctEuikldk",
    "port": 19137
  },
  {
    "index": 5,
    "id": "q6D78-sYIdg",
    "name": "Old Japanese Town in the Cherry Biome",
    "iconPath": "textures/ui/worlds/q6D78-sYIdg",
    "port": 19138
  },
  {
    "index": 6,
    "id": "CH_9L3C53Mw",
    "name": "ideal world (1)",
    "iconPath": "textures/ui/worlds/CH_9L3C53Mw",
    "port": 19139
  },
  {
    "index": 7,
    "id": "z8BamYi_JL8",
    "name": "world-5",
    "iconPath": "textures/ui/worlds/z8BamYi_JL8",
    "port": 19140
  },
  {
    "index": 8,
    "id": "72XJmz5RCl4",
    "name": "Hive Games",
    "iconPath": "textures/ui/worlds/72XJmz5RCl4",
    "port": 19141
  },
  {
    "index": 9,
    "id": "XPgLz9qlN0I",
    "name": "My World",
    "iconPath": "textures/ui/worlds/XPgLz9qlN0I",
    "port": 19142
  },
  {
    "index": 10,
    "id": "yX64mEpS2kE",
    "name": "ctf lobby (imported)",
    "iconPath": "textures/ui/worlds/yX64mEpS2kE",
    "port": 19143
  },
  {
    "index": 11,
    "id": "oPX1_MJhJmk",
    "name": "world-8 (imported)",
    "iconPath": "textures/ui/worlds/oPX1_MJhJmk",
    "port": 19144
  },
  {
    "index": 12,
    "id": "AaQeAcf9Exc",
    "name": "mapctff",
    "iconPath": "textures/ui/worlds/AaQeAcf9Exc",
    "port": 19145
  },
  {
    "index": 13,
    "id": "BJTrxXznGyU",
    "name": "world-6",
    "iconPath": "textures/ui/worlds/BJTrxXznGyU",
    "port": 19146
  },
  {
    "index": 14,
    "id": "eQmn6AmvB30",
    "name": "world-4",
    "iconPath": "textures/ui/worlds/eQmn6AmvB30",
    "port": 19147
  },
  {
    "index": 15,
    "id": "Le3sKrSS8Ns",
    "name": "world-1",
    "iconPath": "textures/ui/worlds/Le3sKrSS8Ns",
    "port": 19148
  },
  {
    "index": 16,
    "id": "KwuyqhD1Zss",
    "name": "fh2",
    "iconPath": "textures/ui/worlds/KwuyqhD1Zss",
    "port": 19149
  },
  {
    "index": 17,
    "id": "kZ1XvQI_lY0",
    "name": "My World",
    "iconPath": "textures/ui/worlds/kZ1XvQI_lY0",
    "port": 19150
  },
  {
    "index": 18,
    "id": "n6U5wNAPomc",
    "name": "ideal world",
    "iconPath": "textures/ui/worlds/n6U5wNAPomc",
    "port": 19151
  },
  {
    "index": 19,
    "id": "AVqwZaKcHpc",
    "name": "My World (2)",
    "iconPath": "textures/ui/worlds/AVqwZaKcHpc",
    "port": 19152
  },
  {
    "index": 20,
    "id": "welMuQGPizo",
    "name": "My World",
    "iconPath": "textures/ui/worlds/welMuQGPizo",
    "port": 19153
  },
  {
    "index": 21,
    "id": "FjX8iRggEyw",
    "name": "End transformation",
    "iconPath": "textures/ui/worlds/FjX8iRggEyw",
    "port": 19154
  },
  {
    "index": 22,
    "id": "Agk20sGR6bs",
    "name": "\xA7l\xA7aJapanese \xA7cVillage",
    "iconPath": "textures/ui/worlds/Agk20sGR6bs",
    "port": 19155
  },
  {
    "index": 23,
    "id": "CXu7Sm1sO_Q",
    "name": "Medieval Town",
    "iconPath": "textures/ui/worlds/CXu7Sm1sO_Q",
    "port": 19156
  },
  {
    "index": 24,
    "id": "49oLAd_gflo",
    "name": "My World",
    "iconPath": "textures/ui/worlds/49oLAd_gflo",
    "port": 19157
  },
  {
    "index": 25,
    "id": "09StBfNq6ZA",
    "name": "My World",
    "iconPath": "textures/ui/worlds/09StBfNq6ZA",
    "port": 19158
  },
  {
    "index": 26,
    "id": "hJ0E-lRizOk",
    "name": "Old Japanese Town in the Cherry Biome",
    "iconPath": "textures/ui/worlds/hJ0E-lRizOk",
    "port": 19159
  },
  {
    "index": 27,
    "id": "9IIXCvOuO1w",
    "name": "My World",
    "iconPath": "textures/ui/worlds/9IIXCvOuO1w",
    "port": 19160
  },
  {
    "index": 28,
    "id": "FKjDW3WLPZo",
    "name": "Wheatfields",
    "iconPath": "textures/ui/worlds/FKjDW3WLPZo",
    "port": 19161
  },
  {
    "index": 29,
    "id": "4QUzIwUuzSQ",
    "name": "The Hive - floral",
    "iconPath": "textures/ui/worlds/4QUzIwUuzSQ",
    "port": 19162
  },
  {
    "index": 30,
    "id": "MGqsG97xgmQ",
    "name": "Hidden Leaf Village",
    "iconPath": "textures/ui/worlds/MGqsG97xgmQ",
    "port": 19163
  },
  {
    "index": 31,
    "id": "fEZJUQn4gRo",
    "name": "Mundo chinobi 2.0",
    "iconPath": "textures/ui/worlds/fEZJUQn4gRo",
    "port": 19164
  },
  {
    "index": 32,
    "id": "zOh8UI3dF4A",
    "name": "My World",
    "iconPath": "textures/ui/worlds/zOh8UI3dF4A",
    "port": 19165
  },
  {
    "index": 33,
    "id": "wU5LnOdQ5yk",
    "name": "My World",
    "iconPath": "textures/ui/worlds/wU5LnOdQ5yk",
    "port": 19166
  },
  {
    "index": 34,
    "id": "UQB6zL6b758",
    "name": "My World",
    "iconPath": "textures/ui/worlds/UQB6zL6b758",
    "port": 19167
  },
  {
    "index": 35,
    "id": "tp0qlwbdZJs",
    "name": "My World",
    "iconPath": "textures/ui/worlds/tp0qlwbdZJs",
    "port": 19168
  },
  {
    "index": 36,
    "id": "MsySVmrSWiE",
    "name": "My World",
    "iconPath": "textures/ui/worlds/MsySVmrSWiE",
    "port": 19169
  },
  {
    "index": 37,
    "id": "Kg-0pj4Q2jU",
    "name": "My World",
    "iconPath": "textures/ui/worlds/Kg-0pj4Q2jU",
    "port": 19170
  },
  {
    "index": 38,
    "id": "HntYHuK0w0M",
    "name": "One Block | MCPEML",
    "iconPath": "textures/ui/worlds/HntYHuK0w0M",
    "port": 19171
  },
  {
    "index": 39,
    "id": "AxeYukskbEw",
    "name": "My World",
    "iconPath": "textures/ui/worlds/AxeYukskbEw",
    "port": 19172
  },
  {
    "index": 40,
    "id": "5xbIDnrOZkc",
    "name": "My World (1)",
    "iconPath": "textures/ui/worlds/5xbIDnrOZkc",
    "port": 19173
  }
];

// src/worldSelector.ts
var PROXY_WORLD_PROP = "mocap:proxy_world_idx";
var hiddenHotbars = /* @__PURE__ */ new Map();
var directorHiddenPlayers = /* @__PURE__ */ new Set();
function isDirectorHidden(player) {
  return directorHiddenPlayers.has(player.id);
}
function toggleDirectorHide(player) {
  const inv = player.getComponent(EntityComponentTypes3.Inventory);
  const container = inv?.container;
  if (!directorHiddenPlayers.has(player.id)) {
    directorHiddenPlayers.add(player.id);
    try {
      player.addEffect("invisibility", 2e7, { amplifier: 1, showParticles: false });
    } catch {
    }
    if (container) {
      const saved = [];
      for (let i = 0; i < 9; i++) {
        const it = container.getItem(i);
        if (it && it.typeId.startsWith("mocap:")) {
          saved.push({ slot: i, typeId: it.typeId, amount: it.amount });
          container.setItem(i, void 0);
        }
      }
      hiddenHotbars.set(player.id, saved);
    }
    player.sendMessage("\xA7e[Director] Director Hide ON (invisible + hotbar tools hidden). Run \xA7b/mocap:hide\xA7e to restore!");
    return true;
  }
  directorHiddenPlayers.delete(player.id);
  try {
    player.removeEffect("invisibility");
  } catch {
  }
  if (container) {
    const saved = hiddenHotbars.get(player.id) ?? [];
    for (const s of saved) {
      try {
        container.setItem(s.slot, new ItemStack3(s.typeId, s.amount));
      } catch {
      }
    }
    hiddenHotbars.delete(player.id);
  }
  player.sendMessage("\xA7a[Director] Director Hide OFF (tools & visibility restored).");
  return false;
}
function getActiveProxyWorldIndex() {
  const v = world4.getDynamicProperty(PROXY_WORLD_PROP);
  return typeof v === "number" ? v : 0;
}
async function openWorldSelectorMenu(player) {
  if (GENERATED_WORLDS.length === 0) {
    player.sendMessage("\xA7e[Proxy] No worlds indexed yet. Run \xA7bnpm run scan\xA7e on the host PC first.");
    return;
  }
  const activeIdx = getActiveProxyWorldIndex();
  const form = new ActionFormData().title("mcp:World Selector (Proxy)").body(`\xA7fSelect any local world to switch via the \xA7b127.0.0.1:19132\xA7f Proxy.
\xA77Current: \xA7a#${activeIdx} ${GENERATED_WORLDS[activeIdx]?.name ?? "Unknown"}`);
  for (const w of GENERATED_WORLDS) {
    const badge = w.index === activeIdx ? "\xA7a[CURRENT]" : Math.abs(w.index - activeIdx) <= 1 ? "\xA7b[READY]" : "\xA77[ON DISK]";
    form.button(`${badge} \xA7f${w.name}`, w.iconPath);
  }
  const res = await form.show(player);
  if (res.canceled || res.selection === void 0) return;
  const chosen = GENERATED_WORLDS[res.selection];
  if (!chosen) return;
  if (chosen.index === activeIdx) {
    player.sendMessage("\xA7e[Proxy] You are already in this world!");
    return;
  }
  world4.setDynamicProperty(PROXY_WORLD_PROP, chosen.index);
  const ipcPayload = `[MOCAP_IPC]:${JSON.stringify({ action: "switch_world", index: chosen.index })}`;
  player.sendMessage(`\xA7b[Proxy] Switching to '${chosen.name}'...`);
  player.sendMessage(ipcPayload);
}

// src/commands.ts
function ok(message) {
  return { status: CustomCommandStatus.Success, message };
}
function fail(message) {
  return { status: CustomCommandStatus.Failure, message };
}
function actorPlayer(origin) {
  const ent = origin.sourceEntity;
  return ent && ent.typeId === "minecraft:player" ? ent : void 0;
}
function giveMocapKit(p) {
  const inv = p.getComponent(EntityComponentTypes4.Inventory);
  const container = inv?.container;
  if (!container) return;
  container.setItem(0, new ItemStack4("mocap:record_tool", 1));
  container.setItem(1, new ItemStack4("mocap:clone_tool", 1));
  container.setItem(2, new ItemStack4("mocap:director_remote", 1));
  container.setItem(3, new ItemStack4("mocap:playback_tool", 1));
  container.setItem(4, new ItemStack4("mocap:edit_tool", 1));
  container.setItem(5, new ItemStack4("mocap:world_selector", 1));
  p.sendMessage(
    "\xA7e[Mocap Note] Put \xA7bBedrock Mocap [RP]\xA7e ABOVE other packs for all 24 SimulatedPlayer skins. Using Actions & Stuff? Merge its .mcpack in \xA7bdocs/index.html\xA7e to keep BOTH animations + custom skins!"
  );
}
function registerCommands() {
  system3.beforeEvents.startup.subscribe((ev) => {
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
      (_origin, name) => {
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
      (_origin, target) => {
        let res;
        system3.run(() => {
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
      () => pausePlayback() ? ok("Playback paused.") : fail("Nothing playing.")
    );
    reg.registerCommand(
      {
        name: "mocap:resume",
        description: "Resume paused playback",
        permissionLevel: CommandPermissionLevel.GameDirectors
      },
      () => resumePlayback() ? ok("Playback resumed.") : fail("Nothing playing.")
    );
    reg.registerCommand(
      {
        name: "mocap:stop",
        description: "Stop playback, despawn actors, and restore blocks",
        permissionLevel: CommandPermissionLevel.GameDirectors
      },
      () => {
        system3.run(() => stopPlayback());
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
      (_origin, mult) => setSpeed(mult) ? ok(`Playback speed set to ${mult}x.`) : fail("Nothing playing.")
    );
    reg.registerCommand(
      {
        name: "mocap:scrub",
        description: "Scrub active playback to a specific tick",
        permissionLevel: CommandPermissionLevel.GameDirectors,
        mandatoryParameters: [{ name: "tick", type: CustomCommandParamType.Integer }]
      },
      (_origin, tick) => {
        if (!getPlaybackStatus()) return fail("Nothing playing.");
        system3.run(() => scrubToTick(tick));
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
      (_origin, sceneName) => {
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
      (_origin, sceneName, recName, delayTicks = 0, xOff = 0, yOff = 0, zOff = 0, actorName = "", skinId = 0) => {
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
        system3.run(() => {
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
  system3.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (!ev.id.startsWith("mocap:")) return;
    const cmd = ev.id.slice("mocap:".length);
    const msg = ev.message.trim();
    const parts = msg ? msg.split(/\s+/) : [];
    const srcPlayer = ev.sourceEntity?.typeId === "minecraft:player" ? ev.sourceEntity : void 0;
    if (cmd === "kit" && srcPlayer) {
      giveMocapKit(srcPlayer);
    } else if (cmd === "rec_start" && srcPlayer) {
      if (startRecording(srcPlayer)) srcPlayer.sendMessage("\xA7c[Mocap] Recording started.");
    } else if (cmd === "rec_stop") {
      const rec = stopRecording();
      if (rec && srcPlayer) srcPlayer.sendMessage(`\xA7e[Mocap] Stopped (${rec.frames.length} ticks).`);
    } else if (cmd === "rec_save" && parts[0]) {
      const saved = saveLastRecording(parts[0]);
      if (saved && srcPlayer) srcPlayer.sendMessage(`\xA7a[Mocap] Saved '${saved.name}'.`);
    } else if (cmd === "play" && parts[0]) {
      const res = playTarget(parts[0]);
      srcPlayer?.sendMessage(`\xA7b[Mocap] ${res.message}`);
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

// src/studio.ts
var draft = {
  active: false,
  draftId: "",
  tracks: [],
  recordingClone: false,
  activeDelayTick: 0
};
var staticNpcs = [];
var npcCounter = 0;
function getStudioDraft() {
  return {
    active: draft.active,
    draftId: draft.draftId,
    tracks: [...draft.tracks],
    recordingClone: draft.recordingClone,
    activeDelayTick: draft.activeDelayTick
  };
}
function getStaticNpcs() {
  return [...staticNpcs];
}
function combinedStageTracks() {
  return [...draft.tracks, ...staticNpcs];
}
function refreshStagePreview(previewTick = 0) {
  const tracks = combinedStageTracks();
  if (tracks.length > 0) {
    playDraftTracks(tracks, draft.active ? ".studio_draft" : ".static_npcs", previewTick);
  } else {
    stopPlayback();
  }
}
function startSingleTakeRecording(player) {
  draft.recordingClone = false;
  if (staticNpcs.length > 0) {
    playDraftTracks(staticNpcs, ".static_npcs", 0);
  }
  return startRecording(player);
}
function startFreshStudioClone1(player) {
  if (staticNpcs.length > 0) {
    playDraftTracks(staticNpcs, ".static_npcs", 0);
  } else {
    stopPlayback();
  }
  draft.active = true;
  draft.draftId = `s${Date.now() % 1e5}`;
  draft.tracks = [];
  draft.activeDelayTick = 0;
  draft.recordingClone = true;
  if (!startRecording(player)) {
    draft.active = false;
    draft.recordingClone = false;
    return void 0;
  }
  return draft.draftId;
}
function startNextStudioClone(player, delayTick = 0) {
  if (!draft.active) return { ok: false, cloneNumber: 0 };
  const tick = Math.max(0, Math.floor(delayTick));
  draft.activeDelayTick = tick;
  draft.recordingClone = true;
  const tracks = combinedStageTracks();
  if (tracks.length > 0) {
    playDraftTracks(tracks, ".studio_draft");
  }
  if (!startRecording(player)) {
    draft.recordingClone = false;
    return { ok: false, cloneNumber: draft.tracks.length + 1 };
  }
  return { ok: true, cloneNumber: draft.tracks.length + 1 };
}
function saveCurrentStudioClone(actorName, skinId, holdFinalPose, isSlim = false, capeId = 0) {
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
  const previewTick = holdFinalPose ? 999999 : 0;
  refreshStagePreview(previewTick);
  return { cloneNumber, clipName };
}
function summonStaticStudioClone(player, actorName, skinId, isSlim, capeId = 0, copyPlayerGear = false) {
  const npcNumber = ++npcCounter;
  const clipName = `__npc_${Date.now() % 1e5}_${npcNumber}`;
  const cleanName = actorName.trim() || `NPC ${staticNpcs.length + 1}`;
  const loc = player.location;
  const rot = player.getRotation();
  const eq = copyPlayerGear ? captureEquipment(player) : {};
  const frame = {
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
  const rec = {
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
  staticNpcs.push(
    makeTrack(clipName, 0, { x: 0, y: 0, z: 0 }, cleanName, skinId, true, isSlim, capeId)
  );
  refreshStagePreview(0);
  return { cloneNumber: staticNpcs.length, clipName };
}
function removeStaticNpc(index) {
  if (index < 0 || index >= staticNpcs.length) return false;
  const removed = staticNpcs.splice(index, 1)[0];
  if (removed) deleteRecording(removed.recordingName);
  refreshStagePreview(0);
  return true;
}
function clearAllStaticNpcs() {
  const count = staticNpcs.length;
  for (const n of staticNpcs) {
    deleteRecording(n.recordingName);
  }
  staticNpcs.length = 0;
  refreshStagePreview(0);
  return count;
}
function updateStaticNpcInPlace(index, actorName, skinId, isSlim, capeId) {
  const tr = staticNpcs[index];
  if (!tr) return false;
  tr.actorName = actorName.trim() || tr.actorName;
  tr.skinId = Math.max(0, Math.min(23, Math.floor(skinId)));
  if (isSlim !== void 0) tr.isSlim = isSlim;
  if (capeId !== void 0) tr.capeId = Math.max(0, Math.min(31, Math.floor(capeId)));
  return true;
}
function finalizeStudioDraft(studioName) {
  stopPlayback();
  const cleanName = studioName.trim() || `studio_${Date.now() % 1e4}`;
  const tracks = draft.tracks.map((t) => ({ ...t }));
  saveScene({ name: cleanName, tracks });
  draft.active = false;
  draft.draftId = "";
  draft.tracks = [];
  draft.recordingClone = false;
  draft.activeDelayTick = 0;
  return { name: cleanName, count: tracks.length };
}
function removeDraftClone(index) {
  if (index < 0 || index >= draft.tracks.length) return false;
  const removed = draft.tracks.splice(index, 1)[0];
  if (removed) deleteRecording(removed.recordingName);
  if (draft.tracks.length === 0) {
    draft.active = false;
    draft.draftId = "";
    draft.recordingClone = false;
    draft.activeDelayTick = 0;
  }
  refreshStagePreview(0);
  return true;
}
function updateDraftCloneInPlace(index, actorName, skinId, holdFinalPose, isSlim, capeId) {
  const tr = draft.tracks[index];
  if (!tr) return false;
  tr.actorName = actorName.trim() || tr.actorName;
  tr.skinId = Math.max(0, Math.min(23, Math.floor(skinId)));
  tr.holdFinalPose = holdFinalPose;
  if (isSlim !== void 0) tr.isSlim = isSlim;
  if (capeId !== void 0) tr.capeId = Math.max(0, Math.min(31, Math.floor(capeId)));
  return true;
}
function discardStudioDraft() {
  for (const t of draft.tracks) {
    deleteRecording(t.recordingName);
  }
  draft.active = false;
  draft.draftId = "";
  draft.tracks = [];
  draft.recordingClone = false;
  draft.activeDelayTick = 0;
  refreshStagePreview(0);
}
function stopSoloTake() {
  const rec = stopRecording();
  refreshStagePreview(0);
  draft.recordingClone = false;
  return rec?.frames.length ?? 0;
}

// src/ui.ts
import { ItemStack as ItemStack5 } from "@minecraft/server";
import { ActionFormData as ActionFormData2, ModalFormData } from "@minecraft/server-ui";
var SKIN_CATALOG = [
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
function skinDefaultSlim(id) {
  return SKIN_CATALOG[id]?.slim ?? false;
}
function skinName(id) {
  return SKIN_CATALOG[id]?.name ?? `Skin #${id}`;
}
function skinCardIcon(id) {
  const safe = Math.max(0, Math.min(23, Math.floor(id)));
  return `textures/ui/mocap/skins/card_${safe}`;
}
var CAPE_CATALOG = [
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
function capeName(id) {
  return CAPE_CATALOG[id]?.name ?? `Cape #${id}`;
}
function capeCardIcon(id) {
  const safe = Math.max(0, Math.min(31, Math.floor(id)));
  return `textures/ui/mocap/capes/card_${safe}`;
}
async function openCapeCardPicker(player, subtitle, currentCapeId) {
  const form = new ActionFormData2().title("mcp:Pick Cape Card").body(
    `\xA7f${subtitle}
\xA77Only applies to this clone! Slots 24-31 load from \xA7bcustom_cape_1..8.png\xA77 (see \xA7eHOW_TO_CUSTOM_CAPES.txt\xA77 or our web Skin & Cape Studio).`
  );
  for (const c of CAPE_CATALOG) {
    const activeMark = c.id === currentCapeId ? " \xA7a[Selected]" : "";
    form.button(`${c.name} \xA77[${c.tag}]${activeMark}`, capeCardIcon(c.id));
  }
  const res = await form.show(player);
  if (res.canceled || res.selection === void 0) return void 0;
  return CAPE_CATALOG[res.selection]?.id ?? 0;
}
async function openSkinCardPicker(player, subtitle, currentSkinId) {
  const form = new ActionFormData2().title("mcp:Pick Skin Card").body(
    `\xA7f${subtitle}
\xA77Slots 16-23 load from \xA7bcustom_1..8.png\xA77 (see \xA7eHOW_TO_CUSTOM_SKINS.txt\xA77 or our web Skin & Cape Studio).`
  );
  for (const s of SKIN_CATALOG) {
    const activeMark = s.id === currentSkinId ? " \xA7a[Selected]" : "";
    form.button(`${s.name} \xA77[${s.tag}]${activeMark}`, skinCardIcon(s.id));
  }
  const res = await form.show(player);
  if (res.canceled || res.selection === void 0) return void 0;
  return SKIN_CATALOG[res.selection]?.id ?? 0;
}
async function openDirectorMenu(player) {
  const status = getPlaybackStatus();
  const recActive = isRecording();
  const unsaved = getLastRecording();
  const draft2 = getStudioDraft();
  const mode = getPlaybackMode();
  const headerLines = [
    recActive ? draft2.recordingClone ? `\xA7c* \xA7fStudio Recording Clone #${draft2.tracks.length + 1}` : "\xA7c* \xA7fRecording Solo Take \xA77(20Hz)" : draft2.active ? `\xA7d* \xA7fStudio Draft Open \xA77(${draft2.tracks.length} clone(s) ready)` : "\xA7b- \xA7fRecorder Idle",
    status ? `\xA7b> \xA7f${status.label} \xA77(${status.cursor}/${status.maxEndTick}t, ${status.speed}x${status.paused ? ", \xA7ePAUSED\xA77" : ""})` : "\xA77- \xA7fPlayback Idle",
    `\xA77Default Rig: \xA7e${mode === "simulated" ? "Real Player + Custom Skins" : "Mannequin Only"}`
  ];
  const form = new ActionFormData2().title("mcp:Mocap Director").body(headerLines.join("\n"));
  const actions = [];
  if (recActive) {
    if (draft2.recordingClone) {
      form.button(
        `Stop & Save Clone #${draft2.tracks.length + 1}`,
        "textures/items/clone_tool"
      );
      actions.push(() => openSaveStudioCloneModal(player));
    } else {
      form.button("Stop Single Take", "textures/items/record_tool");
      actions.push(() => openStopSingleTakeFlow(player));
    }
  } else if (draft2.active) {
    form.button(
      `Record Next Clone #${draft2.tracks.length + 1} (Play Clones Live)`,
      "textures/items/record_tool"
    );
    actions.push(() => launchNextStudioClone(player));
    form.button("Summon Static Player (NPC Prop)", "textures/items/clone_tool");
    actions.push(() => openSummonStaticCloneModal(player));
    if (draft2.tracks.length > 0) {
      form.button(
        `Finish & Save Studio (${draft2.tracks.length} Clones)`,
        "textures/items/clone_tool"
      );
      actions.push(() => openFinalizeStudioModal(player));
      form.button("Edit / Delete Draft Clones", "textures/items/edit_tool");
      actions.push(() => openDraftCloneManager(player));
    }
    form.button("Discard Studio Draft", "textures/ui/mocap/trash");
    actions.push(() => {
      discardStudioDraft();
      player.sendMessage("\xA7e[Studio] Discarded current Studio Draft.");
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
  if (unsaved && !draft2.active && !recActive) {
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
        player.sendMessage("\xA7a[Mocap] Resumed playback.");
      } else {
        pausePlayback();
        player.sendMessage("\xA7e[Mocap] Frozen mid-pose.");
      }
    });
    form.button("Speed & Timeline Scrub", "textures/items/director_remote");
    actions.push(() => openPlaybackControlsModal(player));
    form.button("Stop & Restore Blocks", "textures/items/record_tool");
    actions.push(() => {
      stopPlayback();
      player.sendMessage("\xA7c[Mocap] Stopped playback and restored blocks.");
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
      `\xA7b[Mocap] Mode set to \xA7e${next === "simulated" ? "Real Player (Auto-Skin for custom skins)" : "Mannequin Only"}\xA7b.`
    );
  });
  form.button(
    customKeybindProfile ? "Keybinds: Custom (Shift=Sprint, C=Sneak)" : "Keybinds: Default (Ctrl=Sprint, Shift=Sneak)",
    "textures/items/edit_tool"
  );
  actions.push(() => {
    customKeybindProfile = !customKeybindProfile;
    player.sendMessage(
      customKeybindProfile
        ? "\xA7a[Mocap] Keybind profile set to \xA7eCustom (Shift=Sprint, C=Sneak)\xA7a."
        : "\xA7b[Mocap] Keybind profile set to \xA7eDefault (Ctrl=Sprint, Shift=Sneak)\xA7b."
    );
  });
  form.button("Remove All Static NPCs", "textures/items/delete_tool");
  actions.push(() => {
    let removed = 0;
    for (const dimId of ["minecraft:overworld", "minecraft:nether", "minecraft:the_end"]) {
      try {
        for (const npc of world.getDimension(dimId).getEntities({ type: "mocap:actor", tags: ["mocap_static_npc"] })) {
          npc.remove();
          removed++;
        }
      } catch {}
    }
    player.sendMessage(`\xA7e[Mocap] Removed ${removed} static NPC(s).`);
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
  if (res.canceled || res.selection === void 0) return;
  await actions[res.selection]?.();
}
function launchNextStudioClone(player) {
  const res = startNextStudioClone(player, 0);
  if (res.ok) {
    player.sendMessage(
      `\xA7c* [Studio] Clone #${res.cloneNumber} recording started! Previous clone(s) are playing live - click Save Clone Tool when done.`
    );
  } else {
    player.sendMessage("\xA7c[Studio] Could not start next clone recording.");
  }
}
async function openDraftRecordChoiceMenu(player) {
  const draft2 = getStudioDraft();
  if (!draft2.active || draft2.tracks.length === 0) {
    await openRecordModeMenu(player);
    return;
  }
  const form = new ActionFormData2().title("mcp:Studio Workspace Open").body(`\xA7d${draft2.tracks.length} clone(s) / NPC(s)\xA7f active in workspace.
Pick what you want to do next:`);
  form.button(`Record Next Clone #${draft2.tracks.length + 1} (With Clones)`, "textures/items/record_tool");
  form.button("Summon Another Static NPC (Keep Workspace)", "textures/items/edit_tool");
  form.button(`Finish & Save Whole Studio (${draft2.tracks.length})`, "textures/items/clone_tool");
  form.button("Clear Workspace & Start Single Take", "textures/items/record_tool");
  form.button("Clear Workspace & Remove All Clones/NPCs", "textures/ui/mocap/trash");
  const res = await form.show(player);
  if (res.canceled || res.selection === void 0) return;
  if (res.selection === 0) {
    launchNextStudioClone(player);
  } else if (res.selection === 1) {
    await openSummonStaticCloneModal(player);
  } else if (res.selection === 2) {
    await openFinalizeStudioModal(player);
  } else if (res.selection === 3) {
    discardStudioDraft();
    if (startSingleTakeRecording(player)) {
      player.sendMessage("\xA7c* [Single] Cleared draft & started Single Take (20Hz)!");
    }
  } else {
    discardStudioDraft();
    player.sendMessage("\xA7e[Studio] Cleared workspace & removed all NPCs/clones.");
  }
}
async function openRecordModeMenu(player) {
  const npcs = getStaticNpcs();
  const npcNote = npcs.length > 0 ? `
\xA77(${npcs.length} Static NPC(s) will stay on stage while you record.)` : "";
  const form = new ActionFormData2().title("mcp:Start Recording").body(`\xA7fChoose Single Take (one player) or Multi-Clone Studio (Clone #1).${npcNote}`);
  form.button("Single Take (One Player)", "textures/items/record_tool");
  form.button("Multi-Clone Studio (Start Clone #1)", "textures/items/clone_tool");
  const res = await form.show(player);
  if (res.canceled || res.selection === void 0) return;
  if (res.selection === 0) {
    if (startSingleTakeRecording(player)) {
      player.sendMessage("\xA7c* [Single] Recording started (20Hz). Click Record Tool or Save Clone Tool when done.");
    }
  } else {
    const id = startFreshStudioClone1(player);
    if (id) {
      player.sendMessage(
        "\xA7c* [Studio] Clone #1 recording started! Act out your moves, then click the Save Clone Tool when done."
      );
    }
  }
}
async function openCloneToolMenu(player) {
  const npcs = getStaticNpcs();
  const form = new ActionFormData2().title("mcp:Clones & Static NPCs").body(`\xA7fStart a Multi-Clone Studio recording, or summon & manage unlimited Static NPCs (${npcs.length} active).`);
  form.button("Start Multi-Clone Studio (Record Clone #1)", "textures/items/record_tool");
  form.button("Summon Static NPC (Unlimited Props)", "textures/items/clone_tool");
  form.button(`Edit / Remove Static NPCs (${npcs.length})`, "textures/items/edit_tool");
  form.button("Open Director Remote", "textures/items/director_remote");
  const res = await form.show(player);
  if (res.canceled || res.selection === void 0) return;
  if (res.selection === 0) {
    const id = startFreshStudioClone1(player);
    if (id) {
      player.sendMessage(
        "\xA7c* [Studio] Clone #1 recording started! Act out your moves, then click the Save Clone Tool when done."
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
async function openStaticNpcManager(player) {
  const npcs = getStaticNpcs();
  const form = new ActionFormData2().title("mcp:Static NPCs").body(`\xA7f${npcs.length} Static NPC(s) spawned. Edit skin, cape, gear, or remove anytime.`);
  if (npcs.length > 0) {
    form.button(`Clear All Static NPCs (${npcs.length})`, "textures/ui/mocap/trash");
  }
  form.button("Summon Another Static NPC", "textures/items/clone_tool");
  for (let i = 0; i < npcs.length; i++) {
    const n = npcs[i];
    form.button(`Edit #${i + 1} ${n.actorName} (${skinName(n.skinId)})`, skinCardIcon(n.skinId));
  }
  const res = await form.show(player);
  if (res.canceled || res.selection === void 0) return;
  if (npcs.length > 0) {
    if (res.selection === 0) {
      const okClear = await confirmDeleteModal(player, `Clear ALL ${npcs.length} Static NPC(s)?`);
      if (okClear) {
        const removed = clearAllStaticNpcs();
        player.sendMessage(`\xA7c[NPC] Cleared ${removed} Static NPC(s).`);
      }
      return;
    }
    if (res.selection === 1) {
      await openSummonStaticCloneModal(player);
      return;
    }
    const npcIdx = res.selection - 2;
    const draft2 = getStudioDraft();
    await openQuickEditActiveCloneActions(player, draft2.tracks.length + npcIdx);
    return;
  }
  await openSummonStaticCloneModal(player);
}
function normalizeItemSpec(raw) {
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
    new ItemStack5(formatted, 1);
    return { spec: { typeId: formatted, glint: false } };
  } catch {
    return { invalid: formatted };
  }
}
function shortItemName(it) {
  return it ? it.typeId.replace("minecraft:", "") : "none";
}
async function openSummonStaticCloneModal(player) {
  const nextNum = getStaticNpcs().length + 1;
  const modal = new ModalFormData().title("mcp:Summon Static NPC").textField("\xA7fClone / NPC NameTag", `NPC ${nextNum}`, { defaultValue: `NPC ${nextNum}` }).toggle("\xA7eChoose Skin With Front-View Cards?", { defaultValue: false }).toggle("\xA7dChoose Cape With Card Previews?", { defaultValue: false }).toggle("\xA7bCopy My Current Armor & Held Items?", { defaultValue: true });
  const mr = await modal.show(player);
  if (mr.canceled || !mr.formValues) return;
  const tag = String(mr.formValues[0] ?? `NPC ${nextNum}`).trim() || `NPC ${nextNum}`;
  const pickSkin = Boolean(mr.formValues[1]);
  const pickCape = Boolean(mr.formValues[2]);
  const copyGear = Boolean(mr.formValues[3]);
  let chosenSkin = 0;
  if (pickSkin) {
    const picked = await openSkinCardPicker(player, `Skin for ${tag}`, 0);
    if (picked !== void 0) chosenSkin = picked;
  }
  let chosenCape = 0;
  if (pickCape) {
    const picked = await openCapeCardPicker(player, `Cape for ${tag}`, 0);
    if (picked !== void 0) chosenCape = picked;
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
    `\xA7a[NPC] Summoned '${tag}' (#${out.cloneNumber}). Right-click with \xA7eEdit Clone\xA7a tool anytime for skin, cape, weapon, or armor!`
  );
}
async function openStopSingleTakeFlow(player) {
  const ticks = stopSoloTake();
  player.sendMessage(`\xA7e[Single] Stopped recording (${ticks} ticks).`);
  await openSaveRecordingModal(player);
}
async function openSaveStudioCloneModal(player) {
  const draft2 = getStudioDraft();
  const nextNum = draft2.tracks.length + 1;
  const form = new ModalFormData().title(`mcp:Save Clone #${nextNum}`).textField("\xA7fClone NameTag", `Clone ${nextNum}`, { defaultValue: `Clone ${nextNum}` }).toggle("\xA7bStay Frozen Forever After Finishing?", { defaultValue: true }).toggle("\xA7eChoose Skin With Front-View Cards?", { defaultValue: false }).toggle("\xA7dChoose Cape With Card Previews?", { defaultValue: false }).toggle("\xA7aFinish & Save Whole Studio Now?", { defaultValue: false });
  const res = await form.show(player);
  if (res.canceled || !res.formValues) {
    const out2 = saveCurrentStudioClone(`Clone ${nextNum}`, 0, true);
    player.sendMessage(
      `\xA7a[Studio] Clone #${out2.cloneNumber} saved! Click Record Tool for Clone #${out2.cloneNumber + 1}, or Save Clone Tool to finish Studio.`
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
    if (picked !== void 0) chosenSkin = picked;
  }
  let chosenCape = 0;
  if (pickCapeNow) {
    const pickedCape = await openCapeCardPicker(player, `Choose Cape for ${tag}`, 0);
    if (pickedCape !== void 0) chosenCape = pickedCape;
  }
  const out = saveCurrentStudioClone(tag, chosenSkin, forever, skinDefaultSlim(chosenSkin), chosenCape);
  if (finishNow) {
    await openFinalizeStudioModal(player);
    return;
  }
  const capeTag = chosenCape > 0 ? `, Cape: ${capeName(chosenCape)}` : "";
  player.sendMessage(
    `\xA7a[Studio] Saved Clone #${out.cloneNumber} ('${tag}', ${skinName(chosenSkin)}${capeTag})! Click \xA7cRecord Tool\xA7a for Clone #${out.cloneNumber + 1}, or click \xA7eSave Clone Tool\xA7a again to finish.`
  );
}
async function openStudioDraftMenu(player) {
  const draft2 = getStudioDraft();
  if (!draft2.active || draft2.tracks.length === 0) {
    player.sendMessage("\xA7e[Studio] No clones recorded in draft yet.");
    return;
  }
  const form = new ActionFormData2().title("mcp:Studio Draft Ready").body(`\xA7d${draft2.tracks.length} clone(s)\xA7f recorded in this Studio.
Record more with Record Tool, or finish & save the Studio.`);
  form.button(`Finish & Save Whole Studio (${draft2.tracks.length} Clones)`, "textures/items/clone_tool");
  form.button(`Record Clone #${draft2.tracks.length + 1} Now`, "textures/items/record_tool");
  form.button("Summon Static Player (NPC)", "textures/items/edit_tool");
  form.button("Edit / Delete Draft Clones", "textures/items/edit_tool");
  form.button("Discard Studio Draft", "textures/ui/mocap/trash");
  const res = await form.show(player);
  if (res.canceled || res.selection === void 0) return;
  if (res.selection === 0) await openFinalizeStudioModal(player);
  else if (res.selection === 1) launchNextStudioClone(player);
  else if (res.selection === 2) await openSummonStaticCloneModal(player);
  else if (res.selection === 3) await openDraftCloneManager(player);
  else {
    discardStudioDraft();
    player.sendMessage("\xA7e[Studio] Draft discarded cleanly.");
  }
}
async function openFinalizeStudioModal(player) {
  const draft2 = getStudioDraft();
  if (draft2.tracks.length === 0) return;
  const defaultName = `studio_${Date.now() % 1e4}`;
  const form = new ModalFormData().title("mcp:Save Multi-Clone Studio").textField("\xA7fStudio Scene Name", "studio_name", { defaultValue: defaultName });
  const res = await form.show(player);
  if (res.canceled || !res.formValues) return;
  const name = String(res.formValues[0] ?? defaultName).trim() || defaultName;
  const saved = finalizeStudioDraft(name);
  player.sendMessage(
    `\xA7a[Studio] Saved '.${saved.name}' with ${saved.count} clone(s)! Open Play Multi-Clone Studios anytime to watch.`
  );
}
async function openDraftCloneManager(player) {
  const draft2 = getStudioDraft();
  if (draft2.tracks.length === 0) return;
  const form = new ActionFormData2().title("mcp:Edit Draft Clones").body("\xA7fPick a clone in this draft to swap Skin Cards, rename, toggle Stay Forever, or delete.");
  for (let i = 0; i < draft2.tracks.length; i++) {
    const t = draft2.tracks[i];
    form.button(
      `#${i + 1} ${t.actorName} (${skinName(t.skinId)}, ${t.holdFinalPose ? "Forever" : "Normal"})`,
      skinCardIcon(t.skinId)
    );
  }
  const r = await form.show(player);
  if (r.canceled || r.selection === void 0) return;
  const idx = r.selection;
  const tr = draft2.tracks[idx];
  if (!tr) return;
  const curCape = tr.capeId ?? 0;
  const menu = new ActionFormData2().title(`mcp:Draft Clone #${idx + 1}`).body(`\xA7fClone: \xA7e${tr.actorName}
\xA77Skin: \xA7b${skinName(tr.skinId)} \xA77(${tr.isSlim ? "Slim 3px" : "Wide 4px"})
\xA77Cape: \xA7d${capeName(curCape)}
\xA77Stay Forever: ${tr.holdFinalPose ? "\xA7aON" : "\xA7cOFF"}`);
  menu.button("Change Skin (Front-View Cards)", skinCardIcon(tr.skinId));
  menu.button("Change Cape (32 Cards)", capeCardIcon(curCape));
  menu.button(`Toggle Slim Skin (${tr.isSlim ? "ON: Slim 3px -> Wide" : "OFF: Wide 4px -> Slim"})`, "textures/items/director_remote");
  menu.button("Rename Clone NameTag", "textures/items/edit_tool");
  menu.button(`Toggle Stay Forever (${tr.holdFinalPose ? "ON -> OFF" : "OFF -> ON"})`, "textures/items/playback_tool");
  menu.button("Delete Clone From Draft", "textures/ui/mocap/trash");
  const act = await menu.show(player);
  if (act.canceled || act.selection === void 0) return;
  if (act.selection === 0) {
    const picked = await openSkinCardPicker(player, `Choose Skin for ${tr.actorName}`, tr.skinId);
    if (picked !== void 0) {
      const nextSlim = skinDefaultSlim(picked);
      updateDraftCloneInPlace(idx, tr.actorName, picked, Boolean(tr.holdFinalPose), nextSlim, curCape);
      applyLiveCloneAppearance(idx, tr.actorName, picked, Boolean(tr.holdFinalPose), nextSlim, void 0, curCape);
      player.sendMessage(`\xA7a[Studio] Set Clone #${idx + 1} skin to ${skinName(picked)} (${nextSlim ? "Slim" : "Wide"})!`);
    }
  } else if (act.selection === 1) {
    const pickedCape = await openCapeCardPicker(player, `Choose Cape for ${tr.actorName}`, curCape);
    if (pickedCape !== void 0) {
      updateDraftCloneInPlace(idx, tr.actorName, tr.skinId, Boolean(tr.holdFinalPose), tr.isSlim, pickedCape);
      applyLiveCloneAppearance(idx, tr.actorName, tr.skinId, Boolean(tr.holdFinalPose), tr.isSlim, void 0, pickedCape);
      player.sendMessage(`\xA7a[Studio] Set Clone #${idx + 1} cape to ${capeName(pickedCape)}!`);
    }
  } else if (act.selection === 2) {
    const nextSlim = !tr.isSlim;
    updateDraftCloneInPlace(idx, tr.actorName, tr.skinId, Boolean(tr.holdFinalPose), nextSlim, curCape);
    applyLiveCloneAppearance(idx, tr.actorName, tr.skinId, Boolean(tr.holdFinalPose), nextSlim, void 0, curCape);
    player.sendMessage(`\xA7a[Studio] Clone #${idx + 1} Arms: ${nextSlim ? "Slim (3px)" : "Wide (4px)"}.`);
  } else if (act.selection === 3) {
    const m = new ModalFormData().title(`mcp:Rename Clone #${idx + 1}`).textField("\xA7fClone NameTag", tr.actorName, { defaultValue: tr.actorName });
    const mr = await m.show(player);
    if (!mr.canceled && mr.formValues) {
      const next = String(mr.formValues[0] ?? tr.actorName).trim() || tr.actorName;
      updateDraftCloneInPlace(idx, next, tr.skinId, Boolean(tr.holdFinalPose), tr.isSlim, curCape);
      applyLiveCloneAppearance(idx, next, tr.skinId, Boolean(tr.holdFinalPose), tr.isSlim, void 0, curCape);
      player.sendMessage(`\xA7a[Studio] Renamed Clone #${idx + 1} to '${next}'.`);
    }
  } else if (act.selection === 4) {
    const nextForever = !tr.holdFinalPose;
    updateDraftCloneInPlace(idx, tr.actorName, tr.skinId, nextForever, tr.isSlim, curCape);
    applyLiveCloneAppearance(idx, tr.actorName, tr.skinId, nextForever, tr.isSlim, void 0, curCape);
    player.sendMessage(`\xA7a[Studio] Clone #${idx + 1} Stay Forever: ${nextForever ? "ON" : "OFF"}.`);
  } else {
    removeDraftClone(idx);
    player.sendMessage(`\xA7e[Studio] Deleted Clone #${idx + 1} from draft.`);
  }
}
async function openSaveRecordingModal(player) {
  const form = new ModalFormData().title("mcp:Save Single Take").textField("\xA7fRecording & Character NameTag", "take_name", {
    defaultValue: `take_${Date.now() % 1e4}`
  });
  const res = await form.show(player);
  if (res.canceled || !res.formValues) return;
  const name = String(res.formValues[0] ?? "").trim();
  if (!name) return;
  const saved = saveLastRecording(name, false);
  player.sendMessage(
    saved ? `\xA7a[Single] Saved '${saved.name}' (${saved.frames.length} ticks).` : "\xA7c[Single] No recording to save."
  );
}
async function openStudioPicker(player) {
  const scenes = listScenes();
  if (scenes.length === 0) {
    player.sendMessage("\xA7e[Studio] No saved Studios yet. Use Record Tool -> Multi-Clone Studio!");
    return;
  }
  const form = new ActionFormData2().title("mcp:Play Multi-Clone Studios").body("\xA7fMulti-Clone Studio scenes saved separately from single takes.");
  for (const s of scenes) {
    const count = getSceneTrackCount(s);
    form.button(`.${s} (${count} clones)`, "textures/items/clone_tool");
  }
  const res = await form.show(player);
  if (res.canceled || res.selection === void 0) return;
  const out = playTarget(`.${scenes[res.selection]}`);
  player.sendMessage(`\xA7b[Studio] ${out.message}`);
}
async function openSinglePicker(player) {
  const singles = listSingleRecordings();
  if (singles.length === 0) {
    player.sendMessage("\xA7e[Single] No saved Single Takes yet.");
    return;
  }
  const form = new ActionFormData2().title("mcp:Play Single Recordings").body("\xA7fSolo recordings (separate from Multi-Clone Studios).");
  for (const r of singles) {
    const meta = getRecordingMeta(r);
    const label = meta && meta.actorName !== r ? `${r} (${meta.actorName})` : r;
    form.button(label, skinCardIcon(meta?.skinId ?? 0));
  }
  const res = await form.show(player);
  if (res.canceled || res.selection === void 0) return;
  const out = playTarget(singles[res.selection]);
  player.sendMessage(`\xA7b[Single] ${out.message}`);
}
async function openPlayPicker(player) {
  const singles = listSingleRecordings();
  const scenes = listScenes();
  if (scenes.length === 0 && singles.length === 0) {
    player.sendMessage("\xA7e[Mocap] No saved recordings or Studios yet.");
    return;
  }
  const form = new ActionFormData2().title("mcp:Select Playback").body("\xA7fPick a Multi-Clone Studio or a Single Recording.");
  const targets = [];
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
  if (res.canceled || res.selection === void 0) return;
  const out = playTarget(targets[res.selection]);
  player.sendMessage(`\xA7b[Mocap] ${out.message}`);
}
async function openPlaybackControlsModal(player) {
  const status = getPlaybackStatus();
  if (!status) return;
  const speeds = [0.25, 0.5, 1, 1.5, 2];
  const defSpeedIdx = Math.max(0, speeds.indexOf(status.speed));
  const form = new ModalFormData().title("mcp:Timeline Scrub & Speed").slider("\xA7fTimeline Tick (Clones move live)", 0, Math.max(1, status.maxEndTick - 1), {
    valueStep: 1,
    defaultValue: status.cursor
  }).dropdown("\xA7fSpeed Multiplier", ["0.25x", "0.5x", "1.0x", "1.5x", "2.0x"], {
    defaultValueIndex: defSpeedIdx
  });
  const res = await form.show(player);
  if (res.canceled || !res.formValues) return;
  const targetTick = Number(res.formValues[0] ?? status.cursor);
  const speedIdx = Number(res.formValues[1] ?? 2);
  setSpeed(speeds[speedIdx] ?? 1);
  scrubToTick(targetTick);
  player.sendMessage(`\xA7b[Mocap] Scrubbed to tick ${targetTick}.`);
}
async function openSavedStudioManager(player) {
  const scenes = listScenes();
  if (scenes.length === 0) {
    player.sendMessage("\xA7e[Studio] No saved Studios yet.");
    return;
  }
  const pick = new ActionFormData2().title("mcp:Manage Saved Studios").body("\xA7fPick a Studio to Play, Edit Clones, Rename, Delete, or Clear All.");
  pick.button(`Clear All Studios & Cache (${scenes.length})`, "textures/ui/mocap/trash");
  for (const s of scenes) {
    pick.button(`.${s} (${getSceneTrackCount(s)} clones)`, "textures/items/clone_tool");
  }
  const r = await pick.show(player);
  if (r.canceled || r.selection === void 0) return;
  if (r.selection === 0) {
    const okClear = await confirmDeleteModal(
      player,
      `Clear ALL ${scenes.length} Studio(s) & studio cache? (Pack & Single Takes stay safe)`
    );
    if (okClear) {
      stopPlayback();
      discardStudioDraft();
      const res2 = clearAllStudios();
      player.sendMessage(`\xA7c[Studio] Cleared ${res2.scenes} Studio(s) and ${res2.clips} cached studio clip(s).`);
    }
    return;
  }
  const sceneName = scenes[r.selection - 1];
  const scene = loadScene(sceneName);
  if (!scene) {
    player.sendMessage(`\xA7e[Studio] '.${sceneName}' not found.`);
    return;
  }
  const menu = new ActionFormData2().title(`mcp:Studio .${scene.name}`).body(`\xA7f${scene.tracks.length} clone(s) in '.${scene.name}'. Choose an action or pick a clone below:`);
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
  if (res.canceled || res.selection === void 0) return;
  if (res.selection === 0) {
    const out = playTarget(`.${scene.name}`);
    player.sendMessage(`\xA7b[Studio] ${out.message}`);
  } else if (res.selection === 1) {
    const m = new ModalFormData().title("mcp:Rename Studio").textField("\xA7fNew Studio Name", scene.name, { defaultValue: scene.name });
    const mr = await m.show(player);
    if (!mr.canceled && mr.formValues) {
      const next = String(mr.formValues[0] ?? "").trim();
      if (next && renameScene(scene.name, next)) {
        player.sendMessage(`\xA7a[Studio] Renamed '.${scene.name}' -> '.${next}'.`);
      }
    }
  } else if (res.selection === 2) {
    const okDel = await confirmDeleteModal(player, `Delete Studio '.${scene.name}'?`);
    if (okDel) {
      deleteScene(scene.name);
      player.sendMessage(`\xA7c[Studio] Deleted Studio '.${scene.name}'.`);
    }
  } else {
    const trackIdx = res.selection - 3;
    await openEditSavedCloneAction(player, scene.name, trackIdx);
  }
}
async function openEditSavedCloneAction(player, sceneName, trackIdx) {
  const scene = loadScene(sceneName);
  const tr = scene?.tracks[trackIdx];
  if (!scene || !tr) return;
  const curCape = tr.capeId ?? 0;
  const form = new ActionFormData2().title(`mcp:Clone #${trackIdx + 1}`).body(`\xA7fStudio: \xA7b.${scene.name}
\xA7fNameTag: \xA7e${tr.actorName}
\xA7fSkin: \xA7b${skinName(tr.skinId)}
\xA7fCape: \xA7d${capeName(curCape)}
\xA7fStay Forever: ${tr.holdFinalPose ? "\xA7aON" : "\xA7cOFF"}`);
  form.button("Change Skin (Front-View Cards)", skinCardIcon(tr.skinId));
  form.button("Change Cape (32 Cards)", capeCardIcon(curCape));
  form.button(`Toggle Slim Skin (${tr.isSlim ? "ON: Slim 3px -> Wide" : "OFF: Wide 4px -> Slim"})`, "textures/items/director_remote");
  form.button("Edit NameTag, Delay & Offset", "textures/items/edit_tool");
  form.button(`Toggle Stay Forever (${tr.holdFinalPose ? "ON -> OFF" : "OFF -> ON"})`, "textures/items/playback_tool");
  form.button("Delete Clone From Studio", "textures/ui/mocap/trash");
  const res = await form.show(player);
  if (res.canceled || res.selection === void 0) return;
  if (res.selection === 0) {
    const picked = await openSkinCardPicker(player, `Skin for ${tr.actorName}`, tr.skinId);
    if (picked !== void 0) {
      tr.skinId = picked;
      tr.isSlim = skinDefaultSlim(picked);
      saveScene(scene);
      player.sendMessage(`\xA7a[Studio] Updated #${trackIdx + 1} skin -> ${skinName(picked)} (${tr.isSlim ? "Slim" : "Wide"}).`);
    }
  } else if (res.selection === 1) {
    const pickedCape = await openCapeCardPicker(player, `Cape for ${tr.actorName}`, curCape);
    if (pickedCape !== void 0) {
      tr.capeId = pickedCape;
      saveScene(scene);
      player.sendMessage(`\xA7a[Studio] Updated #${trackIdx + 1} cape -> ${capeName(pickedCape)}.`);
    }
  } else if (res.selection === 2) {
    tr.isSlim = !tr.isSlim;
    saveScene(scene);
    player.sendMessage(`\xA7a[Studio] Clone #${trackIdx + 1} Arms: ${tr.isSlim ? "Slim (3px)" : "Wide (4px)"}.`);
  } else if (res.selection === 3) {
    await openEditSavedCloneModal(player, sceneName, trackIdx);
  } else if (res.selection === 4) {
    tr.holdFinalPose = !tr.holdFinalPose;
    saveScene(scene);
    player.sendMessage(`\xA7a[Studio] Clone #${trackIdx + 1} Stay Forever: ${tr.holdFinalPose ? "ON" : "OFF"}.`);
  } else {
    const okDel = await confirmDeleteModal(player, `Delete Clone #${trackIdx + 1} ('${tr.actorName}')?`);
    if (okDel) {
      removeTrackFromScene(sceneName, trackIdx);
      player.sendMessage(`\xA7c[Studio] Deleted Clone #${trackIdx + 1} from '.${sceneName}'.`);
    }
  }
}
async function openEditSavedCloneModal(player, sceneName, trackIdx) {
  const scene = loadScene(sceneName);
  const tr = scene?.tracks[trackIdx];
  if (!scene || !tr) return;
  const form = new ModalFormData().title(`mcp:Edit Clone #${trackIdx + 1}`).textField("\xA7fClone NameTag", "Clone", { defaultValue: tr.actorName || tr.recordingName }).toggle("\xA7bStay Frozen Forever After Finishing?", { defaultValue: Boolean(tr.holdFinalPose) }).textField("\xA7fStart Delay (ticks)", "0", { defaultValue: String(tr.startDelayTicks) }).textField("\xA7fX Offset", "0", { defaultValue: String(tr.offset.x) }).textField("\xA7fY Offset", "0", { defaultValue: String(tr.offset.y) }).textField("\xA7fZ Offset", "0", { defaultValue: String(tr.offset.z) });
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
  player.sendMessage(`\xA7a[Studio] Saved changes to Clone #${trackIdx + 1} ('${tr.actorName}') in '.${sceneName}'.`);
}
async function openSceneBuilder(player) {
  const recs = listRecordings();
  if (recs.length === 0) {
    player.sendMessage("\xA7e[Mocap] Record at least one clip first.");
    return;
  }
  const scenes = listScenes();
  const sceneChoice = ["<New Studio>", ...scenes];
  const form = new ModalFormData().title("mcp:Manual Scene Builder").dropdown("\xA7fExisting Studio", sceneChoice, { defaultValueIndex: 0 }).textField("\xA7bNew Studio Name", "studio_scene").dropdown("\xA7fClip", recs, { defaultValueIndex: 0 }).textField("\xA7fClone NameTag", "Clone").toggle("\xA7bStay Frozen Forever?", { defaultValue: true }).textField("\xA7fStart Delay (ticks)", "0", { defaultValue: "0" });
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
  player.sendMessage(`\xA7a[Studio] Added '${actorName}' to '.${updated.name}'.`);
}
async function openYouTubeQRModal(player) {
  const form = new ActionFormData2().title("mcp:Subscribe @NotVictno").body(
    "\xA7fMinecraft Bedrock prevents in-game popups from opening external browser URLs directly.\n\xA7eScan the QR code below with your phone camera to visit \xA7bhttps://www.youtube.com/@NotVictno\xA7e!"
  ).button("Close", "textures/ui/mocap/yt_pfp");
  await form.show(player);
}
async function confirmDeleteModal(player, prompt) {
  const form = new ActionFormData2().title("mcp:Confirm Delete").body(`\xA7c${prompt}
\xA77This cannot be undone.`);
  form.button("Yes, Delete Permanently", "textures/ui/mocap/trash");
  form.button("Cancel", "textures/items/director_remote");
  const res = await form.show(player);
  return !res.canceled && res.selection === 0;
}
async function openQuickEditCloneFlow(player, forcedIdx) {
  const status = getPlaybackStatus();
  const active2 = getActiveClones(player.location);
  if (status && active2.length > 0) {
    if (forcedIdx !== void 0 && active2[forcedIdx]) {
      await openQuickEditActiveCloneActions(player, forcedIdx);
      return;
    }
    if (active2.length === 1) {
      await openQuickEditActiveCloneActions(player, active2[0].index);
      return;
    }
    const sorted = [...active2].sort(
      (a, b) => (a.distanceSq ?? Number.MAX_SAFE_INTEGER) - (b.distanceSq ?? Number.MAX_SAFE_INTEGER)
    );
    const picker = new ActionFormData2().title("mcp:Pick Clone to Edit").body(`\xA7fSelect a clone in \xA7e${status.label}\xA7f to change Skin Card, NameTag, or Stay Forever.`);
    for (const c of sorted) {
      picker.button(
        `#${c.index + 1} ${c.actorName} (${skinName(c.skinId)})`,
        skinCardIcon(c.skinId)
      );
    }
    const r = await picker.show(player);
    if (r.canceled || r.selection === void 0) return;
    const chosen = sorted[r.selection];
    if (chosen) await openQuickEditActiveCloneActions(player, chosen.index);
    return;
  }
  const draft2 = getStudioDraft();
  if (draft2.active && draft2.tracks.length > 0) {
    await openDraftCloneManager(player);
    return;
  }
  const npcs = getStaticNpcs();
  const form = new ActionFormData2().title("mcp:Manage Saved Clips").body("\xA7fNo clones currently playing. Edit Static NPCs, Studios, or Single Takes:");
  form.button(`Static NPCs (${npcs.length} active - Summon / Edit / Clear)`, "textures/items/edit_tool");
  form.button("Manage Studios (Skin / Rename / Clear All)", "textures/items/clone_tool");
  form.button("Manage Single Takes (Skin / Rename / Clear All)", "textures/items/playback_tool");
  const res = await form.show(player);
  if (res.canceled || res.selection === void 0) return;
  if (res.selection === 0) await openStaticNpcManager(player);
  else if (res.selection === 1) await openSavedStudioManager(player);
  else await openSavedSingleTakeManager(player);
}
function persistActiveCloneChange(label, trackIdx, nextName, nextSkin, nextForever, nextSlim, nextCape) {
  if (label === ".static_npcs") {
    updateStaticNpcInPlace(trackIdx, nextName, nextSkin, nextSlim, nextCape);
  } else if (label === ".studio_draft") {
    const draft2 = getStudioDraft();
    if (trackIdx < draft2.tracks.length) {
      updateDraftCloneInPlace(trackIdx, nextName, nextSkin, nextForever, nextSlim, nextCape);
    } else {
      updateStaticNpcInPlace(trackIdx - draft2.tracks.length, nextName, nextSkin, nextSlim, nextCape);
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
async function openEditCloneEquipmentMenu(player, statusLabel, trackIdx, actorName) {
  const curEq = getActiveCloneEquipment(trackIdx) ?? {};
  const menu = new ActionFormData2().title(`mcp:Gear - ${actorName}`).body(
    `\xA7fMainhand: \xA7e${shortItemName(curEq.mainhand)}
\xA7fOffhand: \xA7e${shortItemName(curEq.offhand)}
\xA7fArmor: \xA7b${shortItemName(curEq.head)} \xA77/ \xA7b${shortItemName(curEq.chest)} \xA77/ \xA7b${shortItemName(curEq.legs)} \xA77/ \xA7b${shortItemName(curEq.feet)}`
  );
  menu.button("Copy My Hand, Offhand & Armor", "textures/items/clone_tool");
  menu.button("Quick Weapons & Props (Sword / Bow / TNT...)", "textures/items/edit_tool");
  menu.button("Quick Armor Sets (Diamond / Netherite / Iron)", "textures/items/director_remote");
  menu.button("Type Item ID for Hand & Offhand", "textures/items/edit_tool");
  menu.button("Type Armor Item IDs", "textures/items/director_remote");
  menu.button("Clear All Items & Armor", "textures/ui/mocap/trash");
  const res = await menu.show(player);
  if (res.canceled || res.selection === void 0) return;
  if (res.selection === 0) {
    const mine = captureEquipment(player);
    applyLiveCloneEquipment(statusLabel, trackIdx, mine);
    player.sendMessage(`\xA7a[Mocap] Copied your held items & armor onto '${actorName}'!`);
  } else if (res.selection === 1) {
    const presets = [
      ["Diamond Sword (Mainhand)", { mainhand: { typeId: "minecraft:diamond_sword", glint: false } }],
      ["Netherite Sword + Shield", { mainhand: { typeId: "minecraft:netherite_sword", glint: false }, offhand: { typeId: "minecraft:shield", glint: false } }],
      ["Netherite Axe + Totem", { mainhand: { typeId: "minecraft:netherite_axe", glint: false }, offhand: { typeId: "minecraft:totem_of_undying", glint: false } }],
      ["Bow (Mainhand)", { mainhand: { typeId: "minecraft:bow", glint: false } }],
      ["Mace (Mainhand)", { mainhand: { typeId: "minecraft:mace", glint: false } }],
      ["Trident (Mainhand)", { mainhand: { typeId: "minecraft:trident", glint: false } }],
      ["TNT + Flint and Steel", { mainhand: { typeId: "minecraft:tnt", glint: false }, offhand: { typeId: "minecraft:flint_and_steel", glint: false } }],
      ["Diamond Pickaxe (Mainhand)", { mainhand: { typeId: "minecraft:diamond_pickaxe", glint: false } }],
      ["Clear Both Hands Only", { mainhand: void 0, offhand: void 0 }]
    ];
    const pForm = new ActionFormData2().title(`mcp:Weapons - ${actorName}`).body("\xA7fPick a preset weapon or prop to equip right onto this clone:");
    for (const [label] of presets) pForm.button(label, "textures/items/edit_tool");
    const pr = await pForm.show(player);
    if (pr.canceled || pr.selection === void 0) return;
    const chosen = presets[pr.selection];
    if (!chosen) return;
    applyLiveCloneEquipment(statusLabel, trackIdx, { ...curEq, ...chosen[1] });
    player.sendMessage(`\xA7a[Mocap] Equipped '${chosen[0]}' on '${actorName}'!`);
  } else if (res.selection === 2) {
    const sets = [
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
        { head: void 0, chest: void 0, legs: void 0, feet: void 0 }
      ]
    ];
    const aForm = new ActionFormData2().title(`mcp:Armor Sets - ${actorName}`).body("\xA7fPick an armor preset for this clone:");
    for (const [label] of sets) aForm.button(label, "textures/items/director_remote");
    const ar = await aForm.show(player);
    if (ar.canceled || ar.selection === void 0) return;
    const chosen = sets[ar.selection];
    if (!chosen) return;
    applyLiveCloneEquipment(statusLabel, trackIdx, { ...curEq, ...chosen[1] });
    player.sendMessage(`\xA7a[Mocap] Applied '${chosen[0]}' to '${actorName}'!`);
  } else if (res.selection === 3) {
    const modal = new ModalFormData().title(`mcp:Hands - ${actorName}`).textField("\xA7fMainhand Item (e.g. diamond_sword, tnt, air)", "air", {
      defaultValue: shortItemName(curEq.mainhand) === "none" ? "" : shortItemName(curEq.mainhand)
    }).textField("\xA7fOffhand Item (e.g. shield, totem_of_undying, air)", "air", {
      defaultValue: shortItemName(curEq.offhand) === "none" ? "" : shortItemName(curEq.offhand)
    });
    const mr = await modal.show(player);
    if (mr.canceled || !mr.formValues) return;
    const mRes = normalizeItemSpec(String(mr.formValues[0] ?? ""));
    const oRes = normalizeItemSpec(String(mr.formValues[1] ?? ""));
    if (mRes.invalid || oRes.invalid) {
      player.sendMessage(
        `\xA7c[Mocap] Unknown item ID: \xA7e${mRes.invalid || oRes.invalid}\xA7c (example: diamond_sword or bow).`
      );
      return;
    }
    applyLiveCloneEquipment(statusLabel, trackIdx, {
      ...curEq,
      mainhand: mRes.spec,
      offhand: oRes.spec
    });
    player.sendMessage(`\xA7a[Mocap] Updated '${actorName}' hand items!`);
  } else if (res.selection === 4) {
    const modal = new ModalFormData().title(`mcp:Armor - ${actorName}`).textField("\xA7fHelmet (e.g. diamond_helmet, air)", "air", {
      defaultValue: shortItemName(curEq.head) === "none" ? "" : shortItemName(curEq.head)
    }).textField("\xA7fChestplate (e.g. diamond_chestplate, elytra, air)", "air", {
      defaultValue: shortItemName(curEq.chest) === "none" ? "" : shortItemName(curEq.chest)
    }).textField("\xA7fLeggings (e.g. diamond_leggings, air)", "air", {
      defaultValue: shortItemName(curEq.legs) === "none" ? "" : shortItemName(curEq.legs)
    }).textField("\xA7fBoots (e.g. diamond_boots, air)", "air", {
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
      player.sendMessage(`\xA7c[Mocap] Unknown armor ID: \xA7e${bad}`);
      return;
    }
    applyLiveCloneEquipment(statusLabel, trackIdx, {
      ...curEq,
      head: hRes.spec,
      chest: cRes.spec,
      legs: lRes.spec,
      feet: fRes.spec
    });
    player.sendMessage(`\xA7a[Mocap] Updated '${actorName}' armor!`);
  } else {
    applyLiveCloneEquipment(statusLabel, trackIdx, {});
    player.sendMessage(`\xA7e[Mocap] Cleared all items & armor on '${actorName}'.`);
  }
}
async function openQuickEditActiveCloneActions(player, trackIdx) {
  const status = getPlaybackStatus();
  const clone = getActiveClones()[trackIdx];
  if (!status || !clone) return;
  const curEq = getActiveCloneEquipment(trackIdx) ?? {};
  const curPose = getActiveClonePoseInfo(trackIdx);
  const rigLabel = clone.isSimulated ? "Real Player (SimulatedPlayer)" : "Custom Skin Rig (mocap:actor)";
  const menu = new ActionFormData2().title(`mcp:Edit ${clone.actorName}`).body(
    `\xA7fTarget: \xA7e${status.label}
\xA7fRig: \xA7d${rigLabel}
\xA7fNameTag: \xA7b${clone.actorName}
\xA7fSkin: \xA7a${skinName(clone.skinId)} \xA77(${clone.isSlim ? "Slim 3px" : "Wide 4px"})
\xA7fCape: \xA7d${capeName(clone.capeId)}
\xA7fHand: \xA7e${shortItemName(curEq.mainhand)} \xA77| Off: \xA7e${shortItemName(curEq.offhand)}
\xA7fSneak: ${curPose?.sneaking ? "\xA7aON" : "\xA7cOFF"} \xA77| Forever: ${clone.holdFinalPose ? "\xA7aON" : "\xA7cOFF"}`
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
  if (status.label.startsWith(".")) {
    menu.button("Delete This Clone From Scene", "textures/ui/mocap/trash");
  } else {
    menu.button(`Delete Recording '${status.label}'`, "textures/ui/mocap/trash");
  }
  const pick = await menu.show(player);
  if (pick.canceled || pick.selection === void 0) return;
  if (pick.selection === 0) {
    const chosenSkin = await openSkinCardPicker(player, `Select Skin for ${clone.actorName}`, clone.skinId);
    if (chosenSkin === void 0) return;
    const nextSlim = skinDefaultSlim(chosenSkin);
    persistActiveCloneChange(status.label, trackIdx, clone.actorName, chosenSkin, clone.holdFinalPose, nextSlim, clone.capeId);
    applyLiveCloneAppearance(trackIdx, clone.actorName, chosenSkin, clone.holdFinalPose, nextSlim, void 0, clone.capeId);
    player.sendMessage(
      `\xA7a[Mocap] Applied \xA7b${skinName(chosenSkin)}\xA7a (${nextSlim ? "Slim 3px" : "Wide 4px"}) to '${clone.actorName}'!`
    );
  } else if (pick.selection === 1) {
    const chosenCape = await openCapeCardPicker(player, `Select Cape for ${clone.actorName}`, clone.capeId);
    if (chosenCape === void 0) return;
    persistActiveCloneChange(status.label, trackIdx, clone.actorName, clone.skinId, clone.holdFinalPose, clone.isSlim, chosenCape);
    applyLiveCloneAppearance(trackIdx, clone.actorName, clone.skinId, clone.holdFinalPose, clone.isSlim, void 0, chosenCape);
    player.sendMessage(
      `\xA7a[Mocap] Applied Cape \xA7d${capeName(chosenCape)}\xA7a to '${clone.actorName}'!`
    );
  } else if (pick.selection === 2) {
    await openEditCloneEquipmentMenu(player, status.label, trackIdx, clone.actorName);
  } else if (pick.selection === 3) {
    const nextSlim = !clone.isSlim;
    persistActiveCloneChange(status.label, trackIdx, clone.actorName, clone.skinId, clone.holdFinalPose, nextSlim, clone.capeId);
    applyLiveCloneAppearance(trackIdx, clone.actorName, clone.skinId, clone.holdFinalPose, nextSlim, void 0, clone.capeId);
    player.sendMessage(
      `\xA7a[Mocap] Switched '${clone.actorName}' to \xA7e${nextSlim ? "Slim Arms (3px)" : "Wide Arms (4px)"}\xA7a & saved!`
    );
  } else if (pick.selection === 4) {
    const loc = player.location;
    const rot = player.getRotation();
    updateActiveClonePose(status.label, trackIdx, { pos: loc, rot });
    player.sendMessage(`\xA7a[Mocap] Moved '${clone.actorName}' to your position & rotation!`);
  } else if (pick.selection === 5) {
    const nextSneak = !(curPose?.sneaking ?? false);
    updateActiveClonePose(status.label, trackIdx, { sneaking: nextSneak });
    player.sendMessage(`\xA7a[Mocap] '${clone.actorName}' Sneak Pose: ${nextSneak ? "ON" : "OFF"}.`);
  } else if (pick.selection === 6) {
    const modal = new ModalFormData().title(`mcp:Rename ${clone.actorName}`).textField("\xA7fClone NameTag", clone.actorName, { defaultValue: clone.actorName });
    const mr = await modal.show(player);
    if (mr.canceled || !mr.formValues) return;
    const nextName = String(mr.formValues[0] ?? clone.actorName).trim() || clone.recordingName;
    persistActiveCloneChange(status.label, trackIdx, nextName, clone.skinId, clone.holdFinalPose, clone.isSlim, clone.capeId);
    applyLiveCloneAppearance(trackIdx, nextName, clone.skinId, clone.holdFinalPose, clone.isSlim, void 0, clone.capeId);
    player.sendMessage(`\xA7a[Mocap] Renamed to '${nextName}' & saved in place!`);
  } else if (pick.selection === 7) {
    const nextForever = !clone.holdFinalPose;
    persistActiveCloneChange(status.label, trackIdx, clone.actorName, clone.skinId, nextForever, clone.isSlim, clone.capeId);
    applyLiveCloneAppearance(trackIdx, clone.actorName, clone.skinId, nextForever, clone.isSlim, void 0, clone.capeId);
    player.sendMessage(`\xA7a[Mocap] Stay Forever: ${nextForever ? "ON" : "OFF"} (saved in place).`);
  } else if (pick.selection === 8) {
    const okDel = await confirmDeleteModal(
      player,
      status.label.startsWith(".") ? `Remove clone '${clone.actorName}'?` : `Delete recording '${status.label}'?`
    );
    if (!okDel) return;
    stopPlayback();
    if (status.label === ".static_npcs") {
      removeStaticNpc(trackIdx);
    } else if (status.label === ".studio_draft") {
      const draft2 = getStudioDraft();
      if (trackIdx < draft2.tracks.length) {
        removeDraftClone(trackIdx);
      } else {
        removeStaticNpc(trackIdx - draft2.tracks.length);
      }
    } else if (status.label.startsWith(".")) {
      removeTrackFromScene(status.label.slice(1), trackIdx);
    } else {
      deleteRecording(status.label);
    }
    player.sendMessage("\xA7c[Mocap] Deleted cleanly.");
  }
}
async function openSavedSingleTakeManager(player) {
  const singles = listSingleRecordings();
  if (singles.length === 0) {
    player.sendMessage("\xA7e[Single] No saved Single Takes yet.");
    return;
  }
  const pick = new ActionFormData2().title("mcp:Manage Single Takes").body("\xA7fPick a recording to Play, Change Skin Cards, Toggle Slim, Rename, Delete, or Clear All.");
  pick.button(`Clear All Single Recordings (${singles.length})`, "textures/ui/mocap/trash");
  for (const r2 of singles) {
    const meta2 = getRecordingMeta(r2);
    const label = meta2 && meta2.actorName !== r2 ? `${r2} (${meta2.actorName})` : r2;
    pick.button(`${label} [${meta2?.ticks ?? 0}t]`, skinCardIcon(meta2?.skinId ?? 0));
  }
  const r = await pick.show(player);
  if (r.canceled || r.selection === void 0) return;
  if (r.selection === 0) {
    const okClear = await confirmDeleteModal(
      player,
      `Clear ALL ${singles.length} Single Recording(s)? (Studios & pack stay safe)`
    );
    if (okClear) {
      stopPlayback();
      const count = clearAllSingleRecordings();
      player.sendMessage(`\xA7c[Single] Cleared ${count} Single Recording(s).`);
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
  const act = new ActionFormData2().title(`mcp:Take ${recName}`).body(
    `\xA7fFile: \xA7e${recName}
\xA7fNameTag: \xA7b${currentActor}
\xA7fSkin: \xA7a${skinName(currentSkin)} \xA77(${currentSlim ? "Slim 3px" : "Wide 4px"})
\xA7fCape: \xA7d${capeName(currentCape)}
\xA7fStay Forever: ${currentForever ? "\xA7aON" : "\xA7cOFF"}`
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
  if (chosen.canceled || chosen.selection === void 0) return;
  if (chosen.selection === 0) {
    const out = playTarget(recName);
    player.sendMessage(`\xA7b[Single] ${out.message}`);
  } else if (chosen.selection === 1) {
    const pickedSkin = await openSkinCardPicker(player, `Skin for ${recName}`, currentSkin);
    if (pickedSkin === void 0) return;
    const rec = loadRecording(recName);
    if (!rec) return;
    rec.skinId = pickedSkin;
    rec.isSlim = skinDefaultSlim(pickedSkin);
    saveRecording(rec);
    player.sendMessage(
      `\xA7a[Single] Saved Skin '${skinName(pickedSkin)}' (${rec.isSlim ? "Slim" : "Wide"}) into '${recName}'.`
    );
  } else if (chosen.selection === 2) {
    const pickedCape = await openCapeCardPicker(player, `Cape for ${recName}`, currentCape);
    if (pickedCape === void 0) return;
    const rec = loadRecording(recName);
    if (!rec) return;
    rec.capeId = pickedCape;
    saveRecording(rec);
    player.sendMessage(
      `\xA7a[Single] Saved Cape '${capeName(pickedCape)}' into '${recName}'.`
    );
  } else if (chosen.selection === 3) {
    const rec = loadRecording(recName);
    if (!rec) return;
    rec.isSlim = !rec.isSlim;
    saveRecording(rec);
    player.sendMessage(`\xA7a[Single] '${recName}' Arms: ${rec.isSlim ? "Slim (3px)" : "Wide (4px)"}.`);
  } else if (chosen.selection === 4) {
    const modal = new ModalFormData().title(`mcp:Rename ${recName}`).textField("\xA7fRecording File Name", recName, { defaultValue: recName }).textField("\xA7fCharacter NameTag", currentActor, { defaultValue: currentActor });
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
    player.sendMessage(`\xA7a[Single] Saved rename -> '${finalName}' (NameTag: '${nextTag}').`);
  } else if (chosen.selection === 5) {
    const rec = loadRecording(recName);
    if (!rec) return;
    rec.holdFinalPose = !rec.holdFinalPose;
    saveRecording(rec);
    player.sendMessage(`\xA7a[Single] '${recName}' Stay Forever: ${rec.holdFinalPose ? "ON" : "OFF"}.`);
  } else {
    const okDel = await confirmDeleteModal(player, `Delete Single Recording '${recName}'?`);
    if (okDel) {
      deleteRecording(recName);
      player.sendMessage(`\xA7c[Single] Deleted '${recName}'.`);
    }
  }
}

// src/main.ts
registerCommands();
var editDebounce = /* @__PURE__ */ new Map();
world5.afterEvents.playerInteractWithEntity.subscribe((ev) => {
  const player = ev.player;
  if (player.typeId !== "minecraft:player" || player.hasTag("mocap_sim")) return;
  if (ev.itemStack?.typeId !== "mocap:edit_tool") return;
  editDebounce.set(player.id, system4.currentTick);
  const trackIdx = findActiveCloneByEntityId(ev.target.id);
  void openQuickEditCloneFlow(player, trackIdx);
});
world5.afterEvents.itemUse.subscribe((ev) => {
  const player = ev.source;
  if (player.typeId !== "minecraft:player" || player.hasTag("mocap_sim")) return;
  const typeId = ev.itemStack.typeId;
  if (typeId === "mocap:director_remote") {
    void openDirectorMenu(player);
    return;
  }
  if (typeId === "mocap:world_selector") {
    void openWorldSelectorMenu(player);
    return;
  }
  if (typeId === "mocap:record_tool") {
    const draft2 = getStudioDraft();
    if (isRecording()) {
      if (draft2.recordingClone) {
        void openSaveStudioCloneModal(player);
      } else {
        void openStopSingleTakeFlow(player);
      }
      return;
    }
    if (draft2.active && draft2.tracks.length > 0) {
      void openDraftRecordChoiceMenu(player);
      return;
    }
    void openRecordModeMenu(player);
    return;
  }
  if (typeId === "mocap:clone_tool") {
    const draft2 = getStudioDraft();
    if (isRecording()) {
      if (draft2.recordingClone) {
        void openSaveStudioCloneModal(player);
      } else {
        void openStopSingleTakeFlow(player);
      }
      return;
    }
    if (draft2.active && draft2.tracks.length > 0) {
      void openStudioDraftMenu(player);
      return;
    }
    void openCloneToolMenu(player);
    return;
  }
  if (typeId === "mocap:edit_tool") {
    const prev = editDebounce.get(player.id) ?? -100;
    if (system4.currentTick - prev < 4) return;
    editDebounce.set(player.id, system4.currentTick);
    void openQuickEditCloneFlow(player);
    return;
  }
  if (typeId === "mocap:playback_tool") {
    const res = togglePause();
    if (res.active) {
      player.onScreenDisplay.setActionBar(
        res.paused ? "\xA7eMocap: Paused (Frozen)" : "\xA7aMocap: Resumed"
      );
    } else {
      void openPlayPicker(player);
    }
  }
});
