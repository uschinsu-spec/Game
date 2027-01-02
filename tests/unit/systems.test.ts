import { describe, it, expect } from 'vitest';
import {
  addItemToInventory,
  computeEquipmentBonuses,
  equipItem,
  removeItemFromInventory,
} from '../../src/systems/inventory/InventorySystem';
import { createInitialQuests, recordMonsterKillForQuests } from '../../src/systems/quests/QuestSystem';
import { getRealmByLevel, getRealmByTier } from '../../src/systems/progression/RealmSystem';
import { createDefaultSave, validateAndMigrateSave } from '../../src/save/SaveSchema';

describe('InventorySystem', () => {
  it('stacks consumable items and removes them cleanly', () => {
    let inv = addItemToInventory([], 'dan_hoi_huyet', 3);
    inv = addItemToInventory(inv, 'dan_hoi_huyet', 2);
    expect(inv).toHaveLength(1);
    expect(inv[0].quantity).toBe(5);

    inv = removeItemFromInventory(inv, 'dan_hoi_huyet', 5);
    expect(inv).toHaveLength(0);
  });

  it('swaps equipped weapon and aggregates all 9 equipment slots', () => {
    const inv = [{ itemId: 'weapon_t2', quantity: 1 }];
    const equip = {
      helmet: 'helmet_t1',
      necklace: 'necklace_t1',
      armor: 'armor_t1',
      boots: 'boots_t1',
      weapon: 'weapon_t1',
      ring: 'ring_t1',
      artifact: 'artifact_t1',
      spirit_beast: 'beast_t1',
      mount: 'mount_t1',
    };
    const result = equipItem(inv, equip, 'weapon_t2');
    expect(result.slot).toBe('weapon');
    expect(result.equipment.weapon).toBe('weapon_t2');
    expect(result.inventory.some((s) => s.itemId === 'weapon_t1')).toBe(true);

    const bonus = computeEquipmentBonuses(result.equipment);
    expect(bonus.attack).toBeGreaterThan(40);
    expect(bonus.moveSpeed).toBeGreaterThan(0);
  });
});

describe('RealmSystem', () => {
  it('scales power dramatically from Luyện Khí (1) to Đại Thừa (7)', () => {
    const t1 = getRealmByTier(1);
    const t7 = getRealmByTier(7);
    expect(t1.name).toBe('Luyện Khí');
    expect(t7.name).toBe('Đại Thừa');
    expect(t7.statMult).toBeGreaterThan(t1.statMult * 500);
    expect(getRealmByLevel(25).tier).toBe(7);
  });
});

describe('QuestSystem', () => {
  it('tracks kills and marks quest completed at required count', () => {
    let quests = createInitialQuests();
    for (let i = 0; i < 3; i++) {
      quests = recordMonsterKillForQuests(quests, 'hac_lang').quests;
    }
    const wolfQuest = quests.find((q) => q.questId === 'q_diet_hac_lang');
    expect(wolfQuest?.completed).toBe(true);
    expect(wolfQuest?.progress).toBe(3);
  });
});

describe('SaveSchema', () => {
  it('validates valid save data and rejects corrupt input', () => {
    const def = createDefaultSave('HIGH');
    const validated = validateAndMigrateSave(def);
    expect(validated?.level).toBe(1);
    expect(validated?.equipment.mount).toBe('mount_t1');
    expect(validated?.settings.quality).toBe('HIGH');
    expect(validateAndMigrateSave(null)).toBeNull();
    expect(validateAndMigrateSave({ foo: 'bar' })).toBeNull();
  });
});
