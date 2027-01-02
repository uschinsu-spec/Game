import * as THREE from 'three';
import type { EquipmentState, EquipSlot } from '../core/types';
import { ModelRegistry } from '../assets/ModelRegistry';
import { ProceduralModels } from '../assets/ProceduralModels';
import { getItemDef } from '../systems/inventory/InventorySystem';
import type { PlayerSkeleton } from './PlayerSkeleton';
import type { BodyRegion, OutfitPieceConfig, OutfitSlot, PlayerSocketName, SocketTransformConfig } from './PlayerTypes';

const TIER_PALETTE = ['#a8e6cf', '#5ce1e6', '#ffd166', '#ff9f43', '#ee5253', '#a55eea', '#ffeaa7'];

export const EQUIP_TO_OUTFIT_SLOT: Partial<Record<EquipSlot, OutfitSlot>> = {
  armor: 'Body',
  helmet: 'Head',
  weapon: 'Hands',
  boots: 'Feet',
  artifact: 'Back',
  necklace: 'Accessory',
  ring: 'Ring',
};

/**
 * Manages modular outfit slots, body-region hiding, SkinnedMesh bone binding validation,
 * and bone-attached equipment sockets without altering gameplay stats.
 */
export class PlayerEquipment {
  private readonly equippedPieces = new Map<OutfitSlot, OutfitPieceConfig>();
  private readonly slotNodes = new Map<OutfitSlot, THREE.Object3D[]>();
  private readonly socketAttachments = new Map<PlayerSocketName, THREE.Object3D>();
  private lastEquipSig = '';
  private artifactNode: THREE.Object3D | null = null;

  constructor(
    private readonly skeleton: PlayerSkeleton,
    private readonly models: ProceduralModels,
    private readonly registry?: ModelRegistry | null
  ) {}

  public getEquippedPiece(slot: OutfitSlot): OutfitPieceConfig | null {
    return this.equippedPieces.get(slot) ?? null;
  }

  public getSocketAttachment(socket: PlayerSocketName): THREE.Object3D | null {
    return this.socketAttachments.get(socket) ?? null;
  }

  public equip(config: OutfitPieceConfig): boolean {
    if (this.equippedPieces.has(config.slot)) {
      this.unequip(config.slot);
    }

    let node: THREE.Object3D | null = null;
    if (config.assetKey && this.registry) {
      const glb =
        this.registry.clone('outfits', config.assetKey) ??
        this.registry.clone('accessories', config.assetKey) ??
        (config.slot === 'Back' ? this.registry.clone('artifacts', config.assetKey) : null);
      if (glb) {
        if (!this.validateAndBindSkinnedMeshes(glb)) {
          console.error(`[PlayerEquipment] Incompatible SkinnedMesh bone mapping for "${config.id}". Keeping default.`);
          ModelRegistry.disposeInstance(glb);
          return false;
        }
        node = glb;
      }
    }

    if (!node) {
      node = this.createProceduralAttachment(config);
    }

    if (node) {
      if (config.slot === 'Feet') {
        const lFoot = this.skeleton.getBone('LeftFoot') ?? this.skeleton.root;
        const rFoot = this.skeleton.getBone('RightFoot') ?? this.skeleton.root;
        const rightClone = node.clone();
        lFoot.add(node);
        rFoot.add(rightClone);
        this.slotNodes.set(config.slot, [node, rightClone]);
      } else {
        const sockCfg: SocketTransformConfig = config.socketConfig ?? { socket: this.defaultSocketFor(config.slot) };
        const socket = this.skeleton.getSocket(sockCfg.socket) ?? this.skeleton.getBone('Chest') ?? this.skeleton.root;
        if (sockCfg.position) node.position.set(sockCfg.position[0], sockCfg.position[1], sockCfg.position[2]);
        if (sockCfg.rotation) node.rotation.set(sockCfg.rotation[0], sockCfg.rotation[1], sockCfg.rotation[2]);
        if (sockCfg.scale !== undefined) {
          if (typeof sockCfg.scale === 'number') node.scale.setScalar(sockCfg.scale);
          else node.scale.set(sockCfg.scale[0], sockCfg.scale[1], sockCfg.scale[2]);
        }
        socket.add(node);
        this.slotNodes.set(config.slot, [node]);
        this.socketAttachments.set(sockCfg.socket, node);
        if (sockCfg.socket === 'FloatingArtifact') {
          this.artifactNode = node;
        }
      }
    }

    if (config.hiddenRegions) {
      for (let i = 0; i < config.hiddenRegions.length; i++) {
        this.skeleton.setRegionVisible(config.hiddenRegions[i], false);
      }
    }

    if (config.slot === 'Hands') {
      const defaultSword = this.skeleton.root.getObjectByName('DefaultWeaponMesh');
      if (defaultSword) defaultSword.visible = false;
    }

    this.equippedPieces.set(config.slot, config);
    return true;
  }

