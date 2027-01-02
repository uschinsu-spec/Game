import floorsData from '../../../data/tower/floors.json';
import type { MonsterDef, TowerFloorDef } from '../../core/types';
import { getRealmByTier, SUB_REALMS } from '../progression/RealmSystem';
import { ELEMENT_LIST, getElementForMonster } from '../combat/ElementSystem';

export const MAX_NAMED_TOWER_FLOORS = 300;
const PRESET_FLOORS = floorsData as TowerFloorDef[];

/**
 * Generates any tower floor from 1 to 300+ with rebalanced scaling curves:
 * - HP: 1.043^(f-1)
 * - ATK: 1.032^(f-1)
 * - Includes Thiết Giáp Yêu from floor 1+ so starter Quest 3 is immediately completable.
 */
export function isBossFloor(floor: number): boolean {
  return floor >= 10 && floor % 10 === 0;
}

export function getTowerFloor(floor: number): TowerFloorDef & { monsterCountBonus: number; subRealmName: string; isBossFloor: boolean } {
  const safeFloor = Math.max(1, Math.floor(floor));
  const tier = Math.min(7, Math.floor((safeFloor - 1) / 42) + 1);
  const posInTier = (safeFloor - 1) % 42;
  const subIdx = Math.min(3, Math.floor(posInTier / 10.5));
  const subName = SUB_REALMS[subIdx];
  const realm = getRealmByTier(tier);

  const preset = PRESET_FLOORS[Math.min(PRESET_FLOORS.length - 1, tier - 1)];
  const hpMult = Number(Math.pow(1.043, safeFloor - 1).toFixed(2));
  const atkMult = Number(Math.pow(1.032, safeFloor - 1).toFixed(2));
  const rewardMult = Number((Math.pow(1.045, safeFloor - 1) * 1.08).toFixed(2));
  const monsterCountBonus = Math.min(18, Math.floor((safeFloor - 1) / 8) * 2);

  // Ensure all 3 core monsters including Thiết Giáp Yêu appear from Floor 1 so Quest 3 works immediately
  const monsterIds = ['hac_lang', 'linh_ho', 'thiet_giap_yeu'];

  return {
    floor: safeFloor,
    tier,
    name: `${realm.name} ${subName}`,
    recommendedLevel: Math.max(1, (tier - 1) * 4 + subIdx + 1),
    unlockKills: Math.min(16, 4 + Math.floor((safeFloor - 1) / 10)),
    hpMult,
    atkMult,
    rewardMult,
    monsterIds,
    fogColor: preset.fogColor,
    groundColor: preset.groundColor,
    monsterCountBonus,
    subRealmName: subName,
    isBossFloor: isBossFloor(safeFloor),
  };
}

export function scaleMonsterForFloor(base: MonsterDef, floorDef: TowerFloorDef): MonsterDef {
  const rTier = Math.min(7, Math.max(1, floorDef.tier ?? 1));
  const isElite = base.tier === 'elite';
  const tierDrops = [
    ...base.drops,
    { itemId: `weapon_t${rTier}`, chance: isElite ? 0.14 : 0.05, quantity: 1 },
    { itemId: `armor_t${rTier}`, chance: isElite ? 0.12 : 0.04, quantity: 1 },
    { itemId: `artifact_t${rTier}`, chance: isElite ? 0.09 : 0.03, quantity: 1 },
    { itemId: `beast_t${rTier}`, chance: isElite ? 0.07 : 0.02, quantity: 1 },
    { itemId: `mount_t${rTier}`, chance: isElite ? 0.07 : 0.02, quantity: 1 },
    { itemId: `helmet_t${rTier}`, chance: isElite ? 0.1 : 0.03, quantity: 1 },
    { itemId: `boots_t${rTier}`, chance: isElite ? 0.1 : 0.03, quantity: 1 },
    { itemId: `necklace_t${rTier}`, chance: isElite ? 0.09 : 0.03, quantity: 1 },
    { itemId: `ring_t${rTier}`, chance: isElite ? 0.09 : 0.03, quantity: 1 },
  ];
  // Fixed percentage-equivalent monster defense: normal ~8%, elite ~25%, boss ~35%
  const defValue = base.tier === 'boss' ? 30 : isElite ? 18 : 5;
  return {
    ...base,
    realmTier: rTier,
    element: getElementForMonster(base.id, floorDef.floor),
    drops: tierDrops,
    level: Math.max(base.level, floorDef.recommendedLevel),
    maxHp: Math.round(base.maxHp * floorDef.hpMult),
    attack: Math.round(base.attack * floorDef.atkMult),
    defense: defValue,
    expReward: Math.round(base.expReward * floorDef.rewardMult),
    currencyReward: Math.round(base.currencyReward * floorDef.rewardMult),
    respawnSeconds: Math.max(3.5, Math.min(base.respawnSeconds, 6.5)),
  };
}

export function createFloorBossDef(base: MonsterDef, floorDef: TowerFloorDef): MonsterDef {
  const scaled = scaleMonsterForFloor(base, floorDef);
  const el = ELEMENT_LIST[Math.floor((floorDef.floor / 10 - 1) % ELEMENT_LIST.length)];
  const rTier = Math.min(7, Math.max(1, floorDef.tier ?? 1));
  return {
    ...scaled,
    id: `boss_f${floorDef.floor}`,
    name: `Ma Tướng Tầng ${floorDef.floor}`,
    tier: 'boss',
    element: el,
    maxHp: Math.round(scaled.maxHp * 3.2),
    attack: Math.round(scaled.attack * 1.45),
    defense: 30,
    scale: 1.9,
    bodyColor: '#3a1f3d',
    accentColor: '#ffd43b',
    expReward: Math.round(scaled.expReward * 4.5),
    currencyReward: Math.round(scaled.currencyReward * 4.5),
    respawnSeconds: 18,
    drops: [
      { itemId: `weapon_t${rTier}`, chance: 0.65, quantity: 1 },
      { itemId: `artifact_t${rTier}`, chance: 0.55, quantity: 1 },
      { itemId: `mount_t${rTier}`, chance: 0.35, quantity: 1 },
      { itemId: `dan_exp_${['luyen_khi','truc_co','kim_dan','nguyen_anh','hoa_than','luyen_hu','dai_thua'][rTier - 1]}`, chance: 1.0, quantity: 2 },
    ],
  };
}
