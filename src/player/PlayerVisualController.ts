import * as THREE from 'three';
import type { EquipmentState, QualityLevel } from '../core/types';
import { ModelRegistry } from '../assets/ModelRegistry';
import { ProceduralModels } from '../assets/ProceduralModels';
import { getItemDef } from '../systems/inventory/InventorySystem';
import { PlayerAnimationStateMachine } from './PlayerAnimationStateMachine';
import { PlayerAnimator } from './PlayerAnimator';
import { PlayerEquipment } from './PlayerEquipment';
import { PlayerModel } from './PlayerModel';
import { PlayerMountController } from './PlayerMountController';
import type { PlayerAnimState, PlayerVisualUpdateInput } from './PlayerTypes';

const REALM_AURA_COLORS = ['#a8e6cf', '#5ce1e6', '#ffd166', '#ff9f43', '#ee5253', '#a55eea', '#ffeaa7'];
const UP_AXIS = new THREE.Vector3(0, 1, 0);
const FACING_QUAT = new THREE.Quaternion();

function shortestAngleDelta(from: number, to: number): number {
  let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

/**
 * Facade coordinating PlayerModel, Skeleton, AnimationStateMachine, Animator,
 * Equipment/Sockets, MountController, and Spirit Beast companion for Game.ts.
 */
export class PlayerVisualController {
  public readonly root: THREE.Group;
  public readonly model: PlayerModel;
  public readonly stateMachine = new PlayerAnimationStateMachine();
  public readonly animator: PlayerAnimator;
  public readonly equipment: PlayerEquipment;
  public readonly mountController: PlayerMountController;

  private spiritBeastGroup: THREE.Group | null = null;
  private equippedBeastId: string | null = null;
  private weaponTrailMesh: THREE.Mesh;
  private weaponTrailTimer = 0;
  private weaponTrailColor = '#8ff2d8';
  private smoothedFacing = Math.PI;
  private wasDead = false;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly models: ProceduralModels,
    private readonly registry?: ModelRegistry | null
  ) {
    this.model = PlayerModel.create(registry);
    this.root = this.model.instance.root;
    this.scene.add(this.root);

    this.weaponTrailMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.85, 1.45, 18, 1, -Math.PI * 0.42, Math.PI * 0.84),
      new THREE.MeshBasicMaterial({
        color: this.weaponTrailColor,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0,
      })
    );
    this.weaponTrailMesh.rotation.x = -Math.PI / 2;
    this.weaponTrailMesh.position.y = 1.15;
    this.weaponTrailMesh.visible = false;
    const hips = this.model.skeleton.getBone('Hips');
    (hips ?? this.root).add(this.weaponTrailMesh);

    this.animator = new PlayerAnimator(
      this.model.skeleton,
      this.stateMachine,
      this.model.mixer,
      this.model.clipsByName
    );
    this.equipment = new PlayerEquipment(this.model.skeleton, models, registry);
    this.mountController = new PlayerMountController(this.root, models, registry);
  }

  public setRealmVisual(realmTier: number): void {
    const idx = Math.max(0, Math.min(6, realmTier - 1));
    const color = REALM_AURA_COLORS[idx];
    this.weaponTrailColor = color;
    const trailMat = this.weaponTrailMesh.material as THREE.MeshBasicMaterial;
    trailMat.color.set(color);

    const halo = this.model.instance.halo;
    if (halo instanceof THREE.Mesh && halo.material instanceof THREE.MeshBasicMaterial) {
      halo.material.color.set(color);
      halo.scale.setScalar(1 + idx * 0.06);
    }

    const defWeapon = this.root.getObjectByName('DefaultWeaponMesh');
    if (defWeapon instanceof THREE.Mesh && defWeapon.material instanceof THREE.MeshStandardMaterial) {
      defWeapon.material.color.set(color);
      defWeapon.material.emissive.set(color);
    }
  }

  public isFlyingMount(): boolean {
    return this.mountController.isFlying();
  }

  public getRideHeight(): number {
    return this.mountController.getRideHeight();
  }

  public triggerCast(isSkill = false, speedScale = 1): void {
    this.stateMachine.requestState(isSkill ? 'SkillCast' : 'Cast', true, speedScale);
    this.weaponTrailTimer = isSkill ? 0.34 : 0.24;
    this.weaponTrailMesh.visible = true;
    this.weaponTrailMesh.rotation.z = isSkill ? -0.4 : 0.2;
  }

  public triggerHit(): void {
    this.stateMachine.requestState('Hit');
  }

  public triggerDeath(): void {
    this.wasDead = true;
    this.stateMachine.requestState('Death', true);
  }

  public triggerRevive(): void {
    this.wasDead = false;
    this.stateMachine.requestState('Revive', true);
  }

  public getAnimState(): PlayerAnimState {
    return this.stateMachine.getState();
  }

  public syncEquipment(eq: EquipmentState): void {
    this.equipment.syncFromInventory(eq);
    const mountEvent = this.mountController.syncMount(eq.mount);
    if (mountEvent === 'mounted') {
      this.stateMachine.requestState('Mount', true);
    } else if (mountEvent === 'dismounted') {
      this.stateMachine.requestState('Dismount', true);
    }

    if (eq.spirit_beast !== this.equippedBeastId) {
      this.equippedBeastId = eq.spirit_beast;
      if (this.spiritBeastGroup) {
        this.scene.remove(this.spiritBeastGroup);
        ModelRegistry.disposeInstance(this.spiritBeastGroup);
        this.spiritBeastGroup = null;
      }
      if (eq.spirit_beast) {
        const glb = this.registry?.clone('spiritBeasts', eq.spirit_beast) ?? null;
        if (glb) {
          this.spiritBeastGroup = glb;
        } else {
          const tier = getItemDef(eq.spirit_beast)?.tier ?? 1;
          this.spiritBeastGroup = this.models.createSpiritBeastRig(tier);
        }
        this.scene.add(this.spiritBeastGroup);
      }
    }
  }

  public update(input: PlayerVisualUpdateInput): void {
    if (input.isDead && !this.wasDead) {
      this.triggerDeath();
    } else if (!input.isDead && this.wasDead) {
      this.triggerRevive();
    }

    const turnDelta = shortestAngleDelta(this.smoothedFacing, input.facing);
    this.smoothedFacing += turnDelta * Math.min(1, input.dt * 14);

    this.root.position.set(input.x, 0, input.z);
    const hips = this.model.skeleton.getBone('Hips');
    if (!hips) {
      this.root.rotation.y = this.smoothedFacing;
    }

    this.stateMachine.updateLocomotion(
      input.moving,
      input.speedRatio,
      this.mountController.isMounted(),
      turnDelta
    );

    this.animator.update(
      input.dt,
      this.mountController.isMounted(),
      this.mountController.getRideHeight(),
      input.quality,
      input.inCombat ?? false
    );

    // Apply facing yaw AFTER animation update (premultiply around parent +Y) so GLB mixer
    // tracks on Hips do not overwrite facing and pose leans rotate with the character.
    if (hips) {
      hips.quaternion.premultiply(FACING_QUAT.setFromAxisAngle(UP_AXIS, this.smoothedFacing));
    }

    if (this.weaponTrailTimer > 0) {
      this.weaponTrailTimer = Math.max(0, this.weaponTrailTimer - input.dt);
      const t = this.weaponTrailTimer / 0.34;
      this.weaponTrailMesh.rotation.z += input.dt * 12;
      (this.weaponTrailMesh.material as THREE.MeshBasicMaterial).opacity = Math.min(0.85, t * 1.1);
      if (this.weaponTrailTimer <= 0) {
        this.weaponTrailMesh.visible = false;
      }
    }
    this.mountController.update(input.elapsedTime, this.smoothedFacing, input.moving);
    this.equipment.updateArtifactAnimation(input.elapsedTime);

    if (this.model.instance.halo) {
      this.model.instance.halo.rotation.z = input.elapsedTime * 0.5;
    }

    this.updateSpiritBeast(
      input.elapsedTime,
      input.beastX,
      input.beastZ,
      input.beastFacing,
      input.beastVisible,
      input.quality
    );
  }

  private updateSpiritBeast(
    elapsedTime: number,
    beastX: number,
    beastZ: number,
    beastFacing: number,
    beastVisible: boolean,
    quality: QualityLevel
  ): void {
    if (!this.spiritBeastGroup) return;
    this.spiritBeastGroup.visible = beastVisible;
    if (!beastVisible) return;

    const bob = quality === 'LOW' ? 0 : Math.sin(elapsedTime * 3.8) * 0.12;
    this.spiritBeastGroup.position.set(beastX, 0.18 + bob, beastZ);
    this.spiritBeastGroup.rotation.y = beastFacing;

    if (quality !== 'LOW') {
      const wL = this.spiritBeastGroup.getObjectByName('sb_wing_l');
      const wR = this.spiritBeastGroup.getObjectByName('sb_wing_r');
      if (wL && wR) {
        const flap = Math.sin(elapsedTime * 6.0) * 0.28;
        wL.rotation.z = flap;
        wR.rotation.z = -flap;
      }
    }
  }

  public dispose(): void {
    this.equipment.dispose();
    this.mountController.dispose();
    if (this.spiritBeastGroup) {
      this.scene.remove(this.spiritBeastGroup);
      ModelRegistry.disposeInstance(this.spiritBeastGroup);
      this.spiritBeastGroup = null;
    }
    this.scene.remove(this.root);
    this.model.instance.dispose();
  }
}
