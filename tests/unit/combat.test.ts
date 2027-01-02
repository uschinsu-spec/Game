import { describe, it, expect } from 'vitest';
import {
  calculateDamage,
  calculateExpToNext,
  calculateSkillDamage,
} from '../../src/systems/combat/CombatCalculator';
import skillsData from '../../data/skills/skills.json';
import type { SkillDef } from '../../src/core/types';

const skills = skillsData as SkillDef[];

describe('CombatCalculator', () => {
  it('computes positive non-crit damage with defense mitigation', () => {
    const res = calculateDamage(30, 10, 0, 1.5, 1, 0, () => 0.5);
    expect(res.isCrit).toBe(false);
    expect(res.amount).toBeGreaterThan(15);
    expect(res.amount).toBeLessThan(35);
  });

  it('applies crit multiplier when rng is below critChance', () => {
    const normal = calculateDamage(40, 5, 0, 1.8, 1, 0, () => 0.5);
    const crit = calculateDamage(40, 5, 1, 1.8, 1, 0, () => 0.5);
    expect(crit.isCrit).toBe(true);
    expect(crit.amount).toBeGreaterThan(normal.amount);
  });

  it('applies skill multiplier and flat bonus', () => {
    const basic = calculateDamage(30, 10, 0, 1.5, 1, 0, () => 0.5);
    const skill = calculateSkillDamage(30, 10, 0, 1.5, skills[0], () => 0.5);
    expect(skill.amount).toBeGreaterThan(basic.amount);
  });

  it('scales EXP curve upward with level', () => {
    expect(calculateExpToNext(1)).toBe(100);
    expect(calculateExpToNext(3)).toBeGreaterThan(calculateExpToNext(2));
  });
});
