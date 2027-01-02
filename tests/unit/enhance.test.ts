import { describe, it, expect } from 'vitest';
import {
  attemptEnhance,
  getEnhanceBonusMultiplier,
  getEnhanceCost,
  getEnhanceSuccessRate,
  MAX_ENHANCE_LEVEL,
} from '../../src/systems/equipment/EnhanceSystem';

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
});