# Bedrock Motion Capture Studio — Technical Architecture Report (`Beta v0.9.4`)

**Author:** NotVictno  
**Target Engine:** Minecraft Bedrock Edition (`min_engine_version` `1.21.50`, verified on `1.26.6501.0`)  
**Stack:** TypeScript + `esbuild` (`BP/scripts/main.js`), `@minecraft/server` `2.1.0`, `@minecraft/server-ui` `2.0.0`, `@minecraft/server-gametest` `1.0.0-beta`

---

## 1. System Overview

Bedrock Motion Capture Studio records player transforms, equipment, world interactions, projectiles, drops, and nearby entities at 20Hz (`system.runInterval`), storing chunked recordings in dynamic world properties (`storage.ts`), and replays them with two interchangeable actor backends:

1. **SimulatedPlayer Backend (`@minecraft/server-gametest`):**
   - Spawns true `minecraft:player` entities via `spawnSimulatedPlayer(...)`.
   - Automatically inherits native client animations (`player.entity.json` / third-party packs such as Actions & Stuff), native 3D attachable bow tension, fishing rod lines/bobbers, crouched shield poses, and center-head `dropSelectedItem()`.
2. **Mannequin Fallback Backend (`mocap:actor`):**
   - Non-experimental custom entity (`geometry.humanoid.custom` at `0.9375` vanilla scale) driven by client-side `query.delta_time` smoothing in `RP/entity/actor.entity.json` and vanilla animation controllers (`animation.player.move.arms`, `move.legs`, `sneaking`, `attack.rotations`, `holding`, `shield_block_*`, `fishing_rod`).

---

## 2. Smoothness & Physics Solutions

- **Predictive Steering Without Velocity Resets (`src/player.ts`):**
  - Calling `clearVelocity()` every tick on grounded `SimulatedPlayer` actors reset momentum at 20Hz.
  - Replaced with `moveToLocation(lookaheadPos, { faceTarget: false, speed })` on ground (`+4` tick lookahead, full `1.0` input speed during crouch/sprint since Bedrock applies the `0.3×` sneak scalar internally), plus wide-threshold positional correction (`dist > 1.1`) and 2-tick exponential head look filtering passed to `lookAtLocation(..., LookDuration.Continuous)`.
- **Hotbar Slot Sync Fix:**
  - `EntityEquippableComponent.setEquipment(Mainhand)` fails to swap/clear hotbar slots on `SimulatedPlayer`. Syncing mainhand directly via `EntityInventoryComponent.container.setItem(0, ...)` and caching `typeId`/`glint` checks avoids resetting active bow charges or rod casts across ticks.

---

## 3. Isolated Multi-Clone Studio Architecture (`src/studio.ts`)

- **Strict Isolation:** Single Takes (`isStudioClip: false`) and Studio Draft clone tracks (`isStudioClip: true`, stored in an isolated in-memory `StudioDraft`) never interleave in menus or pickers.
- **Overdub Flow:**
  1. `mocap:record_tool` opens **Single Take** vs **Multi-Clone Studio (Clone #1)**.
  2. `mocap:clone_tool` stops the current clone and opens **Save Clone #N** (`actorName`, `skinId`, **`Stay Frozen Forever`** (`holdFinalPose`), or **Finish & Save Studio**).
  3. Clicking `mocap:record_tool` again during a draft immediately replays all recorded draft clones live while recording Clone `#N+1`.
  4. Finalizing saves a permanent `.scene` strictly under **Play Multi-Clone Studios**.

---

## 4. World & Entity Fidelity (`src/recorder.ts` & `src/player.ts`)

- **Entities & Armor Stands:** Preserves `isBaby`, `variant` (e.g., llama/horse coat colors), `color` (wool/carpet/collar), `isSheared`, `nameTag`, 6-slot equipment (including enchants), and `entityDie` death animations with delayed loot cleanup. Removes temporary entities spawned during recording upon stop.
- **Projectiles, Wind Charges, Drops & Audio:** Uses `useItemInSlot(0)` + `stopUsingItem()` on `SimulatedPlayer` with `entitySpawn` projectile fallback checks (`arrow`, `wind_charge_projectile`), center-head item drops, material-matched block dig/hit/step sounds, and `mob.armor_stand.*` effects.

---

## 5. Custom UI System (`RP/ui/server_form.json`)

- Implements opaque 9-slice dark obsidian/slate cards (`RP/textures/ui/mocap/`), `MinecraftTen` typography, icon wells, and `mcp:` title routing (`@server_form.mocap_root`) at `layer: 50` with an `input_blocker` at `layer: 42` to prevent underlying resource pack screens from bleeding through.

---

## 6. Known Beta Limits

1. Requires the **Beta APIs** experiment toggle for `SimulatedPlayer`.
2. Script API ticks at 20 TPS; sub-`50ms` flick inputs are quantized to 50ms boundaries.
3. Bedrock `server_form` dialogs cannot launch external browser URLs directly (clickable links in popup UIs are blocked by the Bedrock client).
