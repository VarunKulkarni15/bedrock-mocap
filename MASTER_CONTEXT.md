# MASTER_CONTEXT.md — Bedrock Motion Capture Studio: COMPLETE PROJECT CONTEXT

> **This is the single source of truth.** It consolidates and supersedes `README.md`, `REPORT.md`, `ARCHITECTURE_AND_SETUP.md`, and `HANDOFF.md`. If you are an AI model or developer resuming this project, read THIS file.
>
> **Project:** Bedrock Motion Capture Studio (a.k.a. "Bedrock Mocap") — a Minecraft Bedrock motion-capture / replay add-on.
> **Owner:** NotVictno · **Add-on version:** `Beta v0.9.4` (manifests) / `package.json 1.0.0`
> **Folder:** `C:\Users\varun\OneDrive\Desktop\projects\bedrock-mocap`
> **Last commits:** `8e43807` (default Real Player) · `c4cb254` (Endstone packet studio + skins/capes + smooth playback)
> **Engine target:** Minecraft Bedrock `1.26.65` / `1.26.66.x` (GDK build, NetherNet-only)

---

## 1. TL;DR — current state

| Area | State |
|---|---|
| Add-on build / deploy / package / Endstone sync | ✅ WORKING (verified) |
| Recording + playback of Single Takes & Multi-Clone Studios | ✅ WORKING |
| **Clone model = REAL `SimulatedPlayer`** (true player + native animations: hit/break/place/eat/swim) | ✅ DEFAULT (`playbackMode = "simulated"`) |
| **Clone playback smoothness** | ✅ IMPROVED (velocity-matching controller); still capped by 20 TPS |
| **Ground-truth recording** | ✅ `isOnGround` + per-tick `velocity` stored per frame (backward-compatible) |
| **Custom skins + capes on clones** | ✅ Real-Player clones now request Endstone `PlayerList`/`PlayerSkin` injection automatically; Mannequin still available |
| **Cape glitch (cape on chest/back / baked into skin)** | ⚠️ KNOWN ISSUE — user said DO NOT FIX, just documented (§5) |
| `/worlds` world switch + in-game world-selector item | ✅ WORKING (chat-IPC bridge) |
| `/mrec` raw packet recorder + replayer (Hive-style) | ✅ phase 1+2 (best-effort playback) |
| `bedrock-protocol` proxy (seamless world switch) | ⛔ PARKED — blocked by NetherNet (§3.3) |
| Endstone server (LAN, Auto-OP, `/worlds`, `/mrec`) | ✅ WORKING |

**One-line summary:** It's a real-player motion-capture studio that records and replays clones with native animations and improved smoothness; skins/capes work on the mannequin mode, the cape has a known rendering glitch, and the "beyond-20-TPS pixel-perfect" replay needs the Endstone packet path (phase 3).

---

## 2. The subsystems and how they fit together

There are **four** moving parts plus third-party packs:

```
        Minecraft Bedrock client (Minecraft.Windows.exe, GDK, NetherNet)
                     │  joins via LAN Games
                     ▼
        ┌──────────────────────────────────────────────┐
        │  BDS  (bedrock_server.exe 1.26.65/66)          │  ← hosts the world
        │    └── Endstone plugin loader                  │
        │          └── mocap_endstone (Python plugin)    │  ← /worlds, Auto-OP, /mrec packet studio
        └──────────────────────────────────────────────┘
                     ▲
                     │ (same machine, com.mojang dev packs loaded into the world)
        ┌──────────────────────────────────────────────┐
        │  ADD-ON  (BP + RP + src/ → BP/scripts/main.js)│  ← the actual mocap tools & clone engine
        └──────────────────────────────────────────────┘

        ⛔ proxy/ (bedrock-protocol Node proxy)  — PARKED, not used (§3.3)

        Third-party packs: Actions & Stuff / JavaHandAn (animations), Flarial Replay Mod (client) ...
```

- **A. Add-on (BP/RP/src)** — the product. Provides `/mocap:kit` tools, the recorder, and the clone playback engine (SimulatedPlayer or Mannequin). Runs inside the world via `@minecraft/server`.
- **B. BDS** — Mojang's dedicated server; the thing that actually hosts the world the client joins.
- **C. Endstone** — a native plugin loader that runs *inside* BDS. This is the **active server-side path** (world switching, Auto-OP, and the raw-packet `/mrec` studio).
- **D. Proxy** — an old Node `bedrock-protocol` middleman. **Parked** because 1.26.65 uses NetherNet, which it can't handshake with.
- **E. Mods / packs** — third-party animation packs and the Flarial client Replay Mod; compatibility depends on pack order + Beta APIs.

