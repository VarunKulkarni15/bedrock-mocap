# Bedrock Motion Capture Studio + Multi-World BDS/Proxy Architecture

This document summarizes the complete architecture, file layout, and startup guide across the **Add-On (`BP/`, `RP/`, `src/`)**, **World Manager (`tools/`)**, and **Local Bedrock Proxy (`proxy/`)** so any developer or AI session can resume seamlessly.

---

## 1. Directory & Component Map

### A. Host World Scanner & 3-World Sliding Window (`tools/`)
- **`tools/world-scanner.ts`**
  - Scans `%APPDATA%\Minecraft Bedrock\Users\*\games\com.mojang\minecraftWorlds\` and `./worlds_pool/` (supporting both extracted world directories and `.mcworld` zip files).
  - Sorts discovered worlds by latest modified timestamp (`0` to `N-1`).
  - Converts each world's `world_icon.jpeg` into a PNG at `RP/textures/ui/worlds/<worldId>.png` via `jpeg-js` + `pngjs`.
  - Injects `BedrockMocap_BP` (`7f3c92b1-4a8e-4c12-9e50-112233445501`) and `BedrockMocap_RP` (`8a4d03c2-5b9f-4d23-8f61-223344556601`) into `world_behavior_packs.json` and `world_resource_packs.json`.
  - Generates `src/generated_worlds.ts` and `BP/scripts/generated_worlds.ts` exporting `GENERATED_WORLDS` (`{ index, id, name, iconPath, port }`).
- **`tools/world-manager.ts`**
  - Manages a **3-World Sliding Window (`[activeIndex - 1, activeIndex, activeIndex + 1]`)** from a shared BDS binary (`./bds/bedrock_server.exe` or `BEDROCK_SERVER_PATH`).
  - Stages isolated instances in `./bds_instances/world_<index>/` with `online-mode=false`, `view-distance=14`, `tick-distance=6`, and sequential ports (`19133 + index`).
  - Boots `World 0` + pre-warms `World 1` on startup.
  - On sequential switch (`i -> i ± 1`), swaps immediately into the warm neighbor, pre-warms the next neighbor, and sends `stop\n` to stdin of out-of-window BDS instances.
  - On direct jump (`1 -> 21`), guards same-world clicks (`"You are already in this world!"`), debounces concurrent switches via `switchGeneration`, boots the target world until `"Server started"`, swaps, then shuts down old instances.
  - Exposes local HTTP IPC on `http://127.0.0.1:19131` (`GET /worlds`, `GET /status`, `POST /switch`).

### B. `bedrock-protocol` Proxy, Skins & Capes, Packet Recorder (`proxy/`)
- **`proxy/router.ts`**
  - Listens on `127.0.0.1:19132` (`bedrock-protocol`, `offline: true`).
  - Performs **seamless Hive-style world switching without `TransferPacket`** (no "Locating Server" screen):
    1. Emits `remove_entity` for tracked entities from the outgoing world.
    2. Emits `change_dimension` (`Overworld -> Nether -> Overworld`) to flush client chunks.
    3. Attaches a new upstream `createClient` to `127.0.0.1:<19133 + targetIndex>`, filtering duplicate `start_game` / `resource_packs_*` packets on re-swap.
  - Intercepts `[MOCAP_IPC]:{...}` chat payloads from the in-game `mocap:world_selector` item.
- **`proxy/skins.ts`**
  - Maintains `skinCache: Map<string, SkinDataPayload>` from `player_list` (`add`) and `player_skin` packets, plus builds valid Bedrock `SkinData` buffers from `RP/textures/entity/mocap/skin_0..15.png`, `custom/custom_1..8.png`, and **capes** (`capes/cape_1..23.png`, `capes/custom/custom_cape_1..8.png`).
  - `spawnPlayerGhost` always sends `player_list` (`add`) + `player_skin` (including `cape_data`, `cape_id`, `cape_on_classic`) **before** `add_player` so neither vanilla Bedrock nor Flarial Replay Mod ever renders invisible skins or drops capes.