  public unequip(slot: OutfitSlot): void {
    const prev = this.equippedPieces.get(slot);
    if (!prev) return;

    if (prev.hiddenRegions) {
      for (let i = 0; i < prev.hiddenRegions.length; i++) {
        this.skeleton.setRegionVisible(prev.hiddenRegions[i], true);
      }
    }

    const nodes = this.slotNodes.get(slot);
    if (nodes) {
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        node.parent?.remove(node);
        ModelRegistry.disposeInstance(node);
        if (this.artifactNode === node) this.artifactNode = null;
      }
      this.slotNodes.delete(slot);
    }

    const sockName = prev.socketConfig?.socket ?? this.defaultSocketFor(slot);
    this.socketAttachments.delete(sockName);
    this.equippedPieces.delete(slot);

    if (slot === 'Hands') {
      const defaultSword = this.skeleton.root.getObjectByName('DefaultWeaponMesh');
      if (defaultSword) defaultSword.visible = true;
    }
  }

  public replace(config: OutfitPieceConfig): boolean {
    this.unequip(config.slot);
    return this.equip(config);
  }

  public restoreDefault(): void {
    const slots = Array.from(this.equippedPieces.keys());
    for (let i = 0; i < slots.length; i++) {
      this.unequip(slots[i]);
    }
    const regions: BodyRegion[] = ['torso', 'head', 'arms', 'legs', 'feet', 'back'];
    for (let i = 0; i < regions.length; i++) {
      this.skeleton.setRegionVisible(regions[i], true);
    }
  }

  /**
   * Synchronizes inventory EquipmentState to visual outfit pieces & sockets.
   */
  public syncFromInventory(equipment: EquipmentState): void {
    const sig = `${equipment.helmet ?? ''}|${equipment.armor ?? ''}|${equipment.weapon ?? ''}|${equipment.artifact ?? ''}|${equipment.boots ?? ''}|${equipment.necklace ?? ''}|${equipment.ring ?? ''}`;
    if (sig === this.lastEquipSig) return;
    this.lastEquipSig = sig;

    this.syncSlot(equipment.weapon, 'Hands', 'RightHand');
    this.syncSlot(equipment.helmet, 'Head', 'Head');
    this.syncSlot(equipment.artifact, 'Back', 'FloatingArtifact');
    this.syncSlot(equipment.armor, 'Body', 'Back', ['torso', 'arms']);
    this.syncSlot(equipment.boots, 'Feet', 'Waist');
    this.syncSlot(equipment.necklace, 'Accessory', 'Waist');
    this.syncSlot(equipment.ring, 'Ring', 'LeftHand');
  }

  private syncSlot(
    itemId: string | null,
    slot: OutfitSlot,
    socket: PlayerSocketName,
    hiddenRegions?: BodyRegion[]
  ): void {
    if (!itemId) {
      this.unequip(slot);
      return;
    }
    const current = this.equippedPieces.get(slot);
    if (current?.id === itemId) return;

    const def = getItemDef(itemId);
    const tier = def?.tier ?? 1;
    const color = TIER_PALETTE[Math.min(6, Math.max(0, tier - 1))];
    this.replace({
      id: itemId,
      slot,
      assetKey: itemId,
      color,
      accentColor: color,
      variant: `t${tier}`,
      hiddenRegions,
      socketConfig: { socket },
    });
  }

  public updateArtifactAnimation(elapsedTime: number): void {
    if (!this.artifactNode) return;
    this.artifactNode.rotation.z = elapsedTime * 1.25;
    this.artifactNode.position.y = Math.sin(elapsedTime * 2.6) * 0.09;
  }

  private defaultSocketFor(slot: OutfitSlot): PlayerSocketName {
    switch (slot) {
      case 'Head':
        return 'Head';
      case 'Hands':
        return 'RightHand';
      case 'Back':
        return 'FloatingArtifact';
      case 'Accessory':
        return 'Waist';
      case 'Ring':
        return 'LeftHand';
      default:
        return 'Back';
    }
  }

  private validateAndBindSkinnedMeshes(outfitRoot: THREE.Object3D): boolean {
    let valid = true;
    outfitRoot.traverse((obj) => {
      const skinned = obj as THREE.SkinnedMesh;
      if (!(skinned as unknown as { isSkinnedMesh?: boolean }).isSkinnedMesh) return;
      const srcBones = skinned.skeleton?.bones ?? [];
      const mappedBones: THREE.Bone[] = [];
      for (let i = 0; i < srcBones.length; i++) {
        const bName = srcBones[i].name;
        const target = this.skeleton.getBone(bName as never);
        if (!target) {
          valid = false;
          return;
        }
        mappedBones.push(target as THREE.Bone);
      }
      if (mappedBones.length > 0 && skinned.skeleton) {
        skinned.bind(new THREE.Skeleton(mappedBones, skinned.skeleton.boneInverses), skinned.bindMatrix);
      }
    });
    return valid;
  }

  private createProceduralAttachment(config: OutfitPieceConfig): THREE.Object3D | null {
    const color = config.color ?? '#5cf2cb';
    const tier = Number(config.variant?.replace('t', '') ?? 1) || 1;

    if (config.slot === 'Back') {
      const art = this.registry?.clone('artifacts', config.id);
      return art ?? this.models.createArtifactRig(tier);
    }

    if (config.slot === 'Hands') {
      const group = new THREE.Group();
      const blade = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.04, 1.1 + tier * 0.04),
        new THREE.MeshStandardMaterial({
          color,
          emissive: color,
          emissiveIntensity: 0.4 + tier * 0.05,
          metalness: 0.55,
          roughness: 0.25,
        })
      );
      blade.position.set(0, 0, 0.55);
      const guard = new THREE.Mesh(
        new THREE.BoxGeometry(0.24, 0.06, 0.06),
        new THREE.MeshStandardMaterial({ color: '#d8ad56', metalness: 0.4, roughness: 0.4 })
      );
      guard.position.set(0, 0, 0.08);
      group.add(blade, guard);
      return group;
    }

    if (config.slot === 'Head') {
      const crown = new THREE.Mesh(
        new THREE.TorusGeometry(0.11, 0.025, 5, 12),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.3, roughness: 0.4 })
      );
      crown.rotation.x = Math.PI / 2;
      return crown;
    }

    if (config.slot === 'Accessory') {
      const jadePendant = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.09, 0),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.45, roughness: 0.3 })
      );
      return jadePendant;
    }

    if (config.slot === 'Feet') {
      const bootAccent = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, 0.1, 0.27),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.25, roughness: 0.5 })
      );
      bootAccent.position.set(0, 0.01, 0);
      return bootAccent;
    }

    if (config.slot === 'Ring') {
      const ringMesh = new THREE.Mesh(
        new THREE.TorusGeometry(0.065, 0.018, 5, 12),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.65, roughness: 0.25 })
      );
      ringMesh.rotation.x = Math.PI / 2;
      return ringMesh;
    }

    // Layered Body armor (chestplate + pauldrons + inner trim)
    const armorGroup = new THREE.Group();
    const chestMat = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.22 + tier * 0.04 });
    const trimMat = new THREE.MeshStandardMaterial({ color: '#e6be58', roughness: 0.28, metalness: 0.75 });
    const chestPlate = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.23, 0.48, 16), chestMat);
    chestPlate.position.set(0, -0.10, 0.02);
    chestPlate.castShadow = true;
    const pauldronL = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 8), trimMat);
    pauldronL.scale.set(1.0, 0.75, 1.0);
    pauldronL.position.set(-0.26, 0.10, 0.02);
    const pauldronR = pauldronL.clone();
    pauldronR.position.x = 0.26;
    armorGroup.add(chestPlate, pauldronL, pauldronR);
    return armorGroup;
  }

  public dispose(): void {
    this.restoreDefault();
  }
}
