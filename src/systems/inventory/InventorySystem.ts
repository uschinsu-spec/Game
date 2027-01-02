import itemsData from '../../../data/items/items.json';
import type { EquipmentState, EquipSlot, InventorySlot, ItemDef, StatBonus } from '../../core/types';

export const ITEM_CATALOG: Record<string, ItemDef> = Object.fromEntries(
  (itemsData as ItemDef[]).map((item) => [item.id, item])
);

export function getItemDef(itemId: string): ItemDef | undefined {
  return ITEM_CATALOG[itemId];
}

export function addItemToInventory(
  inventory: InventorySlot[],
  itemId: string,
  quantity = 1
): InventorySlot[] {
  const def = getItemDef(itemId);
  if (!def || quantity <= 0) return inventory;

  const next = inventory.map((s) => ({ ...s }));
  if (def.stackable) {
    const existing = next.find((s) => s.itemId === itemId);
    if (existing) {
      existing.quantity += quantity;
      return next;
    }
  }
  next.push({ itemId, quantity });
  return next;
}

export function removeItemFromInventory(
  inventory: InventorySlot[],
  itemId: string,
  quantity = 1
): InventorySlot[] {
  const next = inventory.map((s) => ({ ...s }));
  const idx = next.findIndex((s) => s.itemId === itemId);
  if (idx === -1) return next;
  next[idx].quantity -= quantity;
  if (next[idx].quantity <= 0) {
    next.splice(idx, 1);
  }
  return next;
}

export function equipItem(
  inventory: InventorySlot[],
  equipment: EquipmentState,
  itemId: string
): { inventory: InventorySlot[]; equipment: EquipmentState; slot: EquipSlot | null } {
  const def = getItemDef(itemId);
  if (!def || !def.slot) {
    return { inventory, equipment, slot: null };
  }
  const hasItem = inventory.some((s) => s.itemId === itemId && s.quantity > 0);
  if (!hasItem) {
    return { inventory, equipment, slot: null };
  }

  let nextInv = removeItemFromInventory(inventory, itemId, 1);
  const prevEquipped = equipment[def.slot];
  if (prevEquipped) {
    nextInv = addItemToInventory(nextInv, prevEquipped, 1);
  }

  const nextEquip: EquipmentState = { ...equipment, [def.slot]: itemId };
  return { inventory: nextInv, equipment: nextEquip, slot: def.slot };
}

export function computeEquipmentBonuses(equipment: EquipmentState): Required<StatBonus> {
  const total: Required<StatBonus> = {
    maxHp: 0,
    maxMp: 0,
    attack: 0,
    defense: 0,
    critChance: 0,
    moveSpeed: 0,
  };

  (Object.values(equipment) as Array<string | null>).forEach((itemId) => {
    if (!itemId) return;
    const def = getItemDef(itemId);
    if (!def?.stats) return;
    total.maxHp += def.stats.maxHp ?? 0;
    total.maxMp += def.stats.maxMp ?? 0;
    total.attack += def.stats.attack ?? 0;
    total.defense += def.stats.defense ?? 0;
    total.critChance += def.stats.critChance ?? 0;
    total.moveSpeed += def.stats.moveSpeed ?? 0;
  });

  return total;
}