- **`proxy/recorder.ts`**
  - Deduplicates `level_chunk` packets by `(x, z)` key into a snapshot header and streams delta packets (`move_player`, `animate`, `entity_event`, `mob_equipment`, `mob_armor_equipment`, `update_block`, `add_entity`, `add_player`, `move_entity`, `remove_entity`, `player_skin`, `player_list`) directly to `recordings/<name>.mcreplay` via `fs.createWriteStream`.

### C. Bedrock Add-On (`BP/`, `RP/`, `src/`)
- **Control Items (`BP/items/` + `RP/textures/items/`):**
  - `mocap:record_tool`, `mocap:clone_tool`, `mocap:director_remote`, `mocap:playback_tool`, `mocap:edit_tool`, `mocap:world_selector`.
- **Player / Clone Skins & Capes (`BP/entities/player.json`, `RP/entity/player.entity.json`, `RP/render_controllers/player.render_controllers.json`):**
  - `mocap:skin_id` (`-1` = player's own skin; `0..23` = 16 built-in + 8 custom skins), `mocap:is_slim`, `mocap:cape_id` (`0..31` capes).
- **Script Engine (`src/` -> bundled to `BP/scripts/main.js`):**
  - `src/studio.ts` & `src/player.ts`: `SimulatedPlayer` clones, multi-clone staging, separate Static NPCs, world block snapshot/restore, mob/drop capture, and wind-charge-safe explosion handling.
  - `src/worldSelector.ts`: World Selector UI (real world `.png` thumbnails + `[CURRENT]`/`[READY]`/`[ON DISK]` badges + `[MOCAP_IPC]` bridge) and **Director Hide** (`toggleDirectorHide`, `/mocap:hide`) for clean filming / Flarial capture.
  - `src/ui.ts`, `src/commands.ts`, `src/main.ts`: Director Remote, Record/Clone/Edit/Playback tools, Clear All Studios & Single Takes.

---

## 2. Quick Startup Guide

1. **Install dependencies (already done once):**
   ```powershell
   npm install
   ```
2. **Scan local worlds & extract PNG icons:**
   ```powershell
   npm run scan
   ```
3. **Build & deploy the `.mcaddon` scripts:**
   ```powershell
   npm run build
   npm run deploy
   ```
4. **Place Bedrock Dedicated Server binary (for live multi-world BDS):**
   - Put Mojang's Windows `bedrock_server.exe` (and its folder contents) at `./bds/bedrock_server.exe` (or set `BEDROCK_SERVER_PATH`).
5. **Start the Local Proxy + 3-World Sliding Window Manager:**
   ```powershell
   npm start
   ```
6. **Connect in Minecraft Bedrock:**
   - Open **Play → Servers → Add Server**
   - **Server Address:** `127.0.0.1`
   - **Port:** `19132`
## 3. Endstone Server + Native `1.26.65` Setup (`endstone_server/`)

Because `1.26.65-Windows GDK Build` uses NetherNet-only signaling, **Endstone `0.11.16` (Minecraft `26.65`)** is the primary local server runtime:
- **Venv & BDS:** `endstone_server/.venv` + `endstone_server/bedrock_server` (official BDS `1.26.65.1`).
- **Plugin (`endstone_server/mocap_plugin/` -> `endstone_mocap-0.1.0` wheel):**
  - Auto-OP + Creative mode on join (`on_player_join`).
  - `/worlds` command: lists all 41 scanned worlds, stages the selected world via `tools/stage-endstone-world.ts`, patches `level.dat` (`Beta APIs`, `cheatsEnabled`, `MultiplayerGame`), and restarts seamlessly.
- **Sync & Launch:**
  ```powershell
  npm run deploy
  npx tsx tools/setup-endstone.ts
  .\start_endstone.bat
  ```
- **Note on `player.entity.json`:** `RP/entity/player.entity.json` & `RP/render_controllers/player.render_controllers.json` are backed up in `tools/_backup_player_rp/` so Mojang's native `1.26.65` player/clone animations (`hit`, `eat`, `place`, `swim`, held items) run cleanly. Mannequin mode (`mocap:actor`) still supports all 24 custom skins + 32 capes.

