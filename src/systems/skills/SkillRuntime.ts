import type { ElementType, SkillDef } from '../../core/types';

export interface TargetableEntity {
  x: number;
  z: number;
  isAlive(): boolean;
}

export interface AutoSkillState {
  hp: number;
  maxHp: number;
  mp: number;
  cooldowns: Record<string, number>;
  buffActive?: boolean;
  targetDist?: number;
  nearbyEnemies?: number;
  isFightingBossOrElite?: boolean;
}

export const SKILL_SLOT_COUNT = 10;

export const DEFAULT_LOADOUT_IDS = [
  'ngu_kiem_thuat',
  'moc_diep_tien',
  'hoi_xuan_phap',
  'thanh_lien_tran',
  'han_bang_tiem',
  'hoa_cau_thuat',
  'dia_liet_am',
  'loi_dong_thien',
  'ho_the_linh_quang',
  'thien_hoa_lien_chau',
];

export const MAX_SKILL_LEVEL = 10;

export interface SkillMasteryStage {
  tier: 1 | 2 | 3 | 4;
  name: 'Sơ Nhập' | 'Tiểu Thành' | 'Đại Thành' | 'Viên Mãn';
  color: string;
}

export function getSkillMasteryStage(skillLevel = 1): SkillMasteryStage {
  const lv = Math.max(1, Math.min(MAX_SKILL_LEVEL, Math.floor(skillLevel)));
  if (lv >= 10) return { tier: 4, name: 'Viên Mãn', color: '#ffd86b' };
  if (lv >= 7) return { tier: 3, name: 'Đại Thành', color: '#c98bff' };
  if (lv >= 4) return { tier: 2, name: 'Tiểu Thành', color: '#5cf2cb' };
  return { tier: 1, name: 'Sơ Nhập', color: '#9ec5b8' };
}

export function getSkillHitCount(skill: SkillDef, skillLevel = 1): number {
  if (skill.targetType === 'self_heal' || skill.targetType === 'buff') return 1;
  const lv = Math.max(1, Math.min(MAX_SKILL_LEVEL, Math.floor(skillLevel)));
  const realmBase = 2 + Math.floor((Math.max(1, skill.unlockRealm ?? 1) - 1) / 2);
  const powerBonus = (skill.damageMultiplier ?? 1) >= 2.0 ? 1 : 0;
  const levelBonus = Math.floor((lv - 1) / 2);
  return Math.min(10, realmBase + powerBonus + levelBonus);
}

export function getSkillUpgradeCost(skill: SkillDef, currentLevel = 1): number {
  const base = 110 * Math.pow(1.45, Math.max(0, (skill.unlockRealm ?? 1) - 1));
  return Math.round(base * Math.pow(1.55, Math.max(0, currentLevel - 1)));
}

export function getSkillLevelDamageFactor(skillLevel = 1): number {
  return 1 + Math.max(0, Math.min(MAX_SKILL_LEVEL, skillLevel) - 1) * 0.12;
}

export function getSkillElement(skill: SkillDef, playerElement: ElementType): ElementType {
  return skill.element ?? playerElement;
}

export function getProjectileCount(skill: SkillDef): number {
  return Math.max(1, Math.min(5, Math.floor(skill.projectileCount ?? 1)));
}

/**
 * Returns fan spread offsets in radians centered around 0.
 */
export function getSpreadAngles(skill: SkillDef): number[] {
  const count = getProjectileCount(skill);
  const spreadDeg = Math.max(0, skill.spreadDeg ?? 0);
  if (count <= 1 || spreadDeg <= 0) {
    return new Array<number>(count).fill(0);
  }
  const totalRad = (spreadDeg * Math.PI) / 180;
  const step = totalRad / (count - 1);
  const start = -totalRad / 2;
  const angles: number[] = [];
  for (let i = 0; i < count; i++) {
    angles.push(start + step * i);
  }
  return angles;
}

export function selectTargetsInRadius<T extends TargetableEntity>(
  monsters: readonly T[],
  x: number,
  z: number,
  radius: number
): T[] {
  const rSq = radius * radius;
  const hits: T[] = [];
  for (let i = 0; i < monsters.length; i++) {
    const m = monsters[i];
    if (!m.isAlive()) continue;
    const dx = m.x - x;
    const dz = m.z - z;
    if (dx * dx + dz * dz <= rSq) {
      hits.push(m);
    }
  }
  return hits;
}

export function pickChainTargets<T extends TargetableEntity>(
  firstTarget: T,
  monsters: readonly T[],
  chainCount: number,
  chainRange: number
): T[] {
  if (chainCount <= 0 || chainRange <= 0) return [];
  const picked: T[] = [];
  const visited = new Set<T>([firstTarget]);
  let anchor: T = firstTarget;
  const maxRangeSq = chainRange * chainRange;

  for (let c = 0; c < chainCount; c++) {
    let best: T | null = null;
    let bestDistSq = maxRangeSq;
    for (let i = 0; i < monsters.length; i++) {
      const m = monsters[i];
      if (visited.has(m) || !m.isAlive()) continue;
      const dx = m.x - anchor.x;
      const dz = m.z - anchor.z;
      const dSq = dx * dx + dz * dz;
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        best = m;
      }
    }
    if (!best) break;
    visited.add(best);
    picked.push(best);
    anchor = best;
  }
  return picked;
}

export function canUseSkill(
  skill: SkillDef,
  mp: number,
  cooldowns: Record<string, number>
): boolean {
  if ((cooldowns[skill.id] ?? 0) > 0) return false;
  return mp >= skill.manaCost;
}

