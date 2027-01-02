import * as THREE from 'three';
import type { EquipmentState } from './types';
import { ProceduralModels, type PlayerRig } from '../assets/ProceduralModels';
import { getItemDef } from '../systems/inventory/InventorySystem';

/**
 * Manages 3D equipment attachments on the player: mount under feet,
 * floating artifact halo, and orbiting spirit beast orb.
 * Extracted from Game.ts to keep the core loop clean and modular.
 */
export class VisualEquipManager {
  private readonly spiritBeastOrb: THREE.Mesh;
  private mountGroup: THREE.Group | null = null;
  private mountRideHeight = 0;
  private mountIsFlying = false;
  private equippedMountId: string | null = null;
  private artifactGroup: THREE.Group | null = null;
  private equippedArtifactId: string | null = null;

  constructor(
    scene: THREE.Scene,
    private readonly models: ProceduralModels
  ) {
    this.spiritBeastOrb = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.26, 0),
      new THREE.MeshStandardMaterial({
        color: '#5cf2cb',
        emissive: '#38d9a9',
        emissiveIntensity: 0.75,
        flatShading: true,
      })
    );
    scene.add(this.spiritBeastOrb);
  }

  public getRideHeight(): number {
    return this.mountRideHeight;
  }

  public refresh(equipment: EquipmentState, playerRig: PlayerRig): void {
    // Mount 3D mesh directly under player's feet
    if (equipment.mount !== this.equippedMountId) {
      this.equippedMountId = equipment.mount;
      if (this.mountGroup) {
        playerRig.root.remove(this.mountGroup);
        this.mountGroup = null;
      }
      if (equipment.mount) {
        const tier = getItemDef(equipment.mount)?.tier ?? 1;
        const rig = this.models.createMountRig(tier);
        this.mountGroup = rig.root;
        this.mountRideHeight = rig.rideHeight;
        this.mountIsFlying = rig.isFlying;
        playerRig.root.add(rig.root);
      } else {
        this.mountRideHeight = 0;
        this.mountIsFlying = false;
      }
    }

    // Artifact 3D halo orbiting behind player's back
    if (equipment.artifact !== this.equippedArtifactId) {
      this.equippedArtifactId = equipment.artifact;
      if (this.artifactGroup) {
        playerRig.body.remove(this.artifactGroup);
        this.artifactGroup = null;
      }
      if (equipment.artifact) {
        const tier = getItemDef(equipment.artifact)?.tier ?? 1;
        this.artifactGroup = this.models.createArtifactRig(tier);
        this.artifactGroup.position.set(0, 1.55, -0.58);
        playerRig.body.add(this.artifactGroup);
      }
    }
  }

  public setMountFacing(facing: number): void {
    if (this.mountGroup) {
      this.mountGroup.rotation.y = facing;
    }
  }

  public updateAnimations(
    elapsedTime: number,
    playerX: number,
    playerZ: number,
    equipment: EquipmentState
  ): void {
    if (this.mountGroup) {
      const hover = this.mountIsFlying ? Math.sin(elapsedTime * 3.0) * 0.14 : 0;
      this.mountGroup.position.y = hover;
      const wL = this.mountGroup.getObjectByName('wing_left');
      const wR = this.mountGroup.getObjectByName('wing_right');
      if (wL && wR) {
        const flap = Math.sin(elapsedTime * 5.2) * 0.28;
        wL.rotation.z = flap;
        wR.rotation.z = -flap;
      }
      const sRing = this.mountGroup.getObjectByName('spin_ring');
      if (sRing) sRing.rotation.z = elapsedTime * 1.4;
    }

    if (this.artifactGroup) {
      this.artifactGroup.rotation.z = elapsedTime * 1.2;
      this.artifactGroup.position.y = 1.55 + Math.sin(elapsedTime * 2.5) * 0.08;
    }

    this.spiritBeastOrb.visible = Boolean(equipment.spirit_beast);
    if (this.spiritBeastOrb.visible) {
      const ang = elapsedTime * 1.9;
      this.spiritBeastOrb.position.set(
        playerX + Math.cos(ang) * 1.15,
        1.65 + Math.sin(elapsedTime * 3.4) * 0.16,
        playerZ + Math.sin(ang) * 1.15
      );
      this.spiritBeastOrb.rotation.y = elapsedTime * 2.4;
      const bTier = getItemDef(equipment.spirit_beast ?? '')?.tier ?? 1;
      const orbColor = ['#a8e6cf', '#5ce1e6', '#ffd166', '#ff9f43', '#ee5253', '#a55eea', '#ffeaa7'][
        Math.min(6, bTier - 1)
      ];
      const mat = this.spiritBeastOrb.material as THREE.MeshStandardMaterial;
      mat.color.set(orbColor);
      mat.emissive.set(orbColor);
    }
  }
}