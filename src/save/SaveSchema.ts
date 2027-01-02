import type { SaveDataV1 } from '../core/types';
import { createInitialQuests } from '../systems/quests/QuestSystem';
import { createInitialCultivation } from '../systems/cultivation/CultivationSystem';
import { createInitialEnhanceState } from '../systems/equipment/EnhanceSystem';
import { DEFAULT_LOADOUT_IDS } from '../systems/skills/SkillRuntime';
import playerBase from '../../data/characters/player.json';

export const CURRENT_SAVE_VERSION = 1;

export function createDefaultSave(quality: SaveDataV1['settings']['quality'] = 'MEDIUM'): SaveDataV1 {
  return {
    version: 1,
    savedAt: Date.now(),
    mapId: 'thanh_van_son',
    position: { x: 0, z: 6 },
    level: playerBase.baseStats.level,
    exp: playerBase.baseStats.exp,
    hp: playerBase.baseStats.maxHp,
    mp: playerBase.baseStats.maxMp,
    currency: playerBase.startingCurrency,
    kills: 0,
    currentFloor: 1,
    highestUnlockedFloor: 1,
    floorKills: 0,
    cultivation: createInitialCultivation(),
    playerElement: 'kim',
    attributes: { str: 0, agi: 0, vit: 0, int: 0 },
    statPoints: 0,
    enhance: createInitialEnhanceState(),
    gearAffixes: {},
    inventory: playerBase.startingInventory.map((s) => ({ ...s })),
    equipment: { ...playerBase.startingEquipment },
    quests: createInitialQuests(),
    equippedSkills: [...DEFAULT_LOADOUT_IDS],
    skillLevels: {},
    settings: {
      quality,
      showPerfMonitor: false,
      soundEnabled: true,
    },
  };
}

export function validateAndMigrateSave(raw: unknown): SaveDataV1 | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<SaveDataV1>;
  if (typeof obj.level !== 'number' || typeof obj.hp !== 'number' || !obj.position) {
    return null;
  }

  const defaults = createDefaultSave();
  return {
    version: 1,
    savedAt: typeof obj.savedAt === 'number' ? obj.savedAt : Date.now(),
    mapId: typeof obj.mapId === 'string' ? obj.mapId : defaults.mapId,
    position: {
      x: typeof obj.position.x === 'number' ? obj.position.x : defaults.position.x,
      z: typeof obj.position.z === 'number' ? obj.position.z : defaults.position.z,
    },
    level: Math.max(1, Math.floor(obj.level)),
    exp: Math.max(0, obj.exp ?? 0),
    hp: Math.max(1, obj.hp),
    mp: Math.max(0, obj.mp ?? defaults.mp),
    currency: Math.max(0, obj.currency ?? defaults.currency),
    kills: Math.max(0, obj.kills ?? 0),
    currentFloor: Math.max(1, Math.floor(obj.currentFloor ?? 1)),
    highestUnlockedFloor: Math.max(1, Math.floor(obj.highestUnlockedFloor ?? 1)),
    floorKills: Math.max(0, Math.floor(obj.floorKills ?? 0)),
    cultivation: { ...createInitialCultivation(), ...(obj.cultivation ?? {}) },
    playerElement: obj.playerElement ?? 'kim',
    attributes: {
      str: obj.attributes?.str ?? 0,
      agi: obj.attributes?.agi ?? 0,
      vit: obj.attributes?.vit ?? 0,
      int: obj.attributes?.int ?? 0,
    },
    statPoints: Math.max(0, Math.floor(obj.statPoints ?? Math.max(0, (Math.floor(obj.level) - 1) * 5))),
    enhance: { ...createInitialEnhanceState(), ...(obj.enhance ?? {}) },
    gearAffixes: obj.gearAffixes && typeof obj.gearAffixes === 'object' ? { ...obj.gearAffixes } : {},
    inventory: Array.isArray(obj.inventory) ? obj.inventory : defaults.inventory,
    equipment: {
      helmet: obj.equipment?.helmet ?? defaults.equipment.helmet,
      necklace: obj.equipment?.necklace ?? defaults.equipment.necklace,
      armor: obj.equipment?.armor ?? defaults.equipment.armor,
      boots: obj.equipment?.boots ?? defaults.equipment.boots,
      weapon: obj.equipment?.weapon ?? defaults.equipment.weapon,
      ring: obj.equipment?.ring ?? defaults.equipment.ring,
      artifact: obj.equipment?.artifact ?? defaults.equipment.artifact,
      spirit_beast: obj.equipment?.spirit_beast ?? defaults.equipment.spirit_beast,
      mount: obj.equipment?.mount ?? defaults.equipment.mount,
    },
    quests: Array.isArray(obj.quests) && obj.quests.length > 0 ? obj.quests : defaults.quests,
    equippedSkills: Array.isArray(obj.equippedSkills)
      ? obj.equippedSkills.filter((id): id is string => typeof id === 'string')
      : [...DEFAULT_LOADOUT_IDS],
    skillLevels:
      obj.skillLevels && typeof obj.skillLevels === 'object' ? { ...obj.skillLevels } : {},
    settings: {
      quality:
        obj.settings?.quality === 'LOW' || obj.settings?.quality === 'MEDIUM' || obj.settings?.quality === 'HIGH'
          ? obj.settings.quality
          : defaults.settings.quality,
      showPerfMonitor: obj.settings?.showPerfMonitor ?? false,
      soundEnabled: obj.settings?.soundEnabled ?? true,
    },
  };
}