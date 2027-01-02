import * as THREE from 'three';
import thanhVanSonMap from '../../data/maps/thanh_van_son.json';
import dongBangMap from '../../data/maps/dong_bang.json';
import huyetHaiMap from '../../data/maps/huyet_hai.json';
import huKhongMap from '../../data/maps/hu_khong.json';
import { MaterialManager } from '../engine/MaterialManager';
import { ProceduralModels } from '../assets/ProceduralModels';
import { GridPathfinder, type GridPoint } from './Pathfinder';

export interface MapConfig {
  id: string;
  name: string;
  subtitle: string;
  worldSize: number;
  halfSize: number;
  chunkSize: number;
  groundColor?: string;
  waterColor?: string;
  mountainColor?: string;
  pathColor?: string;
  playerSpawn: { x: number; z: number };
  npc: { id: string; name: string; title: string; x: number; z: number };
  pond: { centerX: number; centerZ: number; radiusX: number; radiusZ: number };
  bridge: { x: number; z: number; width: number; length: number };
  pavilion: { x: number; z: number };
  portal: { x: number; z: number; label: string };
  spawnGroups: Array<{ id: string; monsterId: string; x: number; z: number; count: number; spread: number }>;
}

const MAPS_BY_ID: Record<string, MapConfig> = {
  thanh_van_son: thanhVanSonMap as MapConfig,
  dong_bang: dongBangMap as MapConfig,
  huyet_hai: huyetHaiMap as MapConfig,
  hu_khong: huKhongMap as MapConfig,
};

function getMapIdForTier(tier: number): string {
  if (tier <= 2) return 'thanh_van_son';
  if (tier <= 4) return 'dong_bang';
  if (tier === 5) return 'huyet_hai';
  return 'hu_khong';
}

export interface CircleCollider {
  x: number;
  z: number;
  radius: number;
}

export interface WorldChunk {
  key: string;
  cx: number;
  cz: number;
  group: THREE.Group;
}

export class WorldManager {
  public readonly root = new THREE.Group();
  public mapConfig: MapConfig = MAPS_BY_ID.thanh_van_son;
  private currentFloor = 1;
  public readonly colliders: CircleCollider[] = [];
  private readonly chunks = new Map<string, WorldChunk>();
  private pathfinder: GridPathfinder;
  private npcMesh: THREE.Group | null = null;
  private portalEnergy: THREE.Object3D | null = null;
  private portalRing: THREE.Object3D | null = null;
  private waterMesh: THREE.Mesh | null = null;
  private groundMesh: THREE.Mesh | null = null;

  constructor(
    private readonly mats: MaterialManager,
    private readonly models: ProceduralModels
  ) {
    this.rebuildWorld();
    this.pathfinder = new GridPathfinder(this.mapConfig.halfSize, 2.0, (x, z) =>
      this.isPositionBlocked(x, z, 0.7)
    );
  }

  private transformFloorPoint(x: number, z: number, floor: number): { x: number; z: number } {
    if (floor <= 1) return { x, z };
    const rotIdx = (floor - 1) % 4;
    const mirrorX = Math.floor((floor - 1) / 4) % 2 === 1 ? -1 : 1;
    const mx = x * mirrorX;
    if (rotIdx === 1) return { x: -z, z: mx };
    if (rotIdx === 2) return { x: -mx, z: -z };
    if (rotIdx === 3) return { x: z, z: -mx };
    return { x: mx, z };
  }

