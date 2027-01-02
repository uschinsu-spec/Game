import * as THREE from 'three';
import playerBase from '../../data/characters/player.json';
import monstersData from '../../data/monsters/monsters.json';
import skillsData from '../../data/skills/skills.json';
import { EventBus } from './EventBus';
import { GAME_CONFIG } from './GameConfig';
import { GameLoop } from './GameLoop';
import { ResourceManager } from './ResourceManager';
import { SceneManager } from './SceneManager';
import { ProceduralModels } from '../assets/ProceduralModels';
import { ModelRegistry, type AssetCategory, type AssetTarget } from '../assets/ModelRegistry';
import { ASSET_MANIFEST } from '../assets/assetManifest';
import { PlayerVisualController } from '../player/PlayerVisualController';
import type {
  ActivePanel,
  EquipSlot,
  EquipmentState,
  FloatingDamageText,
  GameSettings,
  GearAffixEntry,
  InventorySlot,
  MinimapEntityDot,
  MonsterDef,
  PlayerStats,
  QualityLevel,
  QuestProgress,
  SaveDataV1,
  SkillDef,
} from './types';
import { Renderer } from '../engine/Renderer';
import { Lighting } from '../engine/Lighting';
import { MaterialManager } from '../engine/MaterialManager';
import { PerformanceMonitor } from '../engine/PerformanceMonitor';
import { IsometricCamera } from '../camera/IsometricCamera';
import { detectInitialQuality } from '../mobile/DeviceProfiler';
import { QualityManager } from '../mobile/QualityManager';
import { AudioManager } from '../assets/AudioManager';
import { WorldManager } from '../world/WorldManager';
import type { GridPoint } from '../world/Pathfinder';
import { MonsterEntity } from '../systems/enemy-ai/MonsterEntity';
import { SkillVFXPool } from '../systems/skills/SkillVFXPool';
import {
  calculateDamage,
  calculateExpToNext,
  calculateSkillDamage,
} from '../systems/combat/CombatCalculator';
import {
  addItemToInventory,
  computeEquipmentBonuses,
  computeSetBonuses,
  equipItem,
  getItemDef,
  removeItemFromInventory,
  unequipItem,
} from '../systems/inventory/InventorySystem';
import {
  createInitialQuests,
  getQuestDef,
  recordMonsterKillForQuests,
} from '../systems/quests/QuestSystem';
import { createFloorBossDef, getTowerFloor, scaleMonsterForFloor } from '../systems/tower/TowerSystem';
import { getFullRealmByLevel } from '../systems/progression/RealmSystem';
import { ELEMENTS, getElementMultiplier, type ElementType } from '../systems/combat/ElementSystem';
import {
  canUseSkill,
  chooseSequentialAutoSkill,
  DEFAULT_LOADOUT_IDS,
  getSkillElement,
  getSkillHitCount,
  getSkillLevelDamageFactor,
  getSkillMasteryStage,
  getSkillUpgradeCost,
  getSpreadAngles,
  isSkillUnlocked,
  MAX_SKILL_LEVEL,
  pickChainTargets,
  resolveEquippedSkills,
  selectTargetsInRadius,
} from '../systems/skills/SkillRuntime';
import { attemptEnhance, createInitialEnhanceState, getEnhanceCost, getEnhanceSuccessRate, MAX_ENHANCE_LEVEL } from '../systems/equipment/EnhanceSystem';
import { AFFIX_RARITY_META, computeAffixBonuses, formatAffixSummary, getReforgeCost, rollGearAffix } from '../systems/equipment/AffixSystem';
import {
  CULTIVATION_MANUALS,
  computeCultivationBonuses,
  createInitialCultivation,
  getManualUpgradeCost,
  getMaxAllowedManualLevel,
  isManualUnlocked,
} from '../systems/cultivation/CultivationSystem';
import { SaveManager } from '../save/SaveManager';
import { createDefaultSave } from '../save/SaveSchema';
import { useGameStore } from '../store/gameStore';

const MONSTER_CATALOG: Record<string, MonsterDef> = Object.fromEntries(
  (monstersData as MonsterDef[]).map((m) => [m.id, m])
);

export const SKILLS: SkillDef[] = skillsData as SkillDef[];

export class Game {
  public readonly events = new EventBus();
  private readonly resources = new ResourceManager();
  private readonly sceneManager = new SceneManager();
  private readonly renderer: Renderer;
  private readonly lighting: Lighting;
  private readonly materials: MaterialManager;
  private readonly models: ProceduralModels;
  private readonly perfMonitor = new PerformanceMonitor();
  private readonly isoCamera: IsometricCamera;
  private readonly qualityManager: QualityManager;
  private readonly world: WorldManager;
  private readonly vfx = new SkillVFXPool();
  private readonly audio = new AudioManager();
  private readonly saveManager = new SaveManager();
  private readonly loop: GameLoop;

  private readonly modelRegistry = new ModelRegistry();
  private playerVisual: PlayerVisualController;
  private readonly monsters: MonsterEntity[] = [];

  // Reusable scratch objects (zero allocations in hot loop)
  private readonly scratchVec2 = new THREE.Vector2();
  private readonly scratchProj = new THREE.Vector3();
  private readonly raycaster = new THREE.Raycaster();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly scratchNdc = new THREE.Vector2();
  private readonly scratchHit = new THREE.Vector3();

  // Simulation state
  private playerX = 0;
  private playerZ = 4;
  private clickMoveTarget: { x: number; z: number } | null = null;
  private clickMovePath: GridPoint[] = [];
  private playerFacing = Math.PI;
  private playerMoving = false;
  private playerSpeedRatio = 0;
  private playerDead = false;
  private autoCombat = false;
  private attackCooldownTimer = 0;
  private mpRegenAccum = 0;

  private stats: PlayerStats;
  private currency = playerBase.startingCurrency;
  private kills = 0;
  private currentFloor = 1;
  private highestUnlockedFloor = 1;
  private floorKills = 0;
  private cultivation: Record<string, number> = createInitialCultivation();
  private playerElement: ElementType = 'kim';
  private attributes = { str: 0, agi: 0, vit: 0, int: 0 };
  private statPoints = 0;
  private enhance = createInitialEnhanceState();
  private gearAffixes: Partial<Record<EquipSlot, GearAffixEntry>> = {};
  private autoPath: GridPoint[] = [];
  private autoPathTimer = 0;
  private autoLastDist = 999;
  private autoStuckTimer = 0;
  private autoSkillIndex = 0;
  private autoCastLockTimer = 0;
  private mpRegenRate = 4.5;
  private inventory: InventorySlot[] = playerBase.startingInventory.map((s) => ({ ...s }));
  private equipment: EquipmentState = { ...playerBase.startingEquipment };
  private quests: QuestProgress[] = createInitialQuests();
  private settings: GameSettings;
  private skillCooldowns: Record<string, number> = {};
  private skillLevels: Record<string, number> = {};
  private equippedSkills: string[] = [...DEFAULT_LOADOUT_IDS];
  private pendingMultiHits: Array<{
    timer: number;
    monster: MonsterEntity;
    skill: SkillDef;
    hitCount: number;
    skillLevel: number;
    skillElement: ElementType;
  }> = [];
  private shieldBuffTimer = 0;
  private shieldReducePct = 0;
  private pendingGroundAoes: Array<{
    timer: number;
    x: number;
    z: number;
    skill: SkillDef;
  }> = [];
  private selectedTarget: MonsterEntity | null = null;

  private floatingTexts: FloatingDamageText[] = [];
  private nextFloatId = 1;
  private lastUiSync = 0;
  private lastChunkSync = 0;
  private lastAutoSave = 0;
  private toastTimer = 0;

  // Combat Spirit Beast state
  private beastX = -1.3;
  private beastZ = 3.2;
  private beastFacing = Math.PI;
  private beastHp = 140;
  private beastMaxHp = 140;
  private beastDeadTimer = 0;
  private beastAttackTimer = 0;
  private beastSummoned = true;
  private beastToggleCd = 0;
  private mountActive = true;

  // Pending telegraphed monster/boss attacks
  private pendingTelegraphs: Array<{
    timer: number;
    x: number;
    z: number;
    radius: number;
    damage: number;
    kind: 'rock_throw' | 'ring_slam';
    monster: MonsterEntity;
  }> = [];
  private toastQueue: string[] = [];
  private saveBlockedOnError = false;
  private pillCooldownTimer = 0;
  private lowFpsStreak = 0;

  // Input sources
  private joystickInput: { x: number; y: number } = { x: 0, y: 0 };
  private readonly keys = new Set<string>();

  constructor(canvas: HTMLCanvasElement) {
    const initialQuality = detectInitialQuality(null);
    this.renderer = new Renderer(canvas, initialQuality);
    const detected = detectInitialQuality(this.renderer.instance.getContext());
    this.renderer.applyQuality(detected);

    this.settings = {
      quality: detected,
      showPerfMonitor: false,
      soundEnabled: true,
    };

    this.lighting = new Lighting(this.sceneManager.scene, detected);
    this.materials = new MaterialManager(this.resources);
    this.models = new ProceduralModels(this.materials, this.resources, this.modelRegistry);
    this.isoCamera = new IsometricCamera(window.innerWidth / Math.max(1, window.innerHeight));
    this.qualityManager = new QualityManager(detected, this.renderer, this.lighting, this.sceneManager);

    this.world = new WorldManager(this.materials, this.models);
    this.sceneManager.scene.add(this.world.root);
    this.sceneManager.scene.add(this.vfx.group);

    this.playerVisual = new PlayerVisualController(this.sceneManager.scene, this.models, this.modelRegistry);

    this.stats = this.computeStats(1, 0, playerBase.baseStats.maxHp, playerBase.baseStats.maxMp);
    this.spawnAllMonsters();

    this.vfx.setBudget(this.qualityManager.getPreset().maxParticles);
    this.vfx.setLowQuality(this.settings.quality === 'LOW');
    this.sceneManager.setFogDistance(this.qualityManager.getPreset().viewDistance);

    this.loop = new GameLoop(this.fixedUpdate, this.renderUpdate);
    this.bindGlobalListeners();
  }

  public async init(onProgress: (pct: number, status: string) => void): Promise<void> {
    onProgress(10, 'Đang đọc dữ liệu lưu IndexedDB...');
    const loadRes = await this.saveManager.loadResult();
    let initialSave: SaveDataV1;
    if (loadRes.status === 'ok') {
      initialSave = loadRes.data;
    } else if (loadRes.status === 'error') {
      this.saveBlockedOnError = true;
      initialSave = createDefaultSave(this.settings.quality);
      this.showToast('Lỗi đọc dữ liệu lưu! Đã tạm khóa tự động ghi đè để bảo vệ save.');
    } else {
      initialSave = createDefaultSave(this.settings.quality);
    }

    const criticalTargets = this.collectCriticalAssets(initialSave);
    onProgress(15, `Đang tải tài nguyên 3D thiết yếu (0/${criticalTargets.length})...`);
    await this.modelRegistry.preloadKeys(
      criticalTargets,
      (loaded, total) => {
        const pct = 15 + Math.round((loaded / Math.max(1, total)) * 65);
        onProgress(pct, `Đang tải mô hình 3D (${loaded}/${total})...`);
      },
      6
    );

    onProgress(82, 'Đang dựng bản đồ Thanh Vân Sơn...');
    this.world.rebuild();
    if (this.modelRegistry.has('player', 'base')) {
      this.playerVisual.dispose();
      this.playerVisual = new PlayerVisualController(this.sceneManager.scene, this.models, this.modelRegistry);
    }

    this.applySaveData(initialSave);

    onProgress(92, 'Đang tối ưu đồ họa di động...');
    this.world.updateChunksAround(this.playerX, this.playerZ, this.qualityManager.getPreset().viewDistance);
    this.isoCamera.snapTo(this.playerX, this.playerZ);
    this.lighting.followTarget(this.playerX, this.playerZ);
    this.syncUI(true);

    onProgress(100, 'Hoàn tất! Khai mở tiên lộ...');
    await this.sleep(50);
    useGameStore.getState().setStatePartial({ ready: true });
    this.loop.start();

    // Preload non-critical assets (higher-tier gear, other floors' monsters) in the background
    void this.modelRegistry.preloadRemaining(3);
  }

