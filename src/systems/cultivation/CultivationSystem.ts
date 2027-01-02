import manualsData from '../../../data/cultivation/manuals.json';

export type CultivationCategory = 'cong_phap' | 'tam_phap' | 'than_phap' | 'luyen_the';

export interface ManualBonusPerLevel {
  attackPct?: number;
  defensePct?: number;
  maxHpPct?: number;
  maxMpPct?: number;
  critChance?: number;
  moveSpeed?: number;
  mpRegen?: number;
  attackSpeedPct?: number;
}

export interface CultivationManualDef {
  id: string;
  category: CultivationCategory;
  categoryLabel: string;
  name: string;
  icon: string;
  iconAsset?: string;
  description: string;
  unlockLevel?: number;
  baseCost: number;
  costGrowth: number;
  maxLevel: number;
  bonusPerLevel: ManualBonusPerLevel;
}

export type CultivationState = Record<string, number>;

export interface CultivationTotalBonus {
  attackPct: number;
  defensePct: number;
  maxHpPct: number;
  maxMpPct: number;
  critChance: number;
  moveSpeed: number;
  mpRegen: number;
  attackSpeedPct: number;
}

export const CULTIVATION_MANUALS: CultivationManualDef[] = manualsData as CultivationManualDef[];

export function createInitialCultivation(): CultivationState {
  const state: CultivationState = {};
  CULTIVATION_MANUALS.forEach((m) => {
    state[m.id] = 1;
  });
  return state;
}

export function isManualUnlocked(manual: CultivationManualDef, playerLevel: number): boolean {
  return playerLevel >= (manual.unlockLevel ?? 1);
}

export function getMaxAllowedManualLevel(manual: CultivationManualDef, playerLevel: number): number {
  const req = manual.unlockLevel ?? 1;
  if (playerLevel < req) return 1;
  return Math.min(manual.maxLevel, Math.max(1, playerLevel - req + 3));
}

export function getManualUpgradeCost(manual: CultivationManualDef, currentLevel: number): number {
  return Math.round(manual.baseCost * Math.pow(manual.costGrowth, Math.max(0, currentLevel - 1)));
}

export function computeCultivationBonuses(state: CultivationState): CultivationTotalBonus {
  const total: CultivationTotalBonus = {
    attackPct: 0,
    defensePct: 0,
    maxHpPct: 0,
    maxMpPct: 0,
    critChance: 0,
    moveSpeed: 0,
    mpRegen: 0,
    attackSpeedPct: 0,
  };

  CULTIVATION_MANUALS.forEach((m) => {
    const lvl = Math.max(0, (state[m.id] ?? 1) - 1);
    if (lvl <= 0) return;
    total.attackPct += (m.bonusPerLevel.attackPct ?? 0) * lvl;
    total.defensePct += (m.bonusPerLevel.defensePct ?? 0) * lvl;
    total.maxHpPct += (m.bonusPerLevel.maxHpPct ?? 0) * lvl;
    total.maxMpPct += (m.bonusPerLevel.maxMpPct ?? 0) * lvl;
    total.critChance += (m.bonusPerLevel.critChance ?? 0) * lvl;
    total.moveSpeed += (m.bonusPerLevel.moveSpeed ?? 0) * lvl;
    total.mpRegen += (m.bonusPerLevel.mpRegen ?? 0) * lvl;
    total.attackSpeedPct += (m.bonusPerLevel.attackSpeedPct ?? 0) * lvl;
  });

  return total;
}
