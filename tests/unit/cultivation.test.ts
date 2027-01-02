import { describe, it, expect } from 'vitest';
import { getFullRealmByLevel } from '../../src/systems/progression/RealmSystem';
import {
  CULTIVATION_MANUALS,
  computeCultivationBonuses,
  createInitialCultivation,
  getManualUpgradeCost,
  getMaxAllowedManualLevel,
  isManualUnlocked,
} from '../../src/systems/cultivation/CultivationSystem';
import { getTowerFloor } from '../../src/systems/tower/TowerSystem';

describe('Sub-Realms (Sơ / Trung / Hậu / Đỉnh)', () => {
  it('divides each major realm into 4 distinct ascending stages', () => {
    const s1 = getFullRealmByLevel(1);
    const s2 = getFullRealmByLevel(2);
    const s3 = getFullRealmByLevel(3);
    const s4 = getFullRealmByLevel(4);
    const s5 = getFullRealmByLevel(5);

    expect(s1.fullName).toBe('Luyện Khí Sơ Kỳ');
    expect(s2.fullName).toBe('Luyện Khí Trung Kỳ');
    expect(s3.fullName).toBe('Luyện Khí Hậu Kỳ');
    expect(s4.fullName).toBe('Luyện Khí Đỉnh Phong');
    expect(s5.fullName).toBe('Trúc Cơ Sơ Kỳ');
    expect(s4.effectiveMult).toBeGreaterThan(s1.effectiveMult);
    expect(s5.effectiveMult).toBeGreaterThan(s4.effectiveMult);
  });
});

describe('300-Floor Tower Scaling', () => {
  it('makes higher floors strictly stronger and denser with monsters', () => {
    const f1 = getTowerFloor(1);
    const f50 = getTowerFloor(50);
    const f250 = getTowerFloor(250);
    expect(f50.hpMult).toBeGreaterThan(f1.hpMult);
    expect(f250.hpMult).toBeGreaterThan(f50.hpMult);
    expect(f50.monsterCountBonus).toBeGreaterThan(f1.monsterCountBonus);
    expect(f250.tier).toBeGreaterThan(f50.tier ?? 1);
  });
});

describe('CultivationSystem (Công Pháp / Tâm Pháp / Thân Pháp / Luyện Thể)', () => {
  it('calculates upgrade costs, level caps, and combines bonuses from all 12 manuals', () => {
    expect(CULTIVATION_MANUALS).toHaveLength(12);
    const state = createInitialCultivation();
    state['thanh_van_kiem_quyet'] = 3;
    state['kim_cuong_luyen_the'] = 2;
    const bonus = computeCultivationBonuses(state);
    expect(bonus.attackPct).toBeGreaterThan(0);
    expect(bonus.maxHpPct).toBeGreaterThan(0);
    expect(getManualUpgradeCost(CULTIVATION_MANUALS[0], 2)).toBeGreaterThan(
      getManualUpgradeCost(CULTIVATION_MANUALS[0], 1)
    );

    const lateManual = CULTIVATION_MANUALS.find((m) => (m.unlockLevel ?? 1) >= 12)!;
    expect(isManualUnlocked(lateManual, 5)).toBe(false);
    expect(isManualUnlocked(lateManual, 15)).toBe(true);
    expect(getMaxAllowedManualLevel(CULTIVATION_MANUALS[0], 1)).toBe(3);
    expect(getMaxAllowedManualLevel(CULTIVATION_MANUALS[0], 10)).toBe(12);
  });
});