  private collectCriticalAssets(saveData: SaveDataV1): AssetTarget[] {
    const targets: AssetTarget[] = [{ category: 'player', key: 'base' }];

    for (const propKey of Object.keys(ASSET_MANIFEST.props)) {
      targets.push({ category: 'props', key: propKey });
    }

    const floorDef = getTowerFloor(saveData.currentFloor ?? 1);
    for (const monsterId of floorDef.monsterIds) {
      targets.push({ category: 'monsters', key: monsterId });
    }

    const eq = saveData.equipment;
    if (eq) {
      const equipPairs: Array<[AssetCategory, string | null | undefined]> = [
        ['outfits', eq.weapon],
        ['outfits', eq.helmet],
        ['outfits', eq.armor],
        ['outfits', eq.boots],
        ['accessories', eq.necklace],
        ['accessories', eq.ring],
        ['artifacts', eq.artifact],
        ['mounts', eq.mount],
        ['spiritBeasts', eq.spirit_beast],
      ];
      for (const [category, key] of equipPairs) {
        if (key) targets.push({ category, key });
      }
    }

    return targets;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }

  private clearMonsters(): void {
    this.selectedTarget = null;
    this.autoPath = [];
    for (let i = 0; i < this.monsters.length; i++) {
      this.sceneManager.scene.remove(this.monsters[i].rig.root);
    }
    this.monsters.length = 0;
  }

  private spawnAllMonsters(): void {
    this.clearMonsters();
    const floorDef = getTowerFloor(this.currentFloor);
    this.world.loadMapForTier(floorDef.tier ?? 1, this.currentFloor);
    this.sceneManager.setAtmosphereColor(floorDef.fogColor);
    this.world.setGroundColor(floorDef.groundColor);

    let idx = 1;
    this.world.mapConfig.spawnGroups.forEach((group, gIdx) => {
      // Pick monster type allowed on this floor while preserving spawn layout
      const chosenId = floorDef.monsterIds.includes(group.monsterId)
        ? group.monsterId
        : floorDef.monsterIds[gIdx % floorDef.monsterIds.length];
      const baseDef = MONSTER_CATALOG[chosenId];
      if (!baseDef) return;
      const scaledDef = scaleMonsterForFloor(baseDef, floorDef);

      const extraPerGroup = Math.floor(floorDef.monsterCountBonus / Math.max(1, this.world.mapConfig.spawnGroups.length));
      const groupCount = Math.min(7, group.count + extraPerGroup);
      for (let i = 0; i < groupCount; i++) {
        const angle = (i / Math.max(1, groupCount)) * Math.PI * 2;
        const r = groupCount === 1 ? 0 : group.spread * (0.55 + Math.min(0.45, extraPerGroup * 0.08));
        const sx = group.x + Math.cos(angle) * r;
        const sz = group.z + Math.sin(angle) * r;
        const rig = this.models.createMonsterRig(scaledDef);
        const entity = new MonsterEntity(`m_${this.currentFloor}_${idx++}_${scaledDef.id}`, scaledDef, rig, sx, sz);
        this.monsters.push(entity);
        this.sceneManager.scene.add(rig.root);
      }
    });
    // Spawn a towering Floor Boss every 10th floor (10, 20, 30, ..., 300)
    if (floorDef.isBossFloor) {
      const bossBase = MONSTER_CATALOG['thiet_giap_yeu'];
      if (bossBase) {
        const bossDef = createFloorBossDef(bossBase, floorDef);
        const bossRig = this.models.createMonsterRig(bossDef);
        const bossEnt = new MonsterEntity(`boss_f${this.currentFloor}`, bossDef, bossRig, 0, -13);
        this.monsters.push(bossEnt);
        this.sceneManager.scene.add(bossRig.root);
      }
    }
  }

  public goToFloor(floor: number): void {
    const targetFloor = Math.max(1, Math.floor(floor));
    if (targetFloor > this.highestUnlockedFloor) {
      this.showToast(`Cần hạ đủ quái ở tầng ${this.highestUnlockedFloor} để mở tầng ${targetFloor}!`);
      return;
    }
    this.audio.unlock();
    this.currentFloor = targetFloor;
    this.floorKills = 0;
    const floorDef = getTowerFloor(targetFloor);
    this.world.loadMapForTier(floorDef.tier ?? 1, targetFloor);
    this.playerX = this.world.mapConfig.playerSpawn.x;
    this.playerZ = this.world.mapConfig.playerSpawn.z;
    this.clickMoveTarget = null;
    this.clickMovePath = [];
    this.stats.hp = this.stats.maxHp;
    this.stats.mp = this.stats.maxMp;
    this.playerDead = false;
    this.clickMoveTarget = null;
    this.clickMovePath = [];
    this.spawnAllMonsters();
    this.isoCamera.snapTo(this.playerX, this.playerZ);
    this.vfx.spawnRing(this.playerX, this.playerZ, '#5cf2cb', 4.5, 0.55);
    this.showToast(`Đã tiến vào ${this.world.mapConfig.name} · Tầng ${floorDef.floor}`);
    void this.saveNow(true);
    this.syncUI(true);
  }

  public setPlayerElement(el: ElementType): void {
    this.audio.unlock();
    this.playerElement = el;
    this.showToast(`Đã đổi Ngũ Hành bản mệnh sang hệ ${ELEMENTS[el].label}`);
    void this.saveNow(true);
    this.syncUI(true);
  }

  public allocateStat(stat: 'str' | 'agi' | 'vit' | 'int'): void {
    this.audio.unlock();
    if (this.statPoints <= 0) {
      this.showToast('Không còn điểm Tiềm Năng!');
      return;
    }
    this.statPoints -= 1;
    this.attributes[stat] += 1;
    this.stats = this.computeStats(this.stats.level, this.stats.exp, this.stats.hp, this.stats.mp);
    void this.saveNow(false);
    this.syncUI(true);
  }

  public resetAttributes(): void {
    const refunded =
      this.attributes.str + this.attributes.agi + this.attributes.vit + this.attributes.int;
    if (refunded <= 0) return;
    this.statPoints += refunded;
    this.attributes = { str: 0, agi: 0, vit: 0, int: 0 };
    this.stats = this.computeStats(this.stats.level, this.stats.exp, this.stats.hp, this.stats.mp);
    this.showToast(`Đã tẩy điểm! Hoàn lại ${refunded} điểm Tiềm Năng.`);
    void this.saveNow(true);
    this.syncUI(true);
  }

  public enhanceSlot(slotKey: keyof EquipmentState): void {
    this.audio.unlock();
    const curLv = this.enhance[slotKey] ?? 0;
    if (curLv >= MAX_ENHANCE_LEVEL) {
      this.showToast(`Ô trang bị đã đạt tối đa +${MAX_ENHANCE_LEVEL}!`);
      return;
    }
    const itemId = this.equipment[slotKey];
    const itemTier = itemId ? getItemDef(itemId)?.tier ?? 1 : 1;
    const cost = getEnhanceCost(curLv, itemTier);
    if (this.currency < cost) {
      this.showToast(`Cần ${cost} Lượng để cường hóa +${curLv + 1}!`);
      return;
    }
    this.currency -= cost;
    const rate = Math.round(getEnhanceSuccessRate(curLv) * 100);
    const res = attemptEnhance(curLv);
    this.enhance[slotKey] = res.nextLevel;
    this.stats = this.computeStats(this.stats.level, this.stats.exp, this.stats.hp, this.stats.mp);
    if (res.success) {
      this.audio.playLevelUp();
      this.vfx.spawnRing(this.playerX, this.playerZ, '#ffd84d', 3.4, 0.45);
      this.showToast(`✨ Cường hóa thành công (+${res.nextLevel}, tỷ lệ ${rate}%)!`);
    } else {
      this.showToast(`Cường hóa thất bại → +${res.nextLevel} (không mất đồ)`);
    }
    void this.saveNow(true);
    this.syncUI(true);
  }

  public reforgeSlot(slotKey: keyof EquipmentState): void {
    this.audio.unlock();
    const itemId = this.equipment[slotKey];
    if (!itemId) {
      this.showToast('Ô trang bị đang trống!');
      return;
    }
    const itemTier = getItemDef(itemId)?.tier ?? 1;
    const cost = getReforgeCost(itemTier);
    if (this.currency < cost) {
      this.showToast(`Cần ${cost} Lượng để tẩy luyện dòng phụ!`);
      return;
    }
    this.currency -= cost;
    const rolled = rollGearAffix(itemTier);
    this.gearAffixes[slotKey] = rolled;
    this.stats = this.computeStats(this.stats.level, this.stats.exp, this.stats.hp, this.stats.mp);
    const meta = AFFIX_RARITY_META[rolled.rarity];
    const summary = formatAffixSummary(rolled);
    this.audio.playLevelUp();
    this.vfx.spawnRing(this.playerX, this.playerZ, meta.color, 3.0, 0.4);
    this.showToast(
      summary ? `↻ Tẩy luyện [${meta.label}]: ${summary}` : `↻ Tẩy luyện: [${meta.label}]`
    );
    void this.saveNow(true);
    this.syncUI(true);
  }

  public upgradeManual(manualId: string): void {
    this.audio.unlock();
    const def = CULTIVATION_MANUALS.find((m) => m.id === manualId);
    if (!def) return;
    if (!isManualUnlocked(def, this.stats.level)) {
      this.showToast(`Cần đạt Lv.${def.unlockLevel ?? 1} để lĩnh ngộ ${def.name}!`);
      return;
    }
    const curLv = this.cultivation[manualId] ?? 1;
    const allowedMax = getMaxAllowedManualLevel(def, this.stats.level);
    if (curLv >= def.maxLevel) {
      this.showToast(`${def.name} đã đạt viên mãn (Cấp ${def.maxLevel})!`);
      return;
    }
    if (curLv >= allowedMax) {
      this.showToast(`Cần lên Lv.${this.stats.level + 1} để nâng tiếp ${def.name}!`);
      return;
    }
    const cost = getManualUpgradeCost(def, curLv);
    if (this.currency < cost) {
      this.showToast(`Cần ${cost} Lượng để nâng cấp ${def.name}!`);
      return;
    }
    this.currency -= cost;
    this.cultivation[manualId] = curLv + 1;
    this.stats = this.computeStats(this.stats.level, this.stats.exp, this.stats.hp, this.stats.mp);
    this.audio.playLevelUp();
    this.vfx.spawnRing(this.playerX, this.playerZ, '#ffd84d', 3.4, 0.45);
    this.showToast(`Nâng cấp ${def.name} → Cấp ${curLv + 1}!`);
    void this.saveNow(true);
    this.syncUI(true);
  }

  public buyShopItem(itemId: string): void {
    this.audio.unlock();
    const def = getItemDef(itemId);
    if (!def || typeof def.price !== 'number') return;
    if (this.currency < def.price) {
      this.showToast(`Không đủ Lượng! Cần ${def.price} Lượng.`);
      return;
    }
    this.currency -= def.price;
    this.inventory = addItemToInventory(this.inventory, itemId, 1);
    this.audio.playHeal();
    this.showToast(`Đã mua ${def.name} (-${def.price} Lượng)`);
    void this.saveNow(false);
    this.syncUI(true);
  }

