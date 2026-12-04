import {
  EntityComponentTypes,
  EntityInventoryComponent,
  ItemStack,
  Player,
  world
} from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import { GENERATED_WORLDS } from "./generated_worlds.js";

const PROXY_WORLD_PROP = "mocap:proxy_world_idx";
const hiddenHotbars = new Map<string, Array<{ slot: number; typeId: string; amount: number }>>();
const directorHiddenPlayers = new Set<string>();

export function isDirectorHidden(player: Player): boolean {
  return directorHiddenPlayers.has(player.id);
}

export function toggleDirectorHide(player: Player): boolean {
  const inv = player.getComponent(EntityComponentTypes.Inventory) as
    | EntityInventoryComponent
    | undefined;
  const container = inv?.container;

  if (!directorHiddenPlayers.has(player.id)) {
    directorHiddenPlayers.add(player.id);
    try {
      player.addEffect("invisibility", 20000000, { amplifier: 1, showParticles: false });
    } catch { }
    if (container) {
      const saved: Array<{ slot: number; typeId: string; amount: number }> = [];
      for (let i = 0; i < 9; i++) {
        const it = container.getItem(i);
        if (it && it.typeId.startsWith("mocap:")) {
          saved.push({ slot: i, typeId: it.typeId, amount: it.amount });
          container.setItem(i, undefined);
        }
      }
      hiddenHotbars.set(player.id, saved);
    }
    player.sendMessage("§e[Director] Director Hide ON (invisible + hotbar tools hidden). Run §b/mocap:hide§e to restore!");
    return true;
  }

  directorHiddenPlayers.delete(player.id);
  try {
    player.removeEffect("invisibility");
  } catch { }
  if (container) {
    const saved = hiddenHotbars.get(player.id) ?? [];
    for (const s of saved) {
      try {
        container.setItem(s.slot, new ItemStack(s.typeId, s.amount));
      } catch { }
    }
    hiddenHotbars.delete(player.id);
  }
  player.sendMessage("§a[Director] Director Hide OFF (tools & visibility restored).");
  return false;
}

export function getActiveProxyWorldIndex(): number {
  const v = world.getDynamicProperty(PROXY_WORLD_PROP);
  return typeof v === "number" ? v : 0;
}

export async function openWorldSelectorMenu(player: Player): Promise<void> {
  if (GENERATED_WORLDS.length === 0) {
    player.sendMessage("§e[Proxy] No worlds indexed yet. Run §bnpm run scan§e on the host PC first.");
    return;
  }

  const activeIdx = getActiveProxyWorldIndex();
  const form = new ActionFormData()
    .title("mcp:World Selector (Proxy)")
    .body(`§fSelect any local world to switch via the §b127.0.0.1:19132§f Proxy.\n§7Current: §a#${activeIdx} ${GENERATED_WORLDS[activeIdx]?.name ?? "Unknown"}`);

  for (const w of GENERATED_WORLDS) {
    const badge =
      w.index === activeIdx
        ? "§a[CURRENT]"
        : Math.abs(w.index - activeIdx) <= 1
          ? "§b[READY]"
          : "§7[ON DISK]";
    form.button(`${badge} §f${w.name}`, w.iconPath);
  }

  const res = await form.show(player);
  if (res.canceled || res.selection === undefined) return;
  const chosen = GENERATED_WORLDS[res.selection];
  if (!chosen) return;

  if (chosen.index === activeIdx) {
    player.sendMessage("§e[Proxy] You are already in this world!");
    return;
  }

  world.setDynamicProperty(PROXY_WORLD_PROP, chosen.index);
  const ipcPayload = `[MOCAP_IPC]:${JSON.stringify({ action: "switch_world", index: chosen.index })}`;
  player.sendMessage(`§b[Proxy] Switching to '${chosen.name}'...`);
  player.sendMessage(ipcPayload);
}
