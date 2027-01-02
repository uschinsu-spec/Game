import { describe, it, expect } from 'vitest';
import {
  attemptEnhance,
  getEnhanceBonusMultiplier,
  getEnhanceCost,
  getEnhanceMilestoneBonus,
  getEnhanceSuccessRate,
  MAX_ENHANCE_LEVEL,
} from '../../src/systems/equipment/EnhanceSystem';
import { computeEquipmentBonuses, computeSetBonuses } from '../../src/systems/inventory/InventorySystem';

describe('EnhanceSystem (Cường Hóa +1..+12)', () => {
  it('guarantees +0 to +4 and never destroys items on failure', () => {
    expect(getEnhanceSuccessRate(0)).toBe(1.0);
    expect(getEnhanceSuccessRate(3)).toBe(1.0);
    expect(attemptEnhance(2, () => 0.99)).toEqual({ nextLevel: 3, success: true });

    // Failure at +7 downgrades by 1 only
    expect(attemptEnhance(7, () => 0.99)).toEqual({ nextLevel: 6, success: false });
    // Failure at +4 stays at +4
    expect(attemptEnhance(4, () => 0.99)).toEqual({ nextLevel: 4, success: false });
  });

  it('scales bonus stats cleanly up to +12 (+96%) and increases cost by level/tier', () => {
    expect(getEnhanceBonusMultiplier(0)).toBe(1.0);
    expect(getEnhanceBonusMultiplier(MAX_ENHANCE_LEVEL)).toBeCloseTo(1.96, 2);
    expect(getEnhanceCost(5, 3)).toBeGreaterThan(getEnhanceCost(2, 1));
  });

  it('unlocks +4/+8/+12 milestones per slot and set bonuses for matching tier gear', () => {
    expect(getEnhanceMilestoneBonus(3).milestoneLevel).toBe(0);
    expect(getEnhanceMilestoneBonus(4).milestoneLevel).toBe(4);
    expect(getEnhanceMilestoneBonus(8).milestoneLevel).toBe(8);
    expect(getEnhanceMilestoneBonus(12).milestoneLevel).toBe(12);

    const eq = {
      helmet: 'helmet_t3',
      necklace: 'necklace_t3',
      armor: 'armor_t3',
      boots: 'boots_t3',
      weapon: 'weapon_t3',
      ring: null,
      artifact: null,
      spirit_beast: null,
      mount: null,
    };
    const set5 = computeSetBonuses(eq);
    expect(set5.activeTier).toBe(3);
    expect(set5.count).toBe(5);
    expect(set5.maxHpPct).toBeGreaterThan(0.1);

    const baseStats = computeEquipmentBonuses(eq, { weapon: 0 });
    const enhStats = computeEquipmentBonuses(eq, { weapon: 8 });
    expect(enhStats.attack).toBeGreaterThan(baseStats.attack);
  });
});