export function isSkillUnlocked(skill: SkillDef, realmTier: number): boolean {
  return (skill.unlockRealm ?? 1) <= realmTier;
}

/**
 * Resolves 10 loadout slots (unlocked skill IDs or '' for empty slots).
 */
export function resolveEquippedSkills(
  allSkills: readonly SkillDef[],
  realmTier: number,
  saved?: readonly string[]
): string[] {
  const unlocked = allSkills.filter((s) => isSkillUnlocked(s, realmTier));
  const source = saved && saved.length > 0 ? saved : DEFAULT_LOADOUT_IDS;
  const result: string[] = [];

  for (let i = 0; i < SKILL_SLOT_COUNT; i++) {
    const candidateId = source[i];
    const candidate = candidateId ? allSkills.find((s) => s.id === candidateId) : undefined;
    if (candidate && isSkillUnlocked(candidate, realmTier) && !result.includes(candidate.id)) {
      result.push(candidate.id);
      continue;
    }
    const replacement = unlocked.find((s) => !result.includes(s.id));
    result.push(replacement ? replacement.id : '');
  }
  return result;
}

/**
 * Data-driven auto-combat skill selection:
 * 1. Self-heal when HP < 45%
 * 2. Defensive/support buff when inactive and HP < 80% or fighting elite/boss
 * 3. Highest expected damage skill within targetDist (AoE boosted when nearbyEnemies >= 2)
 * 4. Cheapest single-target skill fallback
 */
export function chooseAutoSkill(
  skills: readonly SkillDef[],
  state: AutoSkillState
): SkillDef | null {
  if (state.maxHp > 0 && state.hp < state.maxHp * 0.45) {
    const heal = skills.find(
      (s) => s.targetType === 'self_heal' && canUseSkill(s, state.mp, state.cooldowns)
    );
    if (heal) return heal;
  }

  const shouldBuff =
    !state.buffActive &&
    ((state.maxHp > 0 && state.hp < state.maxHp * 0.8) || Boolean(state.isFightingBossOrElite));
  if (shouldBuff) {
    const buff = skills.find(
      (s) => s.targetType === 'buff' && canUseSkill(s, state.mp, state.cooldowns)
    );
    if (buff) return buff;
  }

  const dist = state.targetDist ?? 0;
  const nearby = Math.max(1, state.nearbyEnemies ?? 1);

  let bestDamageSkill: SkillDef | null = null;
  let bestScore = -1;
  let cheapestSingle: SkillDef | null = null;

  for (let i = 0; i < skills.length; i++) {
    const s = skills[i];
    if (s.targetType === 'self_heal' || s.targetType === 'buff') continue;
    if (!canUseSkill(s, state.mp, state.cooldowns)) continue;
    if (state.targetDist !== undefined && s.range > 0 && dist > s.range) continue;

    const count = getProjectileCount(s);
    const hasAoe = (s.aoeRadius ?? 0) > 0 || (s.explodeRadius ?? 0) > 0 || (s.chainCount ?? 0) > 0;
    const aoeFactor = hasAoe && nearby >= 2 ? Math.min(2.2, 1 + (nearby - 1) * 0.35) : 1.0;
    const expectedScore = (s.damageMultiplier * count * 100 + s.flatBonus * count) * aoeFactor;
    if (expectedScore > bestScore) {
      bestScore = expectedScore;
      bestDamageSkill = s;
    }

    if (s.targetType === 'single_enemy') {
      if (!cheapestSingle || s.manaCost < cheapestSingle.manaCost) {
        cheapestSingle = s;
      }
    }
  }

  return bestDamageSkill ?? cheapestSingle;
}

/**
 * Sequential auto-combat skill selector:
 * Cycles through equipped skills in slot order (0 -> 1 -> 2 -> 3 -> 0)
 * while still prioritizing emergency self-heal and defensive buff.
 */
export function chooseSequentialAutoSkill(
  skills: readonly SkillDef[],
  state: AutoSkillState & { rotationIndex?: number }
): { skill: SkillDef | null; nextIndex: number } {
  const len = skills.length;
  const start = len > 0 ? ((state.rotationIndex ?? 0) % len + len) % len : 0;

  if (state.maxHp > 0 && state.hp < state.maxHp * 0.45) {
    const heal = skills.find(
      (s) => s.targetType === 'self_heal' && canUseSkill(s, state.mp, state.cooldowns)
    );
    if (heal) return { skill: heal, nextIndex: start };
  }

  const shouldBuff =
    !state.buffActive &&
    ((state.maxHp > 0 && state.hp < state.maxHp * 0.8) || Boolean(state.isFightingBossOrElite));
  if (shouldBuff) {
    const buff = skills.find(
      (s) => s.targetType === 'buff' && canUseSkill(s, state.mp, state.cooldowns)
    );
    if (buff) return { skill: buff, nextIndex: start };
  }

  const dist = state.targetDist ?? 0;
  for (let offset = 0; offset < len; offset++) {
    const idx = (start + offset) % len;
    const s = skills[idx];
    if (s.targetType === 'self_heal' || s.targetType === 'buff') continue;
    if (!canUseSkill(s, state.mp, state.cooldowns)) continue;
    if (state.targetDist !== undefined && s.range > 0 && dist > s.range) continue;
    return { skill: s, nextIndex: (idx + 1) % len };
  }

  return { skill: null, nextIndex: start };
}
