import type { EquipSlot } from '../../core/types';

export type EnhanceState = Record<EquipSlot, number>;

export const MAX_ENHANCE_LEVEL = 12;

export function createInitialEnhanceState(): EnhanceState {
  return {
    helmet: 0,
    necklace: 0,
    armor: 0,
    boots: 0,
    weapon: 0,
    ring: 0,
    artifact: 0,
    spirit_beast: 0,
    mount: 0,
  };
}

export function getEnhanceSuccessRate(currentLevel: number): number {
  if (currentLevel < 4) return 1.0; // +0 -> +4 guaranteed
  if (currentLevel < 8) return Math.max(0.65, 0.9 - (currentLevel - 4) * 0.06);
  return Math.max(0.4, 0.6 - (currentLevel - 8) * 0.05);
}

export function getEnhanceCost(currentLevel: number, itemTier = 1): number {
  const base = 60 * Math.pow(2.1, Math.max(0, itemTier - 1));
  return Math.round(base * Math.pow(1.42, Math.max(0, currentLevel)));
}

/**
 * +8% bonus per enhancement level (+12 gives +96% bonus stats).
 */
export function getEnhanceBonusMultiplier(level: number): number {
  return 1 + Math.max(0, Math.min(MAX_ENHANCE_LEVEL, level)) * 0.08;
}

export interface EnhanceMilestoneBonus {
  milestoneLevel: 0 | 4 | 8 | 12;
  extraMultiplier: number;
  bonusCrit: number;
  bonusFlatAtk: number;
  bonusFlatDef: number;
  glowColor: string | null;
}

/**
 * Milestone bonuses unlocked at +4, +8, +12 per equipment slot.
 */
export function getEnhanceMilestoneBonus(level: number): EnhanceMilestoneBonus {
  if (level >= 12) {
    return {
      milestoneLevel: 12,
      extraMultiplier: 0.35,
      bonusCrit: 0.035,
      bonusFlatAtk: 18,
      bonusFlatDef: 12,
      glowColor: '#ff7b54',
    };
  }
  if (level >= 8) {
    return {
      milestoneLevel: 8,
      extraMultiplier: 0.2,
      bonusCrit: 0.02,
      bonusFlatAtk: 10,
      bonusFlatDef: 6,
      glowColor: '#ffd166',
    };
  }
  if (level >= 4) {
    return {
      milestoneLevel: 4,
      extraMultiplier: 0.1,
      bonusCrit: 0.01,
      bonusFlatAtk: 4,
      bonusFlatDef: 3,
      glowColor: '#5cf2cb',
    };
  }
  return {
    milestoneLevel: 0,
    extraMultiplier: 0,
    bonusCrit: 0,
    bonusFlatAtk: 0,
    bonusFlatDef: 0,
    glowColor: null,
  };
}

export function attemptEnhance(
  currentLevel: number,
  rng: () => number = Math.random
): { nextLevel: number; success: boolean } {
  if (currentLevel >= MAX_ENHANCE_LEVEL) {
    return { nextLevel: MAX_ENHANCE_LEVEL, success: false };
  }
  const rate = getEnhanceSuccessRate(currentLevel);
  if (rng() < rate) {
    return { nextLevel: currentLevel + 1, success: true };
  }
  // Failure drops 1 level only above +4, never destroys item
  const nextLevel = currentLevel > 4 ? currentLevel - 1 : currentLevel;
  return { nextLevel, success: false };
}