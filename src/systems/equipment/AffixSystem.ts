import type { EquipSlot, StatBonus } from '../../core/types';

export type AffixRarity = 'common' | 'uncommon' | 'rare' | 'epic';

export interface GearAffixRoll {
  rarity: AffixRarity;
  bonus: StatBonus;
}

export const AFFIX_RARITY_META: Record<AffixRarity, { label: string; color: string; lines: number; mult: number }> = {
  common: { label: 'Phổ Thông', color: '#c9d4cf', lines: 0, mult: 0 },
  uncommon: { label: 'Linh Phẩm', color: '#5cf295', lines: 1, mult: 1.0 },
  rare: { label: 'Huyền Phẩm', color: '#5cc8ff', lines: 2, mult: 1.5 },
  epic: { label: 'Thiên Phẩm', color: '#ffd84d', lines: 3, mult: 2.2 },
};

const AFFIX_POOL: ReadonlyArray<keyof StatBonus> = ['attack', 'defense', 'maxHp', 'maxMp', 'critChance', 'moveSpeed'];

export function getReforgeCost(itemTier = 1): number {
  return Math.round(90 * Math.pow(2.0, Math.max(0, itemTier - 1)));
}

export function rollGearAffix(itemTier = 1, rng: () => number = Math.random): GearAffixRoll {
  const r = rng();
  const rarity: AffixRarity = r < 0.08 ? 'epic' : r < 0.28 ? 'rare' : r < 0.65 ? 'uncommon' : 'common';
  const meta = AFFIX_RARITY_META[rarity];
  const bonus: StatBonus = {};
  if (meta.lines === 0) return { rarity, bonus };

  const tierScale = Math.pow(2.4, Math.max(0, itemTier - 1)) * meta.mult;
  const available = [...AFFIX_POOL];
  for (let i = 0; i < meta.lines && available.length > 0; i++) {
    const idx = Math.floor(rng() * available.length);
    const key = available.splice(idx, 1)[0];
    const rollJitter = 0.8 + rng() * 0.45;
    if (key === 'attack') {
      bonus.attack = Math.max(2, Math.round(8 * tierScale * rollJitter));
    } else if (key === 'defense') {
      bonus.defense = Math.max(2, Math.round(6 * tierScale * rollJitter));
    } else if (key === 'maxHp') {
      bonus.maxHp = Math.max(18, Math.round(55 * tierScale * rollJitter));
    } else if (key === 'maxMp') {
      bonus.maxMp = Math.max(10, Math.round(30 * tierScale * rollJitter));
    } else if (key === 'critChance') {
      bonus.critChance = Number((0.02 * meta.mult * rollJitter).toFixed(3));
    } else if (key === 'moveSpeed') {
      bonus.moveSpeed = Number((0.25 * meta.mult * rollJitter).toFixed(2));
    }
  }
  return { rarity, bonus };
}

export function computeAffixBonuses(gearAffixes: Partial<Record<EquipSlot, GearAffixRoll>>): Required<StatBonus> {
  const total: Required<StatBonus> = {
    maxHp: 0,
    maxMp: 0,
    attack: 0,
    defense: 0,
    critChance: 0,
    moveSpeed: 0,
  };
  Object.values(gearAffixes).forEach((roll) => {
    if (!roll?.bonus) return;
    total.maxHp += roll.bonus.maxHp ?? 0;
    total.maxMp += roll.bonus.maxMp ?? 0;
    total.attack += roll.bonus.attack ?? 0;
    total.defense += roll.bonus.defense ?? 0;
    total.critChance += roll.bonus.critChance ?? 0;
    total.moveSpeed += roll.bonus.moveSpeed ?? 0;
  });
  return total;
}

export function formatAffixSummary(roll?: GearAffixRoll): string {
  if (!roll || roll.rarity === 'common') return '';
  const parts: string[] = [];
  if (roll.bonus.attack) parts.push(`+${roll.bonus.attack} ATK`);
  if (roll.bonus.defense) parts.push(`+${roll.bonus.defense} DEF`);
  if (roll.bonus.maxHp) parts.push(`+${roll.bonus.maxHp} HP`);
  if (roll.bonus.maxMp) parts.push(`+${roll.bonus.maxMp} MP`);
  if (roll.bonus.critChance) parts.push(`+${Math.round(roll.bonus.critChance * 100)}% Crit`);
  if (roll.bonus.moveSpeed) parts.push(`+${roll.bonus.moveSpeed.toFixed(1)} Tốc`);
  return parts.join(' · ');
}