  private buildFloorMapConfig(base: MapConfig, floor: number): MapConfig {
    if (floor <= 1) return base;
    const rotIdx = (floor - 1) % 4;
    const swapAxes = rotIdx === 1 || rotIdx === 3;
    const pSpawn = this.transformFloorPoint(base.playerSpawn.x, base.playerSpawn.z, floor);
    const pNpc = this.transformFloorPoint(base.npc.x, base.npc.z, floor);
    const pPond = this.transformFloorPoint(base.pond.centerX, base.pond.centerZ, floor);
    const pBridge = this.transformFloorPoint(base.bridge.x, base.bridge.z, floor);
    const pPavilion = this.transformFloorPoint(base.pavilion.x, base.pavilion.z, floor);
    const pPortal = this.transformFloorPoint(base.portal.x, base.portal.z, floor);

    return {
      ...base,
      playerSpawn: pSpawn,
      npc: { ...base.npc, x: pNpc.x, z: pNpc.z },
      pond: {
        centerX: pPond.x,
        centerZ: pPond.z,
        radiusX: swapAxes ? base.pond.radiusZ : base.pond.radiusX,
        radiusZ: swapAxes ? base.pond.radiusX : base.pond.radiusZ,
      },
      bridge: {
        x: pBridge.x,
        z: pBridge.z,
        width: swapAxes ? base.bridge.length : base.bridge.width,
        length: swapAxes ? base.bridge.width : base.bridge.length,
      },
      pavilion: pPavilion,
      portal: { ...base.portal, x: pPortal.x, z: pPortal.z },
      spawnGroups: base.spawnGroups.map((g) => {
        const gp = this.transformFloorPoint(g.x, g.z, floor);
        return { ...g, x: gp.x, z: gp.z };
      }),
    };
  }

  public loadMapForTier(tier: number, floor = 1): boolean {
    const nextId = getMapIdForTier(tier);
    if (nextId === this.mapConfig.id && floor === this.currentFloor) return false;
    this.currentFloor = floor;
    const baseMap = MAPS_BY_ID[nextId] ?? MAPS_BY_ID.thanh_van_son;
    this.mapConfig = this.buildFloorMapConfig(baseMap, floor);
    this.rebuildWorld();
    this.pathfinder = new GridPathfinder(this.mapConfig.halfSize, 2.0, (x, z) =>
      this.isPositionBlocked(x, z, 0.7)
    );
    return true;
  }

  /** Rebuilds landmarks/chunks (e.g. after GLB props finish preloading). */
  public rebuild(): void {
    this.rebuildWorld();
    this.pathfinder = new GridPathfinder(this.mapConfig.halfSize, 2.0, (x, z) =>
      this.isPositionBlocked(x, z, 0.7)
    );
  }

  private rebuildWorld(): void {
    this.root.clear();
    this.colliders.length = 0;
    this.chunks.clear();
    this.npcMesh = null;
    this.portalEnergy = null;
    this.portalRing = null;
    this.waterMesh = null;
    this.groundMesh = null;

    this.buildTerrain();
    this.buildPondAndBridge();
    this.buildLandmarks();
    this.buildEnvironmentChunks();
  }

  private buildTerrain(): void {
    const size = this.mapConfig.worldSize;
    const groundGeo = new THREE.PlaneGeometry(size, size, 12, 12);
    groundGeo.rotateX(-Math.PI / 2);

    // Distinct terrain elevation per map biome + per-floor seed
    const mapId = this.mapConfig.id;
    const fSeed = this.currentFloor * 0.73;
    const pos = groundGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      const distCenter = Math.hypot(vx, vz);
      if (distCenter > 12) {
        let lift = 0;
        if (mapId === 'dong_bang') {
          lift = Math.abs(Math.sin(vx * 0.32 + vz * 0.18 + fSeed)) * 0.65 + (distCenter - 12) * 0.09;
        } else if (mapId === 'huyet_hai') {
          lift = Math.cos(vx * 0.25 + fSeed) * Math.sin(vz * 0.25 - fSeed) * 0.55 + (distCenter - 12) * 0.07;
        } else if (mapId === 'hu_khong') {
          lift = Math.round((Math.sin(vx * 0.28 + fSeed) + Math.cos(vz * 0.28 - fSeed)) * 1.5) * 0.32 + (distCenter - 12) * 0.08;
        } else {
          lift = Math.sin(vx * 0.22 + fSeed) * Math.cos(vz * 0.2 - fSeed) * 0.4 + (distCenter - 12) * 0.06;
        }
        pos.setY(i, lift);
      }
    }
    groundGeo.computeVertexNormals();