  private computeStats(level: number, exp: number, curHp?: number, curMp?: number): PlayerStats {
    const base = playerBase.baseStats;
    const eq = computeEquipmentBonuses(this.equipment, this.enhance);
    const affixBonus = computeAffixBonuses(this.gearAffixes);
    const setBonus = computeSetBonuses(this.equipment);
    const flyingMount = this.playerVisual?.isFlyingMount() ?? false;
    const combinedEq = {
      maxHp: eq.maxHp + affixBonus.maxHp,
      maxMp: eq.maxMp + affixBonus.maxMp,
      attack: eq.attack + affixBonus.attack,
      defense: eq.defense + affixBonus.defense,
      critChance: eq.critChance + affixBonus.critChance,
      moveSpeed: eq.moveSpeed + affixBonus.moveSpeed + (flyingMount ? 0.9 : 0),
    };
    const fullRealm = getFullRealmByLevel(level);
    const realm = fullRealm.realm;
    const mult = fullRealm.effectiveMult;
    const cult = computeCultivationBonuses(this.cultivation);

    this.mpRegenRate = 4.5 + (cult.mpRegen + this.attributes.int * 1.5) * Math.max(1, mult * 0.35);
    const maxHp = Math.round(
      ((base.maxHp * mult) + combinedEq.maxHp) * (1 + cult.maxHpPct + setBonus.maxHpPct + this.attributes.vit * 0.07)
    );
    const maxMp = Math.round(
      ((base.maxMp * mult) + combinedEq.maxMp) * (1 + cult.maxMpPct + this.attributes.int * 0.08)
    );
    const beastTier = this.equipment.spirit_beast ? (getItemDef(this.equipment.spirit_beast)?.tier ?? 1) : 1;
    this.beastMaxHp = Math.round(110 * mult * (1 + beastTier * 0.18));
    if (this.beastHp > this.beastMaxHp) this.beastHp = this.beastMaxHp;
    this.playerVisual?.setRealmVisual(realm.tier);

    const levelAtkSpeedBonus = Math.min(
      0.55,
      Math.max(0, level - 1) * 0.012 + Math.max(0, realm.tier - 1) * 0.04 + this.attributes.agi * 0.005
    );

    return {
      level,
      realmTier: realm.tier,
      realmName: fullRealm.fullName,
      realmColor: realm.color,
      exp,
      expToNext: Math.round(calculateExpToNext(level) * Math.max(1, mult * 0.42)),
      hp: Math.min(maxHp, curHp ?? maxHp),
      maxHp,
      mp: Math.min(maxMp, curMp ?? maxMp),
      maxMp,
      attack: Math.round(
        ((base.attack * mult) + combinedEq.attack) * (1 + cult.attackPct + setBonus.attackPct + this.attributes.str * 0.06)
      ),
      defense: Math.round(
        ((base.defense * mult) + combinedEq.defense) * (1 + cult.defensePct + setBonus.defensePct + this.attributes.vit * 0.03)
      ),
      critChance: Math.min(0.9, base.critChance + combinedEq.critChance + cult.critChance + this.attributes.agi * 0.008),
      critMultiplier: base.critMultiplier + (realm.tier - 1) * 0.14,
      moveSpeed: Math.min(9.5, base.moveSpeed + combinedEq.moveSpeed + cult.moveSpeed + this.attributes.agi * 0.08),
      attackRange: base.attackRange + (flyingMount ? 1.5 : 0),
      attackCooldown: Math.max(
        0.42,
        Number((base.attackCooldown / (1 + levelAtkSpeedBonus + cult.attackSpeedPct)).toFixed(3))
      ),
    };
  }

  public toggleMount(): void {
    this.audio.unlock();
    if (!this.equipment.mount) {
      this.showToast('Chưa trang bị Thú Cưỡi!');
      return;
    }
    this.mountActive = !this.mountActive;
    this.syncVisualEquipment();
    this.stats = this.computeStats(this.stats.level, this.stats.exp, this.stats.hp, this.stats.mp);
    this.vfx.spawnRing(this.playerX, this.playerZ, '#f4df9d', 2.0, 0.4);
    this.showToast(this.mountActive ? 'Đã lên Thú Cưỡi!' : 'Đã xuống Thú Cưỡi.');
    this.syncUI(true);
  }

  private syncVisualEquipment(): void {
    const activeEquip: EquipmentState = {
      ...this.equipment,
      mount: this.mountActive ? this.equipment.mount : null,
    };
    this.playerVisual.syncEquipment(activeEquip);

    // If any equipped GLB hasn't been background-loaded yet, fetch it on demand and refresh visuals.
    const pendingPairs: Array<[AssetCategory, string | null | undefined]> = [
      ['outfits', activeEquip.weapon],
      ['outfits', activeEquip.helmet],
      ['outfits', activeEquip.armor],
      ['outfits', activeEquip.boots],
      ['accessories', activeEquip.necklace],
      ['accessories', activeEquip.ring],
      ['artifacts', activeEquip.artifact],
      ['mounts', activeEquip.mount],
      ['spiritBeasts', activeEquip.spirit_beast],
    ];
    for (const [category, key] of pendingPairs) {
      if (key && this.modelRegistry.hasManifestEntry(category, key) && !this.modelRegistry.has(category, key)) {
        void this.modelRegistry.loadOne(category, key).then((loaded) => {
          if (loaded) {
            this.playerVisual.syncEquipment({
              ...this.equipment,
              mount: this.mountActive ? this.equipment.mount : null,
            });
          }
        });
      }
    }
  }

  public toggleSpiritBeast(): void {
    this.audio.unlock();
    if (!this.equipment.spirit_beast) {
      this.showToast('Chưa trang bị Linh Thú!');
      return;
    }
    if (this.beastToggleCd > 0) return;
    this.beastToggleCd = 5.0;
    this.beastSummoned = !this.beastSummoned;
    if (this.beastSummoned) {
      this.beastX = this.playerX - 1.3;
      this.beastZ = this.playerZ - 0.8;
      this.beastHp = this.beastMaxHp;
      this.beastDeadTimer = 0;
      this.vfx.spawnRing(this.beastX, this.beastZ, '#5cf2cb', 2.0, 0.45);
      this.showToast('Đã triệu hồi Linh Thú xuất chiến!');
    } else {
      this.vfx.spawnBurst(this.beastX, 0.8, this.beastZ, '#5cf2cb', 10, 3.0);
      this.showToast('Đã thu hồi Linh Thú.');
    }
    this.syncUI(true);
  }

  private bindGlobalListeners(): void {
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.renderer.instance.domElement.addEventListener('pointerdown', this.onCanvasPointerDown);
    window.addEventListener('online', this.onConnectivityChange);
    window.addEventListener('offline', this.onConnectivityChange);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('pagehide', this.onPageHide);
    useGameStore.getState().setStatePartial({ offline: !navigator.onLine });
  }

  private onCanvasPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (this.playerDead || useGameStore.getState().activePanel !== 'none') return;
    if (e.pointerType === 'touch' && e.clientX <= window.innerWidth * 0.45 && e.clientY >= window.innerHeight * 0.45) {
      return;
    }

    this.audio.unlock();
    this.scratchNdc.set(
      (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1,
      -(e.clientY / Math.max(1, window.innerHeight)) * 2 + 1
    );
    this.raycaster.setFromCamera(this.scratchNdc, this.isoCamera.camera);
    if (!this.raycaster.ray.intersectPlane(this.groundPlane, this.scratchHit)) return;

    // Check if user clicked on an alive monster first
    let clickedMonster: MonsterEntity | null = null;
    let bestDist = 1.8;
    for (let i = 0; i < this.monsters.length; i++) {
      const m = this.monsters[i];
      if (!m.isAlive()) continue;
      const d = Math.hypot(m.x - this.scratchHit.x, m.z - this.scratchHit.z);
      if (d < bestDist) {
        bestDist = d;
        clickedMonster = m;
      }
    }

    if (clickedMonster) {
      this.selectedTarget = clickedMonster;
      const distToPlayer = Math.hypot(clickedMonster.x - this.playerX, clickedMonster.z - this.playerZ);
      this.vfx.spawnRing(clickedMonster.x, clickedMonster.z, '#ff6b6b', 1.3, 0.35);
      if (distToPlayer <= this.stats.attackRange) {
        this.clickMoveTarget = null;
        this.clickMovePath = [];
        this.triggerBasicAttack();
        return;
      }
      const resolved = this.world.resolveCollision(clickedMonster.x, clickedMonster.z, GAME_CONFIG.WORLD.PLAYER_RADIUS);
      this.clickMoveTarget = resolved;
      this.clickMovePath = this.world.findPath(this.playerX, this.playerZ, resolved.x, resolved.z);
      return;
    }

    const resolved = this.world.resolveCollision(
      this.scratchHit.x,
      this.scratchHit.z,
      GAME_CONFIG.WORLD.PLAYER_RADIUS
    );
    this.clickMoveTarget = resolved;
    this.clickMovePath = this.world.findPath(this.playerX, this.playerZ, resolved.x, resolved.z);
    this.vfx.spawnRing(resolved.x, resolved.z, '#5cf2cb', 1.25, 0.32);
  };

