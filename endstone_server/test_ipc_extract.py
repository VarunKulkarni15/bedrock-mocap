import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / "mocap_plugin" / "src"))
from mocap_endstone import _extract_ipc  # noqa: E402

payload = (
    b"\x00\x00\x00\x0a"
    + b"[MOCAP_IPC]:"
    + json.dumps(
        {"action": "skin_clone", "name": "Clone", "skin": 3, "slim": True, "cape": 1}
    ).encode()
    + b"\x00\x00"
)
data = _extract_ipc(payload)
assert data is not None, data
assert data["action"] == "skin_clone"
assert data["name"] == "Clone"
assert data["skin"] == 3
assert data["slim"] is True
assert data["cape"] == 1
print("IPC extract OK:", data)
