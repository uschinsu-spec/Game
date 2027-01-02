import itemsData from '../../../data/items/items.json';
import type { EquipmentState, EquipSlot, InventorySlot, ItemDef, StatBonus } from '../../core/types';
import { getEnhanceBonusMultiplier, getEnhanceMilestoneBonus } from '../equipment/EnhanceSystem';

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

export function unequipItem(
  inventory: InventorySlot[],
  equipment: EquipmentState,
  slot: EquipSlot
): { inventory: InventorySlot[]; equipment: EquipmentState; removedId: string | null } {
  const equippedId = equipment[slot];
  if (!equippedId) {
    return { inventory, equipment, removedId: null };
  }
  const nextInv = addItemToInventory(inventory, equippedId, 1);
  const nextEquip: EquipmentState = { ...equipment, [slot]: null };
  return { inventory: nextInv, equipment: nextEquip, removedId: equippedId };
}

export function computeEquipmentBonuses(
  equipment: EquipmentState,
  enhance?: Partial<Record<EquipSlot, number>>
): Required<StatBonus> {
  const total: Required<StatBonus> = {
    maxHp: 0,
    maxMp: 0,
    attack: 0,
    defense: 0,
    critChance: 0,
    moveSpeed: 0,
  };

  (Object.entries(equipment) as Array<[EquipSlot, string | null]>).forEach(([slot, itemId]) => {
    if (!itemId) return;
    const def = getItemDef(itemId);
    if (!def?.stats) return;
    const enhLv = enhance?.[slot] ?? 0;
    const milestone = getEnhanceMilestoneBonus(enhLv);
    const mult = getEnhanceBonusMultiplier(enhLv) + milestone.extraMultiplier;

    total.maxHp += Math.round((def.stats.maxHp ?? 0) * mult);
    total.maxMp += Math.round((def.stats.maxMp ?? 0) * mult);
    total.attack += Math.round((def.stats.attack ?? 0) * mult) + milestone.bonusFlatAtk;
    total.defense += Math.round((def.stats.defense ?? 0) * mult) + milestone.bonusFlatDef;
    total.critChance += (def.stats.critChance ?? 0) + milestone.bonusCrit;
    total.moveSpeed += def.stats.moveSpeed ?? 0;
  });

  return total;
}

export interface EquipmentSetBonus {
  activeTier: number;
  count: number;
  maxHpPct: number;
  attackPct: number;
  defensePct: number;
  label: string;
}

export function computeSetBonuses(equipment: EquipmentState): EquipmentSetBonus {
  const tierCounts = new Map<number, number>();
  (Object.values(equipment) as Array<string | null>).forEach((itemId) => {
    if (!itemId) return;
    const tier = getItemDef(itemId)?.tier;
    if (!tier) return;
    tierCounts.set(tier, (tierCounts.get(tier) ?? 0) + 1);
  });

  let bestTier = 0;
  let bestCount = 0;
  tierCounts.forEach((cnt, tier) => {
    if (cnt >= 3 && (tier > bestTier || (tier === bestTier && cnt > bestCount))) {
      bestTier = tier;
      bestCount = cnt;
    }
  });

  if (bestTier === 0) {
    return { activeTier: 0, count: 0, maxHpPct: 0, attackPct: 0, defensePct: 0, label: 'Chưa kích hoạt bộ' };
  }

  const tierScale = 1 + (bestTier - 1) * 0.12;
  if (bestCount >= 7) {
    const hp = Number((0.2 * tierScale).toFixed(2));
    const atk = Number((0.15 * tierScale).toFixed(2));
    const def = Number((0.12 * tierScale).toFixed(2));
    return {
      activeTier: bestTier,
      count: bestCount,
      maxHpPct: hp,
      attackPct: atk,
      defensePct: def,
      label: `Bộ Cấp ${bestTier} (${bestCount}/9): +${Math.round(hp * 100)}% HP, +${Math.round(atk * 100)}% Công, +${Math.round(def * 100)}% Thủ`,
    };
  }
  if (bestCount >= 5) {
    const hp = Number((0.12 * tierScale).toFixed(2));
    const atk = Number((0.08 * tierScale).toFixed(2));
    const def = Number((0.06 * tierScale).toFixed(2));
    return {
      activeTier: bestTier,
      count: bestCount,
      maxHpPct: hp,
      attackPct: atk,
      defensePct: def,
      label: `Bộ Cấp ${bestTier} (${bestCount}/9): +${Math.round(hp * 100)}% HP, +${Math.round(atk * 100)}% Công, +${Math.round(def * 100)}% Thủ`,
    };
  }
  const hp = Number((0.06 * tierScale).toFixed(2));
  const atk = Number((0.04 * tierScale).toFixed(2));
  return {
    activeTier: bestTier,
    count: bestCount,
    maxHpPct: hp,
    attackPct: atk,
    defensePct: 0,
    label: `Bộ Cấp ${bestTier} (${bestCount}/9): +${Math.round(hp * 100)}% HP, +${Math.round(atk * 100)}% Công`,
  };
}
