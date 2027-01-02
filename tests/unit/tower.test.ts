import { describe, it, expect } from 'vitest';
import { createFloorBossDef, getTowerFloor, scaleMonsterForFloor } from '../../src/systems/tower/TowerSystem';
import { getItemDef } from '../../src/systems/inventory/InventorySystem';
import { validateAndMigrateSave } from '../../src/save/SaveSchema';
import monstersData from '../../data/monsters/monsters.json';
import type { MonsterDef } from '../../src/core/types';

const monsters = monstersData as MonsterDef[];

describe('TowerSystem', () => {
  it('returns preset floors and procedurally scales endless floors beyond preset', () => {
    const f1 = getTowerFloor(1);
    const f6 = getTowerFloor(6);
    const f8 = getTowerFloor(8);
    expect(f1.floor).toBe(1);
    expect(f6.rewardMult).toBeGreaterThan(f1.rewardMult);
    expect(f8.floor).toBe(8);
    expect(f8.hpMult).toBeGreaterThan(f6.hpMult);
    expect(f8.rewardMult).toBeGreaterThan(f6.rewardMult);
  });

  it('scales monster stats and caps respawn time for comfortable floor grinding', () => {
    const base = monsters[0];
    const scaled = scaleMonsterForFloor(base, getTowerFloor(4));
    expect(scaled.maxHp).toBeGreaterThan(base.maxHp);
    expect(scaled.expReward).toBeGreaterThan(base.expReward);
    expect(scaled.currencyReward).toBeGreaterThan(base.currencyReward);
    expect(scaled.respawnSeconds).toBeLessThanOrEqual(7);
  });

  it('includes purchasable EXP pills in item catalog', () => {
    const expPill = getItemDef('dan_exp_luyen_khi');
    expect(expPill?.gainExp).toBeGreaterThan(0);
    expect(expPill?.price).toBeGreaterThan(0);
  });

  it('migrates legacy saves lacking tower fields safely', () => {
    const migrated = validateAndMigrateSave({
      level: 3,
      hp: 200,
      position: { x: 1, z: 2 },
    });
    expect(migrated?.currentFloor).toBe(1);
    expect(migrated?.highestUnlockedFloor).toBe(1);
    expect(migrated?.floorKills).toBe(0);
  });

  it('includes thiet_giap_yeu on Floor 1 so Quest 3 is completable early', () => {
    const f1 = getTowerFloor(1);
    expect(f1.monsterIds).toContain('thiet_giap_yeu');
  });

  it('keeps Floor 300 HP multiplier far below the old 21M explosion', () => {
    const f300 = getTowerFloor(300);
    expect(f300.hpMult).toBeLessThan(500000);
  });

  it('assigns distinct monster species per tier and 4 boss archetypes', () => {
    expect(getTowerFloor(1).monsterIds).toContain('hac_lang');
    expect(getTowerFloor(100).monsterIds).toContain('bang_lang');
    expect(getTowerFloor(180).monsterIds).toContain('huyet_bat');
    expect(getTowerFloor(250).monsterIds).toContain('tinh_van_nhan');

    const base = monsters[0];
    const archetypes = [10, 20, 30, 40].map((f) => createFloorBossDef(base, getTowerFloor(f)).bossArchetype);
    expect(new Set(archetypes).size).toBe(4);
  });
});
