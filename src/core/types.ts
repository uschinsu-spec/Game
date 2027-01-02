export type QualityLevel = 'LOW' | 'MEDIUM' | 'HIGH';
export type ElementType = 'kim' | 'moc' | 'thuy' | 'hoa' | 'tho';
export interface AttributeAllocation {
  str: number; // Sức mạnh
  agi: number; // Thân pháp
  vit: number; // Sinh khí
  int: number; // Nội công
}

export type EquipSlot = 'helmet' | 'necklace' | 'armor' | 'boots' | 'weapon' | 'ring' | 'artifact' | 'spirit_beast' | 'mount';

export type ItemRarity = 'common' | 'uncommon' | 'rare';

export interface StatBonus {
  maxHp?: number;
  maxMp?: number;
  attack?: number;
  defense?: number;
  critChance?: number;
  moveSpeed?: number;
}

export interface GearAffixEntry {
  rarity: 'common' | 'uncommon' | 'rare' | 'epic';
  bonus: StatBonus;
}

export interface ItemDef {
  id: string;
  name: string;
  type: EquipSlot | 'consumable';
  slot?: EquipSlot;
  tier?: number;
  rarity: ItemRarity;
  icon: string;
  iconAsset?: string;
  description: string;
  stats?: StatBonus;
  healHp?: number;
  healHpPct?: number;
  healMp?: number;
  healMpPct?: number;
  gainExp?: number;
  price?: number;
  stackable?: boolean;
}

export interface RealmDef {
  tier: number;
  id: string;
  name: string;
  minLevel: number;
  statMult: number;
  color: string;
  description: string;
}

export interface TowerFloorDef {
  floor: number;
  tier?: number;
  name: string;
  recommendedLevel: number;
  unlockKills: number;
  hpMult: number;
  atkMult: number;
  rewardMult: number;
  monsterIds: string[];
  fogColor: string;
  groundColor: string;
}

export interface InventorySlot {
  itemId: string;
  quantity: number;
}

export interface EquipmentState {
  helmet: string | null;
  necklace: string | null;
  armor: string | null;
  boots: string | null;
  weapon: string | null;
  ring: string | null;
  artifact: string | null;
  spirit_beast: string | null;
  mount: string | null;
}

export type SkillTargetType = 'single_enemy' | 'aoe_around_player' | 'self_heal' | 'aoe_target';

export interface SkillDef {
  id: string;
  name: string;
  icon: string;
  iconAsset?: string;
  description: string;
  damageMultiplier: number;
  flatBonus: number;
  range: number;
  cooldown: number;
  manaCost: number;
  targetType: SkillTargetType;
  animation: string;
  vfxType: 'sword_wave' | 'lotus_ring' | 'heal_aura' | 'thunder_bolt';
  color: string;
  aoeRadius: number;
}

export interface MonsterDropDef {
  itemId: string;
  chance: number;
  quantity: number;
}

export interface MonsterDef {
  id: string;
  name: string;
  tier: 'normal' | 'elite' | 'boss';
  realmTier?: number;
  element?: ElementType;
  level: number;
  maxHp: number;
  attack: number;
  defense: number;
  moveSpeed: number;
  attackRange: number;
  attackCooldown: number;
  detectRadius: number;
  leashRadius: number;
  patrolRadius: number;
  respawnSeconds: number;
  expReward: number;
  currencyReward: number;
  scale: number;
  bodyColor: string;
  accentColor: string;
  drops: MonsterDropDef[];
}

export type MonsterAIState = 'IDLE' | 'PATROL' | 'DETECT' | 'CHASE' | 'ATTACK' | 'HIT' | 'DEAD' | 'RESPAWN';

export interface QuestDef {
  id: string;
  title: string;
  description: string;
  targetMonsterId: string;
  requiredCount: number;
  expReward: number;
  currencyReward: number;
  itemRewardId?: string;
}

export interface QuestProgress {
  questId: string;
  progress: number;
  completed: boolean;
  claimed: boolean;
}

export interface PlayerStats {
  level: number;
  realmTier: number;
  realmName: string;
  realmColor: string;
  exp: number;
  expToNext: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  attack: number;
  defense: number;
  critChance: number;
  critMultiplier: number;
  moveSpeed: number;
  attackRange: number;
  attackCooldown: number;
}

export interface TargetSnapshot {
  id: string;
  name: string;
  level: number;
  realmTier: number;
  element: ElementType;
  hp: number;
  maxHp: number;
  tier: 'normal' | 'elite' | 'boss';
}

export interface FloatingDamageText {
  id: number;
  text: string;
  x: number;
  y: number;
  color: string;
  isCrit: boolean;
  createdAt: number;
}

export interface PerformanceMetrics {
  fps: number;
  frameTimeMs: number;
  drawCalls: number;
  triangles: number;
  entities: number;
  particles: number;
  textures: number;
  memoryMb: number | null;
}

export interface MinimapEntityDot {
  x: number;
  z: number;
  type: 'monster' | 'elite' | 'boss' | 'npc' | 'portal';
}

export interface GameSettings {
  quality: QualityLevel;
  showPerfMonitor: boolean;
  soundEnabled: boolean;
}

export interface SaveDataV1 {
  version: 1;
  savedAt: number;
  mapId: string;
  position: { x: number; z: number };
  level: number;
  exp: number;
  hp: number;
  mp: number;
  currency: number;
  kills: number;
  currentFloor: number;
  highestUnlockedFloor: number;
  floorKills: number;
  cultivation: Record<string, number>;
  playerElement: ElementType;
  attributes: AttributeAllocation;
  statPoints: number;
  enhance: Record<EquipSlot, number>;
  gearAffixes: Partial<Record<EquipSlot, GearAffixEntry>>;
  inventory: InventorySlot[];
  equipment: EquipmentState;
  quests: QuestProgress[];
  settings: GameSettings;
}

export type ActivePanel = 'none' | 'inventory' | 'character' | 'quests' | 'shop' | 'tower' | 'cultivation' | 'settings';