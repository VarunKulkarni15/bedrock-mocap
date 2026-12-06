import base64
import json
import os
import re
import struct
import subprocess
import time
import uuid
import zlib
from pathlib import Path
from endstone import GameMode
from endstone.command import Command, CommandSender
from endstone.event import (
    PacketSendEvent,
    PlayerChatEvent,
    PlayerJoinEvent,
    PlayerQuitEvent,
    event_handler,
)
from endstone.form import ActionForm
from endstone.plugin import Plugin


def _varuint(value: int) -> bytes:
    out = bytearray()
    while True:
        b = value & 0x7F
        value >>= 7
        if value:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def _string(value: str) -> bytes:
    raw = value.encode("utf-8")
    return _varuint(len(raw)) + raw


def _image(width: int, height: int, rgba: bytes) -> bytes:
    # SkinImage: uint32 width, uint32 height, array<uint8> image bytes.
    return struct.pack("<II", width, height) + _varuint(len(rgba)) + rgba


def _read_png_rgba(path: Path):
    """Minimal PNG reader for the project's skin/cape files.

    Supports 8-bit RGB/RGBA/grayscale/gray+alpha plus 1/2/4/8-bit palette PNGs
    (many web-exported pixel-art skins are palette-based). Non-interlaced only.
    """
    try:
        data = path.read_bytes()
    except OSError:
        return None
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    pos = 8
    width = height = depth = color_type = interlace = 0
    palette = b""
    trns = b""
    idat = bytearray()
    while pos + 8 <= len(data):
        length = struct.unpack(">I", data[pos:pos + 4])[0]
        kind = data[pos + 4:pos + 8]
        chunk = data[pos + 8:pos + 8 + length]
        pos += 12 + length
        if kind == b"IHDR":
            width, height, depth, color_type, _, _, interlace = struct.unpack(">IIBBBBB", chunk[:13])
        elif kind == b"PLTE":
            palette = chunk
        elif kind == b"tRNS":
            trns = chunk
        elif kind == b"IDAT":
            idat.extend(chunk)
        elif kind == b"IEND":
            break
    if width <= 0 or height <= 0 or interlace != 0:
        return None

    if color_type == 0:
        if depth != 8:
            return None
        channels, stride = 1, width
    elif color_type == 2:
        if depth != 8:
            return None
        channels, stride = 3, width * 3
    elif color_type == 3:
        if depth not in (1, 2, 4, 8) or len(palette) < 3:
            return None
        channels, stride = 1, (width * depth + 7) // 8
    elif color_type == 4:
        if depth != 8:
            return None
        channels, stride = 2, width * 2
    elif color_type == 6:
        if depth != 8:
            return None
        channels, stride = 4, width * 4
    else:
        return None

    try:
        raw = zlib.decompress(bytes(idat))
    except Exception:
        return None
    if len(raw) < height * (stride + 1):
        return None

    bpp = max(1, (channels * depth + 7) // 8)
    out = bytearray(width * height * 4)
    prev = bytearray(stride)
    p = 0
    for y in range(height):
        f = raw[p]
        p += 1
        line = bytearray(raw[p:p + stride])
        p += stride
        if f == 1:
            for i in range(bpp, stride):
                line[i] = (line[i] + line[i - bpp]) & 0xFF
        elif f == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 0xFF
        elif f == 3:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                line[i] = (line[i] + ((a + prev[i]) >> 1)) & 0xFF
        elif f == 4:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                pp = a + b - c
                pa, pb, pc = abs(pp - a), abs(pp - b), abs(pp - c)
                pr = a if pa <= pb and pa <= pc else b if pb <= pc else c
                line[i] = (line[i] + pr) & 0xFF
        elif f != 0:
            return None

        di = y * width * 4
        if color_type == 6:
            out[di:di + width * 4] = line
        elif color_type == 2:
            for x in range(width):
                out[di + x * 4:di + x * 4 + 3] = line[x * 3:x * 3 + 3]
                out[di + x * 4 + 3] = 255
        elif color_type == 0:
            for x in range(width):
                g = line[x]
                out[di + x * 4] = out[di + x * 4 + 1] = out[di + x * 4 + 2] = g
                out[di + x * 4 + 3] = 255
        elif color_type == 4:
            for x in range(width):
                g = line[x * 2]
                out[di + x * 4] = out[di + x * 4 + 1] = out[di + x * 4 + 2] = g
                out[di + x * 4 + 3] = line[x * 2 + 1]
        else:  # palette
            entries = len(palette) // 3
            for x in range(width):
                if depth == 8:
                    idx = line[x]
                else:
                    bit = x * depth
                    idx = (line[bit >> 3] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1)
                if idx >= entries:
                    idx = 0
                pi = idx * 3
                out[di + x * 4] = palette[pi]
                out[di + x * 4 + 1] = palette[pi + 1]
                out[di + x * 4 + 2] = palette[pi + 2]
                out[di + x * 4 + 3] = trns[idx] if idx < len(trns) else 255
        prev = line
    return width, height, bytes(out)


def _signed_varint(value: int) -> bytes:
    # SignedVarLong is zig-zag encoded, then written as a normal varuint.
    return _varuint((value << 1) ^ (value >> 63))


def _resize_nearest(img, target_w: int, target_h: int):
    """Nearest-neighbour rescale so the client always gets legal skin/cape sizes."""
    w, h, data = img
    if (w, h) == (target_w, target_h):
        return img
    if w <= 0 or h <= 0:
        return (target_w, target_h, bytes(target_w * target_h * 4))
    out = bytearray(target_w * target_h * 4)
    for y in range(target_h):
        sy = min(h - 1, y * h // target_h)
        for x in range(target_w):
            sx = min(w - 1, x * w // target_w)
            si = (sy * w + sx) * 4
            di = (y * target_w + x) * 4
            out[di:di + 4] = data[si:si + 4]
    return target_w, target_h, bytes(out)


def _project_root() -> Path:
    """Locate the repo root from the server working directory (or its parents)."""
    here = Path.cwd()
    for base in (here, *here.parents):
        if (base / "RP" / "textures" / "entity" / "mocap").is_dir():
            return base
    return here.parent.parent


def _serialized_skin(player_uuid: str, skin_index: int, is_slim: bool, cape_id: int) -> tuple[str, bytes]:
    project_root = _project_root()
    skin_dir = project_root / "RP" / "textures" / "entity" / "mocap"
    skin_path = skin_dir / (f"skin_{skin_index}.png" if skin_index <= 15 else f"custom/custom_{skin_index - 15}.png")
    cape_path = skin_dir / "capes" / (f"cape_{cape_id}.png" if cape_id <= 23 else f"custom/custom_cape_{cape_id - 23}.png")
    cape_raw = _read_png_rgba(cape_path) if cape_id > 0 else None
    skin_img = _resize_nearest(_read_png_rgba(skin_path) or (64, 64, bytes(64 * 64 * 4)), 64, 64)
    cape_img = _resize_nearest(cape_raw, 64, 32) if cape_raw else None
    skin_id = f"mocap_skin_{skin_index}_{cape_id}_{player_uuid[:8]}"
    geometry = "geometry.humanoid.customSlim" if is_slim else "geometry.humanoid.custom"
    patch = {"geometry": {"default": geometry}}
    if cape_id > 0:
        patch["geometry"]["cape"] = "geometry.cape"
    payload = bytearray()
    payload += _string(skin_id)  # ID
    payload += _string(json.dumps(patch, separators=(",", ":")))  # ResourcePatch
    payload += _image(*skin_img)  # ImageData
    payload += _varuint(0)  # AnimatedImageData[]
    payload += _image(*cape_img) if cape_img else _image(0, 0, b"")  # CapeImageData
    payload += _string("")  # GeometryData
    payload += _string("1.26.60")  # GeometryDataMinEngineVersion
    payload += _string("")  # AnimationData
    payload += _string(f"mocap_cape_{cape_id}" if cape_id > 0 else "")  # CapeID
    payload += _string(skin_id)  # FullID
    payload += bytes([0 if is_slim else 1])  # ArmSize: 0 = Slim, 1 = Wide
    payload += struct.pack("<i", 0)  # SkinColor
    payload += _varuint(0)  # PersonaPieces[]
    payload += _varuint(0)  # PieceTintColors{}
    payload += bytes([0, 0, 1 if cape_id > 0 else 0, 0, 1])  # IsPremium, IsPersona, IsPersonaCapeOnClassicSkin, IsPrimaryUser, OverridesPlayerAppearance
    payload += _string("True")  # TrustedSkinFlag
    payload += _string("")  # ProfileHash
    return skin_id, bytes(payload)


def _skin_packet(player_uuid: str, skin_index: int, is_slim: bool, cape_id: int) -> bytes:
    skin_id, skin = _serialized_skin(player_uuid, skin_index, is_slim, cape_id)
    u = uuid.UUID(player_uuid)
    return u.bytes + skin + _string(skin_id) + _string("")


def _player_list_remove_packet(player_uuid: str) -> bytes:
    entry = bytearray()
    entry += bytes([1])  # Action: Remove (1.26.60+)
    entry += uuid.UUID(player_uuid).bytes
    return _varuint(1) + bytes(entry)


def _player_list_packet(player, skin_index: int, is_slim: bool, cape_id: int) -> bytes:
    skin_id, skin = _serialized_skin(str(player.unique_id), skin_index, is_slim, cape_id)
    entry = bytearray()
    entry += bytes([0])  # Action: Add (1.26.60+)
    entry += uuid.UUID(str(player.unique_id)).bytes
    entry += _signed_varint(int(player.id))
    entry += _string(player.name)
    entry += _string(getattr(player, "xuid", "") or "")  # XBL XUID
    entry += _string("")  # PlayFab ID
    entry += _string("")  # Platform Online ID
    entry += struct.pack("<i", 8)  # BuildPlatform: Win32 (1.26.60+)
    entry += skin
    entry += bytes([0, 0, 0])  # teacher, host, subclient
    entry += struct.pack("<i", 0)  # player colour
    return _varuint(1) + bytes(entry)


def _extract_ipc(payload: bytes) -> dict | None:
    """Find a [MOCAP_IPC]:{json} marker inside an outgoing Text packet payload."""
    marker = b"[MOCAP_IPC]:"
    at = payload.find(marker)
    if at < 0:
        return None
    start = payload.find(b"{", at + len(marker))
    if start < 0:
        return None
    depth = 0
    for i in range(start, len(payload)):
        c = payload[i]
        if c == 0x7B:  # {
            depth += 1
        elif c == 0x7D:  # }
            depth -= 1
            if depth == 0:
                try:
                    return json.loads(payload[start:i + 1].decode("utf-8"))
                except Exception:
                    return None
    return None



class MocapEndstonePlugin(Plugin):
    api_version = "0.11"
    commands = {
        "worlds": {
            "description": "Open the Endstone Multi-World Selector",
            "usages": ["/worlds"],
            "permissions": ["mocap_endstone.command.worlds"],
        },
        "mrec": {
            "description": "Record/replay raw server packets (Hive-style motion capture)",
            "usages": ["/mrec start [name]", "/mrec stop", "/mrec list", "/mrec play <name> [speed]"],
            "permissions": ["mocap_endstone.command.mrec"],
        },
    }
    permissions = {
        "mocap_endstone.command.worlds": {
            "description": "Allows switching between local Bedrock worlds",
            "default": True,
        },
        "mocap_endstone.command.mrec": {
            "description": "Allows recording the server packet stream for replay",
            "default": "op",
        },
    }

    def on_enable(self) -> None:
        self.register_events(self)
        # Packet-studio (Hive-style recorder) state
        self._rec_target_xuid = None
        self._rec_frames = []
        self._rec_name = None
        self._rec_start = 0.0
        self._rec_dir = self._endstone_root() / "mocap_replays"
        try:
            self._rec_dir.mkdir(exist_ok=True)
        except Exception:
            pass
        # Packet playback (phase 2) state
        self._play_task = None
        self._play_viewer = None
        self._play_viewer_xuid = None
        self._play_frames = []
        self._play_idx = 0
        self._play_elapsed = 0
        self._play_speed = 1.0
        # Latest requested skin per clone name, re-pushed to players that join mid-take.
        self._clone_skins = {}
        # Connection-lifecycle packets we must NOT replay into a live session
        self._PLAY_SKIP = {1, 2, 3, 4, 5, 6, 7, 8, 11}
        self.logger.info("MocapEndstonePlugin enabled (Auto-OP + /worlds switcher + packet recorder ready)!")

    @event_handler
    def on_player_join(self, event: PlayerJoinEvent) -> None:
        player = event.player
        try:
            player.add_scoreboard_tag("mocap_endstone")
        except Exception:
            pass
        try:
            player.is_op = True
        except Exception:
            pass
        try:
            player.game_mode = GameMode.CREATIVE
        except Exception:
            pass
        try:
            self.server.dispatch_command(self.server.command_sender, f'op "{player.name}"')
        except Exception:
            pass
        player.send_message(
            "§a[Mocap Endstone] Auto-OP active! Run §e/worlds§a to switch worlds or §b/mocap:kit§a for tools."
        )
        # A player joining mid-playback needs the clones' injected skins again.
        sched = getattr(self.server, "scheduler", None)
        if sched is not None:
            try:
                sched.run_task(self, self._repush_clone_skins, delay=20)
            except Exception:
                pass

    def _repush_clone_skins(self) -> None:
        for name, payload in list(self._clone_skins.items()):
            target = self.server.get_player(name)
            if target is None:
                self._clone_skins.pop(name, None)
                continue
            self._apply_skin_clone(payload, target)

    # ---- Packet studio: raw S2C recorder (Hive-style, verified PacketSendEvent API) ----
    @event_handler
    def on_packet_send(self, event: PacketSendEvent) -> None:
        # Script-API `sendMessage("[MOCAP_IPC]:...")` arrives here as a Text packet (ID 9).
        # Intercept and swallow it, then apply the requested skin/world action.
        ipc = None
        try:
            if int(event.packet_id) == 9:
                ipc = _extract_ipc(bytes(event.payload))
        except Exception:
            ipc = None
        if ipc is not None:
            try:
                event.is_cancelled = True
            except Exception:
                pass
            self._handle_ipc(ipc, getattr(event, "player", None))
            return

        if self._rec_target_xuid is None:
            return
        p = getattr(event, "player", None)
        if p is None or getattr(p, "xuid", None) != self._rec_target_xuid:
            return
        try:
            t = round(time.monotonic() - self._rec_start, 3)
            pid = int(event.packet_id)
            b64 = base64.b64encode(bytes(event.payload)).decode("ascii")
            self._rec_frames.append([t, pid, b64])
        except Exception:
            pass

    def _handle_ipc(self, payload: dict, source_player=None) -> None:
        if payload.get("action") == "skin_clone":
            self._schedule_skin_clone(payload)
            return
        if payload.get("action") == "switch_world":
            if source_player is None:
                return
            manifest = self._endstone_root() / "worlds_manifest.json"
            if not manifest.exists():
                source_player.send_message("§c[Worlds] worlds_manifest.json missing. Run 'npm run scan'.")
                return
            worlds = json.loads(manifest.read_text(encoding="utf-8"))
            idx = int(payload.get("index", -1))
            if 0 <= idx < len(worlds):
                self._stage_and_restart(source_player, worlds[idx])
            else:
                source_player.send_message("§c[Worlds] Invalid world index.")

    def _schedule_skin_clone(self, payload: dict, attempt: int = 0) -> None:
        """Delay the skin push a few ticks so the clone's AddPlayer reaches clients first."""
        sched = getattr(self.server, "scheduler", None)

        def run() -> None:
            target = self.server.get_player(str(payload.get("name", "")))
            if target is None:
                if attempt < 6:
                    self._schedule_skin_clone(payload, attempt + 1)
                else:
                    try:
                        names = ", ".join(p.name for p in self.server.online_players)
                    except Exception:
                        names = "?"
                    self.logger.warning(
                        f"Skin IPC: clone '{payload.get('name')}' not found (online: {names})"
                    )
                return
            self._apply_skin_clone(payload, target)

        if sched is None:
            run()
            return
        try:
            sched.run_task(self, run, delay=5 if attempt == 0 else 10)
        except Exception:
            run()

    def _apply_skin_clone(self, payload: dict, target) -> None:
        try:
            skin_index = int(payload.get("skin", 0))
            is_slim = bool(payload.get("slim", False))
            cape_id = int(payload.get("cape", 0))
            skin_data = _skin_packet(str(target.unique_id), skin_index, is_slim, cape_id)
            remove_data = _player_list_remove_packet(str(target.unique_id))
            list_data = _player_list_packet(target, skin_index, is_slim, cape_id)
        except Exception as e:
            self.logger.warning(f"Skin packet build failed: {e}")
            return
        self._clone_skins[str(target.name)] = payload
        for viewer in self.server.online_players:
            try:
                viewer.send_packet(63, remove_data)
                viewer.send_packet(63, list_data)
                viewer.send_packet(93, skin_data)
            except Exception:
                pass

    # ---- Chat IPC: also accept messages a client actually types ----
    @event_handler
    def on_chat(self, event: PlayerChatEvent) -> None:
        msg = event.message or ""
        if not msg.startswith("[MOCAP_IPC]:"):
            return
        try:
            event.is_cancelled = True
        except Exception:
            pass
        try:
            payload = json.loads(msg[len("[MOCAP_IPC]:"):])
        except Exception:
            return
        self._handle_ipc(payload, event.player)

    def _stage_and_restart(self, player, chosen: dict) -> None:
        name = chosen.get("name") or chosen.get("id")
        player.send_message(f"§b[Worlds] Staging '{name}' and restarting Endstone (~3s)...")
        stage_script = self._project_root() / "tools" / "stage-endstone-world.ts"
        npx_cmd = "npx.cmd" if os.name == "nt" else "npx"
        try:
            subprocess.run(
                [npx_cmd, "tsx", str(stage_script), chosen["sourceDir"], chosen["id"]],
                cwd=str(self._project_root()),
                check=False,
            )
        except Exception:
            pass
        try:
            sp = Path.cwd() / "server.properties"
            txt = sp.read_text(encoding="utf-8")
            txt = re.sub(r"^level-name=.*$", f"level-name={chosen['id']}", txt, flags=re.MULTILINE)
            sp.write_text(txt, encoding="utf-8")
        except Exception:
            pass
        (self._endstone_root() / ".switch_restart").write_text(chosen["id"], encoding="utf-8")
        self.server.shutdown()

    def _handle_mrec(self, sender: CommandSender, args: list[str]) -> bool:
        player = sender if hasattr(sender, "send_form") else None
        if player is None:
            sender.send_message("Run /mrec in-game as a player.")
            return True
        sub = args[0] if args else "start"
        if sub == "start":
            self._rec_target_xuid = player.xuid
            self._rec_frames = []
            self._rec_start = time.monotonic()
            self._rec_name = args[1] if len(args) > 1 else time.strftime("rec_%Y%m%d_%H%M%S")
            player.send_message(
                f"§a[Mocap REC] Recording packets for §e{player.name}§a -> §b{self._rec_name}§a. Play, then §e/mrec stop§a."
            )
            return True
        if sub == "stop":
            if self._rec_target_xuid is None:
                player.send_message("§e[Mocap REC] Not recording.")
                return True
            frames = self._rec_frames
            name = self._rec_name
            self._rec_target_xuid = None
            self._rec_frames = []
            self._rec_name = None
            out = self._rec_dir / f"{name}.mcr.json"
            try:
                with out.open("w", encoding="utf-8") as f:
                    json.dump({"name": name, "frames": frames}, f)
                player.send_message(f"§a[Mocap REC] Saved §b{len(frames)}§a packets -> §7{out}")
            except Exception as e:
                player.send_message(f"§c[Mocap REC] Save failed: {e}")
            return True
        if sub == "list":
            files = sorted(self._rec_dir.glob("*.mcr.json"))
            if not files:
                player.send_message("§e[Mocap REC] No recordings yet.")
            else:
                names = ", ".join(f.name.replace(".mcr.json", "") for f in files[-20:])
                player.send_message("§a[Mocap REC] Recordings: §7" + names)
            return True
        if sub == "play":
            if len(args) < 2:
                player.send_message("§eUsage: /mrec play <name> [speed]")
                return True
            try:
                speed = float(args[2]) if len(args) > 2 else 1.0
            except Exception:
                speed = 1.0
            self._start_replay(player, args[1], speed)
            return True
        player.send_message("§eUsage: /mrec start [name] | /mrec stop | /mrec list | /mrec play <name> [speed]")
        return True

    @event_handler
    def on_player_quit(self, event: PlayerQuitEvent) -> None:
        if self._play_viewer_xuid is not None and getattr(event.player, "xuid", None) == self._play_viewer_xuid:
            self._cancel_replay()

    def _cancel_replay(self) -> None:
        if self._play_task is not None:
            try:
                self._play_task.cancel()
            except Exception:
                pass
        self._play_task = None
        self._play_viewer = None
        self._play_viewer_xuid = None
        self._play_frames = []
        self._play_idx = 0
        self._play_elapsed = 0

    def _start_replay(self, viewer, name: str, speed: float) -> None:
        path = self._rec_dir / f"{name}.mcr.json"
        if not path.exists():
            viewer.send_message(f"§c[Mocap PLAY] No recording '{name}'. Try /mrec list.")
            return
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            frames = data.get("frames", [])
        except Exception as e:
            viewer.send_message(f"§c[Mocap PLAY] Read failed: {e}")
            return
        if not frames:
            viewer.send_message("§c[Mocap PLAY] Recording is empty.")
            return
        sched = getattr(self.server, "scheduler", None)
        if sched is None:
            viewer.send_message("§c[Mocap PLAY] Server scheduler unavailable.")
            return
        self._cancel_replay()
        self._play_frames = frames
        self._play_idx = 0
        self._play_elapsed = 0
        self._play_speed = max(0.1, min(5.0, speed))
        self._play_viewer = viewer
        self._play_viewer_xuid = getattr(viewer, "xuid", None)
        viewer.send_message(
            f"§a[Mocap PLAY] Replaying §b{name}§a ({len(frames)} frames @ {self._play_speed}x). "
            "Best in an empty/void world as spectator. §e/mrec stop§a to cancel."
        )
        self._play_task = sched.run_task(self, self._replay_tick, delay=0, period=1)

    def _replay_tick(self) -> None:
        if self._play_task is None:
            return
        frames = self._play_frames
        viewer = self._play_viewer
        if not frames or viewer is None:
            self._cancel_replay()
            return
        self._play_elapsed += 1
        # How many seconds of the *source* recording should be visible by now.
        limit = (self._play_elapsed / 20.0) * self._play_speed
        while self._play_idx < len(frames) and frames[self._play_idx][0] <= limit:
            _t, pid, b64 = frames[self._play_idx]
            self._play_idx += 1
            if int(pid) in self._PLAY_SKIP:
                continue
            try:
                viewer.send_packet(int(pid), base64.b64decode(b64))
            except Exception:
                pass
        if self._play_idx >= len(frames):
            try:
                viewer.send_message("§a[Mocap PLAY] Replay finished.")
            except Exception:
                pass
            self._cancel_replay()

    def _endstone_root(self) -> Path:
        return Path.cwd().parent

    def _project_root(self) -> Path:
        return self._endstone_root().parent

    def _current_level_name(self) -> str:
        sp = Path.cwd() / "server.properties"
        if not sp.exists():
            return "Bedrock level"
        m = re.search(r"^level-name=(.+)$", sp.read_text(encoding="utf-8"), re.MULTILINE)
        return m.group(1).strip() if m else "Bedrock level"

    def on_command(self, sender: CommandSender, command: Command, args: list[str]) -> bool:
        if command.name == "mrec":
            return self._handle_mrec(sender, args)
        if command.name != "worlds":
            return False
        player = sender if hasattr(sender, "send_form") else None
        if player is None:
            sender.send_message("Run /worlds in-game as a player.")
            return True

        manifest_path = self._endstone_root() / "worlds_manifest.json"
        if not manifest_path.exists():
            player.send_message("§c[Worlds] worlds_manifest.json not found. Run 'npm run scan' first.")
            return True

        worlds = json.loads(manifest_path.read_text(encoding="utf-8"))
        cur = self._current_level_name()

        form = ActionForm(
            title="Endstone World Selector",
            content=f"Current world: §a{cur}§r\nPick any world to stage & switch cleanly:",
        )

        for w in worlds:
            badge = "§a[CURRENT] " if w["id"] == cur else ""
            form.add_button(f"{badge}{w['name']}")

        def on_submit(p, idx: int) -> None:
            if idx < 0 or idx >= len(worlds):
                return
            chosen = worlds[idx]
            if chosen["id"] == cur:
                p.send_message("§e[Worlds] You are already in this world!")
                return
            self._stage_and_restart(p, chosen)

        form.on_submit = on_submit
        player.send_form(form)
        return True
