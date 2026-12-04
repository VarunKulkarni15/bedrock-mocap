import base64
import json
import os
import re
import subprocess
import time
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
        # Connection-lifecycle packets we must NOT replay into a live session
        self._PLAY_SKIP = {1, 2, 3, 4, 5, 6, 7, 8, 11}
        self.logger.info("MocapEndstonePlugin enabled (Auto-OP + /worlds switcher + packet recorder ready)!")

    @event_handler
    def on_player_join(self, event: PlayerJoinEvent) -> None:
        player = event.player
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

    # ---- Packet studio: raw S2C recorder (Hive-style, verified PacketSendEvent API) ----
    @event_handler
    def on_packet_send(self, event: PacketSendEvent) -> None:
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

    # ---- Chat IPC: lets the in-game mocap:world_selector item drive Endstone world switching ----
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
        if payload.get("action") == "switch_world":
            manifest = self._endstone_root() / "worlds_manifest.json"
            if not manifest.exists():
                event.player.send_message("§c[Worlds] worlds_manifest.json missing. Run 'npm run scan'.")
                return
            worlds = json.loads(manifest.read_text(encoding="utf-8"))
            idx = int(payload.get("index", -1))
            if 0 <= idx < len(worlds):
                self._stage_and_restart(event.player, worlds[idx])
            else:
                event.player.send_message("§c[Worlds] Invalid world index.")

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
