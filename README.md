# Bedrock Motion Capture Studio (`Beta v0.9.4`)

> **Made by NotVictno**  
> A multi-clone Minecraft Bedrock motion capture studio add-on powered by `@minecraft/server`, `@minecraft/server-ui`, and `@minecraft/server-gametest` (`SimulatedPlayer`).

---

## ⚠️ Beta Notice (`v0.9.4-beta`)

This release is an **early public Beta**:
- **Required Experiment Toggle:** Enable **Beta APIs** in *World Settings → Experiments* for real `SimulatedPlayer` clones (supports packs like **Actions & Stuff**, real 3D bow pullbacks, fishing line rendering, shield crouching, and center-head item drops). If Beta APIs are off, playback falls back to the custom `mocap:actor` mannequin entity.
- **20 TPS Engine Sampling:** Minecraft Bedrock's Script API ticks at **20Hz** (`50ms`), so extremely fast mouse flicks or sub-`50ms` taps snap on tick boundaries, smoothed client-side via `LookDuration.Continuous` and predictive movement steering.
- **Channel / Creator Links in Bedrock UI:** Minecraft Bedrock prevents Script UI (`server_form`) dialogs from opening external browser links directly. Click **Subscribe @NotVictno (YouTube QR)** in the Director Remote to display the creator avatar card and a scannable QR code (`youtube.com/@NotVictno`).

---

## ✨ Key Features

- **Real Player Clones (`SimulatedPlayer` Mode) + Mannequin Toggle (`mocap:actor`):**
  - Default **Real Player Mode** spawns genuine `minecraft:player` entities (`SimulatedPlayer`) with native walking, sprinting, crouching, swimming, flying, bow drawback + arrows, wind charges, fishing rod cast/bobber/string, shield blocking, and **100% compatibility with client animation packs like Actions & Stuff**.
  - **Mannequin Mode** lets you switch to custom `mocap:actor` rigs with 10 built-in skin presets (`skin_0`–`skin_9`).
- **Isolated Multi-Clone Studio vs. Single Takes:**
  - **Single Takes** (`Record Single Take`) stay completely separate from **Multi-Clone Studios** (`Multi-Clone Studio`).
  - **Stay Frozen Forever Toggle:** Choose whether each clone despawns at the end of its clip or stays frozen on its final pose indefinitely.
  - **Custom NameTags & Skins:** Edit every clone's NameTag, Skin ID (`0–9`), Delay, and Offset directly in the Director UI.
- **Live World Playback & Restoration:**
  - Block places/breaks with material-matched dig/hit sounds and shatter particles (automatically restored on stop/scrub).
  - Nearby animals/mobs and Armor Stands recorded with exact traits (`isBaby`, wool/llama `variant` & `color`, armor/held equipment, `entityDie` death animations, and falling critical hit particles).
  - Real `dropSelectedItem()` center-head throws, Wind Charge launches, enchanted gear (`ench` preservation), and action audio (`step.*`, `random.bow`, `wind_charge.throw`, `item.shield.block`, `armor.equip_generic`, `random.eat`/`drink`).
- **Custom Dark Bedrockmetica-Styled Director UI:**
  - Opaque obsidian/slate dialogs with cyan & gold accents in `RP/ui/server_form.json` applied uniformly across **all** menus and modal dialogs (guarded so vanilla/other-pack dialogs never overlap).

---

## 🎮 Quick Start & 4-Tool Kit

Run `/mocap:kit` to receive all 5 studio tools in hotbar slots `1–5`:

| Slot | Item | Purpose |
| :--- | :--- | :--- |
| **1** | **Record Toggle** (`mocap:record_tool`) | Start **Single Take** or **Multi-Clone Studio (Clone #1)**; while in an open Studio Draft, clicking starts recording the **next clone live alongside earlier clones**. |
| **2** | **Save Clone** (`mocap:clone_tool`) | Stops recording the current clone and opens **Save Clone #N** (NameTag, Skin ID, **Stay Forever**, or **Finish & Save Whole Studio**). |
| **3** | **Director Remote** (`mocap:director_remote`) | Full studio hub: separate **Play Multi-Clone Studios** & **Play Single Recordings**, **Manage Saved Studios**, **Timeline Scrub & Speed**, **Real Player / Mannequin** mode switch, and **@NotVictno QR**. |
| **4** | **Playback Toggle** (`mocap:playback_tool`) | Pause / Freeze mid-pose, resume, or open the playback picker. |
| **5** | **Edit Clone** (`mocap:edit_tool`) | Click any live or paused clone (or click in air) to edit its **NameTag**, **Skin ID (`0–9`)**, **Stay Forever**, and rig mode — updating live and overwriting the saved recording/studio in place. |

---

## 🎨 Custom Player & Clone Skins (`Skin ID 0–9`)

- **Clone 1 / Studio Default (`Skin ID 0` -> `skin_0.png`):** Uses the creator's custom default skin slot (`0=Your Skin`).
- **Regular Single Take Default (`Skin ID 1` -> `skin_1.png`):** Defaults to **Vanilla Steve** so normal single recordings start as Steve.
- **How Players Change Clone Skins (`docs/index.html`):**
  - Open **[docs/index.html](./docs/index.html)** directly in any browser (or via GitHub Pages).
  - Drag and drop your Minecraft skin `.png` files in order (`Slot 0` -> `Slot 9`), reorder them anytime with **↑ / ↓**, and click **Download `.mcpack` Patch**.
  - Import the generated `.mcpack` into Minecraft Bedrock and place it **above** `Bedrock Motion Capture [RP] (Beta)` in Resource Packs (switch to **Mannequin Mode** in the Director Remote for per-clone `skin_0..skin_9`, or check *Override SimulatedPlayer (`steve.png`)* when exporting if you use Real Player mode).

---

## 📦 Releases & Installation

Download the pre-packaged `.mcaddon` from the **[Releases](../../releases)** page (or build locally from `release/BedrockMocap_Beta_v0.9.4.mcaddon`):

1. Download **`BedrockMocap_Beta_v0.9.4.mcaddon`** from Releases.
2. Double-click the `.mcaddon` file to import both **`Bedrock Motion Capture [BP] (Beta)`** and **`Bedrock Motion Capture [RP] (Beta)`** into Minecraft Bedrock (`1.21.50` / `1.26+`).
3. Create or edit a world:
   - Activate both Behavior & Resource packs.
   - Turn **ON** **Beta APIs** under *Experiments*.
4. In-game, run `/mocap:kit` (requires operator / `GameDirectors` permission).

### Commands
- `/mocap:kit` — Give the 4 studio tools
- `/mocap:play <name|.studio>` — Play a single take or `.studio`
- `/mocap:pause` / `/mocap:resume` / `/mocap:stop`
- `/mocap:speed <0.1-5.0>` / `/mocap:scrub <tick>`
- `/mocap:list` — List single takes and studios

---

## 🛠️ Building From Source

```bash
npm install
npm run build    # Type-checks (tsc --noEmit) & bundles BP/scripts/main.js
npm run deploy   # Deploys to local Windows com.mojang development_*_packs
npm run package  # Generates release/BedrockMocap_Beta_v0.9.4.mcaddon
```

See [REPORT.md](./REPORT.md) for the full technical architecture breakdown.
