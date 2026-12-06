import sys
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / "mocap_plugin" / "src"))
from mocap_endstone import (  # noqa: E402
    _player_list_packet,
    _player_list_remove_packet,
    _skin_packet,
)


class Reader:
    def __init__(self, data: bytes):
        self.data = data
        self.i = 0

    def u8(self) -> int:
        v = self.data[self.i]
        self.i += 1
        return v

    def b(self) -> bool:
        return self.u8() != 0

    def u32(self) -> int:
        import struct

        v = struct.unpack_from("<I", self.data, self.i)[0]
        self.i += 4
        return v

    def i32(self) -> int:
        import struct

        v = struct.unpack_from("<i", self.data, self.i)[0]
        self.i += 4
        return v

    def varuint(self) -> int:
        shift = 0
        out = 0
        while True:
            c = self.u8()
            out |= (c & 0x7F) << shift
            if not c & 0x80:
                return out
            shift += 7

    def varint(self) -> int:
        v = self.varuint()
        return (v >> 1) ^ -(v & 1)

    def string(self) -> str:
        n = self.varuint()
        s = self.data[self.i:self.i + n]
        self.i += n
        return s.decode("utf-8")

    def rest(self) -> bytes:
        return self.data[self.i:]


def read_image(r: Reader):
    w, h = r.u32(), r.u32()
    n = r.varuint()
    data = r.data[r.i:r.i + n]
    r.i += n
    return w, h, len(data)


def read_skin(r: Reader):
    assert r.string().startswith("mocap_skin_"), "ID"
    patch = r.string()
    image = read_image(r)
    anim = r.varuint()
    cape = read_image(r)
    geom = r.string()
    geom_ver = r.string()
    anim_data = r.string()
    cape_id = r.string()
    full_id = r.string()
    arm = r.u8()
    colour = r.i32()
    persona = r.varuint()
    tints = r.varuint()
    premium = r.b()
    is_persona = r.b()
    persona_cape = r.b()
    primary = r.b()
    override = r.b()
    trusted = r.string()
    profile = r.string()
    return {
        "patch": patch,
        "image": image,
        "animations": anim,
        "cape": cape,
        "geometry": geom,
        "geometry_version": geom_ver,
        "animation_data": anim_data,
        "cape_id": cape_id,
        "full_id": full_id,
        "arm": arm,
        "colour": colour,
        "persona": persona,
        "tints": tints,
        "flags": (premium, is_persona, persona_cape, primary, override),
        "trusted": trusted,
        "profile": profile,
    }


class FakePlayer:
    unique_id = uuid.UUID("11111111-2222-3333-4444-555555555555")
    id = 12345
    name = "Clone"
    xuid = ""


for skin, slim, cape in [(0, False, 0), (3, True, 1), (23, False, 31)]:
    pkt = _skin_packet(str(FakePlayer.unique_id), skin, slim, cape)
    r = Reader(pkt)
    assert r.data[:16] == FakePlayer.unique_id.bytes
    r.i = 16
    info = read_skin(r)
    assert r.string() == info["full_id"]
    assert r.string() == ""
    assert r.i == len(pkt), (r.i, len(pkt))
    assert info["animations"] == 0
    assert info["geometry"] == ""
    assert info["geometry_version"] == "1.26.60"
    assert info["animation_data"] == ""
    assert info["full_id"].startswith("mocap_skin_")
    assert info["arm"] == (0 if slim else 1)
    assert info["cape_id"] == (f"mocap_cape_{cape}" if cape else "")
    assert info["flags"] == (False, False, cape > 0, False, True)
    assert info["trusted"] == "True"
    assert info["image"][0] in (64, 128) and info["image"][1] in (64, 128)
    if cape:
        assert info["cape"][0] > 0
    print(f"skin={skin} slim={slim} cape={cape}: OK ({len(pkt)} bytes, {info['image']}, cape={info['cape']})")

pkt = _player_list_packet(FakePlayer(), 3, True, 1)
r = Reader(pkt)
assert r.varuint() == 1
assert r.u8() == 0  # Add
assert r.data[r.i:r.i + 16] == FakePlayer.unique_id.bytes
r.i += 16
assert r.varint() == 12345
assert r.string() == "Clone"
assert r.string() == ""  # xuid
assert r.string() == ""  # playfab
assert r.string() == ""  # platform online id
assert r.i32() == 8  # Win32
info = read_skin(r)
assert r.b() is False and r.b() is False and r.b() is False
assert r.i32() == 0
assert r.i == len(pkt), (r.i, len(pkt))
print(f"player_list add: OK ({len(pkt)} bytes)")

pkt = _player_list_remove_packet(str(FakePlayer.unique_id))
r = Reader(pkt)
assert r.varuint() == 1 and r.u8() == 1
assert r.data[r.i:r.i + 16] == FakePlayer.unique_id.bytes
assert r.i + 16 == len(pkt)
print(f"player_list remove: OK ({len(pkt)} bytes)")