  private onResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.resize(w, h);
    this.isoCamera.setAspect(w, h);
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    const key = e.key.toLowerCase();
    this.keys.add(key);
    if (key === ' ') this.triggerBasicAttack();
    if (key >= '1' && key <= '9') {
      const sid = this.equippedSkills[Number(key) - 1];
      if (sid) this.useSkill(sid);
    }
    if (key === '0') {
      const sid = this.equippedSkills[9];
      if (sid) this.useSkill(sid);
    }
    if (key === 'f') this.toggleAutoCombat();
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.key.toLowerCase());
  };

  private onConnectivityChange = (): void => {
    useGameStore.getState().setStatePartial({ offline: !navigator.onLine });
    this.showToast(navigator.onLine ? 'Đã kết nối lại mạng' : 'Đang chơi chế độ Offline');
  };

  private onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') {
      void this.saveNow(true);
    }
  };

  private onPageHide = (): void => {
    void this.saveNow(true);
  };

  public setJoystickInput(x: number, y: number): void {
    this.joystickInput.x = x;
    this.joystickInput.y = y;
  }

  public toggleAutoCombat(): void {
    this.audio.unlock();
    this.autoCombat = !this.autoCombat;
    this.autoPath = [];
    this.autoPathTimer = 0;
    if (!this.autoCombat) {
      this.selectedTarget = null;
    }
    this.showToast(this.autoCombat ? 'Đã bật Tự Động Chiến Đấu' : 'Đã tắt Tự Động Chiến Đấu');
    this.syncUI(true);
  }

  public setActivePanel(panel: ActivePanel): void {
    this.audio.unlock();
    const cur = useGameStore.getState().activePanel;
    useGameStore.getState().setStatePartial({ activePanel: cur === panel ? 'none' : panel });
  }

  public setQuality(level: QualityLevel): void {
    this.settings.quality = level;
    this.qualityManager.setLevel(level);
    this.vfx.setBudget(this.qualityManager.getPreset().maxParticles);
    this.vfx.setLowQuality(level === 'LOW');
    this.showToast(`Chất lượng đồ họa: ${level}`);
    void this.saveNow(true);
    this.syncUI(true);
  }

  public togglePerfMonitor(): void {
    this.settings.showPerfMonitor = !this.settings.showPerfMonitor;
    this.syncUI(true);
  }

  public toggleSound(): void {
    this.settings.soundEnabled = !this.settings.soundEnabled;
    this.audio.setEnabled(this.settings.soundEnabled);
    this.syncUI(true);
  }

  public adjustZoom(delta: number): void {
    this.isoCamera.adjustZoom(delta);
  }

  public respawnPlayer(): void {
    this.playerDead = false;
    this.playerVisual.triggerRevive();
    this.playerX = this.world.mapConfig.playerSpawn.x;
    this.playerZ = this.world.mapConfig.playerSpawn.z;
    this.clickMoveTarget = null;
    this.clickMovePath = [];
    this.stats.hp = this.stats.maxHp;
    this.stats.mp = this.stats.maxMp;
    this.selectedTarget = null;
    this.autoPath = [];
    this.autoCombat = false;
    this.vfx.spawnRing(this.playerX, this.playerZ, '#62f295', 3.5, 0.5);
    this.showToast('Đã hồi sinh tại Thanh Vân Sơn');
    this.syncUI(true);
  }

  public sellInventoryItem(itemId: string): void {
    const def = getItemDef(itemId);
    if (!def) return;
    const slot = this.inventory.find((s) => s.itemId === itemId);
    if (!slot || slot.quantity <= 0) return;
    const sellPrice = Math.max(8, Math.round((def.price ?? 40) * 0.45));
    this.inventory = removeItemFromInventory(this.inventory, itemId, 1);
    this.currency += sellPrice;
    this.showToast(`Đã bán ${def.name} (+${sellPrice} Lượng)`);
    void this.saveNow(false);
    this.syncUI(true);
  }

  public useInventoryItem(itemId: string): void {
    const def = getItemDef(itemId);
    if (!def) return;
    if (def.type === 'consumable') {
      if ((def.healHp || def.healHpPct || def.healMp || def.healMpPct) && this.pillCooldownTimer > 0) {
        this.showToast(`Đan hồi phục đang hồi chiêu (${this.pillCooldownTimer.toFixed(1)}s)`);
        return;
      }
      if (!def.gainExp && def.healHp && this.stats.hp >= this.stats.maxHp && !def.healMp) {
        this.showToast('Sinh lực đã đầy');
        return;
      }
      if (!def.gainExp && def.healMp && this.stats.mp >= this.stats.maxMp && !def.healHp) {
        this.showToast('Linh lực đã đầy');
        return;
      }
      this.inventory = removeItemFromInventory(this.inventory, itemId, 1);
      if (def.healHp || def.healHpPct) {
        this.pillCooldownTimer = 8.0;
        const amt = Math.max(def.healHp ?? 0, Math.round(this.stats.maxHp * (def.healHpPct ?? 0)));
        this.stats.hp = Math.min(this.stats.maxHp, this.stats.hp + amt);
        this.spawnFloatingText(this.playerX, 2.3, this.playerZ, `+${amt} HP`, '#62f295', false);
      }
      if (def.healMp || def.healMpPct) {
        this.pillCooldownTimer = 8.0;
        const amt = Math.max(def.healMp ?? 0, Math.round(this.stats.maxMp * (def.healMpPct ?? 0)));
        this.stats.mp = Math.min(this.stats.maxMp, this.stats.mp + amt);
        this.spawnFloatingText(this.playerX, 2.6, this.playerZ, `+${amt} MP`, '#5cc8ff', false);
      }
      if (def.gainExp) {
        this.spawnFloatingText(this.playerX, 2.9, this.playerZ, `+${def.gainExp} EXP`, '#ffd84d', true);
        this.grantExp(def.gainExp);
      }
      this.audio.playHeal();
      this.vfx.spawnBurst(this.playerX, 1.2, this.playerZ, '#62f295', 10, 2.8);
      void this.saveNow(false);
      this.syncUI(true);
      return;
    }

    const res = equipItem(this.inventory, this.equipment, itemId);
    if (res.slot) {
      this.inventory = res.inventory;
      this.equipment = res.equipment;
      let affixNote = '';
      if (!this.gearAffixes[res.slot]) {
        const rolled = rollGearAffix(def.tier ?? 1);
        this.gearAffixes[res.slot] = rolled;
        if (rolled.rarity !== 'common') {
          affixNote = ` [${AFFIX_RARITY_META[rolled.rarity].label}]`;
        }
      }
      if (res.slot === 'mount') this.mountActive = true;
      this.stats = this.computeStats(this.stats.level, this.stats.exp, this.stats.hp, this.stats.mp);
      this.syncVisualEquipment();
      this.vfx.spawnRing(this.playerX, this.playerZ, '#ffd84d', 2.8, 0.42);
      this.showToast(`Đã trang bị ${def.name}${affixNote}`);
      void this.saveNow(false);
      this.syncUI(true);
    }
  }

  public unequipSlot(slot: EquipSlot): void {
    const res = unequipItem(this.inventory, this.equipment, slot);
    if (!res.removedId) return;
    this.inventory = res.inventory;
    this.equipment = res.equipment;
    this.stats = this.computeStats(this.stats.level, this.stats.exp, this.stats.hp, this.stats.mp);
    this.syncVisualEquipment();
    const def = getItemDef(res.removedId);
    this.showToast(`Đã gỡ ${def?.name ?? 'trang bị'} vào túi đồ`);
    void this.saveNow(false);
    this.syncUI(true);
  }

  public claimQuest(questId: string): void {
    const qp = this.quests.find((q) => q.questId === questId);
    const def = getQuestDef(questId);
    if (!qp || !def || !qp.completed || qp.claimed) return;

    qp.claimed = true;
    this.currency += def.currencyReward;
    this.grantExp(def.expReward);
    if (def.itemRewardId) {
      this.inventory = addItemToInventory(this.inventory, def.itemRewardId, 1);
    }
    this.showToast(`Hoàn thành: ${def.title}`);
    this.audio.playLevelUp();
    void this.saveNow(true);
    this.syncUI(true);
  }

  public triggerBasicAttack(): void {
    this.audio.unlock();
    if (this.playerDead || this.attackCooldownTimer > 0) return;

    const target = this.getValidTarget(this.stats.attackRange + 0.8) ?? this.findNearestMonster(this.stats.attackRange + 1.2);
    if (target) {
      this.selectedTarget = target;
      this.playerFacing = Math.atan2(target.x - this.playerX, target.z - this.playerZ);
    }

    const castSpeedScale = Math.max(1, playerBase.baseStats.attackCooldown / Math.max(0.42, this.stats.attackCooldown));
    this.attackCooldownTimer = this.stats.attackCooldown;
    this.autoCastLockTimer = Math.max(this.autoCastLockTimer, Math.max(0.32, 0.52 / castSpeedScale));
    this.playerVisual.triggerCast(false, castSpeedScale);
    this.audio.playAttack();

    const dirX = Math.sin(this.playerFacing);
    const dirZ = Math.cos(this.playerFacing);
    const startX = this.playerX + dirX * 0.7;
    const startZ = this.playerZ + dirZ * 0.7;

    this.vfx.spawnBurst(startX, 1.25, startZ, '#8ff2d8', 4, 2.2);

    if (target && Math.hypot(target.x - this.playerX, target.z - this.playerZ) <= this.stats.attackRange + 1.4) {
      this.vfx.spawnProjectile(
        startX,
        1.25,
        startZ,
        dirX,
        dirZ,
        '#8ff2d8',
        23,
        1.05,
        0.9,
        () => (target.isAlive() ? { x: target.x, y: 1.2, z: target.z } : null),
        () => {
          if (!target.isAlive()) return;
          this.vfx.spawnImpact(target.x, target.z, '#8ff2d8', this.playerElement, 1.2, false);
          const dmg = calculateDamage(
            this.stats.attack,
            target.def.defense,
            this.stats.critChance,
            this.stats.critMultiplier
          );
          this.applyDamageToMonster(target, dmg.amount, dmg.isCrit, '#ffffff');
        }
      );
    } else {
      this.vfx.spawnProjectile(
        startX,
        1.25,
        startZ,
        dirX,
        dirZ,
        '#8ff2d8',
        23,
        1.05,
        Math.max(0.35, this.stats.attackRange / 23)
      );
    }
  }

  public equipSkillToSlot(skillId: string, slotIndex: number): void {
    if (slotIndex < 0 || slotIndex >= 10) return;
    const skill = SKILLS.find((s) => s.id === skillId);
    if (!skill) return;
    if (!isSkillUnlocked(skill, this.stats.realmTier)) {
      this.showToast('Chưa đạt cảnh giới để dùng kỹ năng này!');
      return;
    }
    const existingIdx = this.equippedSkills.indexOf(skillId);
    if (existingIdx >= 0) {
      const prev = this.equippedSkills[slotIndex];
      this.equippedSkills[slotIndex] = skillId;
      if (prev) this.equippedSkills[existingIdx] = prev;
    } else {
      this.equippedSkills[slotIndex] = skillId;
    }
    this.showToast(`Đã gắn ${skill.name} vào Ô ${slotIndex + 1}`);
    void this.saveNow(true);
    this.syncUI(true);
  }

  public upgradeSkill(skillId: string): void {
    this.audio.unlock();
    const skill = SKILLS.find((s) => s.id === skillId);
    if (!skill) return;
    if (!isSkillUnlocked(skill, this.stats.realmTier)) {
      this.showToast('Chưa đạt cảnh giới để nâng cấp kỹ năng này!');
      return;
    }
    const curLv = this.skillLevels[skillId] ?? 1;
    if (curLv >= MAX_SKILL_LEVEL) {
      this.showToast(`${skill.name} đã đạt cấp tối đa (${MAX_SKILL_LEVEL})!`);
      return;
    }
    const cost = getSkillUpgradeCost(skill, curLv);
    if (this.currency < cost) {
      this.showToast(`Cần ${cost} Lượng để nâng cấp ${skill.name}!`);
      return;
    }
    this.currency -= cost;
    const nextLv = curLv + 1;
    this.skillLevels[skillId] = nextLv;
    this.audio.playLevelUp();
    this.vfx.spawnRing(this.playerX, this.playerZ, skill.color, 3.2, 0.45);
    const hits = getSkillHitCount(skill, nextLv);
    const prevStage = getSkillMasteryStage(curLv);
    const nextStage = getSkillMasteryStage(nextLv);
    if (nextStage.tier > prevStage.tier) {
      this.showToast(`${skill.name} đột phá ${nextStage.name} (Cấp ${nextLv} · ${hits} đòn)!`);
    } else {
      this.showToast(`${skill.name} → Cấp ${nextLv} (${nextStage.name} · ${hits} đòn)!`);
    }
    void this.saveNow(true);
    this.syncUI(true);
  }

  public useSkill(skillId: string): void {
    this.audio.unlock();
    if (this.playerDead) return;
    const skill = SKILLS.find((s) => s.id === skillId);
    if (!skill) return;

    if ((this.skillCooldowns[skill.id] ?? 0) > 0) {
      return;
    }
    if (!canUseSkill(skill, this.stats.mp, this.skillCooldowns)) {
      this.showToast('Không đủ Linh Lực!');
      return;
    }

    const skillElement = getSkillElement(skill, this.playerElement);

    if (skill.targetType === 'self_heal') {
      this.stats.mp -= skill.manaCost;
      this.skillCooldowns[skill.id] = skill.cooldown;
      const healAmt = Math.max(skill.flatBonus, Math.round(this.stats.maxHp * 0.25));
      this.stats.hp = Math.min(this.stats.maxHp, this.stats.hp + healAmt);
      this.audio.playHeal();
      this.vfx.spawnCastCharge(this.playerX, this.playerZ, skill.color);
      this.vfx.spawnRing(this.playerX, this.playerZ, skill.color, 3.0, 0.52);
      this.vfx.spawnBurst(this.playerX, 1.1, this.playerZ, skill.color, 16, 3.0);
      this.spawnFloatingText(this.playerX, 2.35, this.playerZ, `+${healAmt}`, skill.color, false);
      this.syncUI(true);
      return;
    }

    if (skill.targetType === 'buff') {
      this.stats.mp -= skill.manaCost;
      this.skillCooldowns[skill.id] = skill.cooldown;
      this.shieldBuffTimer = skill.buffDuration ?? 6.0;
      this.shieldReducePct = skill.buffDamageReducePct ?? 0.35;
      this.audio.playHeal();
      this.vfx.spawnCastCharge(this.playerX, this.playerZ, skill.color);
      this.vfx.spawnRing(this.playerX, this.playerZ, skill.color, 2.8, 0.5);
      this.vfx.spawnBurst(this.playerX, 1.2, this.playerZ, skill.color, 14, 3.0);
      this.spawnFloatingText(this.playerX, 2.35, this.playerZ, `Hộ Thuẫn ${Math.round(this.shieldReducePct * 100)}%`, skill.color, false);
      this.syncUI(true);
      return;
    }

    const projType = skill.projectileType ?? 'homing';
    const target = this.getValidTarget(skill.range) ?? this.findNearestMonster(skill.range);
    if (!target && projType !== 'straight' && projType !== 'ground_aoe') {
      this.showToast('Không có mục tiêu trong tầm!');
      return;
    }

    if (target) {
      this.selectedTarget = target;
      this.playerFacing = Math.atan2(target.x - this.playerX, target.z - this.playerZ);
    }

    const castSpeedScale = Math.max(1, playerBase.baseStats.attackCooldown / Math.max(0.42, this.stats.attackCooldown));
    const windup = projType === 'ground_aoe' ? 0 : Math.min(0.2, 0.1 + (skill.unlockRealm ?? 1) * 0.015);
    this.stats.mp -= skill.manaCost;
    this.skillCooldowns[skill.id] = skill.cooldown;
    this.autoCastLockTimer = Math.max(
      this.autoCastLockTimer,
      Math.max(0.4, 0.65 / castSpeedScale) + (skill.castDelay ?? 0) + windup
    );
    this.playerVisual.triggerCast(true, castSpeedScale);
    this.audio.playSkill();
    this.vfx.spawnCastCharge(this.playerX, this.playerZ, skill.color);
    const prepDirX = Math.sin(this.playerFacing);
    const prepDirZ = Math.cos(this.playerFacing);
    this.vfx.spawnBurst(this.playerX + prepDirX * 0.7, 1.25, this.playerZ + prepDirZ * 0.7, skill.color, 6, 2.4);

    const skillLv = this.skillLevels[skill.id] ?? 1;
    const hitCount = getSkillHitCount(skill, skillLv);
    const lvScale = getSkillLevelDamageFactor(skillLv) / hitCount;

    const applyHit = (m: MonsterEntity) => {
      if (!m.isAlive()) return;
      const dmg = calculateSkillDamage(
        this.stats.attack * lvScale,
        m.def.defense,
        this.stats.critChance,
        this.stats.critMultiplier,
        skill
      );
      this.applyDamageToMonster(m, dmg.amount, dmg.isCrit, skill.color, skillElement);
      for (let h = 1; h < hitCount; h++) {
        this.pendingMultiHits.push({
          timer: h * 0.075,
          monster: m,
          skill,
          hitCount,
          skillLevel: skillLv,
          skillElement,
        });
      }
    };

    const explodeAt = (cx: number, cz: number, radius: number) => {
      this.vfx.spawnImpact(cx, cz, skill.color, skillElement, radius, true);
      const hits = selectTargetsInRadius(this.monsters, cx, cz, radius);
      for (let i = 0; i < hits.length; i++) {
        applyHit(hits[i]);
      }
    };

    if (projType === 'instant' && target) {
      const impactRadius = skill.aoeRadius > 0 ? skill.aoeRadius : 1.4;
      this.vfx.schedule(windup, () => {
        this.vfx.spawnLightningBeam(target.x, target.z, skill.color);
        this.vfx.spawnImpact(target.x, target.z, skill.color, skillElement, impactRadius, true);
        if (skill.aoeRadius > 0) {
          const hits = selectTargetsInRadius(this.monsters, target.x, target.z, skill.aoeRadius);
          for (let i = 0; i < hits.length; i++) {
            applyHit(hits[i]);
          }
        } else {
          applyHit(target);
        }
      });
      const chainTargets = pickChainTargets(target, this.monsters, skill.chainCount ?? 0, skill.chainRange ?? 5);
      let prevX = target.x;
      let prevZ = target.z;
      for (let i = 0; i < chainTargets.length; i++) {
        const ct = chainTargets[i];
        const fromX = prevX;
        const fromZ = prevZ;
        const hopDelay = windup + 0.06 * (i + 1);
        this.vfx.schedule(hopDelay, () => {
          this.vfx.spawnArc(fromX, fromZ, ct.x, ct.z, skill.color);
          this.vfx.spawnLightningBeam(ct.x, ct.z, skill.color);
          this.vfx.spawnImpact(ct.x, ct.z, skill.color, skillElement, 1.4, false);
          applyHit(ct);
        });
        prevX = ct.x;
        prevZ = ct.z;
      }
      this.syncUI(true);
      return;
    }

    const dirX = Math.sin(this.playerFacing);
    const dirZ = Math.cos(this.playerFacing);

    if (projType === 'ground_aoe') {
      const tx = target ? target.x : this.playerX + dirX * Math.min(skill.range, 7.5);
      const tz = target ? target.z : this.playerZ + dirZ * Math.min(skill.range, 7.5);
      const delay = Math.max(0.05, skill.castDelay ?? 0.45);
      const radius = skill.explodeRadius || skill.aoeRadius || 3.5;
      this.vfx.spawnTelegraphRing(tx, tz, '#ff5a3c', radius, delay);
      this.pendingGroundAoes.push({ timer: delay, x: tx, z: tz, skill });
      this.syncUI(true);
      return;
    }

    const speed = skill.projectileSpeed ?? 24;
    const maxLife = Math.max(0.4, (skill.range + 1.5) / speed);
    const angles = getSpreadAngles(skill);
    const explodeRadius = skill.explodeRadius ?? 0;

    if (projType === 'straight') {
      for (let i = 0; i < angles.length; i++) {
        this.vfx.schedule(windup + i * 0.02, () => {
          this.vfx.spawnSkillProjectile({
            fromX: this.playerX + dirX * 0.7,
            fromY: 1.25,
            fromZ: this.playerZ + dirZ * 0.7,
            dirX,
            dirZ,
            spreadRad: angles[i],
            color: skill.color,
            speed,
            scale: explodeRadius > 0 ? 1.45 : 1.2,
            maxLife,
            hitRadius: skill.hitRadius ?? 1.0,
            pierceCount: skill.pierceCount ?? 0,
            targets: this.monsters,
            onHitTarget: (hitTarget, hx, hz) => {
              const m = hitTarget as MonsterEntity;
              if (explodeRadius > 0) {
                explodeAt(hx, hz, explodeRadius);
              } else {
                this.vfx.spawnImpact(hx, hz, skill.color, skillElement, 1.2, (skill.pierceCount ?? 0) > 0);
                applyHit(m);
              }
            },
            onExpire: explodeRadius > 0 ? (ex, ez) => explodeAt(ex, ez, explodeRadius) : null,
          });
        });
      }
      this.syncUI(true);
      return;
    }

    // Homing projectile(s)
    const fallbackX = target ? target.x : this.playerX + dirX * skill.range;
    const fallbackZ = target ? target.z : this.playerZ + dirZ * skill.range;
    for (let i = 0; i < angles.length; i++) {
      this.vfx.schedule(windup + i * 0.02, () => {
        this.vfx.spawnSkillProjectile({
          fromX: this.playerX + dirX * 0.7,
          fromY: 1.3,
          fromZ: this.playerZ + dirZ * 0.7,
          dirX,
          dirZ,
          spreadRad: angles[i],
          color: skill.color,
          speed,
          scale: explodeRadius > 0 ? 1.5 : 1.35,
          maxLife: Math.max(0.9, maxLife),
          turnRate: 6.5,
          arcHeight: 0.35,
          getTargetPos: () =>
            target && target.isAlive()
              ? { x: target.x, y: 1.25, z: target.z }
              : { x: fallbackX, y: 1.2, z: fallbackZ },
          onHit: (hx, hz) => {
            if (explodeRadius > 0) {
              explodeAt(hx, hz, explodeRadius);
            } else if (target && target.isAlive()) {
              this.vfx.spawnImpact(target.x, target.z, skill.color, skillElement, 1.5, true);
              applyHit(target);
            }
          },
        });
      });
    }

    this.syncUI(true);
  }

  private applyDamageToMonster(
    monster: MonsterEntity,
    amount: number,
    isCrit: boolean,
    _color: string,
    attackElement: ElementType = this.playerElement
  ): void {
    const elInfo = getElementMultiplier(attackElement, monster.def.element ?? 'tho');
    const finalAmount = Math.max(1, Math.round(amount * elInfo.mult));
    this.audio.playHit(isCrit);
    const killed = monster.takeDamage(finalAmount);
    const displayTxt = isCrit ? `${finalAmount}!` : `${finalAmount}`;
    const displayColor = isCrit ? '#ff2a1a' : '#ff453a';
    this.spawnFloatingText(
      monster.x,
      monster.def.tier === 'boss' ? 4.0 : monster.def.tier === 'elite' ? 3.0 : 1.85,
      monster.z,
      displayTxt,
      displayColor,
      isCrit
    );

    if (killed) {
      this.kills++;
      this.floorKills++;
      const curFloorDef = getTowerFloor(this.currentFloor);
      if (this.currentFloor === this.highestUnlockedFloor && this.floorKills >= curFloorDef.unlockKills) {
        this.highestUnlockedFloor = this.currentFloor + 1;
        this.showToast(`🎉 Đã mở khóa Tầng ${this.highestUnlockedFloor}! Nhấn 🗼 để lên tầng hoặc ở lại train tiếp.`);
      }
      this.currency += monster.def.currencyReward;
      this.grantExp(monster.def.expReward);
      this.vfx.spawnBurst(monster.x, 0.9, monster.z, monster.def.accentColor, 16, 4.8);

      // Loot drops
      monster.def.drops.forEach((drop) => {
        if (Math.random() <= drop.chance) {
          this.inventory = addItemToInventory(this.inventory, drop.itemId, drop.quantity);
          const itemDef = getItemDef(drop.itemId);
          if (itemDef) {
            this.showToast(`Nhặt được: ${itemDef.name}`);
          }
        }
      });

      // Quest updates
      const qRes = recordMonsterKillForQuests(this.quests, monster.def.id);
      this.quests = qRes.quests;
      if (qRes.newlyCompleted.length > 0) {
        this.showToast(`Nhiệm vụ hoàn thành: ${qRes.newlyCompleted[0].title}!`);
      }

      if (this.selectedTarget?.uid === monster.uid) {
        this.selectedTarget = null;
        this.autoPath = [];
      }
      void this.saveNow(false);
    }
  }

  private grantExp(amount: number): void {
    this.stats.exp += amount;
    while (this.stats.exp >= this.stats.expToNext) {
      this.stats.exp -= this.stats.expToNext;
      const prevRealm = this.stats.realmTier;
      const newLevel = this.stats.level + 1;
      this.statPoints += 5;
      this.stats = this.computeStats(newLevel, this.stats.exp);
      if (this.stats.realmTier > prevRealm) {
        this.showToast(`⚡ ĐỘT PHÁ CẢNH GIỚI: ${this.stats.realmName.toUpperCase()}! Sức mạnh tăng vọt!`);
      }
      this.audio.playLevelUp();
      this.vfx.spawnRing(this.playerX, this.playerZ, '#ffd84d', 4.6, 0.7);
      this.vfx.spawnBurst(this.playerX, 1.5, this.playerZ, '#ffd84d', 22, 4.6);
      this.showToast(`Thăng cấp ${newLevel}! Khí huyết hồi phục đầy.`);
    }
  }

  private getValidTarget(maxDist: number): MonsterEntity | null {
    if (!this.selectedTarget || !this.selectedTarget.isAlive()) return null;
    if (Math.hypot(this.selectedTarget.x - this.playerX, this.selectedTarget.z - this.playerZ) > maxDist) {
      return null;
    }
    return this.selectedTarget;
  }

  private findBestAutoTarget(): MonsterEntity | null {
    let best: MonsterEntity | null = null;
    let bestScore = Infinity;
    for (let i = 0; i < this.monsters.length; i++) {
      const m = this.monsters[i];
      if (!m.isAlive()) continue;
      const d = Math.hypot(m.x - this.playerX, m.z - this.playerZ);
      const hpRatio = m.hp / Math.max(1, m.def.maxHp);
      // Prefer nearby monsters and low-HP targets to finish kills cleanly
      const score = d + (hpRatio < 0.35 ? -3.0 : 0) + (m.state === 'ATTACK' || m.state === 'CHASE' ? -1.5 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = m;
      }
    }
    return best;
  }

  private findNearestMonster(maxRange = 999): MonsterEntity | null {
    let best: MonsterEntity | null = null;
    let bestDist = maxRange;
    for (let i = 0; i < this.monsters.length; i++) {
      const m = this.monsters[i];
      if (!m.isAlive()) continue;
      const d = Math.hypot(m.x - this.playerX, m.z - this.playerZ);
      if (d < bestDist) {
        bestDist = d;
        best = m;
      }
    }
    return best;
  }

  private getCombinedInput(): { x: number; y: number } {
    if (Math.abs(this.joystickInput.x) > 0.05 || Math.abs(this.joystickInput.y) > 0.05) {
      return this.joystickInput;
    }
    let kx = 0;
    let ky = 0;
    if (this.keys.has('w') || this.keys.has('arrowup')) ky -= 1;
    if (this.keys.has('s') || this.keys.has('arrowdown')) ky += 1;
    if (this.keys.has('a') || this.keys.has('arrowleft')) kx -= 1;
    if (this.keys.has('d') || this.keys.has('arrowright')) kx += 1;
    return { x: kx, y: ky };
  }

  private fixedUpdate = (dt: number): void => {
    this.attackCooldownTimer = Math.max(0, this.attackCooldownTimer - dt);
    this.pillCooldownTimer = Math.max(0, this.pillCooldownTimer - dt);
    this.autoPathTimer = Math.max(0, this.autoPathTimer - dt);
    this.beastToggleCd = Math.max(0, this.beastToggleCd - dt);
    this.beastAttackTimer = Math.max(0, this.beastAttackTimer - dt);
    this.autoCastLockTimer = Math.max(0, this.autoCastLockTimer - dt);
    this.shieldBuffTimer = Math.max(0, this.shieldBuffTimer - dt);
    if (this.shieldBuffTimer <= 0) this.shieldReducePct = 0;

    // Resolve delayed ground AoE player skills
    for (let i = this.pendingGroundAoes.length - 1; i >= 0; i--) {
      const g = this.pendingGroundAoes[i];
      g.timer -= dt;
      if (g.timer <= 0) {
        this.pendingGroundAoes.splice(i, 1);
        const radius = g.skill.explodeRadius || g.skill.aoeRadius || 3.5;
        const skillEl = getSkillElement(g.skill, this.playerElement);
        const skillLv = this.skillLevels[g.skill.id] ?? 1;
        const hitCount = getSkillHitCount(g.skill, skillLv);
        const lvScale = getSkillLevelDamageFactor(skillLv) / hitCount;
        this.vfx.spawnImpact(g.x, g.z, g.skill.color, skillEl, radius, true);
        const hits = selectTargetsInRadius(this.monsters, g.x, g.z, radius);
        for (let j = 0; j < hits.length; j++) {
          const m = hits[j];
          const dmg = calculateSkillDamage(
            this.stats.attack * lvScale,
            m.def.defense,
            this.stats.critChance,
            this.stats.critMultiplier,
            g.skill
          );
          this.applyDamageToMonster(m, dmg.amount, dmg.isCrit, g.skill.color, skillEl);
          for (let h = 1; h < hitCount; h++) {
            this.pendingMultiHits.push({
              timer: h * 0.075,
              monster: m,
              skill: g.skill,
              hitCount,
              skillLevel: skillLv,
              skillElement: skillEl,
            });
          }
        }
      }
    }

    // Resolve staggered multi-hit skill damage pops
    for (let i = this.pendingMultiHits.length - 1; i >= 0; i--) {
      const mh = this.pendingMultiHits[i];
      mh.timer -= dt;
      if (mh.timer <= 0) {
        this.pendingMultiHits.splice(i, 1);
        if (!mh.monster.isAlive()) continue;
        const scale = getSkillLevelDamageFactor(mh.skillLevel) / mh.hitCount;
        const dmg = calculateSkillDamage(
          this.stats.attack * scale,
          mh.monster.def.defense,
          this.stats.critChance,
          this.stats.critMultiplier,
          mh.skill
        );
        this.vfx.spawnBurst(mh.monster.x, 1.15, mh.monster.z, mh.skill.color, 4, 2.5);
        this.applyDamageToMonster(mh.monster, dmg.amount, dmg.isCrit, mh.skill.color, mh.skillElement);
      }
    }

    // Resolve telegraphed monster/boss heavy skills
    for (let i = this.pendingTelegraphs.length - 1; i >= 0; i--) {
      const tel = this.pendingTelegraphs[i];
      tel.timer -= dt;
      if (tel.timer <= 0) {
        this.pendingTelegraphs.splice(i, 1);
        if (!tel.monster.isAlive() || this.playerDead) continue;
        if (tel.kind === 'rock_throw') {
          const dx = tel.x - tel.monster.x;
          const dz = tel.z - tel.monster.z;
          const d = Math.hypot(dx, dz) || 1;
          this.vfx.spawnProjectile(
            tel.monster.x,
            1.5,
            tel.monster.z,
            dx / d,
            dz / d,
            '#ff6b4a',
            18,
            1.7,
            0.8,
            () => ({ x: tel.x, y: 0.6, z: tel.z }),
            () => {
              this.vfx.spawnBurst(tel.x, 0.8, tel.z, '#ff6b4a', 14, 4.5);
              if (!this.playerDead && Math.hypot(this.playerX - tel.x, this.playerZ - tel.z) <= tel.radius) {
                this.stats.hp = Math.max(0, this.stats.hp - tel.damage);
                this.spawnFloatingText(this.playerX, 2.3, this.playerZ, `-${tel.damage}!`, '#ff4d4d', true);
                if (this.stats.hp <= 0) {
                  this.playerDead = true;
                  this.autoCombat = false;
                  this.showToast('Bạn đã trọng thương! Nhấn Hồi Sinh để tiếp tục.');
                  this.syncUI(true);
                }
              }
            }
          );
        } else {
          this.vfx.spawnRing(tel.x, tel.z, '#ff4d4d', tel.radius, 0.45);
          this.vfx.spawnBurst(tel.x, 0.9, tel.z, '#ff6b4a', 16, 4.8);
          if (Math.hypot(this.playerX - tel.x, this.playerZ - tel.z) <= tel.radius) {
            this.stats.hp = Math.max(0, this.stats.hp - tel.damage);
            this.spawnFloatingText(this.playerX, 2.3, this.playerZ, `-${tel.damage}!`, '#ff4d4d', true);
            if (this.stats.hp <= 0) {
              this.playerDead = true;
              this.autoCombat = false;
              this.showToast('Bạn đã trọng thương! Nhấn Hồi Sinh để tiếp tục.');
              this.syncUI(true);
            }
          }
        }
      }
    }

    // Combat Spirit Beast AI
    if (this.equipment.spirit_beast && this.beastSummoned && !this.playerDead) {
      if (this.beastDeadTimer > 0) {
        this.beastDeadTimer -= dt;
        if (this.beastDeadTimer <= 0) {
          this.beastHp = this.beastMaxHp;
          this.beastX = this.playerX - 1.3;
          this.beastZ = this.playerZ - 0.8;
          this.vfx.spawnRing(this.beastX, this.beastZ, '#5cf2cb', 1.8, 0.4);
        }
      } else {
        const beastTarget = this.getValidTarget(11.5) ?? this.findNearestMonster(11.0);
        const followX = this.playerX - Math.cos(this.playerFacing) * 1.4;
        const followZ = this.playerZ + Math.sin(this.playerFacing) * 1.4;
        if (beastTarget) {
          const dx = beastTarget.x - this.beastX;
          const dz = beastTarget.z - this.beastZ;
          const dist = Math.hypot(dx, dz) || 0.001;
          this.beastFacing = Math.atan2(dx, dz);
          if (dist > 5.0) {
            const step = Math.min(dist - 4.2, (this.stats.moveSpeed * 1.05) * dt);
            this.beastX += (dx / dist) * step;
            this.beastZ += (dz / dist) * step;
          }
          if (this.beastAttackTimer <= 0 && dist <= 7.5) {
            this.beastAttackTimer = 1.45;
            this.playerVisual.triggerSpiritBeastAttack();
            const bTier = getItemDef(this.equipment.spirit_beast)?.tier ?? 1;
            const bColor = ['#a8e6cf', '#5ce1e6', '#ffd166', '#ff9f43', '#ee5253', '#a55eea', '#ffeaa7'][
              Math.min(6, bTier - 1)
            ];
            this.vfx.spawnProjectile(
              this.beastX,
              0.9,
              this.beastZ,
              dx / dist,
              dz / dist,
              bColor,
              20,
              0.95,
              0.85,
              () => (beastTarget.isAlive() ? { x: beastTarget.x, y: 1.1, z: beastTarget.z } : null),
              () => {
                if (!beastTarget.isAlive()) return;
                const bAtk = Math.round(this.stats.attack * (0.35 + bTier * 0.07));
                const dmg = calculateDamage(bAtk, beastTarget.def.defense, this.stats.critChance * 0.6, 1.4);
                this.applyDamageToMonster(beastTarget, dmg.amount, dmg.isCrit, bColor);
              }
            );
          }
        } else {
          const dx = followX - this.beastX;
          const dz = followZ - this.beastZ;
          const dist = Math.hypot(dx, dz);
          if (dist > 0.35) {
            const step = Math.min(dist, (this.stats.moveSpeed * 1.1) * dt);
            this.beastX += (dx / dist) * step;
            this.beastZ += (dz / dist) * step;
            this.beastFacing = Math.atan2(dx, dz);
          }
        }
      }
    }

    // Tick skill cooldowns
    SKILLS.forEach((s) => {
      if ((this.skillCooldowns[s.id] ?? 0) > 0) {
        this.skillCooldowns[s.id] = Math.max(0, this.skillCooldowns[s.id] - dt);
      }
    });

    // Passive MP regeneration
    if (!this.playerDead && this.stats.mp < this.stats.maxMp) {
      this.mpRegenAccum += dt * this.mpRegenRate;
      if (this.mpRegenAccum >= 1) {
        const gain = Math.floor(this.mpRegenAccum);
        this.mpRegenAccum -= gain;
        this.stats.mp = Math.min(this.stats.maxMp, this.stats.mp + gain);
      }
    }

    if (!this.playerDead) {
      const inp = this.getCombinedInput();
      let moving = false;
      let moveRatio = 0;

      if (Math.abs(inp.x) > 0.05 || Math.abs(inp.y) > 0.05) {
        // Manual input overrides auto & click movement
        this.autoPath = [];
        this.clickMoveTarget = null;
        this.clickMovePath = [];
        this.isoCamera.screenToWorldDir(inp.x, inp.y, this.scratchVec2);
        const inputMag = Math.min(1, Math.hypot(inp.x, inp.y));
        const nx = this.playerX + this.scratchVec2.x * this.stats.moveSpeed * inputMag * dt;
        const nz = this.playerZ + this.scratchVec2.y * this.stats.moveSpeed * inputMag * dt;
        const resolved = this.world.resolveCollision(nx, nz, GAME_CONFIG.WORLD.PLAYER_RADIUS);
        this.playerX = resolved.x;
        this.playerZ = resolved.z;
        this.playerFacing = Math.atan2(this.scratchVec2.x, this.scratchVec2.y);
        moving = true;
        moveRatio = inputMag;
      } else if (this.clickMoveTarget) {
        while (this.clickMovePath.length > 0) {
          const wp = this.clickMovePath[0];
          if (Math.hypot(wp.x - this.playerX, wp.z - this.playerZ) < 0.9) {
            this.clickMovePath.shift();
          } else {
            break;
          }
        }
        const goalX = this.clickMovePath.length > 0 ? this.clickMovePath[0].x : this.clickMoveTarget.x;
        const goalZ = this.clickMovePath.length > 0 ? this.clickMovePath[0].z : this.clickMoveTarget.z;
        const gdx = goalX - this.playerX;
        const gdz = goalZ - this.playerZ;
        const gdist = Math.hypot(gdx, gdz);
        const totalDist = Math.hypot(this.clickMoveTarget.x - this.playerX, this.clickMoveTarget.z - this.playerZ);

        if (totalDist <= 0.4) {
          this.clickMoveTarget = null;
          this.clickMovePath = [];
        } else {
          const step = Math.min(this.stats.moveSpeed * dt, gdist || 0.001);
          const dirX = gdx / (gdist || 1);
          const dirZ = gdz / (gdist || 1);
          const resolved = this.world.resolveCollision(
            this.playerX + dirX * step,
            this.playerZ + dirZ * step,
            GAME_CONFIG.WORLD.PLAYER_RADIUS
          );
          const moved = Math.hypot(resolved.x - this.playerX, resolved.z - this.playerZ);
          this.playerX = resolved.x;
          this.playerZ = resolved.z;
          this.playerFacing = Math.atan2(dirX, dirZ);
          moving = true;
          moveRatio = totalDist < 2.2 ? 0.55 : 1.0;
          if (moved < 0.005) {
            this.clickMoveTarget = null;
            this.clickMovePath = [];
          }
        }
      } else if (this.autoCombat) {
        // Auto-use HP/MP pills in emergencies
        if (this.pillCooldownTimer <= 0) {
          if (this.stats.hp < this.stats.maxHp * 0.35) {
            this.useInventoryItem('dan_hoi_huyet');
          } else if (this.stats.mp < this.stats.maxMp * 0.22) {
            this.useInventoryItem('dan_hoi_linh');
          }
        }

        // Dodge active telegraphed boss/elite danger zones first
        let dodging = false;
        for (let i = 0; i < this.pendingTelegraphs.length; i++) {
          const tel = this.pendingTelegraphs[i];
          const tdx = this.playerX - tel.x;
          const tdz = this.playerZ - tel.z;
          const tdist = Math.hypot(tdx, tdz);
          if (tdist <= tel.radius + 0.5) {
            const awayX = tdist > 0.05 ? tdx / tdist : 1;
            const awayZ = tdist > 0.05 ? tdz / tdist : 0;
            const resolved = this.world.resolveCollision(
              this.playerX + awayX * this.stats.moveSpeed * dt,
              this.playerZ + awayZ * this.stats.moveSpeed * dt,
              GAME_CONFIG.WORLD.PLAYER_RADIUS
            );
            this.playerX = resolved.x;
            this.playerZ = resolved.z;
            this.playerFacing = Math.atan2(awayX, awayZ);
            moving = true;
            moveRatio = 1.0;
            dodging = true;
            break;
          }
        }

        // Full Auto Combat loop with smart targeting, A* pathfinding, and ranged kiting
        if (!this.selectedTarget || !this.selectedTarget.isAlive()) {
          this.selectedTarget = this.findBestAutoTarget();
          this.autoPath = [];
          this.autoPathTimer = 0;
        }
        const target = this.selectedTarget;
        if (target && !dodging) {
          const dx = target.x - this.playerX;
          const dz = target.z - this.playerZ;
          const dist = Math.hypot(dx, dz);

          if (dist > this.stats.attackRange * 0.9) {
            // Recompute A* path periodically
            if (this.autoPathTimer <= 0 || this.autoPath.length === 0) {
              this.autoPath = this.world.findPath(this.playerX, this.playerZ, target.x, target.z);
              this.autoPathTimer = 0.65;
            }
            while (this.autoPath.length > 0) {
              const wp = this.autoPath[0];
              if (Math.hypot(wp.x - this.playerX, wp.z - this.playerZ) < 1.15) {
                this.autoPath.shift();
              } else {
                break;
              }
            }

            const goalX = this.autoPath.length > 0 ? this.autoPath[0].x : target.x;
            const goalZ = this.autoPath.length > 0 ? this.autoPath[0].z : target.z;
            const gdx = goalX - this.playerX;
            const gdz = goalZ - this.playerZ;
            const gdist = Math.hypot(gdx, gdz) || 0.001;

            // Detect obstacle deadlock & steer tangentially as fallback
            if (dist < this.autoLastDist - 0.08) {
              this.autoLastDist = dist;
              this.autoStuckTimer = Math.max(0, this.autoStuckTimer - dt * 2);
            } else {
              this.autoStuckTimer += dt;
            }
            let dirX = gdx / gdist;
            let dirZ = gdz / gdist;
            if (this.autoStuckTimer > 0.85) {
              const perpX = -dirZ;
              const perpZ = dirX;
              dirX = dirX * 0.35 + perpX * 0.85;
              dirZ = dirZ * 0.35 + perpZ * 0.85;
              const len = Math.hypot(dirX, dirZ) || 1;
              dirX /= len;
              dirZ /= len;
            }
            if (this.autoStuckTimer > 3.2) {
              // Skip unreachable target
              this.selectedTarget = null;
              this.autoPath = [];
              this.autoStuckTimer = 0;
              this.autoLastDist = 999;
            }
            const nx = this.playerX + dirX * this.stats.moveSpeed * dt;
            const nz = this.playerZ + dirZ * this.stats.moveSpeed * dt;
            const resolved = this.world.resolveCollision(nx, nz, GAME_CONFIG.WORLD.PLAYER_RADIUS);
            this.playerX = resolved.x;
            this.playerZ = resolved.z;
            this.playerFacing = Math.atan2(dirX, dirZ);
            moving = true;
            moveRatio = dist < this.stats.attackRange + 1.5 ? 0.6 : 1.0;
          } else {
            this.autoPath = [];
            this.autoStuckTimer = 0;
            this.autoLastDist = 999;

            // Ranged kiting: step back between shots if melee monster gets too close
            const kiteMinDist = Math.min(3.6, this.stats.attackRange * 0.4);
            if (dist < kiteMinDist && this.attackCooldownTimer > 0.15 && dist > 0.1) {
              const awayX = -dx / dist;
              const awayZ = -dz / dist;
              const resolved = this.world.resolveCollision(
                this.playerX + awayX * this.stats.moveSpeed * 0.85 * dt,
                this.playerZ + awayZ * this.stats.moveSpeed * 0.85 * dt,
                GAME_CONFIG.WORLD.PLAYER_RADIUS
              );
              const movedDist = Math.hypot(resolved.x - this.playerX, resolved.z - this.playerZ);
              if (movedDist > 0.005) {
                this.playerX = resolved.x;
                this.playerZ = resolved.z;
                moving = true;
                moveRatio = 0.6;
              }
            }

            this.playerFacing = Math.atan2(dx, dz);
            if (this.autoCastLockTimer <= 0) {
              const equippedDefs = this.equippedSkills
                .map((id) => SKILLS.find((s) => s.id === id))
                .filter((s): s is SkillDef => Boolean(s));
              const seq = chooseSequentialAutoSkill(equippedDefs, {
                hp: this.stats.hp,
                maxHp: this.stats.maxHp,
                mp: this.stats.mp,
                cooldowns: this.skillCooldowns,
                buffActive: this.shieldBuffTimer > 0,
                targetDist: dist,
                isFightingBossOrElite: target.def.tier === 'elite' || target.def.tier === 'boss',
                rotationIndex: this.autoSkillIndex,
              });
              if (seq.skill) {
                this.autoSkillIndex = seq.nextIndex;
                this.useSkill(seq.skill.id);
              } else if (this.attackCooldownTimer <= 0) {
                this.triggerBasicAttack();
              }
            }
          }
        }
      }

      this.playerMoving = moving;
      this.playerSpeedRatio = moving ? moveRatio : 0;
    } else {
      this.playerMoving = false;
      this.playerSpeedRatio = 0;
    }

    // Update monster AI & animations
    const nowMs = performance.now();
    const aiInterval = this.qualityManager.getPreset().aiTickIntervalMs;
    const camQuat = this.isoCamera.camera.quaternion;

    for (let i = 0; i < this.monsters.length; i++) {
      const mRef = this.monsters[i];
      mRef.update(
        dt,
        nowMs,
        aiInterval,
        this.playerX,
        this.playerZ,
        !this.playerDead,
        camQuat,
        (monster) => {
          if (this.playerDead) return;
          const floorDef = getTowerFloor(this.currentFloor);

          // Summoner boss spawns up to 2 minions
          if (monster.def.bossArchetype === 'summoner') {
            const activeMinions = this.monsters.filter(
              (m) => m.uid.startsWith('boss_minion_') && m.isAlive()
            ).length;
            if (activeMinions < 2) {
              const minionId = floorDef.monsterIds[0] ?? 'hac_lang';
              const minionBase = MONSTER_CATALOG[minionId];
              if (minionBase) {
                const minionDef = scaleMonsterForFloor(minionBase, floorDef);
                const angle = Math.random() * Math.PI * 2;
                const mx = monster.x + Math.cos(angle) * 2.2;
                const mz = monster.z + Math.sin(angle) * 2.2;
                const rig = this.models.createMonsterRig(minionDef);
                const minion = new MonsterEntity(
                  `boss_minion_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
                  { ...minionDef, respawnSeconds: 9999 },
                  rig,
                  mx,
                  mz
                );
                this.monsters.push(minion);
                this.sceneManager.scene.add(rig.root);
                this.vfx.spawnRing(mx, mz, '#7cff6b', 2.0, 0.45);
              }
            }
          }

          const dealPlayerDamage = () => {
            if (this.playerDead) return;
            const floorK = 55 * floorDef.atkMult;
            const dmg = calculateDamage(monster.def.attack, this.stats.defense, 0.06, 1.35, 1.0, 0, Math.random, floorK);
            const reducedAmount = this.shieldBuffTimer > 0 ? Math.max(1, Math.round(dmg.amount * (1 - this.shieldReducePct))) : dmg.amount;
            // Spirit beast can intercept 25% of incoming hits when active
            if (this.equipment.spirit_beast && this.beastSummoned && this.beastDeadTimer <= 0 && Math.random() < 0.25) {
              this.beastHp = Math.max(0, this.beastHp - Math.round(reducedAmount * 0.65));
              this.spawnFloatingText(this.beastX, 1.5, this.beastZ, `-${Math.round(reducedAmount * 0.65)}`, '#ff9f43', false);
              if (this.beastHp <= 0) {
                this.beastDeadTimer = 8.0;
                this.vfx.spawnBurst(this.beastX, 0.8, this.beastZ, '#ff9f43', 10, 3.0);
                this.showToast('Linh thú bị thương nặng, đang hồi phục (8s)...');
              }
              return;
            }
            this.stats.hp = Math.max(0, this.stats.hp - reducedAmount);
            this.spawnFloatingText(this.playerX, 2.2, this.playerZ, `-${reducedAmount}`, '#ff7070', false);
            if (this.stats.hp <= 0) {
              this.playerDead = true;
              this.playerVisual.triggerDeath();
              this.autoCombat = false;
              this.showToast('Bạn đã trọng thương! Nhấn Hồi Sinh để tiếp tục.');
              this.syncUI(true);
            } else {
              this.playerVisual.triggerHit();
            }
          };

          if (monster.def.attackRange >= 4.0) {
            const dx = this.playerX - monster.x;
            const dz = this.playerZ - monster.z;
            const dist = Math.hypot(dx, dz) || 1;
            this.vfx.spawnProjectile(
              monster.x,
              1.3,
              monster.z,
              dx / dist,
              dz / dist,
              monster.def.accentColor,
              16,
              monster.def.tier === 'boss' ? 1.5 : 1.0,
              0.9,
              () => (!this.playerDead ? { x: this.playerX, y: 1.2, z: this.playerZ } : null),
              dealPlayerDamage
            );
          } else {
            dealPlayerDamage();
          }
        },
        this.world.findPath.bind(this.world),
        (monster) => {
          if (this.playerDead) return;
          const floorDef = getTowerFloor(this.currentFloor);
          const floorK = 55 * floorDef.atkMult;
          if (monster.hp < monster.def.maxHp * 0.45 && Math.random() < 0.35) {
            const healAmt = Math.round(monster.def.maxHp * 0.12);
            monster.hp = Math.min(monster.def.maxHp, monster.hp + healAmt);
            this.vfx.spawnRing(monster.x, monster.z, '#62f295', 2.4, 0.45);
            this.spawnFloatingText(monster.x, 2.4, monster.z, `+${healAmt}`, '#62f295', false);
            return;
          }
          const dmg = calculateDamage(monster.def.attack * 1.45, this.stats.defense, 0.08, 1.4, 1.0, 0, Math.random, floorK);
          const isSlam = monster.def.bossArchetype === 'juggernaut' || Math.hypot(this.playerX - monster.x, this.playerZ - monster.z) <= 3.6;
          const tx = isSlam ? monster.x : this.playerX;
          const tz = isSlam ? monster.z : this.playerZ;
          const radius = isSlam ? 4.2 : 2.4;
          this.vfx.spawnRing(tx, tz, '#ff3b3b', radius, 0.95);
          this.spawnFloatingText(tx, 2.2, tz, '⚠️ Né!', '#ff5555', true);
          this.pendingTelegraphs.push({
            timer: 0.95,
            x: tx,
            z: tz,
            radius,
            damage: dmg.amount,
            kind: isSlam ? 'ring_slam' : 'rock_throw',
            monster,
          });
        }
      );
      if (mRef.isAlive()) {
        const mRes = this.world.resolveCollision(mRef.x, mRef.z, 0.55);
        mRef.x = mRes.x;
        mRef.z = mRes.z;
        mRef.rig.root.position.set(mRef.x, 0, mRef.z);
      }
    }

    this.vfx.update(dt);
  };

  private renderUpdate = (dt: number, elapsedTime: number): void => {
    this.isoCamera.follow(this.playerX, this.playerZ, dt);
    this.lighting.followTarget(this.playerX, this.playerZ);
    this.world.updateAmbient(elapsedTime);
    const beastVisible = Boolean(this.equipment.spirit_beast) && this.beastSummoned && this.beastDeadTimer <= 0;
    const inCombat = this.autoCombat || (this.selectedTarget !== null && this.selectedTarget.isAlive()) || this.autoCastLockTimer > 0;
    this.playerVisual.update({
      dt,
      elapsedTime,
      x: this.playerX,
      z: this.playerZ,
      facing: this.playerFacing,
      moving: this.playerMoving,
      speedRatio: this.playerSpeedRatio,
      inCombat,
      isDead: this.playerDead,
      quality: this.settings.quality,
      beastX: this.beastX,
      beastZ: this.beastZ,
      beastFacing: this.beastFacing,
      beastVisible,
    });

    const nowMs = performance.now();
    if (nowMs - this.lastChunkSync > 450) {
      this.lastChunkSync = nowMs;
      this.world.updateChunksAround(
        this.playerX,
        this.playerZ,
        this.qualityManager.getPreset().viewDistance
      );
    }

    this.renderer.render(this.sceneManager.scene, this.isoCamera.camera);

    const perf = this.perfMonitor.sample(
      dt,
      nowMs,
      this.renderer.instance,
      this.monsters.filter((m) => m.isAlive()).length + 2,
      this.vfx.getActiveCount(),
      this.resources.getTextureCount()
    );
    if (perf) {
      // Gentle dynamic resolution fallback if FPS stays low
      if (perf.fps > 0 && perf.fps < 26) {
        this.lowFpsStreak++;
        if (this.lowFpsStreak >= 3) {
          this.renderer.setDynamicResolutionScale(0.8);
        }
      } else {
        this.lowFpsStreak = 0;
      }
      useGameStore.getState().setStatePartial({ perf });
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        const nextMsg = this.toastQueue.shift();
        if (nextMsg) {
          this.toastTimer = 2.2;
          useGameStore.getState().addToast(nextMsg);
        } else {
          useGameStore.getState().setStatePartial({ toast: null });
        }
      }
    }

    // Prune expired floating combat numbers
    if (this.floatingTexts.length > 0) {
      const cutoff = nowMs - 950;
      this.floatingTexts = this.floatingTexts.filter((f) => f.createdAt > cutoff);
    }

    if (nowMs - this.lastUiSync > 110) {
      this.lastUiSync = nowMs;
      this.syncUI(false);
    }

    if (nowMs - this.lastAutoSave > GAME_CONFIG.AUTO_SAVE_INTERVAL_MS) {
      this.lastAutoSave = nowMs;
      void this.saveNow(false);
    }
  };

  private spawnFloatingText(
    wx: number,
    wy: number,
    wz: number,
    text: string,
    color: string,
    isCrit: boolean
  ): void {
    this.scratchProj.set(wx, wy, wz);
    this.scratchProj.project(this.isoCamera.camera);
    if (this.scratchProj.z > 1) return;

    const scatterX = (Math.random() - 0.5) * 18;
    const staggerY = -(this.floatingTexts.length % 4) * 10;
    const sx = (this.scratchProj.x * 0.5 + 0.5) * window.innerWidth + scatterX;
    const sy = (-this.scratchProj.y * 0.5 + 0.5) * window.innerHeight + staggerY;
    this.floatingTexts.push({
      id: this.nextFloatId++,
      text,
      x: sx,
      y: sy,
      color,
      isCrit,
      createdAt: performance.now(),
    });
    if (this.floatingTexts.length > 40) {
      this.floatingTexts.shift();
    }
  }

  private showToast(msg: string): void {
    if (this.toastTimer <= 0) {
      this.toastTimer = 2.2;
      useGameStore.getState().addToast(msg);
    } else if (this.toastQueue.length < 6) {
      this.toastQueue.push(msg);
    }
  }

  private syncUI(_force: boolean): void {
    const dots: MinimapEntityDot[] = [
      { x: this.world.mapConfig.npc.x, z: this.world.mapConfig.npc.z, type: 'npc' },
      { x: this.world.mapConfig.portal.x, z: this.world.mapConfig.portal.z, type: 'portal' },
    ];
    for (let i = 0; i < this.monsters.length; i++) {
      const m = this.monsters[i];
      if (!m.isAlive()) continue;
      dots.push({
        x: m.x,
        z: m.z,
        type: m.def.tier === 'boss' ? 'boss' : m.def.tier === 'elite' ? 'elite' : 'monster',
      });
    }

    const t = this.selectedTarget && this.selectedTarget.isAlive() ? this.selectedTarget : null;
    useGameStore.getState().setStatePartial({
      autoCombat: this.autoCombat,
      mapName: `Tầng ${this.currentFloor} · ${getTowerFloor(this.currentFloor).name}`,
      currentFloor: this.currentFloor,
      highestUnlockedFloor: this.highestUnlockedFloor,
      floorKills: this.floorKills,
      floorKillTarget: getTowerFloor(this.currentFloor).unlockKills,
      playerPos: { x: this.playerX, z: this.playerZ },
      stats: { ...this.stats },
      currency: this.currency,
      kills: this.kills,
      target: t
        ? { id: t.uid, name: t.def.name, level: t.def.level, realmTier: t.def.realmTier ?? 1, element: t.def.element ?? 'tho', hp: t.hp, maxHp: t.def.maxHp, tier: t.def.tier }
        : null,
      cultivation: { ...this.cultivation },
      playerElement: this.playerElement,
      attributes: { ...this.attributes },
      statPoints: this.statPoints,
      enhance: { ...this.enhance },
      gearAffixes: { ...this.gearAffixes },
      inventory: this.inventory.map((s) => ({ ...s })),
      equipment: { ...this.equipment },
      quests: this.quests.map((q) => ({ ...q })),
      equippedSkills: [...this.equippedSkills],
      skillLevels: { ...this.skillLevels },
      skillCooldowns: { ...this.skillCooldowns },
      pillCooldown: this.pillCooldownTimer,
      spiritBeastSummoned: this.beastSummoned,
      spiritBeastToggleCd: this.beastToggleCd,
      spiritBeastHp: this.beastDeadTimer > 0 ? 0 : this.beastHp,
      spiritBeastMaxHp: this.beastMaxHp,
      mountActive: this.mountActive,
      settings: { ...this.settings },
      minimapDots: dots,
      floatingTexts: [...this.floatingTexts],
      playerDead: this.playerDead,
    });
  }

  public buildSaveData(): SaveDataV1 {
    return {
      version: 1,
      savedAt: Date.now(),
      mapId: this.world.mapConfig.id,
      position: { x: Number(this.playerX.toFixed(2)), z: Number(this.playerZ.toFixed(2)) },
      level: this.stats.level,
      exp: this.stats.exp,
      hp: Math.round(this.stats.hp),
      mp: Math.round(this.stats.mp),
      currency: this.currency,
      kills: this.kills,
      currentFloor: this.currentFloor,
      highestUnlockedFloor: this.highestUnlockedFloor,
      floorKills: this.floorKills,
      cultivation: { ...this.cultivation },
      playerElement: this.playerElement,
      attributes: { ...this.attributes },
      statPoints: this.statPoints,
      enhance: { ...this.enhance },
      gearAffixes: { ...this.gearAffixes },
      inventory: this.inventory.map((s) => ({ ...s })),
      equipment: { ...this.equipment },
      quests: this.quests.map((q) => ({ ...q })),
      equippedSkills: [...this.equippedSkills],
      skillLevels: { ...this.skillLevels },
      settings: { ...this.settings },
    };
  }

  private applySaveData(data: SaveDataV1): void {
    this.playerX = data.position.x;
    this.playerZ = data.position.z;
    this.currency = data.currency;
    this.kills = data.kills;
    this.currentFloor = data.currentFloor;
    this.highestUnlockedFloor = Math.max(data.currentFloor, data.highestUnlockedFloor);
    this.floorKills = data.floorKills;
    this.cultivation = { ...createInitialCultivation(), ...(data.cultivation ?? {}) };
    this.playerElement = data.playerElement ?? 'kim';
    this.attributes = { ...(data.attributes ?? { str: 0, agi: 0, vit: 0, int: 0 }) };
    this.statPoints = data.statPoints ?? 0;
    this.enhance = { ...createInitialEnhanceState(), ...(data.enhance ?? {}) };
    this.gearAffixes = { ...(data.gearAffixes ?? {}) };
    this.inventory = data.inventory;
    this.spawnAllMonsters();
    this.equipment = data.equipment;
    this.quests = data.quests;
    this.settings = { ...data.settings };
    this.audio.setEnabled(this.settings.soundEnabled);
    this.qualityManager.setLevel(this.settings.quality);
    this.vfx.setBudget(this.qualityManager.getPreset().maxParticles);
    this.vfx.setLowQuality(this.settings.quality === 'LOW');
    this.stats = this.computeStats(data.level, data.exp, data.hp, data.mp);
    this.skillLevels = { ...(data.skillLevels ?? {}) };
    this.equippedSkills = resolveEquippedSkills(SKILLS, this.stats.realmTier, data.equippedSkills);
    this.syncVisualEquipment();
  }

  public async saveNow(force = true): Promise<void> {
    if (this.saveBlockedOnError && !force) return;
    if (this.saveBlockedOnError && force) return;
    const ok = await this.saveManager.save(this.buildSaveData(), force);
    if (ok) {
      useGameStore.getState().setStatePartial({
        saveStatus: `Đã lưu ${new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`,
      });
    }
  }

  public exportSaveJson(): string {
    return this.saveManager.exportJson(this.buildSaveData());
  }

  public async importSaveJson(raw: string): Promise<boolean> {
    const parsed = this.saveManager.importJson(raw);
    if (!parsed) return false;
    this.saveBlockedOnError = false;
    this.applySaveData(parsed);
    await this.saveNow(true);
    this.isoCamera.snapTo(this.playerX, this.playerZ);
    this.showToast('Đã nhập file lưu thành công!');
    this.syncUI(true);
    return true;
  }

  public async resetSave(): Promise<void> {
    this.saveBlockedOnError = false;
    await this.saveManager.reset();
    const def = createDefaultSave(this.settings.quality);
    this.applySaveData(def);
    this.isoCamera.snapTo(this.playerX, this.playerZ);
    this.showToast('Đã khởi tạo lại nhân vật');
    this.syncUI(true);
  }

  public dispose(): void {
    this.loop.stop();
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.renderer.instance.domElement.removeEventListener('pointerdown', this.onCanvasPointerDown);
    window.removeEventListener('online', this.onConnectivityChange);
    window.removeEventListener('offline', this.onConnectivityChange);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    window.removeEventListener('pagehide', this.onPageHide);
    this.playerVisual.dispose();
    this.modelRegistry.dispose();
    this.resources.disposeAll();
    this.renderer.dispose();
  }
}