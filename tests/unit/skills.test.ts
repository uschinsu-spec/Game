import { describe, it, expect } from 'vitest';
import skillsData from '../../data/skills/skills.json';
import type { SkillDef } from '../../src/core/types';
import {
  canUseSkill,
  chooseAutoSkill,
  chooseSequentialAutoSkill,
  getSkillElement,
  getSkillHitCount,
  getSkillMasteryStage,
  getSkillUpgradeCost,
  getSpreadAngles,
  pickChainTargets,
  resolveEquippedSkills,
  selectTargetsInRadius,
} from '../../src/systems/skills/SkillRuntime';
import { validateAndMigrateSave } from '../../src/save/SaveSchema';
import { SkillVFXPool } from '../../src/systems/skills/SkillVFXPool';

const skills = skillsData as SkillDef[];

describe('Ranged Skill Data & Runtime', () => {
  it('contains 12 unique skills including all 4 legacy IDs and covers all 7 realms and 5 elements', () => {
    expect(skills).toHaveLength(12);
    const ids = new Set(skills.map((s) => s.id));
    expect(ids.size).toBe(12);

    expect(ids.has('ngu_kiem_thuat')).toBe(true);
    expect(ids.has('thanh_lien_tran')).toBe(true);
    expect(ids.has('hoi_xuan_phap')).toBe(true);
    expect(ids.has('loi_dong_thien')).toBe(true);

    const attackSkills = skills.filter((s) => s.targetType !== 'self_heal' && s.targetType !== 'buff');
    const supportSkills = skills.filter((s) => s.targetType === 'self_heal' || s.targetType === 'buff');
    expect(attackSkills).toHaveLength(10);
    expect(supportSkills).toHaveLength(2);

    // Every realm 1..7 has at least 1 skill unlocked
    for (let r = 1; r <= 7; r++) {
      expect(skills.some((s) => (s.unlockRealm ?? 1) === r)).toBe(true);
    }

    // All 5 elements covered in attack skills
    const elements = new Set(attackSkills.map((s) => s.element));
    expect(elements).toEqual(new Set(['kim', 'moc', 'thuy', 'hoa', 'tho']));
  });

  it('keeps all numeric skill parameters within balance bounds', () => {
    for (const s of skills) {
      expect(s.cooldown).toBeGreaterThanOrEqual(2.5);
      expect(s.cooldown).toBeLessThanOrEqual(14.0);
      expect(s.manaCost).toBeGreaterThanOrEqual(14);
      expect(s.manaCost).toBeLessThanOrEqual(60);

      if (s.targetType === 'self_heal' || s.targetType === 'buff') {
        expect(s.range).toBe(0);
      } else {
        expect(s.range).toBeGreaterThanOrEqual(8.0);
        expect(s.range).toBeLessThanOrEqual(14.0);
        expect(s.damageMultiplier).toBeGreaterThanOrEqual(0.55);
        expect(s.damageMultiplier).toBeLessThanOrEqual(2.8);
        expect(s.flatBonus).toBeGreaterThanOrEqual(0);
        expect(s.flatBonus).toBeLessThanOrEqual(70);
        if (s.projectileSpeed !== undefined) {
          expect(s.projectileSpeed).toBeGreaterThanOrEqual(18);
          expect(s.projectileSpeed).toBeLessThanOrEqual(36);
        }
      }
    }
  });

  it('evaluates SkillRuntime helpers accurately', () => {
    const kimSkill = skills.find((s) => s.id === 'ngu_kiem_thuat')!;
    expect(getSkillElement(kimSkill, 'hoa')).toBe('kim');
    expect(getSkillElement({ ...kimSkill, element: undefined }, 'hoa')).toBe('hoa');

    const fanSkill = skills.find((s) => s.id === 'han_bang_tiem')!;
    const angles = getSpreadAngles(fanSkill);
    expect(angles).toHaveLength(3);
    expect(angles[0]).toBeLessThan(0);
    expect(angles[1]).toBe(0);
    expect(angles[2]).toBeGreaterThan(0);

    const monsters = [
      { id: 'm1', x: 0, z: 0, isAlive: () => true },
      { id: 'm2', x: 3, z: 0, isAlive: () => true },
      { id: 'm3', x: 6, z: 0, isAlive: () => true },
      { id: 'm4', x: 2, z: 0, isAlive: () => false },
    ];
    expect(selectTargetsInRadius(monsters, 0, 0, 3.5).map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(pickChainTargets(monsters[0], monsters, 2, 4.0).map((m) => m.id)).toEqual(['m2', 'm3']);

    expect(canUseSkill(kimSkill, 20, {})).toBe(true);
    expect(canUseSkill(kimSkill, 10, {})).toBe(false);
    expect(canUseSkill(kimSkill, 50, { [kimSkill.id]: 1.2 })).toBe(false);

    const chosenLowHp = chooseAutoSkill(skills, { hp: 30, maxHp: 100, mp: 100, cooldowns: {} });
    expect(chosenLowHp?.id).toBe('hoi_xuan_phap');

    const chosenDmg = chooseAutoSkill(skills, { hp: 100, maxHp: 100, mp: 100, cooldowns: {} });
    expect(chosenDmg?.targetType).not.toBe('self_heal');
    expect(chosenDmg?.targetType).not.toBe('buff');

    const chosenBuff = chooseAutoSkill(skills, {
      hp: 65,
      maxHp: 100,
      mp: 100,
      cooldowns: {},
      buffActive: false,
      isFightingBossOrElite: true,
    });
    expect(chosenBuff?.id).toBe('ho_the_linh_quang');

    const chosenRangeFiltered = chooseAutoSkill(skills, {
      hp: 100,
      maxHp: 100,
      mp: 100,
      cooldowns: {},
      buffActive: true,
      targetDist: 13.2,
    });
    expect(chosenRangeFiltered?.id).toBe('cuu_thien_hu_khong');

    // Sequential rotation cycles through equipped slots in order
    const loadout = [
      skills.find((s) => s.id === 'ngu_kiem_thuat')!,
      skills.find((s) => s.id === 'moc_diep_tien')!,
      skills.find((s) => s.id === 'hoi_xuan_phap')!,
      skills.find((s) => s.id === 'thanh_lien_tran')!,
    ];
    const step1 = chooseSequentialAutoSkill(loadout, { hp: 100, maxHp: 100, mp: 100, cooldowns: {}, rotationIndex: 0 });
    expect(step1.skill?.id).toBe('ngu_kiem_thuat');
    const step2 = chooseSequentialAutoSkill(loadout, { hp: 100, maxHp: 100, mp: 100, cooldowns: {}, rotationIndex: step1.nextIndex });
    expect(step2.skill?.id).toBe('moc_diep_tien');
    const step3 = chooseSequentialAutoSkill(loadout, { hp: 100, maxHp: 100, mp: 100, cooldowns: {}, rotationIndex: step2.nextIndex });
    expect(step3.skill?.id).toBe('thanh_lien_tran');

    // Multi-hit count scales with skill level
    const nguKiem = skills.find((s) => s.id === 'ngu_kiem_thuat')!;
    expect(getSkillHitCount(nguKiem, 1)).toBe(2);
    expect(getSkillHitCount(nguKiem, 3)).toBe(3);
    expect(getSkillHitCount(nguKiem, 5)).toBe(4);
    expect(getSkillHitCount(nguKiem, 9)).toBe(6);
    const realm7Skill = skills.find((s) => (s.unlockRealm ?? 1) === 7)!;
    expect(getSkillHitCount(realm7Skill, 1)).toBeGreaterThan(getSkillHitCount(nguKiem, 1));
    expect(getSkillHitCount(realm7Skill, 10)).toBeGreaterThanOrEqual(8);
    expect(getSkillUpgradeCost(nguKiem, 2)).toBeGreaterThan(getSkillUpgradeCost(nguKiem, 1));
  });

  it('runs VFX lifecycle: cast charge, scheduled release, homing flight, pierce impact, and pool recycle', () => {
    const pool = new SkillVFXPool();
    pool.setBudget(120);

    // Cast charge + impact + telegraph use pooled slots and return to 0 after updating
    pool.spawnCastCharge(0, 0, '#ffd84d');
    pool.spawnImpact(1, 1, '#ff6b3d', 'hoa', 3.5, true);
    pool.spawnTelegraphRing(2, 2, '#ff5a3c', 3.8, 0.45);
    expect(pool.getActiveCount()).toBeGreaterThan(0);
    for (let i = 0; i < 40; i++) pool.update(0.05);
    expect(pool.getActiveCount()).toBe(0);

    // Scheduled callbacks fire once after their delay
    let fired = 0;
    pool.schedule(0.1, () => fired++);
    pool.update(0.05);
    expect(fired).toBe(0);
    pool.update(0.06);
    expect(fired).toBe(1);

    // Homing projectile reaches target and calls onHit exactly once
    let hits = 0;
    pool.spawnSkillProjectile({
      fromX: 0,
      fromY: 1.2,
      fromZ: 0,
      dirX: 1,
      dirZ: 0,
      color: '#46e0b8',
      speed: 20,
      turnRate: 6.5,
      getTargetPos: () => ({ x: 3, y: 1.2, z: 0 }),
      onHit: () => hits++,
    });
    for (let i = 0; i < 40 && hits === 0; i++) pool.update(0.02);
    expect(hits).toBe(1);
    for (let i = 0; i < 40; i++) pool.update(0.05);
    expect(pool.getActiveCount()).toBe(0);

    // Straight piercing projectile hits up to pierceCount + 1 targets
    const t1 = { x: 2, z: 0, isAlive: () => true };
    const t2 = { x: 4, z: 0, isAlive: () => true };
    const t3 = { x: 6, z: 0, isAlive: () => true };
    const pierced: string[] = [];
    let finished = 0;
    pool.spawnSkillProjectile({
      fromX: 0,
      fromY: 1.2,
      fromZ: 0,
      dirX: 1,
      dirZ: 0,
      color: '#58d68d',
      speed: 20,
      hitRadius: 1.0,
      pierceCount: 2,
      targets: [t1, t2, t3],
      onHitTarget: (t) => pierced.push((t as typeof t1).x === 2 ? 't1' : (t as typeof t1).x === 4 ? 't2' : 't3'),
      onHit: () => finished++,
    });
    for (let i = 0; i < 60 && finished === 0; i++) pool.update(0.02);
    expect(pierced).toEqual(['t1', 't2', 't3']);
    expect(finished).toBe(1);
    for (let i = 0; i < 40; i++) pool.update(0.05);
    expect(pool.getActiveCount()).toBe(0);
  });

  it('migrates legacy saves without equippedSkills and locks high-realm skills', () => {
    const migrated = validateAndMigrateSave({ level: 1, hp: 200, position: { x: 0, z: 0 } });
    expect(migrated?.equippedSkills).toHaveLength(10);

    const loadoutRealm1 = resolveEquippedSkills(skills, 1, migrated?.equippedSkills);
    expect(loadoutRealm1).toHaveLength(10);
    for (const id of loadoutRealm1) {
      if (!id) continue;
      const sk = skills.find((s) => s.id === id);
      expect(sk?.unlockRealm ?? 1).toBeLessThanOrEqual(1);
    }
  });

  it('maps skill levels 1..10 into Sơ Nhập, Tiểu Thành, Đại Thành, and Viên Mãn stages', () => {
    expect(getSkillMasteryStage(1).name).toBe('Sơ Nhập');
    expect(getSkillMasteryStage(3).name).toBe('Sơ Nhập');
    expect(getSkillMasteryStage(4).name).toBe('Tiểu Thành');
    expect(getSkillMasteryStage(6).name).toBe('Tiểu Thành');
    expect(getSkillMasteryStage(7).name).toBe('Đại Thành');
    expect(getSkillMasteryStage(9).name).toBe('Đại Thành');
    expect(getSkillMasteryStage(10).name).toBe('Viên Mãn');
  });
});
