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

function shortestAngleDelta(from: number, to: number): number {
  const tau = Math.PI * 2;
  return ((((to - from + Math.PI) % tau) + tau) % tau) - Math.PI;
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
  private sbHead: THREE.Object3D | null = null;
  private sbTail: THREE.Object3D | null = null;
  private sbWingL: THREE.Object3D | null = null;
  private sbWingR: THREE.Object3D | null = null;
  private sbCore: THREE.Object3D | null = null;
  private sbLegs: THREE.Object3D[] = [];
  private sbSegs: THREE.Object3D[] = [];
  private sbMixer: THREE.AnimationMixer | null = null;
  private sbActions: Partial<Record<'idle' | 'walk' | 'attack', THREE.AnimationAction>> = {};
  private sbActiveAction: 'idle' | 'walk' | 'attack' | null = null;
  private sbPrevX = 0;
  private sbPrevZ = 0;
  private sbAttackTimer = 0;
  private sbPhase = 0;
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
    if (this.mountController.isMounted()) return;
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
      this.clearSpiritBeastCache();
      if (eq.spirit_beast) {
        const glb = this.registry?.clone('spiritBeasts', eq.spirit_beast) ?? null;
        if (glb) {
          this.spiritBeastGroup = glb;
        } else {
          const tier = getItemDef(eq.spirit_beast)?.tier ?? 1;
          this.spiritBeastGroup = this.models.createSpiritBeastRig(tier);
        }
        this.scene.add(this.spiritBeastGroup);
        this.cacheSpiritBeastRig(this.spiritBeastGroup);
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
    this.root.rotation.y = this.smoothedFacing;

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
      if (this.model.instance.isGLB) {
        this.model.instance.halo.rotation.y = input.elapsedTime * 0.5;
      } else {
        this.model.instance.halo.rotation.z = input.elapsedTime * 0.5;
      }
    }

    this.updateSpiritBeast(
      input.dt,
      input.elapsedTime,
      input.beastX,
      input.beastZ,
      input.beastFacing,
      input.beastVisible,
      input.quality
    );
  }

  public triggerSpiritBeastAttack(): void {
    this.sbAttackTimer = 0.42;
  }

  private clearSpiritBeastCache(): void {
    this.sbHead = null;
    this.sbTail = null;
    this.sbWingL = null;
    this.sbWingR = null;
    this.sbCore = null;
    this.sbLegs = [];
    this.sbSegs = [];
    this.sbMixer = null;
    this.sbActions = {};
    this.sbActiveAction = null;
  }

  private cacheSpiritBeastRig(group: THREE.Group): void {
    this.sbHead = group.getObjectByName('sb_head') ?? null;
    this.sbTail = group.getObjectByName('sb_tail') ?? null;
    this.sbWingL = group.getObjectByName('sb_wing_l') ?? null;
    this.sbWingR = group.getObjectByName('sb_wing_r') ?? null;
    this.sbCore = group.getObjectByName('sb_core') ?? null;
    this.sbLegs = [];
    for (let i = 0; i < 4; i++) {
      const leg = group.getObjectByName(`sb_leg_${i}`);
      if (leg) this.sbLegs.push(leg);
    }
    this.sbSegs = [];
    for (let i = 1; i <= 2; i++) {
      const seg = group.getObjectByName(`sb_seg_${i}`);
      if (seg) this.sbSegs.push(seg);
    }
    if (this.registry) {
      const m = this.registry.createMixerForInstance(group);
      if (m.clipsByName.size > 0) {
        this.sbMixer = m.mixer;
        const pick = (...names: string[]) => {
          for (const n of names) {
            const clip = m.clipsByName.get(n);
            if (clip) return m.mixer.clipAction(clip);
          }
          return undefined;
        };
        this.sbActions = {
          idle: pick('idle', 'stand'),
          walk: pick('walk', 'run', 'move'),
          attack: pick('attack', 'spell', 'cast'),
        };
        this.sbActions.idle?.play();
        this.sbActiveAction = 'idle';
      }
    }
  }

  private updateSpiritBeast(
    dt: number,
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

    this.sbAttackTimer = Math.max(0, this.sbAttackTimer - dt);
    const movedDist = Math.hypot(beastX - this.sbPrevX, beastZ - this.sbPrevZ);
    this.sbPrevX = beastX;
    this.sbPrevZ = beastZ;
    const isMoving = dt > 0 && movedDist / Math.max(dt, 0.001) > 0.35;
    const state: 'idle' | 'walk' | 'attack' =
      this.sbAttackTimer > 0 ? 'attack' : isMoving ? 'walk' : 'idle';

    this.sbPhase += dt * (state === 'attack' ? 14 : isMoving ? 9.5 : 3.4);
    const bob = quality === 'LOW' ? 0 : Math.sin(this.sbPhase) * (isMoving ? 0.14 : 0.08);
    const attackArc = this.sbAttackTimer > 0 ? Math.sin((1 - this.sbAttackTimer / 0.42) * Math.PI) : 0;

    this.spiritBeastGroup.position.set(beastX, 0.18 + bob + attackArc * 0.2, beastZ);
    this.spiritBeastGroup.rotation.y = beastFacing;
    this.spiritBeastGroup.rotation.x = attackArc * 0.26 + (isMoving ? 0.07 : 0);

    if (this.sbMixer) {
      this.sbMixer.update(dt);
      if (this.sbActiveAction !== state) {
        const nextAction = this.sbActions[state] ?? this.sbActions.idle;
        const prevAction = this.sbActiveAction ? this.sbActions[this.sbActiveAction] : undefined;
        if (nextAction && nextAction !== prevAction) {
          prevAction?.fadeOut(0.14);
          nextAction.reset().fadeIn(0.14).play();
        }
        this.sbActiveAction = state;
      }
      return;
    }

    if (quality === 'LOW') return;

    if (this.sbWingL && this.sbWingR) {
      const flap = Math.sin(this.sbPhase * 1.4) * (state === 'attack' ? 0.55 : isMoving ? 0.4 : 0.22);
      this.sbWingL.rotation.z = flap;
      this.sbWingR.rotation.z = -flap;
    }
    if (this.sbHead) {
      this.sbHead.rotation.x = attackArc * 0.28 + Math.sin(this.sbPhase * 0.6) * 0.06;
      this.sbHead.rotation.y = isMoving ? 0 : Math.sin(this.sbPhase * 0.45) * 0.14;
    }
    if (this.sbTail) {
      this.sbTail.rotation.z = Math.sin(this.sbPhase * 1.2) * (isMoving ? 0.3 : 0.16);
    }
    if (this.sbCore) {
      this.sbCore.rotation.y = elapsedTime * (state === 'attack' ? 8 : 2.4);
      this.sbCore.position.y = (this.sbCore.userData.baseY ?? (this.sbCore.userData.baseY = this.sbCore.position.y)) + Math.sin(elapsedTime * 4) * 0.06;
    }
    for (let i = 0; i < this.sbLegs.length; i++) {
      const sign = i % 2 === 0 ? 1 : -1;
      this.sbLegs[i].rotation.x = isMoving ? Math.sin(this.sbPhase) * 0.55 * sign : -attackArc * 0.35;
    }
    for (let i = 0; i < this.sbSegs.length; i++) {
      this.sbSegs[i].position.x = Math.sin(this.sbPhase * 1.1 - i * 0.9) * (isMoving ? 0.14 : 0.06);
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