    const groundMat = new THREE.MeshStandardMaterial({
      color: this.mapConfig.groundColor ?? '#4f7349',
      roughness: 0.96,
      metalness: 0.02,
      flatShading: true,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.receiveShadow = true;
    this.groundMesh = ground;
    this.root.add(ground);

    // Distant stylized mountain rim framing the map
    const mountainMat = this.mats.flatStandard(this.mapConfig.mountainColor ?? '#42595b', 0.95);
    for (let i = 0; i < 18; i++) {
      const angle = (i / 18) * Math.PI * 2;
      const dist = this.mapConfig.halfSize + 10 + (i % 3) * 4;
      const height = 10 + (i % 4) * 4.5;
      const peak = new THREE.Mesh(new THREE.ConeGeometry(8 + (i % 3) * 3, height, 6), mountainMat);
      peak.position.set(Math.cos(angle) * dist, height * 0.42, Math.sin(angle) * dist);
      peak.rotation.y = i * 0.7;
      this.root.add(peak);
    }
  }

  private buildPondAndBridge(): void {
    const { centerX, centerZ, radiusX, radiusZ } = this.mapConfig.pond;
    const pondGeo = new THREE.CircleGeometry(1, 20);
    pondGeo.rotateX(-Math.PI / 2);
    const waterMat = this.mats.waterMaterial().clone();
    if (this.mapConfig.waterColor) {
      waterMat.color.set(this.mapConfig.waterColor);
    }
    this.waterMesh = new THREE.Mesh(pondGeo, waterMat);
    this.waterMesh.scale.set(radiusX, 1, radiusZ);
    this.waterMesh.position.set(centerX, 0.04, centerZ);
    this.root.add(this.waterMesh);

    // Wooden bridge crossing the north edge of the pond
    const bridgeWood = this.mats.flatStandard('#7a5338', 0.88);
    const bridgeGroup = new THREE.Group();
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(this.mapConfig.bridge.length, 0.28, this.mapConfig.bridge.width),
      bridgeWood
    );
    deck.position.y = 0.28;
    deck.receiveShadow = true;
    deck.castShadow = true;
    bridgeGroup.add(deck);

    for (let i = -1; i <= 1; i++) {
      const postL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.8, 0.16), bridgeWood);
      postL.position.set(i * 1.4, 0.68, -1.15);
      const postR = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.8, 0.16), bridgeWood);
      postR.position.set(i * 1.4, 0.68, 1.15);
      bridgeGroup.add(postL, postR);
    }
    bridgeGroup.position.set(this.mapConfig.bridge.x, 0, this.mapConfig.bridge.z);
    this.root.add(bridgeGroup);
  }

  private buildLandmarks(): void {
    // Portal gate
    const portal = this.models.createPortalGate();
    portal.position.set(this.mapConfig.portal.x, 0, this.mapConfig.portal.z);
    this.portalEnergy = portal.getObjectByName('portal_energy') ?? null;
    this.portalRing = portal.getObjectByName('portal_ring') ?? null;
    this.root.add(portal);

    // Lanterns lining main path
    const lanternCoords = [
      [-2.8, 6],
      [2.8, 6],
      [-2.8, -6],
      [2.8, -6],
      [-2.8, -15],
      [2.8, -15],
    ];
    lanternCoords.forEach(([lx, lz]) => {
      const lantern = this.models.createLantern();
      lantern.position.set(lx, 0, lz);
      this.root.add(lantern);
    });

    // NPC Elder
    this.npcMesh = this.models.createNpcMesh();
    this.npcMesh.position.set(this.mapConfig.npc.x, 0, this.mapConfig.npc.z);
    this.npcMesh.rotation.y = 0.65;
    this.root.add(this.npcMesh);
    this.colliders.push({ x: this.mapConfig.npc.x, z: this.mapConfig.npc.z, radius: 0.75 });
  }

  private getOrCreateChunk(cx: number, cz: number): WorldChunk {
    const key = `${cx},${cz}`;
    let chunk = this.chunks.get(key);
    if (!chunk) {
      const group = new THREE.Group();
      this.root.add(group);
      chunk = { key, cx, cz, group };
      this.chunks.set(key, chunk);
    }
    return chunk;
  }

  private buildEnvironmentChunks(): void {
    const chunkSize = this.mapConfig.chunkSize;
    const mapId = this.mapConfig.id;

    const MAP_PROPS: Record<string, Array<{ x: number; z: number; kind: 'pine' | 'peach' | 'rock'; scale: number }>> = {
      thanh_van_son: [
        { x: -6.5, z: 6.5, kind: 'peach', scale: 0.95 },
        { x: -13.5, z: 2.5, kind: 'pine', scale: 1.05 },
        { x: -15.5, z: 10.5, kind: 'pine', scale: 1.1 },
        { x: -15.5, z: 16, kind: 'rock', scale: 1.05 },
        { x: -7.5, z: 16.5, kind: 'pine', scale: 1.0 },
        { x: 5.5, z: 16, kind: 'peach', scale: 0.95 },
        { x: 14.5, z: 13.5, kind: 'pine', scale: 1.1 },
        { x: 16.5, z: 4, kind: 'peach', scale: 1.0 },
        { x: 16, z: -3.5, kind: 'pine', scale: 1.0 },
        { x: 6.5, z: -3.5, kind: 'peach', scale: 1.0 },
        { x: 15.5, z: -12, kind: 'pine', scale: 1.1 },
        { x: 9.5, z: -14.5, kind: 'rock', scale: 1.0 },
        { x: -6.5, z: -13.5, kind: 'pine', scale: 1.05 },
        { x: -15.5, z: -8, kind: 'pine', scale: 1.1 },
        { x: -16, z: -16, kind: 'rock', scale: 1.1 },
        { x: -9.5, z: -17.5, kind: 'peach', scale: 1.0 },
        { x: 9.5, z: -17.5, kind: 'peach', scale: 1.0 },
        { x: 4.5, z: 10.5, kind: 'rock', scale: 0.85 },
        { x: -18, z: 0, kind: 'pine', scale: 1.15 },
        { x: 18, z: 0, kind: 'pine', scale: 1.15 },
        { x: 0, z: 18, kind: 'pine', scale: 1.05 },
      ],
      dong_bang: [
        { x: -14, z: -12, kind: 'rock', scale: 1.2 },
        { x: -8, z: -15, kind: 'pine', scale: 1.15 },
        { x: 7, z: -16, kind: 'rock', scale: 1.1 },
        { x: 15, z: -14, kind: 'pine', scale: 1.2 },
        { x: 16.5, z: -6, kind: 'rock', scale: 1.05 },
        { x: 5.5, z: -8, kind: 'rock', scale: 0.9 },
        { x: -5.5, z: -6.5, kind: 'pine', scale: 1.0 },
        { x: -16.5, z: -2, kind: 'rock', scale: 1.15 },
        { x: 14.5, z: 4.5, kind: 'pine', scale: 1.1 },
        { x: 7.5, z: 12.5, kind: 'rock', scale: 1.0 },
        { x: 16, z: 14.5, kind: 'pine', scale: 1.15 },
        { x: -4.5, z: 16.5, kind: 'rock', scale: 1.05 },
        { x: -15.5, z: 14, kind: 'pine', scale: 1.1 },
        { x: 4.5, z: 3.5, kind: 'rock', scale: 0.85 },
      ],
      huyet_hai: [
        { x: -9.5, z: 9.5, kind: 'rock', scale: 1.15 },
        { x: 9.5, z: 9.5, kind: 'rock', scale: 1.15 },
        { x: -10.5, z: -11, kind: 'rock', scale: 1.2 },
        { x: 15.5, z: -14, kind: 'rock', scale: 1.15 },
        { x: -16, z: 1.5, kind: 'pine', scale: 1.05 },
        { x: 16.5, z: 2.5, kind: 'pine', scale: 1.05 },
        { x: -4.5, z: -15.5, kind: 'rock', scale: 1.0 },
        { x: 4.5, z: -15.5, kind: 'rock', scale: 1.0 },
        { x: -15, z: 15, kind: 'rock', scale: 1.25 },
        { x: 15, z: 15, kind: 'rock', scale: 1.25 },
        { x: 0, z: 16.5, kind: 'pine', scale: 1.1 },
        { x: -5.5, z: 5.5, kind: 'rock', scale: 0.85 },
        { x: 5.5, z: -5.5, kind: 'rock', scale: 0.85 },
      ],
      hu_khong: [
        { x: -8.5, z: -8.5, kind: 'rock', scale: 1.15 },
        { x: 8.5, z: -8.5, kind: 'rock', scale: 1.15 },
        { x: -8.5, z: 8.5, kind: 'rock', scale: 1.15 },
        { x: 8.5, z: 8.5, kind: 'rock', scale: 1.15 },
        { x: -15.5, z: -15.5, kind: 'rock', scale: 1.3 },
        { x: 15.5, z: -15.5, kind: 'rock', scale: 1.3 },
        { x: -15.5, z: 15.5, kind: 'rock', scale: 1.3 },
        { x: 15.5, z: 15.5, kind: 'rock', scale: 1.3 },
        { x: -17, z: 0, kind: 'pine', scale: 1.1 },
        { x: 17, z: 0, kind: 'pine', scale: 1.1 },
        { x: -12, z: -4, kind: 'rock', scale: 0.95 },
        { x: 12, z: 4, kind: 'rock', scale: 0.95 },
      ],
    };

    const props = MAP_PROPS[mapId] ?? MAP_PROPS.thanh_van_son;

    // Distinct prop silhouettes per map biome
    const crystalMat =
      mapId === 'dong_bang'
        ? this.mats.flatEmissive('#7be0ff', '#38bdf8', 0.45)
        : mapId === 'huyet_hai'
          ? this.mats.flatEmissive('#d9383a', '#ff4d4d', 0.45)
          : mapId === 'hu_khong'
            ? this.mats.flatEmissive('#a855f7', '#c084fc', 0.55)
            : null;

    const floorRot = ((this.currentFloor - 1) % 8) * (Math.PI / 4);
    const cosR = Math.cos(floorRot);
    const sinR = Math.sin(floorRot);

    props.forEach((p, idx) => {
      const px = this.currentFloor === 1 ? p.x : Number((p.x * cosR - p.z * sinR).toFixed(2));
      const pz = this.currentFloor === 1 ? p.z : Number((p.x * sinR + p.z * cosR).toFixed(2));
      const { pond, portal, npc, playerSpawn, bridge } = this.mapConfig;
      const inPond =
        Math.pow((px - pond.centerX) / (pond.radiusX + 1.1), 2) +
          Math.pow((pz - pond.centerZ) / (pond.radiusZ + 1.1), 2) <
        1;
      const onBridge =
        Math.abs(px - bridge.x) <= bridge.length * 0.7 &&
        Math.abs(pz - bridge.z) <= bridge.width * 0.8;
      const nearLandmark =
        Math.hypot(px - portal.x, pz - portal.z) < 3.4 ||
        Math.hypot(px - npc.x, pz - npc.z) < 2.2 ||
        Math.hypot(px - playerSpawn.x, pz - playerSpawn.z) < 2.6;
      if (inPond || onBridge || nearLandmark) return;

      const cx = Math.floor(px / chunkSize);
      const cz = Math.floor(pz / chunkSize);
      const chunk = this.getOrCreateChunk(cx, cz);

      let mesh: THREE.Object3D;
      const isCrystal = crystalMat && (p.kind === 'rock' || (idx + this.currentFloor) % 3 === 0);
      if (isCrystal && crystalMat) {
        const pillar = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.75 * p.scale, 0),
          crystalMat
        );
        pillar.scale.set(0.85, 2.2, 0.85);
        pillar.position.y = 1.15 * p.scale;
        pillar.castShadow = true;
        mesh = pillar;
      } else {
        const asRock = p.kind === 'rock' || (this.currentFloor > 1 && (idx + this.currentFloor) % 5 === 0);
        mesh = asRock
          ? this.models.createRock(p.scale)
          : this.models.createTree(mapId === 'thanh_van_son' && p.kind === 'peach');
      }
      mesh.position.set(px, mesh.position.y, pz);
      mesh.rotation.y = ((idx + this.currentFloor) * 1.17) % (Math.PI * 2);
      if (p.kind !== 'rock' && !isCrystal) mesh.scale.setScalar(p.scale);
      chunk.group.add(mesh);

      this.colliders.push({
        x: px,
        z: pz,
        radius: p.kind === 'rock' ? 0.9 * p.scale : 0.65 * p.scale,
      });
    });
  }

  public setGroundColor(hex: string): void {
    if (this.groundMesh && this.groundMesh.material instanceof THREE.MeshStandardMaterial) {
      this.groundMesh.material.color.set(hex);
    }
  }

  public updateChunksAround(playerX: number, playerZ: number, viewDistance: number): void {
    const chunkSize = this.mapConfig.chunkSize;
    const maxChunkDist = Math.ceil(viewDistance / chunkSize) + 1;
    const pCx = Math.floor(playerX / chunkSize);
    const pCz = Math.floor(playerZ / chunkSize);

    this.chunks.forEach((chunk) => {
      const dist = Math.max(Math.abs(chunk.cx - pCx), Math.abs(chunk.cz - pCz));
      chunk.group.visible = dist <= maxChunkDist;
    });
  }

  public updateAmbient(elapsedTime: number): void {
    if (this.npcMesh) {
      const marker = this.npcMesh.getObjectByName('npc_marker');
      if (marker) {
        marker.position.y = 2.65 + Math.sin(elapsedTime * 2.8) * 0.14;
        marker.rotation.y = elapsedTime * 1.8;
      }
    }
    if (this.portalRing) {
      this.portalRing.rotation.z = elapsedTime * 0.9;
    }
    if (this.portalEnergy instanceof THREE.Mesh) {
      const mat = this.portalEnergy.material;
      if (mat instanceof THREE.MeshBasicMaterial) {
        mat.opacity = 0.28 + Math.sin(elapsedTime * 2.2) * 0.08;
      }
    }
    if (this.waterMesh) {
      this.waterMesh.position.y = 0.04 + Math.sin(elapsedTime * 1.6) * 0.015;
    }
  }

  /**
   * Returns true if a circle centered at (x, z) overlaps world bounds, pond (outside bridge), or static obstacles.
   */
  public isPositionBlocked(x: number, z: number, radius: number): boolean {
    const limit = this.mapConfig.halfSize - 3.5;
    if (Math.abs(x) > limit || Math.abs(z) > limit) return true;

    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      const dx = x - c.x;
      const dz = z - c.z;
      const minDist = radius + c.radius;
      if (dx * dx + dz * dz < minDist * minDist) return true;
    }

    const { bridge, pond } = this.mapConfig;
    const onBridge =
      Math.abs(x - bridge.x) <= bridge.length * 0.55 &&
      Math.abs(z - bridge.z) <= bridge.width * 0.55;
    if (!onBridge) {
      const ndx = (x - pond.centerX) / (pond.radiusX - 0.3);
      const ndz = (z - pond.centerZ) / (pond.radiusZ - 0.3);
      if (ndx * ndx + ndz * ndz < 1) return true;
    }
    return false;
  }

  /**
   * Computes a coarse A* path avoiding trees, rocks, pavilion, NPC, and pond.
   */
  public findPath(startX: number, startZ: number, goalX: number, goalZ: number): GridPoint[] {
    return this.pathfinder.findPath(startX, startZ, goalX, goalZ);
  }

  /**
   * Resolves world boundary, pond (excluding bridge), and static obstacle collisions.
   */
  public resolveCollision(x: number, z: number, radius: number): { x: number; z: number } {
    const limit = this.mapConfig.halfSize - 3.5;
    let rx = Math.max(-limit, Math.min(limit, x));
    let rz = Math.max(-limit, Math.min(limit, z));

    // Static circular obstacles (trees, rocks, pavilion, NPC)
    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      const dx = rx - c.x;
      const dz = rz - c.z;
      const minDist = radius + c.radius;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist) {
        const dist = Math.sqrt(distSq) || 0.001;
        rx = c.x + (dx / dist) * minDist;
        rz = c.z + (dz / dist) * minDist;
      }
    }

    // Pond ellipse collision (walkable if on bridge strip)
    const { bridge, pond } = this.mapConfig;
    const onBridge =
      Math.abs(rx - bridge.x) <= bridge.length * 0.55 &&
      Math.abs(rz - bridge.z) <= bridge.width * 0.55;
    if (!onBridge) {
      const ndx = (rx - pond.centerX) / (pond.radiusX - 0.3);
      const ndz = (rz - pond.centerZ) / (pond.radiusZ - 0.3);
      const ellDistSq = ndx * ndx + ndz * ndz;
      if (ellDistSq < 1) {
        const inv = 1 / (Math.sqrt(ellDistSq) || 0.001);
        rx = pond.centerX + ndx * inv * (pond.radiusX - 0.25);
        rz = pond.centerZ + ndz * inv * (pond.radiusZ - 0.25);
      }
    }

    return { x: rx, z: rz };
  }
}