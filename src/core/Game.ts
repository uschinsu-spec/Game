import * as THREE from 'three';
import playerBase from '../../data/characters/player.json';
import monstersData from '../../data/monsters/monsters.json';
import skillsData from '../../data/skills/skills.json';
import { EventBus } from './EventBus';
import { GAME_CONFIG } from './GameConfig';
import { GameLoop } from './GameLoop';
import { ResourceManager } from './ResourceManager';
import { SceneManager } from './SceneManager';
import { VisualEquipManager } from './VisualEquipManager';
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
import { ProceduralModels, type PlayerRig } from '../assets/ProceduralModels';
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
  equipItem,
  getItemDef,
  removeItemFromInventory,
} from '../systems/inventory/InventorySystem';
import {
  createInitialQuests,
  getQuestDef,
  recordMonsterKillForQuests,
} from '../systems/quests/QuestSystem';
import { createFloorBossDef, getTowerFloor, scaleMonsterForFloor } from '../systems/tower/TowerSystem';
import { getFullRealmByLevel } from '../systems/progression/RealmSystem';
import { ELEMENTS, getElementForSkill, getElementMultiplier, type ElementType } from '../systems/combat/ElementSystem';
import { attemptEnhance, createInitialEnhanceState, getEnhanceBonusMultiplier, getEnhanceCost, getEnhanceSuccessRate, MAX_ENHANCE_LEVEL } from '../systems/equipment/EnhanceSystem';
import { AFFIX_RARITY_META, computeAffixBonuses, formatAffixSummary, getReforgeCost, rollGearAffix } from '../systems/equipment/AffixSystem';
import { CULTIVATION_MANUALS, computeCultivationBonuses, createInitialCultivation, getManualUpgradeCost } from '../systems/cultivation/CultivationSystem';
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

  private readonly playerRig: PlayerRig;
  private readonly visualEquip: VisualEquipManager;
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
  private playerDead = false;
  private autoCombat = false;
  private attackCooldownTimer = 0;
  private swingAnimTimer = 0;
  private swingAnimType: 'slash' | 'spin' = 'slash';
  private walkAnimPhase = 0;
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
  private mpRegenRate = 4.5;
  private inventory: InventorySlot[] = playerBase.startingInventory.map((s) => ({ ...s }));
  private equipment: EquipmentState = { ...playerBase.startingEquipment };
  private quests: QuestProgress[] = createInitialQuests();
  private settings: GameSettings;
  private skillCooldowns: Record<string, number> = {};
  private selectedTarget: MonsterEntity | null = null;

  private floatingTexts: FloatingDamageText[] = [];
  private nextFloatId = 1;
  private lastUiSync = 0;
  private lastChunkSync = 0;
  private lastAutoSave = 0;
  private toastTimer = 0;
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
    this.models = new ProceduralModels(this.materials, this.resources);
    this.isoCamera = new IsometricCamera(window.innerWidth / Math.max(1, window.innerHeight));
    this.qualityManager = new QualityManager(detected, this.renderer, this.lighting, this.sceneManager);

    this.world = new WorldManager(this.materials, this.models);
    this.sceneManager.scene.add(this.world.root);
    this.sceneManager.scene.add(this.vfx.group);

    this.playerRig = this.models.createPlayerRig();
    this.sceneManager.scene.add(this.playerRig.root);
    this.visualEquip = new VisualEquipManager(this.sceneManager.scene, this.models);

    this.stats = this.computeStats(1, 0, playerBase.baseStats.maxHp, playerBase.baseStats.maxMp);
    this.spawnAllMonsters();

    this.vfx.setBudget(this.qualityManager.getPreset().maxParticles);
    this.sceneManager.setFogDistance(this.qualityManager.getPreset().viewDistance);

    this.loop = new GameLoop(this.fixedUpdate, this.renderUpdate);
    this.bindGlobalListeners();
  }

  public async init(onProgress: (pct: number, status: string) => void): Promise<void> {
    onProgress(35, 'Đang tải bản đồ Thanh Vân Sơn...');
    await this.sleep(90);

    onProgress(65, 'Đang đọc dữ liệu lưu IndexedDB...');
    const loadRes = await this.saveManager.loadResult();
    if (loadRes.status === 'ok') {
      this.applySaveData(loadRes.data);
    } else if (loadRes.status === 'error') {
      this.saveBlockedOnError = true;
      const def = createDefaultSave(this.settings.quality);
      this.applySaveData(def);
      this.showToast('Lỗi đọc dữ liệu lưu! Đã tạm khóa tự động ghi đè để bảo vệ save.');
    } else {
      const def = createDefaultSave(this.settings.quality);
      this.applySaveData(def);
    }

    onProgress(90, 'Đang tối ưu đồ họa di động...');
    this.world.updateChunksAround(this.playerX, this.playerZ, this.qualityManager.getPreset().viewDistance);
    this.isoCamera.snapTo(this.playerX, this.playerZ);
    this.lighting.followTarget(this.playerX, this.playerZ);
    this.syncUI(true);

    onProgress(100, 'Hoàn tất! Khai mở tiên lộ...');
    await this.sleep(160);
    useGameStore.getState().setStatePartial({ ready: true });
    this.loop.start();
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
    const floorDef = getTowerFloor(targetFloor);
    this.vfx.spawnRing(this.playerX, this.playerZ, '#5cf2cb', 4.5, 0.55);
    this.showToast(`Đã tiến vào Tầng ${floorDef.floor}: ${floorDef.name}`);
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
    const curLv = this.cultivation[manualId] ?? 1;
    if (curLv >= def.maxLevel) {
      this.showToast(`${def.name} đã đạt viên mãn (Cấp ${def.maxLevel})!`);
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
    const rawEq = computeEquipmentBonuses(this.equipment);
    const affixBonus = computeAffixBonuses(this.gearAffixes);
    const enhValues = Object.values(this.enhance);
    const avgEnh = enhValues.reduce((a, b) => a + b, 0) / Math.max(1, enhValues.length);
    const enhMult = getEnhanceBonusMultiplier(avgEnh);
    const eq = {
      maxHp: Math.round(rawEq.maxHp * enhMult) + affixBonus.maxHp,
      maxMp: Math.round(rawEq.maxMp * enhMult) + affixBonus.maxMp,
      attack: Math.round(rawEq.attack * enhMult) + affixBonus.attack,
      defense: Math.round(rawEq.defense * enhMult) + affixBonus.defense,
      critChance: rawEq.critChance + affixBonus.critChance,
      moveSpeed: rawEq.moveSpeed + affixBonus.moveSpeed,
    };
    const fullRealm = getFullRealmByLevel(level);
    const realm = fullRealm.realm;
    const mult = fullRealm.effectiveMult;
    const cult = computeCultivationBonuses(this.cultivation);

    this.mpRegenRate = 4.5 + (cult.mpRegen + this.attributes.int * 1.5) * Math.max(1, mult * 0.35);
    const maxHp = Math.round(((base.maxHp * mult) + eq.maxHp) * (1 + cult.maxHpPct + this.attributes.vit * 0.07));
    const maxMp = Math.round(((base.maxMp * mult) + eq.maxMp) * (1 + cult.maxMpPct + this.attributes.int * 0.08));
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
      attack: Math.round(((base.attack * mult) + eq.attack) * (1 + cult.attackPct + this.attributes.str * 0.06)),
      defense: Math.round(((base.defense * mult) + eq.defense) * (1 + cult.defensePct + this.attributes.vit * 0.03)),
      critChance: Math.min(0.9, base.critChance + eq.critChance + cult.critChance + this.attributes.agi * 0.008),
      critMultiplier: base.critMultiplier + (realm.tier - 1) * 0.14,
      moveSpeed: Math.min(15.0, base.moveSpeed + eq.moveSpeed + cult.moveSpeed + this.attributes.agi * 0.14),
      attackRange: base.attackRange,
      attackCooldown: Math.max(0.28, base.attackCooldown / (1 + cult.attackSpeedPct)),
    };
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
    if (key === '1') this.useSkill(SKILLS[0].id);
    if (key === '2') this.useSkill(SKILLS[1].id);
    if (key === '3') this.useSkill(SKILLS[2].id);
    if (key === '4') this.useSkill(SKILLS[3].id);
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
      this.stats = this.computeStats(this.stats.level, this.stats.exp, this.stats.hp, this.stats.mp);
      this.visualEquip.refresh(this.equipment, this.playerRig);
      this.vfx.spawnRing(this.playerX, this.playerZ, '#ffd84d', 2.8, 0.42);
      this.showToast(`Đã trang bị ${def.name}${affixNote}`);
      void this.saveNow(false);
      this.syncUI(true);
    }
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

    this.attackCooldownTimer = this.stats.attackCooldown;
    this.swingAnimTimer = 0.28;
    this.swingAnimType = 'slash';
    this.audio.playAttack();
    this.vfx.spawnBurst(
      this.playerX + Math.sin(this.playerFacing) * 1.1,
      1.15,
      this.playerZ + Math.cos(this.playerFacing) * 1.1,
      '#8ff2d8',
      6,
      2.6
    );

    if (target && Math.hypot(target.x - this.playerX, target.z - this.playerZ) <= this.stats.attackRange + 1.1) {
      const dmg = calculateDamage(
        this.stats.attack,
        target.def.defense,
        this.stats.critChance,
        this.stats.critMultiplier
      );
      this.applyDamageToMonster(target, dmg.amount, dmg.isCrit, '#ffffff');
    }
  }

  public useSkill(skillId: string): void {
    this.audio.unlock();
    if (this.playerDead) return;
    const skill = SKILLS.find((s) => s.id === skillId);
    if (!skill) return;

    if ((this.skillCooldowns[skill.id] ?? 0) > 0) {
      return;
    }
    if (this.stats.mp < skill.manaCost) {
      this.showToast('Không đủ Linh Lực!');
      return;
    }

    if (skill.targetType === 'self_heal') {
      this.stats.mp -= skill.manaCost;
      this.skillCooldowns[skill.id] = skill.cooldown;
      const healAmt = Math.max(skill.flatBonus, Math.round(this.stats.maxHp * 0.25));
      this.stats.hp = Math.min(this.stats.maxHp, this.stats.hp + healAmt);
      this.audio.playHeal();
      this.vfx.spawnRing(this.playerX, this.playerZ, skill.color, 3.0, 0.52);
      this.vfx.spawnBurst(this.playerX, 1.1, this.playerZ, skill.color, 16, 3.0);
      this.spawnFloatingText(this.playerX, 2.35, this.playerZ, `+${healAmt}`, skill.color, false);
      this.syncUI(true);
      return;
    }

    if (skill.targetType === 'aoe_around_player') {
      this.stats.mp -= skill.manaCost;
      this.skillCooldowns[skill.id] = skill.cooldown;
      this.swingAnimTimer = 0.42;
      this.swingAnimType = 'spin';
      this.audio.playSkill();
      this.vfx.spawnRing(this.playerX, this.playerZ, skill.color, skill.aoeRadius, 0.5);
      this.vfx.spawnBurst(this.playerX, 1.2, this.playerZ, skill.color, 18, 5.2);

      this.monsters.forEach((m) => {
        if (!m.isAlive()) return;
        if (Math.hypot(m.x - this.playerX, m.z - this.playerZ) <= skill.aoeRadius) {
          const dmg = calculateSkillDamage(
            this.stats.attack,
            m.def.defense,
            this.stats.critChance,
            this.stats.critMultiplier,
            skill
          );
          this.applyDamageToMonster(m, dmg.amount, dmg.isCrit, skill.color, getElementForSkill(skill.id, this.playerElement));
        }
      });
      this.syncUI(true);
      return;
    }

    // Targeted skills
    const target = this.getValidTarget(skill.range) ?? this.findNearestMonster(skill.range);
    if (!target) {
      this.showToast('Không có mục tiêu trong tầm!');
      return;
    }
    this.selectedTarget = target;
    this.playerFacing = Math.atan2(target.x - this.playerX, target.z - this.playerZ);
    this.stats.mp -= skill.manaCost;
    this.skillCooldowns[skill.id] = skill.cooldown;
    this.swingAnimTimer = 0.34;
    this.swingAnimType = 'slash';
    this.audio.playSkill();

    if (skill.vfxType === 'thunder_bolt') {
      this.vfx.spawnLightningBeam(target.x, target.z, skill.color);
      this.monsters.forEach((m) => {
        if (!m.isAlive()) return;
        if (Math.hypot(m.x - target.x, m.z - target.z) <= skill.aoeRadius) {
          const dmg = calculateSkillDamage(
            this.stats.attack,
            m.def.defense,
            this.stats.critChance,
            this.stats.critMultiplier,
            skill
          );
          this.applyDamageToMonster(m, dmg.amount, dmg.isCrit, skill.color, getElementForSkill(skill.id, this.playerElement));
        }
      });
    } else {
      this.vfx.spawnBurst(target.x, 1.3, target.z, skill.color, 14, 4.5);
      this.vfx.spawnRing(target.x, target.z, skill.color, 2.2, 0.38);
      const dmg = calculateSkillDamage(
        this.stats.attack,
        target.def.defense,
        this.stats.critChance,
        this.stats.critMultiplier,
        skill
      );
      this.applyDamageToMonster(target, dmg.amount, dmg.isCrit, skill.color, getElementForSkill(skill.id, this.playerElement));
    }

    this.syncUI(true);
  }

  private applyDamageToMonster(
    monster: MonsterEntity,
    amount: number,
    isCrit: boolean,
    color: string,
    attackElement: ElementType = this.playerElement
  ): void {
    const elInfo = getElementMultiplier(attackElement, monster.def.element ?? 'tho');
    const finalAmount = Math.max(1, Math.round(amount * elInfo.mult));
    this.audio.playHit(isCrit);
    const killed = monster.takeDamage(finalAmount);
    const tag = elInfo.relation === 'advantage' ? ' Khắc!' : elInfo.relation === 'disadvantage' ? ' ↓' : '';
    this.spawnFloatingText(
      monster.x,
      monster.def.tier === 'boss' ? 4.2 : monster.def.tier === 'elite' ? 3.2 : 1.9,
      monster.z,
      `${finalAmount}${isCrit ? '!' : ''}${tag}`,
      isCrit ? '#ffd84d' : color,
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
    this.swingAnimTimer = Math.max(0, this.swingAnimTimer - dt);
    this.autoPathTimer = Math.max(0, this.autoPathTimer - dt);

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

      if (Math.abs(inp.x) > 0.05 || Math.abs(inp.y) > 0.05) {
        // Manual input overrides auto & click movement
        this.autoPath = [];
        this.clickMoveTarget = null;
        this.clickMovePath = [];
        this.isoCamera.screenToWorldDir(inp.x, inp.y, this.scratchVec2);
        const nx = this.playerX + this.scratchVec2.x * this.stats.moveSpeed * dt;
        const nz = this.playerZ + this.scratchVec2.y * this.stats.moveSpeed * dt;
        const resolved = this.world.resolveCollision(nx, nz, GAME_CONFIG.WORLD.PLAYER_RADIUS);
        this.playerX = resolved.x;
        this.playerZ = resolved.z;
        this.playerFacing = Math.atan2(this.scratchVec2.x, this.scratchVec2.y);
        moving = true;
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
          if (moved < 0.005) {
            this.clickMoveTarget = null;
            this.clickMovePath = [];
          }
        }
      } else if (this.autoCombat) {
        // Full Auto Combat loop with A* grid pathfinding + tangential fallback
        if (!this.selectedTarget || !this.selectedTarget.isAlive()) {
          this.selectedTarget = this.findNearestMonster();
          this.autoPath = [];
          this.autoPathTimer = 0;
        }
        const target = this.selectedTarget;
        if (target) {
          const dx = target.x - this.playerX;
          const dz = target.z - this.playerZ;
          const dist = Math.hypot(dx, dz);

          // Auto heal if HP < 45%
          if (this.stats.hp < this.stats.maxHp * 0.45 && (this.skillCooldowns['hoi_xuan_phap'] ?? 0) <= 0) {
            this.useSkill('hoi_xuan_phap');
          }

          if (dist > this.stats.attackRange * 0.88) {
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
          } else {
            this.autoPath = [];
            this.autoStuckTimer = 0;
            this.autoLastDist = 999;
            this.playerFacing = Math.atan2(dx, dz);
            if ((this.skillCooldowns['ngu_kiem_thuat'] ?? 0) <= 0 && this.stats.mp >= 25) {
              this.useSkill('ngu_kiem_thuat');
            } else if ((this.skillCooldowns['thanh_lien_tran'] ?? 0) <= 0 && this.stats.mp >= 40) {
              this.useSkill('thanh_lien_tran');
            } else if (this.attackCooldownTimer <= 0) {
              this.triggerBasicAttack();
            }
          }
        }
      }

      // Player animation
      const rideHeight = this.visualEquip.getRideHeight();
      this.playerRig.root.position.set(this.playerX, 0, this.playerZ);
      this.playerRig.body.rotation.y = this.playerFacing;
      this.visualEquip.setMountFacing(this.playerFacing);

      if (moving) {
        this.walkAnimPhase += dt * 11;
        this.playerRig.leftLeg.rotation.x = Math.sin(this.walkAnimPhase) * 0.55;
        this.playerRig.rightLeg.rotation.x = -Math.sin(this.walkAnimPhase) * 0.55;
        this.playerRig.leftArm.rotation.x = -Math.sin(this.walkAnimPhase) * 0.42;
        this.playerRig.body.position.y = rideHeight + Math.abs(Math.sin(this.walkAnimPhase)) * 0.06;
        this.playerRig.ribbon.rotation.x = 0.5 + Math.sin(this.walkAnimPhase * 0.8) * 0.16;
      } else {
        this.walkAnimPhase += dt * 2.4;
        this.playerRig.leftLeg.rotation.x *= 0.82;
        this.playerRig.rightLeg.rotation.x *= 0.82;
        this.playerRig.leftArm.rotation.x *= 0.82;
        this.playerRig.body.position.y = rideHeight + Math.sin(this.walkAnimPhase) * 0.03;
        this.playerRig.ribbon.rotation.x = 0.25 + Math.sin(this.walkAnimPhase) * 0.06;
      }

      if (this.swingAnimTimer > 0) {
        const t = this.swingAnimTimer / 0.3;
        if (this.swingAnimType === 'spin') {
          this.playerRig.body.rotation.y += t * Math.PI * 3.5;
          this.playerRig.rightArm.rotation.x = -1.2;
        } else {
          this.playerRig.rightArm.rotation.x = -1.35 + (1 - t) * 2.2;
          this.playerRig.rightArm.rotation.z = -0.35 * t;
        }
      } else {
        this.playerRig.rightArm.rotation.x *= 0.8;
        this.playerRig.rightArm.rotation.z *= 0.8;
      }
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
          const floorK = 55 * getTowerFloor(this.currentFloor).atkMult;
          const dmg = calculateDamage(monster.def.attack, this.stats.defense, 0.06, 1.35, 1.0, 0, Math.random, floorK);
          this.stats.hp = Math.max(0, this.stats.hp - dmg.amount);
          this.spawnFloatingText(this.playerX, 2.2, this.playerZ, `-${dmg.amount}`, '#ff7070', false);
          if (this.stats.hp <= 0) {
            this.playerDead = true;
            this.autoCombat = false;
            this.showToast('Bạn đã trọng thương! Nhấn Hồi Sinh để tiếp tục.');
            this.syncUI(true);
          }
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
    this.playerRig.halo.rotation.z = elapsedTime * 0.5;
    this.visualEquip.updateAnimations(elapsedTime, this.playerX, this.playerZ, this.equipment);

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
      const cutoff = nowMs - 850;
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

    const sx = (this.scratchProj.x * 0.5 + 0.5) * window.innerWidth;
    const sy = (-this.scratchProj.y * 0.5 + 0.5) * window.innerHeight;
    this.floatingTexts.push({
      id: this.nextFloatId++,
      text,
      x: sx,
      y: sy,
      color,
      isCrit,
      createdAt: performance.now(),
    });
    if (this.floatingTexts.length > 16) {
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
      skillCooldowns: { ...this.skillCooldowns },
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
    this.stats = this.computeStats(data.level, data.exp, data.hp, data.mp);
    this.visualEquip.refresh(this.equipment, this.playerRig);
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
    this.resources.disposeAll();
    this.renderer.dispose();
  }
}