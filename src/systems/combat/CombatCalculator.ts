import type { SkillDef } from '../../core/types';

export interface DamageResult {
  amount: number;
  isCrit: boolean;
}

/**
 * Calculates damage with floor-aware defense scaling (default K=55 for floor 1)
 * capped at 75% mitigation so high-tier armor and Luyện Thể remain meaningful.
 */
export function calculateDamage(
  attackerAtk: number,
  defenderDef: number,
  critChance: number,
  critMultiplier: number,
  skillMultiplier = 1.0,
  flatBonus = 0,
  rng: () => number = Math.random,
  defenseScaleK = 55
): DamageResult {
  const raw = attackerAtk * skillMultiplier + flatBonus;
  const k = Math.max(20, defenseScaleK);
  const mitigation = Math.max(0.25, 1 - defenderDef / (defenderDef + k));
  const variance = 0.92 + rng() * 0.16;
  const isCrit = rng() < Math.max(0, Math.min(0.95, critChance));
  const critFactor = isCrit ? critMultiplier : 1.0;
  const amount = Math.max(1, Math.round(raw * mitigation * variance * critFactor));
  return { amount, isCrit };
}

export function calculateSkillDamage(
  attackerAtk: number,
  defenderDef: number,
  critChance: number,
  critMultiplier: number,
  skill: SkillDef,
  rng: () => number = Math.random,
  defenseScaleK = 55
): DamageResult {
  return calculateDamage(
    attackerAtk,
    defenderDef,
    critChance,
    critMultiplier,
    skill.damageMultiplier,
    skill.flatBonus,
    rng,
    defenseScaleK
  );
}

export function calculateExpToNext(level: number): number {
  return Math.round(100 * Math.pow(1.24, Math.max(0, level - 1)));
}
