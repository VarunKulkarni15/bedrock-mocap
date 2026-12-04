# HANDOFF.md — Bedrock Motion Capture Studio (Full Project Brief for AI Agents)

> **Purpose of this file:** A complete, self-contained brief so **any** AI model/session can resume this project without the original chat history. Read this top-to-bottom before touching code.
>
> **Owner:** NotVictno  ·  **Current version:** `Beta v0.9.4` (in `package.json` it is `1.0.0`; the add-on manifests say `0.9.4`)
> **Working folder:** `C:\Users\varun\OneDrive\Desktop\projects\bedrock-mocap`
> **Last known good build:** compiles clean (`tsc --noEmit` + esbuild), deploys to `com.mojang`, packages `release\BedrockMocap_Beta_v0.9.4.mcaddon`, and syncs to Endstone.

---

## 0. TL;DR — Where we are right now

| Area | State |
|---|---|
| Build / deploy / package / Endstone sync | WORKING (verified) |
| Recording + replay of Single Takes & Multi-Clone Studios | WORKING |
| Native F5 animations (hit/break/place/eat/swim) for player + clones | WORKING (fixed by removing the old `player.entity.json` override) |
| **Custom skins + capes on clones** | **Real Player (default now)** = TRUE player model + native animations, but default skins. **Mannequin** (Director toggle) = custom skins/capes but simpler "floaty" anims. To skin Real-Player clones WITHOUT breaking F5: inject `PlayerSkin` packets via Endstone (TODO §5d-alt). See Section 5. |
| **Playback smoothness ("low-ping" jitter / gap teleport)** | **IMPROVED** with a new velocity-matching controller; real "Hive-quality" smoothness still needs the Endstone native packet path (see Section 4) |
| Local `bedrock-protocol` proxy / NetherNet world switching | PARKED — blocked by 1.26.65 GDK NetherNet loopback (see Section 3) |
| Endstone server + `/worlds` switcher + Auto-OP | WORKING |

**Two headline problems to solve next:** (A) skins/capes on clones, (B) buttery Hive-grade smoothness.

---

## 1. What this project is

**Bedrock Motion Capture Studio** is a Minecraft Bedrock Edition add-on (Behavior Pack + Resource Pack, `@minecraft/server` 2.1.0, `@minecraft/server-ui` 2.0.0, `@minecraft/server-gametest` 1.0.0-beta) that:

- **Records** a player's movement, rotation, equipment, block edits, mobs, armour stands, projectiles, item drops, sounds, etc. at **20 Hz** (`system.runInterval`, 50 ms / tick).
- **Replays** them as **clones** using two interchangeable backends:
  1. **SimulatedPlayer** (`spawnSimulatedPlayer`, real `minecraft:player` entities — animate through Mojang's native player animations and third-party packs like Actions & Stuff). Requires **Beta APIs** experiment.
  2. **Mannequin** (`mocap:actor` custom entity) — fallback when Beta APIs is off. Drives animations via Molang `query.delta_time` smoothing in `RP/entity/actor.entity.json`.
- Supports **Single Takes** and **Multi-Clone Studios** (overdub: record clone #1, then clone #2 while #1 plays live, …), custom nametags, per-clone **skins (0–23)** and **capes (cp 1–31)**, Director Hide, timeline scrub/speed, block restore.
- Ships a set of **control items** via `/mocap:kit`: `mocap:record_tool`, `mocap:clone_tool`, `mocap:director_remote`, `mocap:playback_tool`, `mocap:edit_tool`, `mocap:world_selector`.

Goal: **Hive/Flarial-Replay-quality motion capture but EDITABLE** (change skins, capes, nametags, geometry per clone).

---

## 2. Repo map (what lives where)

```
bedrock-mocap/
  BP/                      Behavior Pack (manifests, items, entities, scripts/main.js bundle)
    entities/actor.json          mocap:actor (mannequin) server entity
    entities/player.json         minecraft:player override: adds properties mocap:skin_id / is_slim / cape_id
    scripts/main.js              esbuild bundle of src/ (generated — do not hand-edit)
    scripts/generated_worlds.ts  generated world list (from `npm run scan`)
  RP/                      Resource Pack
    entity/actor.entity.json             mannequin client entity (textures skins 0-23, capes 1-31, animations)
    render_controllers/actor.render_controllers.json   mannequin skin + cape render controllers
    textures/entity/mocap/               skin_0..15.png, custom/custom_1..8.png, capes/cape_1..23.png, capes/custom/*
    textures/ui/mocap/                   UI 9-slice + icons
    texts/                               lang + item_texture.json
  src/                     TypeScript source (bundled to BP/scripts/main.js)
    main.ts, commands.ts, ui.ts, studio.ts, player.ts, recorder.ts, storage.ts, scenes.ts, worldSelector.ts, types.ts, generated_worlds.ts
  tools/                   Node/tsx tooling
    world-scanner.ts, world-manager.ts, setup-endstone.ts, stage-endstone-world.ts
    _backup_player_rp/           ORIGINAL player.entity.json + player.render_controllers.json (the skin/cape system backup)
  proxy/                   (PARKED) bedrock-protocol proxy: router.ts, skins.ts, recorder.ts
  endstone_server/         Endstone runtime (.venv, bedrock_server, plugin mocap_plugin/src/mocap_endstone/__init__.py)
  scripts/                 build.mjs, deploy.mjs, package-release.mjs, generate_pack_icon.py
  docs/                    web "Pack Patcher"/skin-studio (index.html) hosted on GitHub Pages
  ARCHITECTURE_AND_SETUP.md, REPORT.md, README.md   (existing docs — this HANDOFF.md supersedes/summarises them)
```

## 3. Development direction: why we moved to Endstone

The original plan (see `ARCHITECTURE_AND_SETUP.md`) was a **Node `bedrock-protocol` proxy + multi-BDS manager** for packet-perfect replay and seamless world switching. **This is blocked on 1.26.65:**

- 1.26+ BDS/GDK uses **NetherNet (WebRTC/ICE)**, not RakNet. `bedrock-protocol` 3.61's server NetherNet transport only binds the LAN-discovery port (7551) and never completes the client handshake with the Windows GDK build. The client hangs at "Locating Server"/`InitialConnection-149`.
- GDK also blocks same-PC loopback in ways that break a Node middleman.

**Decision:** Use **Endstone** instead — a native C++/Python plugin loader that runs *inside* `bedrock_server.exe`, so there is no NetherNet middleman. The `proxy/` folder is kept for reference but is **not** the active path.

What works today via Endstone:
- `endstone_server/` runs BDS `1.26.65.1` with `endstone==0.11.16`.
- The plugin `endstone_server/mocap_plugin/src/mocap_endstone/__init__.py` (package name `mocap_plugin`, wheel `endstone_mocap`) does **Auto-OP + Creative on join** and a **`/worlds`** command that stages any of the 41 local worlds (`tools/stage-endstone-world.ts` patches `level.dat`: Beta APIs, cheats, multiplayer).
- `tools/setup-endstone.ts` syncs BP/RP + injects packs + Beta APIs + cheats into the Endstone world.

**The Endstone runtime is also the correct home for the "perfect replay" work (Section 4c).**

---

## 4. Smoothness — the deep dive

### 4a. The hard ceiling
The Script API samples and drives entities at **20 ticks/second**. You cannot exceed 20 Hz of server-side position updates. Client interpolation smooths between them, so "smooth" means: **consistent, small per-tick deltas that follow the recorded path with no corrections.** Jitter/`low-ping` feel comes from (a) fighting the engine's own physics with impulses, (b) pace mismatches requiring corrections, and (c) hard-teleport rescues.

### 4b. What we just changed (velocity-matching controller) — DONE
In `src/player.ts` we replaced the old jittery per-tick position-error impulses with a clean velocity-matching steering function `steerSimulatedPlayer(...)`:

- **Grounded** → native `sim.move(worldX, worldZ, pace)` toward a *lookahead* point; pace matched to the recorded per-tick speed; engine handles friction/accel; sprint/sneak scalars left to the engine.
- **Airborne** → converge horizontal velocity onto the **recorded ballistic velocity** so parkour gaps are *carried*, not teleported (`vyCorr` only kicks in when drifting > 0.3 blocks off the recorded height).
- **Swimming** → steer the recorded line + gentle buoyancy.
- **Flying** → direct 3D velocity match.
- **Stop/start hysteresis** (`active.wasMoving`) so the clone never micro-stutters.
- Playback engine (`startEngine`) now samples a **stable lookahead** (4–10 ticks ahead) and derives `recordedVel` (blocks/tick) from it, passing both `steerFrame.pos` and `recordedVel` into `applyActorFrame`.
- Resurrection teleport threshold raised **4.5 → 6.0** blocks (only genuine discontinuities snap).

**Result:** removes physics-fighting jitter and gap-teleport snaps. This is a large, safe improvement but **still bounded by 20 TPS.**

### 4c. How to reach *true* Hive-grade smoothness (the real solution to implement)
Hive/Flarial replays are smooth because the **client** receives real `MovePlayer`/`MoveActor` packets that it interpolates natively, and replay runs as **client-only ghost entities** — not server-driven actors with AI/physics. To get there in this project, implement a **native packet recorder/replayer inside the Endstone plugin** (`endstone_server/mocap_plugin/src/mocap_endstone/`):

1. **Hook/observe packets** in Endstone (it exposes the Bedrock packet stream): `MovePlayerPacket`, `MoveActorAbsolutePacket`, `MoveActorDeltaPacket`, `AddPlayerPacket`, `AddActorPacket`, `PlayerListPacket` + `PlayerSkinPacket` (skins + capes), `AnimatePacket`, `ActorEventPacket`, `MobEquipmentPacket`, `UpdateBlockPacket`, `RemoveEntityPacket`.
2. **Record** these to a file (`recordings/<name>.mcreplay`) with chunk de-duplication by `(x,z)` (the old `proxy/recorder.ts` shows the exact format/intent).
3. **Replay** by streaming the recorded packets back to the client as **client-only** entities (no server AI, no physics): feed `AddPlayer`+`PlayerList(add)`+`PlayerSkin` (with `cape_data`) **before** `AddPlayer`, then `MovePlayer`/`Animate`/`ActorEvent` deltas. This yields smooth interpolation and eliminates duplicate mobs.
4. The add-on (`/mocap:kit` tools) triggers Endstone record/replay via the same `[MOCAP_IPC]` chat bridge that `src/worldSelector.ts` already uses.

`proxy/skins.ts` and `proxy/recorder.ts` contain the **working reference logic** for building `SkinData` with capes and de-duplicating chunks — port that into the Endstone plugin.

### 4d. Incremental Script-API smoothness still worth doing
Even before the Endstone path, further wins in `src/player.ts`:
- Add a recorded **`isOnGround` flag** to `MocapFrame` in `recorder.ts` (currently inferred from vertical velocity) so the controller cleanly switches ground/air modes.
- Client-side **Molang smoothing already exists for the mannequin** (`actor.entity.json` `pre_animation` lerps by `query.delta_time`); the mannequin is actually smoother for replay than SimulatedPlayer because it fully owns its transforms. **Consider making the mannequin the default for playback** (SimulatedPlayer for "real player" fidelity).
- Per-tick cost is fine for a few tracks; keep `syncNearbyMobs` on track 0 only (already done).

### 4e. Endstone packet API (VERIFIED from endstone.dev) + recorder/replayer skeleton
Confirmed signatures (Python API):
- `Player.send_packet(packet_id: int, payload: bytes) -> None` — send a raw packet to a client.
- `PacketSendEvent` (event) — fires before a packet is sent to a connected client. Attributes: `packet_id: int`, `payload: bytes` (**read AND writable** — you can capture and/or rewrite it), `player: Player`, `sub_client_id: int` (0=primary,1-3=split-screen), `address`. Can be `cancel()`ed. **This is the recorder hook.**
- `PacketReceiveEvent` — same shape for client→server packets.
- `Skin(id: str, image: np.ndarray[uint8], cape_id: str|None, cape_image: np.ndarray[uint8]|None)` and `player.skin` — build/read skins **with capes** at packet level.

**Recorder skeleton (Endstone plugin, `mocap_endstone/__init__.py`):**
```python
from endstone.event import event_handler, PacketSendEvent
from endstone.plugin import Plugin

# packet ids to keep (see Mojang Bedrock protocol ids): AddPlayer, AddActor,
# MovePlayer, MoveActorAbsolute/MoveActorDelta, Animate, ActorEvent, SetActorData,
# MobEquipment, UpdateBlock, RemoveEntity, PlayerSkin, PlayerList, LevelChunk, StartGame ...
KEEP = { ...ids... }

class MocapEndstonePlugin(Plugin):
    @event_handler
    def on_packet_send(self, event: PacketSendEvent):
        if not self.recording: return
        if event.packet_id in KEEP:
            # (tick, packet_id, payload) — dedupe LevelChunk by (x,z) in the header snapshot
            self.frames.append((self.server.current_tick, event.packet_id, bytes(event.payload)))
```

**Replayer skeleton:**
```python
def play(self, viewer: Player, frames):
    for tick, packet_id, payload in frames:
        viewer.send_packet(packet_id, payload)   # raw replay = pixel-perfect, client interpolates
```

**Why projectiles "just work":** a bow arrow / fireball / wind-charge is an ENTITY. The server sends `AddActor` (projectile type + spawn pos + `SetActorMotion` velocity), then each tick `MoveActorDelta`/`MoveActorAbsolute`, then `ActorEvent` (crit/hit particles) and `RemoveEntity` on impact. Record those bytes and replay them → **exact trajectory, exact crit sparkles, exact impact — with zero physics re-simulation.** Mobs, drops and block edits replay identically for the same reason. This is exactly how Hive/Flarial-style replays are byte-perfect: *they replay recorded state, they never re-simulate.*

**Rendering a replay without a live world:** cleanest = run a dedicated **"replay BDS" instance** (or a replay mode in the Endstone server) that, for the viewing player only, sends the recorded `StartGame`+`LevelChunk(snapshot)`+`Add*`+`Move*` stream and nothing live. `player.transfer(...)` can move the admin into it (Endstone `Player.transfer(host, port)`), and `tools/world-manager.ts` already knows how to stage isolated BDS instances.

**IMPLEMENTED (phase 1 + phase 2, in `endstone_server/mocap_plugin/src/mocap_endstone/__init__.py` — rebuilt into `plugins/endstone_mocap-0.1.0-py3-none-any.whl`):**
- **Recorder** — `on_packet_send` captures raw S2C packets for the player who ran `/mrec start [name]`; `/mrec stop` writes `endstone_server/bedrock_server/mocap_replays/<name>.mcr.json` (`frames: [[t_seconds, packet_id, base64_payload], ...]`). Runs inside the Endstone server you already start (join via LAN Games).
- **Replayer** — `/mrec list` lists recordings; `/mrec play <name> [speed]` streams the frames back to the executing player via `player.send_packet(packet_id, payload)` using the **scheduler** (`self.server.scheduler.run_task(plugin, fn, delay=0, period=1)` → one tick per callback, thread-safe) paced by recorded time × speed. Skips connection-lifecycle packet ids `{1,2,3,4,5,6,7,8,11}` (`_PLAY_SKIP`) so it never nukes the live session. `/mrec stop` cancels recording **or** playback; playback auto-cancels on viewer quit.
- **World-selector fix** — `on_chat` catches `[MOCAP_IPC]{action:"switch_world",index}` (sent by the in-game `mocap:world_selector` item) and runs the Endstone stage+restart switch, so the item works again.
- **Rebuild/install:** `python -m pip wheel ./endstone_server/mocap_plugin -w ./endstone_server/mocap_plugin/dist --no-deps --no-build-isolation` then copy the `.whl` → `endstone_server/bedrock_server/plugins/`, restart Endstone. (Verified the installed wheel contains all handlers.)
- **Known limitation of phase-2 playback:** replaying raw packets to a *live* client is best-effort — entity/player movement packets embed the recorded connection's runtime/entity IDs, so those may not bind cleanly to the watching player. World/block/effect packets replay reliably. **Best run in an empty/void world as spectator.**

**NEXT (phase 3 — true Hive-grade, pixel-perfect):** run replay inside a **dedicated "replay BDS" instance** (a fresh connection that ONLY plays the recording, so the client's session is built from the recorded stream). Then: LevelChunk `(x,z)` de-dup in a snapshot header, a packet-id keep-set, **runtime/entity-id remapping** (rewrite `MovePlayer`→`MoveActorAbsolute` for the recorded player-as-ghost), and wire `/mocap:kit` → `[MOCAP_IPC]` → plugin replay + `player.transfer()` into the replay instance. `tools/world-manager.ts` already stages isolated BDS instances.

## 5. Skins & capes on clones — the regression and the fix

> **STATUS (updated).** Default `playbackMode = "simulated"` again = clones are **TRUE `SimulatedPlayer` with native player animations** (what the user wants) + the smoothness fix below. Custom skins/capes on *mannequin* (`mocap:actor`, via Director toggle) work but look "floaty". **Real-Player clones show default skins** because the `minecraft:player` override conflicts with native F5 animations on 1.26.65. **The correct dual fix = inject `PlayerSkin`/`PlayerList` packets (with `cape_data`) for the clone from the Endstone server** — this gives custom skins AND native animations with no override and no F5 breakage (see 5d-alt).

### 5a. How the system is supposed to work
- **Server side** (`BP/entities/player.json`): the `minecraft:player` override declares three **client-synced properties**:
  - `mocap:skin_id` int, range `[-1, 23]`, default `-1` (`-1` = use the real player's own skin; `0..23` = built-in/custom skins)
  - `mocap:is_slim` bool
  - `mocap:cape_id` int, range `[0, 31]` (`0` = no cape)
- **Spawn code** (`src/player.ts` → `spawnActorForTrack`) sets those properties on the SimulatedPlayer and mannequin:
  ```ts
  sim.setProperty("mocap:skin_id", Math.max(0, Math.min(23, Math.floor(active.track.skinId))));
  sim.setProperty("mocap:is_slim", Boolean(active.track.isSlim));
  sim.setProperty("mocap:cape_id", Math.max(0, Math.min(31, Math.floor(active.track.capeId ?? 0))));
  ```
- **Client side (Resource Pack)** must translate those properties into textures/geometry/capes via **client entity definition + render controllers**:
  - **Mannequin** (`mocap:actor`): `RP/entity/actor.entity.json` + `RP/render_controllers/actor.render_controllers.json` → **works**, skins 0–23 and capes 1–31 render.
  - **SimulatedPlayer** (`minecraft:player`): requires an override of `RP/entity/player.entity.json` (to route render controllers on `mocap:skin_id`) plus `RP/render_controllers/player.render_controllers.json` (defining `controller.render.mocap.sim_player` and `controller.render.mocap.sim_cape`).

### 5b. Root cause of "clones are default Steve/Alex, no skins/capes"
The files that apply skins/capes to `minecraft:player` were **removed** to fix the F5 animation bug earlier:
- `RP/entity/player.entity.json` — DELETED
- `RP/render_controllers/player.render_controllers.json` — DELETED

They are preserved only in **`tools/_backup_player_rp/`**. Because there is now no client `player.entity.json` override, the properties `mocap:skin_id` / `mocap:cape_id` are set but **nothing reads them for `minecraft:player`** → clones fall back to the vanilla synthetic-player skin (Steve/Alex) and never show capes. **Mannequin mode still works** because `mocap:actor` still has its client files.

### 5c. Why the old override broke animations (do NOT just copy it back as-is)
`tools/_backup_player_rp/player.entity.json` is `format_version 1.10.0` with a **hand-maintained copy of the animation/controller list**. On native **1.26.65** that list is stale/incompatible (missing new controllers, and a Molang guard like `!query.has_head_gear` at the top of `pre_animation` can abort the whole script) — which is exactly what killed F5 hit/break/place/eat/swim for the local player. **Copying it straight back will re-break native animations.**

### 5d. The correct fix (skins + capes WITHOUT breaking native animations)
1. **Restore `RP/render_controllers/player.render_controllers.json`** from the backup **as-is**. This only *defines* controllers (safe). It contains the native first/third-person controllers **plus**:
   - `controller.render.mocap.sim_player` → texture `Array.skins[clamp(mocap:skin_id,0,23)]`, geometry slim/wide by `mocap:is_slim`, with native `part_visibility` for armour layers.
   - `controller.render.mocap.sim_cape` → `Array.capes[clamp(mocap:cape_id-1,0,30)]`, geometry `Geometry.cape`.
2. **Rebuild `RP/entity/player.entity.json` from the NATIVE 1.26.65 `player.entity.json`** (extract it from the vanilla resource pack / `__brarchive`), then make **only** these edits:
   - Add texture entries `skin_0..23` (→ `textures/entity/mocap/skin_*` and `custom/custom_*`) and `cape_1..31`.
   - Add `geometry` entries: `cape` → `geometry.cape`, `mocap_cape` → `geometry.mocap.cape`, `slim` → `geometry.humanoid.customSlim`.
   - **Keep** the entire native `animations`, `animation_controllers`, `scripts`, and `materials` blocks **verbatim** (this is what preserves hit/break/place/eat/swim).
   - Replace **only** the `render_controllers` array with the routing below.
3. **`render_controllers` routing** (key snippet — `skin_id < 0` = "real player skin", `>= 0` = "clone custom skin"):
   ```json
   "render_controllers": [
     { "controller.render.player.first_person_spectator": "variable.is_first_person && query.is_spectator" },
     { "controller.render.player.third_person_spectator": "!variable.is_first_person && !variable.map_face_icon && query.is_spectator" },
     { "controller.render.player.first_person": "variable.is_first_person && !query.is_spectator" },
     { "controller.render.player.third_person": "(!variable.is_first_person && !variable.map_face_icon && !query.is_spectator) && query.property('mocap:skin_id') < 0" },
     { "controller.render.mocap.sim_player": "(!variable.is_first_person && !variable.map_face_icon && !query.is_spectator) && query.property('mocap:skin_id') >= 0" },
     { "controller.render.mocap.sim_cape": "(!variable.is_first_person && !variable.map_face_icon && !query.is_spectator) && query.property('mocap:skin_id') >= 0 && query.property('mocap:cape_id') > 0 && query.get_equipped_item_name('chest') != 'elytra' && !query.is_invisible" },
     { "controller.render.player.map": "variable.map_face_icon" }
   ]
   ```
4. Deploy + test: skin picker sets `mocap:skin_id`, cape picker sets `mocap:cape_id`; clones should show the chosen skin + cape, and F5 hit/break/place/eat/swim must still work (verify with **Content Log** ON).

### 5e. Fast alternative / fallback
If the merged native player override proves fragile, **default playback to Mannequin mode** (`mocap:actor`), which already renders all 24 skins + 32 capes and is smoother — reserve SimulatedPlayer for users who want native third-party-pack animations and accept default skins. The old `proxy/skins.ts` builds full `SkinData` blobs **with capes** for the packet path (Section 4c) if we go the Endstone route.

> **Skin/cape assets live in** `RP/textures/entity/mocap/`: `skin_0..15.png`, `custom/custom_1..8.png`, `capes/cape_1..23.png`, `capes/custom/custom_cape_1..8.png`. Skins `0..23` map to `skin_0..15 + custom_1..8`; capes `1..31` map to `cape_1..23 + custom_cape_1..8`.

## 6. Build / run / test

### Commands (`package.json` `scripts`)
```bash
npm install                 # once
npm run build               # tsc --noEmit + esbuild → BP/scripts/main.js  (this is the typecheck gate)
npm run check:server        # tsc on tools/ + proxy/ (NodeNext)
npm run scan                # scan local worlds, extract world_icon PNGs, regen generated_worlds.ts
npm run deploy              # build + copy BP/RP into com.mojang development_*_packs
npm run package             # build + create release/BedrockMocap_Beta_v0.9.4.mcaddon
npm start                   # (PARKED proxy) tsx proxy/router.ts
```
Endstone pipeline (the active local server):
```powershell
npm run deploy
npm run package
npx tsx tools/setup-endstone.ts     # sync BP/RP + inject packs + Beta APIs + cheats into Endstone world
.\start_endstone.bat                # launch Endstone (BDS 1.26.65.1); join via LAN Games
```

### Testing in-game
- **Singleplayer:** edit a world → enable `Bedrock Motion Capture [BP]` + `[RP]` → Experiments: **Beta APIs** ON → run `/mocap:kit`.
- **Endstone:** join in LAN Games → auto-OP + Creative → `/mocap:kit`, `/worlds`.
- **Animations debug:** Settings → Creator → **Content Log GUI/File** ON to see Molang/JSON warnings.
- **Pack order:** BP/RP must be above conflicting animation packs (e.g. Actions & Stuff / JavaHandAn) or use the web Pack Patcher (`docs/index.html`).

### Deploy targets
- BP: `%APPDATA%\Minecraft Bedrock\Users\Shared\games\com.mojang\development_behavior_packs\BedrockMocap_BP`
- RP: `...\development_resource_packs\BedrockMocap_RP`

---

## 7. Prioritized TODO / roadmap

1. **[DONE] Skins + capes on clones** — fixed by defaulting `playbackMode = "mannequin"` (all clones/takes/NPCs render skins+capes). Optional future: re-validate the `minecraft:player` override (§5d) to also skin Real Player mode without breaking F5.
2. **[HIGH] Finish smoothness / Hive-grade replay** — the Endstone packet **recorder + paced replayer (phase 1+2) is DONE** in the plugin (`/mrec start|stop|list|play`). **Next (phase 3):** run replay in a **dedicated replay BDS instance** + do runtime/entity-id remapping for true pixel-perfect playback (see §4e). Short-term alternative: **mannequin default** for playback (already smooth, owns its transforms), SimulatedPlayer opt-in.
3. **[MED] Record `isOnGround`** in `MocapFrame` (`recorder.ts` + `types.ts`) for cleaner ground/air switching (needs backward-compat read for old `.studio`/takes).
4. **[MED] Commit the in-progress work** — `cca0cf1` is the last commit; a large change set (world selector, Endstone, tools, smoothness) is **uncommitted**. Add `bds/`, `bds_instances/`, `endstone_server/.venv` to `.gitignore`.
5. **[LOW] Reconcile version numbers** (`package.json 1.0.0` vs manifests `0.9.4`).
6. **[LOW] Verify world-selector + `/worlds`** end-to-end after any RP change.

---

## 8. Gotchas / important notes
- **ZERO Windows system sounds** in this project were a rule for the *Bedrockmetica* DLL (separate project); here sounds use Minecraft `dim.playSound(...)`. Keep using MC sounds only.
- **20 TPS is the hard floor** for Script-API control — don't chase ">20 updates/sec"; improve consistency instead.
- **NetherNet:** never re-introduce a Node proxy between client and BDS on 1.26.65; it will hang at "Locating Server". Use Endstone (inside BDS) for packet work.
- **`BP/scripts/main.js` is generated** — edit `src/`, then `npm run build`.
- **`minecraft:player` override is the fragile point** — any client `player.entity.json` must carry the full native animation list for the exact engine version, or F5 animations break. Prefer deriving from the native file, not the old backup.
- **Beta APIs required** for SimulatedPlayer; without it the add-on falls back to `mocap:actor` (which still supports all skins/capes).
- **`_backup_player_rp/`** holds the pre-removal `player.entity.json` + `player.render_controllers.json` — the reference for re-adding skins/capes.

---

### Quick "where do I change X" cheat-sheet
| Want to change… | File |
|---|---|
| Movement/smoothness of clones | `src/player.ts` (`steerSimulatedPlayer`, `applyFrame`, `startEngine`) |
| What gets recorded | `src/recorder.ts`, `src/types.ts` (`MocapFrame`) |
| Store/load recordings & scenes | `src/storage.ts`, `src/scenes.ts` |
| Menus / Director UI | `src/ui.ts`, `src/worldSelector.ts` |
| Clone skins/capes (client) | `RP/entity/player.entity.json`, `RP/render_controllers/player.render_controllers.json` (see backup) |
| Mannequin look/animations | `RP/entity/actor.entity.json`, `RP/render_controllers/actor.render_controllers.json` |
| Skin/cape textures | `RP/textures/entity/mocap/**` |
| Server entity props | `BP/entities/player.json`, `BP/entities/actor.json` |
| Endstone world switch/OP | `endstone_server/mocap_plugin/src/mocap_endstone/__init__.py`, `tools/stage-endstone-world.ts` |
| Pack sync into Endstone | `tools/setup-endstone.ts` |




