import * as THREE from 'three';
import { ModelRegistry } from '../assets/ModelRegistry';
import { ProceduralModels } from '../assets/ProceduralModels';
import { getItemDef } from '../systems/inventory/InventorySystem';
import type { MountVisualConfig } from './PlayerTypes';

/**
 * Controls mount visuals, RideSeat attachment, flying hover motion,
 * and clean mount/dismount disposal without double transforms.
 */
export class PlayerMountController {
  private mountRoot: THREE.Group | null = null;
  private rideSeat: THREE.Object3D | null = null;
  private config: MountVisualConfig | null = null;
  private equippedMountId: string | null = null;

  constructor(
    private readonly playerRoot: THREE.Group,
    private readonly models: ProceduralModels,
    private readonly registry?: ModelRegistry | null
  ) {}

  public isMounted(): boolean {
    return this.mountRoot !== null;
  }

  public isFlying(): boolean {
    return this.config?.isFlying ?? false;
  }

  public getRideHeight(): number {
    return this.config?.rideHeight ?? 0;
  }

  public getConfig(): MountVisualConfig | null {
    return this.config;
  }

  public getRideSeat(): THREE.Object3D | null {
    return this.rideSeat;
  }

  /**
   * Equips or dismounts based on inventory mount ID.
   * Returns 'mounted' | 'dismounted' | 'unchanged' so caller can trigger one-shot anims.
   */
  public syncMount(mountItemId: string | null): 'mounted' | 'dismounted' | 'unchanged' {
    if (mountItemId === this.equippedMountId) return 'unchanged';

    if (!mountItemId) {
      this.dismount();
      return 'dismounted';
    }

    this.dismount();
    this.equippedMountId = mountItemId;
    const tier = getItemDef(mountItemId)?.tier ?? 1;

    const glb = this.registry?.clone('mounts', mountItemId) ?? null;
    if (glb) {
      this.mountRoot = glb;
      const seat = glb.getObjectByName('RideSeat') ?? new THREE.Group();
      if (!seat.parent) {
        seat.name = 'RideSeat';
        seat.position.set(0, 0.72, 0);
        glb.add(seat);
      }
      this.rideSeat = seat;
      this.config = {
        id: mountItemId,
        tier,
        assetKey: mountItemId,
        isFlying: tier >= 4,
        rideHeight: seat.position.y,
        seatOffset: [seat.position.x, seat.position.y, seat.position.z],
        seatFacingOffset: 0,
      };
    } else {
      const rig = this.models.createMountRig(tier, mountItemId);
      this.mountRoot = rig.root;
      const seat = new THREE.Group();
      seat.name = 'RideSeat';
      seat.position.set(0, rig.rideHeight, 0);
      rig.root.add(seat);
      this.rideSeat = seat;
      this.config = {
        id: mountItemId,
        tier,
        isFlying: rig.isFlying,
        rideHeight: rig.rideHeight,
        seatOffset: [0, rig.rideHeight, 0],
        seatFacingOffset: 0,
      };
    }

    this.playerRoot.add(this.mountRoot);
    return 'mounted';
  }

  public dismount(): void {
    if (this.mountRoot) {
      this.playerRoot.remove(this.mountRoot);
      ModelRegistry.disposeInstance(this.mountRoot);
      this.mountRoot = null;
    }
    this.rideSeat = null;
    this.config = null;
    this.equippedMountId = null;
  }

  public update(elapsedTime: number, _facing: number, moving: boolean): void {
    if (!this.mountRoot || !this.config) return;

    this.mountRoot.rotation.y = this.config.seatFacingOffset;
    const hoverAmp = this.config.isFlying ? 0.14 : moving ? 0.04 : 0;
    const hoverFreq = this.config.isFlying ? 3.0 : 8.0;
    this.mountRoot.position.y = hoverAmp > 0 ? Math.sin(elapsedTime * hoverFreq) * hoverAmp : 0;

    const wL = this.mountRoot.getObjectByName('wing_left');
    const wR = this.mountRoot.getObjectByName('wing_right');
    if (wL && wR) {
      const flap = Math.sin(elapsedTime * 5.2) * 0.28;
      wL.rotation.z = flap;
      wR.rotation.z = -flap;
    }

    const sRing = this.mountRoot.getObjectByName('spin_ring');
    if (sRing) sRing.rotation.z = elapsedTime * 1.4;
    const sRing2 = this.mountRoot.getObjectByName('spin_ring_2');
    if (sRing2) sRing2.rotation.z = -elapsedTime * 1.05;
  }

  public dispose(): void {
    this.dismount();
  }
}
