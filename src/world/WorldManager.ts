import * as THREE from 'three';
import mapData from '../../data/maps/thanh_van_son.json';
import { MaterialManager } from '../engine/MaterialManager';
import { ProceduralModels } from '../assets/ProceduralModels';
import { GridPathfinder, type GridPoint } from './Pathfinder';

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
  public readonly mapConfig = mapData;
  public readonly colliders: CircleCollider[] = [];
  private readonly chunks = new Map<string, WorldChunk>();
  private readonly pathfinder: GridPathfinder;
  private npcMesh: THREE.Group | null = null;
  private portalEnergy: THREE.Object3D | null = null;
  private portalRing: THREE.Object3D | null = null;
  private waterMesh: THREE.Mesh | null = null;
  private groundMesh: THREE.Mesh | null = null;

  constructor(
    private readonly mats: MaterialManager,
    private readonly models: ProceduralModels
  ) {
    this.buildTerrain();
    this.buildPaths();
    this.buildPondAndBridge();
    this.buildLandmarks();
    this.buildEnvironmentChunks();
    this.pathfinder = new GridPathfinder(this.mapConfig.halfSize, 2.0, (x, z) =>
      this.isPositionBlocked(x, z, 0.7)
    );
  }

  private buildTerrain(): void {
    const size = this.mapConfig.worldSize;
    const groundGeo = new THREE.PlaneGeometry(size, size, 12, 12);
    groundGeo.rotateX(-Math.PI / 2);

    // Subtle vertex elevation outside main center path
    const pos = groundGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      const distCenter = Math.hypot(vx, vz);
      if (distCenter > 15) {
        const lift = Math.sin(vx * 0.22) * Math.cos(vz * 0.2) * 0.35 + (distCenter - 15) * 0.06;
        pos.setY(i, lift);
      }
    }
    groundGeo.computeVertexNormals();

    const groundMat = new THREE.MeshStandardMaterial({ color: '#4f7349', roughness: 0.96, metalness: 0.02, flatShading: true });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.receiveShadow = true;
    this.groundMesh = ground;
    this.root.add(ground);

    // Distant stylized mountain rim framing the map
    const mountainMat = this.mats.flatStandard('#42595b', 0.95);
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

  private buildPaths(): void {
    const pathMat = this.mats.flatStandard('#9e8f6e', 0.95);

    // North-South stone road from spawn to portal
    const mainRoad = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 36), pathMat);
    mainRoad.rotation.x = -Math.PI / 2;
    mainRoad.position.set(0, 0.03, -2);
    mainRoad.receiveShadow = true;
    this.root.add(mainRoad);

    // East-West branch toward pond bridge & pavilion
    const crossRoad = new THREE.Mesh(new THREE.PlaneGeometry(24, 3.4), pathMat);
    crossRoad.rotation.x = -Math.PI / 2;
    crossRoad.position.set(1, 0.032, 2.2);
    crossRoad.receiveShadow = true;
    this.root.add(crossRoad);
  }

  private buildPondAndBridge(): void {
    const { centerX, centerZ, radiusX, radiusZ } = this.mapConfig.pond;
    const pondGeo = new THREE.CircleGeometry(1, 20);
    pondGeo.rotateX(-Math.PI / 2);
    this.waterMesh = new THREE.Mesh(pondGeo, this.mats.waterMaterial());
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
    // Pavilion
    const pavilion = this.models.createPavilion();
    pavilion.position.set(this.mapConfig.pavilion.x, 0, this.mapConfig.pavilion.z);
    this.root.add(pavilion);
    this.colliders.push({ x: this.mapConfig.pavilion.x, z: this.mapConfig.pavilion.z, radius: 3.1 });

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
    const props: Array<{ x: number; z: number; kind: 'pine' | 'peach' | 'rock'; scale: number }> = [
      // Deterministic curated placement for compact 48x48 floor arena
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
    ];

    props.forEach((p, idx) => {
      const cx = Math.floor(p.x / chunkSize);
      const cz = Math.floor(p.z / chunkSize);
      const chunk = this.getOrCreateChunk(cx, cz);

      const mesh =
        p.kind === 'rock'
          ? this.models.createRock(p.scale)
          : this.models.createTree(p.kind === 'peach');
      mesh.position.set(p.x, 0, p.z);
      mesh.rotation.y = (idx * 1.17) % (Math.PI * 2);
      if (p.kind !== 'rock') mesh.scale.setScalar(p.scale);
      chunk.group.add(mesh);

      this.colliders.push({
        x: p.x,
        z: p.z,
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