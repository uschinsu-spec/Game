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

  const TIER_MONSTERS: Record<number, string[]> = {
    1: ['hac_lang', 'moc_tinh_linh', 'thiet_giap_yeu'],
    2: ['truc_anh_mieu', 'thuy_linh_diep', 'bich_ngoc_vien'],
    3: ['bang_lang', 'bang_tinh_linh', 'tuyet_vu_phap_su'],
    4: ['co_bang_bao', 'lam_nguyet_hau', 'han_uy_su'],
    5: ['huyet_bat', 'xich_luyen_linh', 'huyet_ma'],
    6: ['u_minh_anh', 'tinh_van_nhan', 'hu_khong_chien_khoi'],
    7: ['kim_quang_bao', 'tinh_hai_tien_linh', 'co_than_giap_sy'],
  };
  const monsterIds = TIER_MONSTERS[tier] ?? TIER_MONSTERS[1];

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
    { itemId: `noi_dan_t${rTier}`, chance: isElite ? 0.35 : 0.14, quantity: 1 },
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
  // Scale monster defense with floor & tier so high-floor enemies stay challenging
  const floorScale = Math.pow(1.018, Math.max(0, floorDef.floor - 1));
  const defValue =
    base.tier === 'boss'
      ? Math.round((28 + (rTier - 1) * 10) * floorScale)
      : isElite
        ? Math.round((16 + (rTier - 1) * 7) * floorScale)
        : Math.round((5 + (rTier - 1) * 4) * floorScale);
  return {
    ...base,
    realmTier: rTier,
    element: getElementForMonster(base.id, floorDef.floor, base.element),
    drops: tierDrops,
    level: Math.max(base.level, floorDef.recommendedLevel),
    maxHp: Math.round(base.maxHp * floorDef.hpMult),
    attack: Math.round(base.attack * floorDef.atkMult),
    defense: defValue,
    moveSpeed: Number((base.moveSpeed * 0.78).toFixed(2)),
    attackCooldown: Number((base.attackCooldown * 1.18).toFixed(2)),
    expReward: Math.round(base.expReward * floorDef.rewardMult),
    currencyReward: Math.round(base.currencyReward * floorDef.rewardMult),
    respawnSeconds: Math.max(3.5, Math.min(base.respawnSeconds, 6.5)),
  };
}

export function createFloorBossDef(base: MonsterDef, floorDef: TowerFloorDef): MonsterDef {
  const scaled = scaleMonsterForFloor(base, floorDef);
  const bossIdx = Math.max(0, Math.floor(floorDef.floor / 10) - 1);
  const el = ELEMENT_LIST[bossIdx % ELEMENT_LIST.length];
  const rTier = Math.min(7, Math.max(1, floorDef.tier ?? 1));
  const archetypes: Array<NonNullable<MonsterDef['bossArchetype']>> = [
    'swift',
    'summoner',
    'ranged',
    'juggernaut',
  ];
  const bossArchetype = archetypes[bossIdx % archetypes.length];

  const templates: Record<
    NonNullable<MonsterDef['bossArchetype']>,
    {
      title: string;
      hpMult: number;
      atkMult: number;
      def: number;
      speedMult: number;
      range: number;
      cdMult: number;
      scale: number;
      rewardMult: number;
      bodyColor: string;
      accentColor: string;
    }
  > = {
    swift: {
      title: 'Ảnh Sát Ma Vương',
      hpMult: 2.8,
      atkMult: 1.4,
      def: 30,
      speedMult: 1.25,
      range: 3.2,
      cdMult: 0.82,
      scale: 1.65,
      rewardMult: 3.8,
      bodyColor: '#1d2d44',
      accentColor: '#3ee8ff',
    },
    summoner: {
      title: 'Triệu Hồn Quỷ Tướng',
      hpMult: 3.4,
      atkMult: 1.35,
      def: 30,
      speedMult: 0.95,
      range: 4.5,
      cdMult: 1.05,
      scale: 1.85,
      rewardMult: 4.8,
      bodyColor: '#2d3b22',
      accentColor: '#7cff6b',
    },
    ranged: {
      title: 'Hư Không Pháp Vương',
      hpMult: 3.0,
      atkMult: 1.5,
      def: 30,
      speedMult: 0.9,
      range: 8.5,
      cdMult: 1.15,
      scale: 1.8,
      rewardMult: 4.2,
      bodyColor: '#3a1f4d',
      accentColor: '#d975ff',
    },
    juggernaut: {
      title: 'Thiết Huyết Ma Tôn',
      hpMult: 4.0,
      atkMult: 1.6,
      def: 36,
      speedMult: 0.85,
      range: 3.4,
      cdMult: 1.1,
      scale: 2.1,
      rewardMult: 5.5,
      bodyColor: '#4a1b1b',
      accentColor: '#ffd43b',
    },
  };
  const tpl = templates[bossArchetype];

  return {
    ...scaled,
    id: `boss_f${floorDef.floor}`,
    name: `${tpl.title} Tầng ${floorDef.floor}`,
    tier: 'boss',
    bossArchetype,
    element: el,
    maxHp: Math.round(scaled.maxHp * tpl.hpMult),
    attack: Math.round(scaled.attack * tpl.atkMult),
    defense: Math.max(scaled.defense, tpl.def),
    moveSpeed: Number((scaled.moveSpeed * tpl.speedMult).toFixed(2)),
    attackRange: tpl.range,
    attackCooldown: Number((scaled.attackCooldown * tpl.cdMult).toFixed(2)),
    detectRadius: Math.max(scaled.detectRadius, tpl.range + 4),
    scale: tpl.scale,
    bodyColor: tpl.bodyColor,
    accentColor: tpl.accentColor,
    expReward: Math.round(scaled.expReward * tpl.rewardMult),
    currencyReward: Math.round(scaled.currencyReward * tpl.rewardMult),
    respawnSeconds: 18,
    drops: [
      { itemId: `noi_dan_t${rTier}`, chance: 0.75, quantity: 1 },
      { itemId: `weapon_t${rTier}`, chance: 0.65, quantity: 1 },
      { itemId: `artifact_t${rTier}`, chance: 0.55, quantity: 1 },
      { itemId: `mount_t${rTier}`, chance: 0.35, quantity: 1 },
      { itemId: `mount_pb_t${rTier}`, chance: 0.35, quantity: 1 },
      { itemId: `dan_exp_${['luyen_khi','truc_co','kim_dan','nguyen_anh','hoa_than','luyen_hu','dai_thua'][rTier - 1]}`, chance: 1.0, quantity: 2 },
    ],
  };
}