## 3. How each part works (detail)

### 3.1 The Add-on — recording & playback (`BP/`, `RP/`, `src/`)
- **Recording** (`src/recorder.ts`, `src/types.ts`): samples the player at **20 Hz** (`system.runInterval`) into `MocapFrame[]` (pos, rot, bodyYaw, limbSwing, flags, equipment) plus **recorded `isOnGround` and per-tick `velocity`** for accurate ground/air playback, and event lists: `blockChanges`, `blockHits`, `mobHits`, `mobDeaths`, `critHits`, `projectiles`, `itemDrops`, `itemUseEvents`, `attackTicks`, and nearby `mobs`. Stored via `src/storage.ts` as dynamic properties.
- **Playback** (`src/player.ts`): `startEngine` runs a 20 Hz loop that, per track, samples the frame + a **lookahead** frame, uses the **recorded per-tick velocity** when available, and calls `applyActorFrame` → `steerSimulatedPlayer` (velocity-matching). It also replays events via `applyBlockAndMobEventsUpTo` (blocks, mobs, **projectiles** (arrows/wind charges via `dim.spawnEntity` + `Projectile.shoot`), crit particles, drops, sounds).
- **Clone skins** (`src/player.ts` → Endstone `on_packet_send`): when a SimulatedPlayer is spawned or edited, the add-on sends a `[MOCAP_IPC]` `skin_clone` request as a system chat message. Endstone intercepts the outgoing Text packet, and `.../__init__.py` builds a 1.26.65 `PlayerListPacket` remove (63) + add (63) + `PlayerSkinPacket` (93) from `RP/textures/entity/mocap/skin_*.png` + `capes/*`, then broadcasts to online viewers (the latest skin per clone is cached and re-pushed to anyone who joins mid-take). Native F5 animations remain untouched.
- **Two clone backends:**
  1. **SimulatedPlayer** (`@minecraft/server-gametest` `spawnSimulatedPlayer`) — a REAL `minecraft:player` → native animations + third-party packs. **Default.** Requires **Beta APIs**. Custom skins/capes come from Endstone raw `PlayerList`+`PlayerSkin` injection (see #6).
  2. **Mannequin** (`mocap:actor` custom entity, `RP/entity/actor.entity.json` + `RP/render_controllers/actor.render_controllers.json`) — supports **skins 0–23 + capes 1–31** with client-side Molang smoothing, but simpler/"floaty" animations. Available via the Director mode toggle.
- **Server entity props** (`BP/entities/player.json`): `mocap:skin_id` `[-1..23]`, `mocap:is_slim` bool, `mocap:cape_id` `[0..31]` (client_sync).
- **Tools** (`/mocap:kit`): `mocap:record_tool`, `mocap:clone_tool`, `mocap:director_remote`, `mocap:playback_tool`, `mocap:edit_tool`, `mocap:world_selector`.

### 3.2 BDS + Endstone (the active server path)
- **BDS** = `bedrock_server.exe`. 1.26.65/66 is **NetherNet-only** and shows up in **Worlds → LAN Games** (not the Servers list). `online-mode=false`.
- **Endstone** (`endstone==0.11.16`) loads the Python plugin **`endstone_mocap-0.1.0-py3-none-any.whl`** from `endstone_server/bedrock_server/plugins/`. Plugin source: `endstone_server/mocap_plugin/src/mocap_endstone/__init__.py`. It provides:
  - **Auto-OP + Creative** on join.
  - **`/worlds`** — lists worlds from `endstone_server/worlds_manifest.json` (from `npm run scan`), stages the chosen world via `tools/stage-endstone-world.ts` (copies world, injects BP/RP + Beta APIs + cheats), rewrites `level-name`, writes `.switch_restart`, and `server.shutdown()`; `start_endstone.bat` relaunches.
  - **World-selector bridge** — catches the in-game item's `[MOCAP_IPC]{action:"switch_world",index}` chat and performs the same stage+restart (so the item works).
  - **`/mrec` packet studio** — `on_packet_send` (`PacketSendEvent`) records raw S2C packets to `endstone_server/bedrock_server/mocap_replays/<name>.mcr.json`; `/mrec play <name> [speed]` replays them via `player.send_packet()` on the **scheduler** (`run_task(..., period=1)`), skipping connection-lifecycle ids `{1,2,3,4,5,6,7,8,11}`.
- **Launch:** `start_endstone.bat` → `.venv\Scripts\endstone.exe -s bedrock_server -y` (loops on `.switch_restart`).

### 3.3 The Proxy (PARKED — do not resurrect as-is)
- `proxy/router.ts` + `proxy/skins.ts` + `proxy/recorder.ts`: a Node `bedrock-protocol` server on `127.0.0.1:19132` that tried seamless Hive-style world switching (ChangeDimension flush, no "Locating Server") + skin/cape `SkinData` injection + `.mcreplay` recording.
- **Why parked:** 1.26.65 GDK uses **NetherNet (WebRTC/ICE)**; `bedrock-protocol` 3.61's server NetherNet only binds the LAN-discovery port (7551) and never completes the client handshake → client hangs at "Locating Server" / `InitialConnection-149`. GDK also blocks same-PC loopback. **Use Endstone (inside BDS) for any packet work instead.**
- **Still useful as reference:** `proxy/skins.ts` shows how to build `SkinData` **with capes**, and `proxy/recorder.ts` shows chunk de-dup — port these into the Endstone plugin for phase 3.

### 3.4 Third-party packs / mods
- **Animation packs** (Actions & Stuff, JavaHandAn, etc.): override `player.entity.json` / `player_firstperson.animation.json`. Load order matters — put `BedrockMocap_RP` **above** them, or merge via the web **Pack Patcher** (`docs/index.html`), to keep both custom skins and pack animations.
- **Beta APIs** experiment must be ON for SimulatedPlayer clones; otherwise the add-on falls back to the Mannequin.
- **Flarial Replay Mod** (client): records client-side; the Endstone `/mrec` is the server-side equivalent. For Flarial capture, enable Auto-Recording before joining and use Director Hide (`/mocap:hide`).

## 4. Complete issue history / changelog (every bug, fix, and current status)

> Chronological-ish. Each item: what broke → root cause → fix → current status.

1. **World-load crash (title screen → world).** `hkClipCursor` called `ClipCursor(nullptr)` → infinite recursion / stack overflow (0xC00000FD); DX12 `ResizeBuffers1` (vtable 39) not re-hooked on world entry. **Fixed:** `hkClipCursor` returns FALSE when menu open; both `ResizeBuffers`/`ResizeBuffers1` hooked + backbuffer bounds-checked. **Status:** resolved. *(Bedrockmetica DLL era; kept for history.)*

2. **F5 third-person animations broken (hit/break/place/eat/swim) — for the real player AND clones.** Root cause: the client `RP/entity/player.entity.json` override (used to skin `minecraft:player`) had a Molang `pre_animation` that aborted in `format_version 1.10.0` (a `!query.has_head_gear` guard at the top), and more fundamentally **overriding `minecraft:player` conflicts with native 1.26.65 F5 animations** (vanilla player.entity.json is locked in `__brarchive`). **Fix:** removed `RP/entity/player.entity.json` + `RP/render_controllers/player.render_controllers.json` (backed up in `tools/_backup_player_rp/`). **Status:** resolved (native F5 restored). **Side effect:** Real-Player clones lost custom skins (see #6).

3. **"Locating Server" / `InitialConnection-149` with the Node proxy.** 1.26.65 GDK = NetherNet-only; `bedrock-protocol` server NetherNet never completes the handshake; GDK blocks loopback. **Fix:** abandoned the proxy; moved to **Endstone** (inside BDS). **Status:** proxy PARKED.

4. **"You're not invited to play on this server" / BDS boot errors.** `allow-list`/`white-list` defaulted true; isolated world folders missing BDS runtime dirs; `commands.ts` had 9 params (max 8); `actor.json` `deals_damage` wrong type; Beta APIs not enabled. **Fix:** `allow-list=false`, `white-list=false`, `enable-lan-visibility=true`, `transport=nethernet`; link runtime dirs; trim command params; fix `deals_damage` to `"yes"/"no"`; patch `experiments.gametest=1` into `level.dat`. **Status:** resolved.

5. **Clone playback jitter / "low-ping" feel / teleport across parkour gaps.** The old steering shoved clones with per-tick position-error impulses *and* `move()`, fought engine physics, mismatched pace, and hard-teleported at `dist > 4.5`. **Fix (in `src/player.ts`):** new `steerSimulatedPlayer()` **velocity-matching** controller (ground = native `move()` paced to recorded speed; airborne = carry recorded ballistic arc; swim/fly handled), stop/start **hysteresis** (`wasMoving`), **predictive lookahead** (4–10 ticks) deriving `recordedVel`, teleport threshold raised `4.5 → 6.0`. **Status:** improved; still bounded by 20 TPS.

6. **Custom skins + capes not applying to SimulatedPlayer clones (default Steve/Alex, no capes).** Root cause: the client files that map `mocap:skin_id`/`mocap:cape_id` to textures/capes for `minecraft:player` were removed (see #2). **Fix (built):** the add-on posts a `[MOCAP_IPC]` `skin_clone` request to the auto-tagged Endstone player; `on_packet_send` intercepts that outgoing Text packet, builds a 1.26.65 `PlayerListPacket` remove+add (ID 63) and `PlayerSkinPacket` (ID 93) from the PNGs, and broadcasts them. Native F5 animations are untouched. Serialization is verified against Mojang's `bedrock-protocol-docs` v1.26.65 metadata + gophertunnel: `SerializedSkin` field order = ID, ResourcePatch, Image(w/h/RGBA), animations(0), Cape(w/h/RGBA), GeometryData, GeometryDataMinEngineVersion, AnimationData, CapeID, FullID, ArmSize(u8: Slim 0 / Wide 1), SkinColor(i32), PersonaPieces, PieceTintColors, IsPremium/IsPersona/CapeOnClassic/PrimaryUser/OverrideAppearance (5 bytes), **TrustedSkinFlag as the string `"True"`**, ProfileHash. `PlayerListAddEntry.Action` = 1 byte (`0` add, `1` remove, no legacy byte), ActorUniqueID = zig-zag varint, BuildPlatform = i32 `8` (Win32). PNGs are decoded in pure Python (RGBA/RGB/gray/palette 1–8 bit, non-interlaced — several skins are palette PNGs) and capes are nearest-rescaled to 64×32 (`cape_1/2.png` ship at 256×128). **Status:** implemented; verify visually in a live Endstone session.

7. **In-game world-selector item did nothing ("index" shown, no teleport).** The add-on's `sendMessage("[MOCAP_IPC]:...")` is server→client, so a plain `PlayerChatEvent` handler never saw it. **Fix:** Endstone `on_packet_send` scans outgoing Text packets (ID 9) for `[MOCAP_IPC]:{...}`, cancels them, and performs the stage+restart (typed chat is still accepted as a fallback). `/worlds` also works. **Status:** resolved (same interception path now carries `skin_clone`).

8. **`/mrec` Hive-style packet studio.** Built recorder (`PacketSendEvent` → `.mcr.json`) + scheduler-paced replayer (`/mrec play`) + list/cancel. **Status:** phase 1+2 done; playback is **best-effort** (entity/player movement packets carry the recorded session's runtime/entity IDs, so they may not bind to a different viewer). **Phase 3 (isolated replay BDS + ID remap)** = future.

9. **CAPE GLITCH (KNOWN — user said DO NOT FIX).** The cape sometimes renders **on the chest or back**, or appears **baked into the skin** rather than as a separate flowing cape layer. Cape is defined as a separate geometry (`geometry.mocap.cape`) + `controller.render.mocap.actor_cape` (texture `Array.capes[cape_id-1]`, condition `cape_id>0 && chest!=elytra`) in `RP/entity/actor.entity.json` + `RP/render_controllers/actor.render_controllers.json`. Likely causes (documented, not fixed): cape geometry attachment/offset placing it on the body, the skin texture itself containing a cape, or the cape render-controller condition/ordering. **Status:** KNOWN, intentionally not fixed.

## 5. Known issues (current — NOT fixed)

- **Cape glitch** — see #9 above. Cape on chest/back / merged into skin. **Do not fix per user.**
- **Skins on Real-Player clones** — now injected through Endstone `PlayerList`/`PlayerSkin` packets; if Endstone is not running, single-player clones keep default skins.
- **20 TPS ceiling** — Script-API playback can't exceed 20 updates/sec; true pixel-perfect needs the Endstone packet path (phase 3).
- **`/mrec` phase-2 playback** — best-effort; world/block/effect packets replay reliably, entity/player movement may not bind to a viewer.
- **Mannequin "floaty"** — simpler animations; only use when skins are required and Real-Player skins aren't available.

## 6. Build / run / deploy / test

### Commands (`package.json`)
```bash
npm install                 # once
npm run build               # tsc --noEmit + esbuild → BP/scripts/main.js (typecheck gate)
npm run check:server        # tsc on tools/ + proxy/
npm run scan                # scan local worlds → RP world icons + generated_worlds.ts + worlds_manifest.json
npm run deploy              # build + copy BP/RP into com.mojang development_*_packs
npm run package             # build + create release/BedrockMocap_Beta_v0.9.4.mcaddon
```
Endstone (active local server):
```powershell
npm run deploy
npm run package
npx tsx tools/setup-endstone.ts     # sync BP/RP + inject packs + Beta APIs + cheats into Endstone world
.\start_endstone.bat                # launch Endstone (BDS 1.26.65.1); join via Worlds → LAN Games
```
Rebuild the Endstone plugin after editing `mocap_endstone/__init__.py`:
```powershell
endstone_server\.venv\Scripts\python.exe -m pip wheel ./endstone_server/mocap_plugin -w ./endstone_server/mocap_plugin/dist --no-deps --no-build-isolation
# copy dist\endstone_mocap-0.1.0-py3-none-any.whl → endstone_server\bedrock_server\plugins\  (overwrite)
```

### In-game
- Singleplayer: enable `BedrockMocap [BP]`+`[RP]`, Experiments **Beta APIs** ON, `/mocap:kit`.
- Endstone: join **LAN Games** (auto-OP + Creative), `/mocap:kit`, `/worlds`, `/mrec start|stop|list|play`.
- Debug animations: Settings → Creator → **Content Log** ON.

## 7. File map (where to change what)
| Want to change… | File |
|---|---|
| Clone movement / smoothness | `src/player.ts` (`steerSimulatedPlayer`, `applyActorFrame`, `startEngine`) |
| What gets recorded | `src/recorder.ts`, `src/types.ts` (`MocapFrame`) |
| Store/load takes & scenes | `src/storage.ts`, `src/scenes.ts` |
| Menus / Director UI / mode toggle | `src/ui.ts`, `src/worldSelector.ts` |
| Default clone backend (simulated/mannequin) | `src/player.ts` (`playbackMode`) |
| Mannequin skins/capes look | `RP/entity/actor.entity.json`, `RP/render_controllers/actor.render_controllers.json` |
| Skin/cape textures | `RP/textures/entity/mocap/**` (`skin_*`, `custom/*`, `capes/*`) |
| Server entity props | `BP/entities/player.json`, `BP/entities/actor.json` |
| Endstone world switch / OP / `/mrec` | `endstone_server/mocap_plugin/src/mocap_endstone/__init__.py` |
| Stage a world into Endstone | `tools/stage-endstone-world.ts`, `tools/setup-endstone.ts` |
| (Parked) proxy / skin-with-cape reference | `proxy/router.ts`, `proxy/skins.ts`, `proxy/recorder.ts` |

## 8. Roadmap / next steps (priority)
1. **[DONE] Skin Real-Player clones** — automatic `[MOCAP_IPC]` `skin_clone` request + Endstone `PlayerList`/`PlayerSkin` injection. Native animations preserved.
2. **[HIGH] True Hive-grade replay (phase 3)** — isolated replay BDS instance + runtime/entity-ID remap + LevelChunk `(x,z)` de-dup; wire `/mocap:kit` → `[MOCAP_IPC]` → plugin.
3. **[DONE] Recorded ground truth** — `isOnGround` + per-tick `velocity` in every `MocapFrame`; playback prefers it (lookahead remains the legacy fallback).
4. **[LOW] Reconcile versions** (`package.json 1.0.0` vs manifests `0.9.4`); keep `.gitignore` heavy runtimes out of git.
5. **[WONTFIX per user] Cape glitch** — documented only.

## 9. Notes for another AI / hand-off
- Read this file first; it is the master context. `HANDOFF.md` has extra step-by-step detail; `ARCHITECTURE_AND_SETUP.md`/`REPORT.md`/`README.md` are older.
- **Do not** restore `RP/entity/player.entity.json` to skin Real-Player clones — it re-breaks F5. Use Endstone `PlayerSkin` injection instead.
- **Do not** resurrect the Node proxy on 1.26.65 (NetherNet). Use Endstone.
- **Do not** "fix" the cape glitch (user's explicit instruction).
- Everything heavy (`bds/`, `bds_instances/`, `endstone_server/.venv`, `endstone_server/bedrock_server`, `dist`) is git-ignored; the plugin **source** is committed.
- Last commits: `8e43807` (default Real Player), `c4cb254` (packet studio + skins/capes + smooth playback).