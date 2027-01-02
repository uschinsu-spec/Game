import { describe, expect, it } from 'vitest';
import {
  computeAffixBonuses,
  formatAffixSummary,
  getReforgeCost,
  rollGearAffix,
} from '../../src/systems/equipment/AffixSystem';

describe('AffixSystem', () => {
  it('rolls epic gear with 3 affixes when rng is low', () => {
    const seq = [0.02, 0.0, 0.5, 0.0, 0.5, 0.0, 0.5];
    let i = 0;
    const roll = rollGearAffix(2, () => seq[i++ % seq.length]);
    expect(roll.rarity).toBe('epic');
    const summary = formatAffixSummary(roll);
    expect(summary.split(' · ').length).toBe(3);
  });

  it('rolls common gear with no extra affixes when rng is high', () => {
    const roll = rollGearAffix(1, () => 0.9);
    expect(roll.rarity).toBe('common');
    expect(formatAffixSummary(roll)).toBe('');
  });

  it('sums bonuses across multiple equipped slots and scales reforge cost', () => {
    const total = computeAffixBonuses({
      weapon: { rarity: 'rare', bonus: { attack: 20, critChance: 0.03 } },
      armor: { rarity: 'uncommon', bonus: { defense: 15, maxHp: 120 } },
    });
    expect(total.attack).toBe(20);
    expect(total.defense).toBe(15);
    expect(total.maxHp).toBe(120);
    expect(total.critChance).toBeCloseTo(0.03);
    expect(getReforgeCost(3)).toBeGreaterThan(getReforgeCost(1));
  });
});