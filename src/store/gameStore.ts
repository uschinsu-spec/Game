import { create } from 'zustand';
import type {
  ActivePanel,
  EquipSlot,
  EquipmentState,
  FloatingDamageText,
  GameSettings,
  GearAffixEntry,
  InventorySlot,
  MinimapEntityDot,
  PerformanceMetrics,
  PlayerStats,
  QuestProgress,
  TargetSnapshot,
} from '../core/types';

export interface GameUIState {
  ready: boolean;
  offline: boolean;
  autoCombat: boolean;
  activePanel: ActivePanel;
  mapName: string;
  currentFloor: number;
  highestUnlockedFloor: number;
  floorKills: number;
  floorKillTarget: number;
  playerName: string;
  playerTitle: string;
  playerPos: { x: number; z: number };
  stats: PlayerStats;
  currency: number;
  kills: number;
  target: TargetSnapshot | null;
  cultivation: Record<string, number>;
  playerElement: 'kim' | 'moc' | 'thuy' | 'hoa' | 'tho';
  attributes: { str: number; agi: number; vit: number; int: number };
  statPoints: number;
  enhance: Record<string, number>;
  gearAffixes: Partial<Record<EquipSlot, GearAffixEntry>>;
  inventory: InventorySlot[];
  equipment: EquipmentState;
  quests: QuestProgress[];
  equippedSkills: string[];
  skillLevels: Record<string, number>;
  skillCooldowns: Record<string, number>;
  pillCooldown: number;
  spiritBeastSummoned: boolean;
  spiritBeastToggleCd: number;
  spiritBeastHp: number;
  spiritBeastMaxHp: number;
  mountActive: boolean;
  settings: GameSettings;
  perf: PerformanceMetrics;
  minimapDots: MinimapEntityDot[];
  floatingTexts: FloatingDamageText[];
  toast: string | null;
  playerDead: boolean;
  saveStatus: string;

  setStatePartial: (partial: Partial<GameUIState>) => void;
  addToast: (message: string) => void;
}

export const useGameStore = create<GameUIState>((set) => ({
  ready: false,
  offline: false,
  autoCombat: false,
  activePanel: 'none',
  mapName: 'Tầng 1 · Thanh Vân',
  currentFloor: 1,
  highestUnlockedFloor: 1,
  floorKills: 0,
  floorKillTarget: 4,
  playerName: 'Thanh Vân Kiếm Tu',
  playerTitle: 'Đệ Tử Ngoại Môn',
  playerPos: { x: 0, z: 6 },
  stats: {
    level: 1,
    realmTier: 1,
    realmName: 'Luyện Khí',
    realmColor: '#a8e6cf',
    exp: 0,
    expToNext: 100,
    hp: 260,
    maxHp: 260,
    mp: 140,
    maxMp: 140,
    attack: 36,
    defense: 16,
    critChance: 0.19,
    critMultiplier: 1.65,
    moveSpeed: 6.4,
    attackRange: 2.9,
    attackCooldown: 0.72,
  },
  currency: 150,
  kills: 0,
  target: null,
  cultivation: {},
  playerElement: 'kim',
  attributes: { str: 0, agi: 0, vit: 0, int: 0 },
  statPoints: 0,
  enhance: {},
  gearAffixes: {},
  inventory: [],
  equipment: { helmet: null, necklace: null, armor: null, boots: null, weapon: null, ring: null, artifact: null, spirit_beast: null, mount: null },
  quests: [],
  equippedSkills: ['ngu_kiem_thuat', 'moc_diep_tien', 'hoi_xuan_phap', '', '', '', '', '', '', ''],
  skillLevels: {},
  skillCooldowns: {},
  pillCooldown: 0,
  spiritBeastSummoned: true,
  spiritBeastToggleCd: 0,
  spiritBeastHp: 120,
  spiritBeastMaxHp: 120,
  mountActive: true,
  settings: {
    quality: 'MEDIUM',
    showPerfMonitor: false,
    soundEnabled: true,
  },
  perf: {
    fps: 0,
    frameTimeMs: 0,
    drawCalls: 0,
    triangles: 0,
    entities: 0,
    particles: 0,
    textures: 0,
    memoryMb: null,
  },
  minimapDots: [],
  floatingTexts: [],
  toast: null,
  playerDead: false,
  saveStatus: 'Sẵn sàng',

  setStatePartial: (partial) => set(partial),
  addToast: (message) => set({ toast: message }),
}));