import * as THREE from 'three';
import type {
  AnyPlayerBoneName,
  HumanoidBoneName,
  PlayerSocketName,
  SecondaryBoneName,
} from './PlayerTypes';

export const CANONICAL_HUMANOID_BONES: readonly HumanoidBoneName[] = [
  'Root',
  'Hips',
  'Spine',
  'Chest',
  'Neck',
  'Head',
  'LeftShoulder',
  'LeftUpperArm',
  'LeftForearm',
  'LeftHand',
  'RightShoulder',
  'RightUpperArm',
  'RightForearm',
  'RightHand',
  'LeftUpperLeg',
  'LeftLowerLeg',
  'LeftFoot',
  'LeftToe',
  'RightUpperLeg',
  'RightLowerLeg',
  'RightFoot',
  'RightToe',
];

export const SECONDARY_BONES: readonly SecondaryBoneName[] = ['Hair', 'Robe', 'Cape', 'Ribbon'];

/**
 * Alias table normalizing Mixamo, Blender Rigify, Unity Humanoid, and custom GLB bone names.
 */
export const BONE_ALIASES: Record<AnyPlayerBoneName, readonly string[]> = {
  Root: ['Root', 'Armature', 'root', 'CharacterRoot'],
  Hips: ['Hips', 'mixamorig:Hips', 'Pelvis', 'pelvis', 'hips'],
  Spine: ['Spine', 'mixamorig:Spine', 'spine', 'Spine1'],
  Chest: ['Chest', 'UpperChest', 'mixamorig:Spine2', 'mixamorig:Spine1', 'chest', 'spine_02'],
  Neck: ['Neck', 'mixamorig:Neck', 'neck'],
  Head: ['Head', 'mixamorig:Head', 'head'],
  LeftShoulder: ['LeftShoulder', 'mixamorig:LeftShoulder', 'clavicle_l', 'shoulder_L'],
  LeftUpperArm: ['LeftUpperArm', 'LeftArm', 'mixamorig:LeftArm', 'upper_arm.L', 'upperarm_l'],
  LeftForearm: ['LeftForearm', 'LeftLowerArm', 'mixamorig:LeftForeArm', 'forearm.L', 'lowerarm_l'],
  LeftHand: ['LeftHand', 'mixamorig:LeftHand', 'hand.L', 'hand_l'],
  RightShoulder: ['RightShoulder', 'mixamorig:RightShoulder', 'clavicle_r', 'shoulder_R'],
  RightUpperArm: ['RightUpperArm', 'RightArm', 'mixamorig:RightArm', 'upper_arm.R', 'upperarm_r'],
  RightForearm: ['RightForearm', 'RightLowerArm', 'mixamorig:RightForeArm', 'forearm.R', 'lowerarm_r'],
  RightHand: ['RightHand', 'mixamorig:RightHand', 'hand.R', 'hand_r'],
  LeftUpperLeg: ['LeftUpperLeg', 'LeftThigh', 'mixamorig:LeftUpLeg', 'thigh.L', 'thigh_l'],
  LeftLowerLeg: ['LeftLowerLeg', 'LeftShin', 'mixamorig:LeftLeg', 'shin.L', 'calf_l'],
  LeftFoot: ['LeftFoot', 'mixamorig:LeftFoot', 'foot.L', 'foot_l'],
  LeftToe: ['LeftToe', 'LeftToeBase', 'mixamorig:LeftToeBase', 'toe.L', 'ball_l'],
  RightUpperLeg: ['RightUpperLeg', 'RightThigh', 'mixamorig:RightUpLeg', 'thigh.R', 'thigh_r'],
  RightLowerLeg: ['RightLowerLeg', 'RightShin', 'mixamorig:RightLeg', 'shin.R', 'calf_r'],
  RightFoot: ['RightFoot', 'mixamorig:RightFoot', 'foot.R', 'foot_r'],
  RightToe: ['RightToe', 'RightToeBase', 'mixamorig:RightToeBase', 'toe.R', 'ball_r'],
  Hair: ['Hair', 'hair', 'Hair_01', 'Ponytail'],
  Robe: ['Robe', 'robe', 'Skirt', 'RobeBack'],
  Cape: ['Cape', 'cape', 'Cloak'],
  Ribbon: ['Ribbon', 'ribbon', 'Sash'],
};

const SOCKET_PARENT_BONE: Record<PlayerSocketName, { bone: HumanoidBoneName; offset: [number, number, number] }> = {
  Head: { bone: 'Head', offset: [0, 0.24, 0] },
  LeftHand: { bone: 'LeftHand', offset: [0, -0.06, 0.06] },
  RightHand: { bone: 'RightHand', offset: [0, -0.06, 0.08] },
  Back: { bone: 'Chest', offset: [0, 0.14, -0.22] },
  Waist: { bone: 'Hips', offset: [0, -0.02, 0.18] },
  ShoulderLeft: { bone: 'LeftShoulder', offset: [-0.08, 0.06, 0] },
  ShoulderRight: { bone: 'RightShoulder', offset: [0.08, 0.06, 0] },
  FloatingArtifact: { bone: 'Chest', offset: [0, 0.42, -0.58] },
};

export interface SkeletonValidationResult {
  valid: boolean;
  mappedCount: number;
  missingRequired: HumanoidBoneName[];
}

const REQUIRED_HUMANOID_BONES: readonly HumanoidBoneName[] = [
  'Hips',
  'Spine',
  'Head',
  'LeftUpperArm',
  'RightUpperArm',
  'LeftUpperLeg',
  'RightUpperLeg',
];

/**
 * Resolves, validates, and caches humanoid bone & attachment socket references
 * so runtime updates never traverse the scene graph per frame.
 */
export class PlayerSkeleton {
  private readonly bones = new Map<AnyPlayerBoneName, THREE.Object3D>();
  private readonly sockets = new Map<PlayerSocketName, THREE.Object3D>();
  private readonly restRotations = new Map<AnyPlayerBoneName, THREE.Euler>();
  private readonly restPositions = new Map<AnyPlayerBoneName, THREE.Vector3>();
  private readonly regionNodes = new Map<string, THREE.Object3D[]>();

  constructor(public readonly root: THREE.Object3D) {
    this.indexBones();
    this.ensureSockets();
    this.indexRegions();
  }

  private indexBones(): void {
    const byLower = new Map<string, THREE.Object3D>();
    this.root.traverse((obj) => {
      if (obj.name) {
        byLower.set(obj.name.toLowerCase(), obj);
      }
    });

    const allNames: AnyPlayerBoneName[] = [...CANONICAL_HUMANOID_BONES, ...SECONDARY_BONES];
    for (let i = 0; i < allNames.length; i++) {
      const canonical = allNames[i];
      const aliases = BONE_ALIASES[canonical];
      let found: THREE.Object3D | undefined;
      for (let j = 0; j < aliases.length; j++) {
        const alias = aliases[j].toLowerCase();
        found = byLower.get(alias);
        if (found) break;
        for (const [k, node] of byLower) {
          if (k.endsWith(`_${alias}`) || k.endsWith(`:${alias}`) || k.endsWith(`.${alias}`)) {
            found = node;
            break;
          }
        }
        if (found) break;
      }
      if (found) {
        this.bones.set(canonical, found);
        this.restRotations.set(canonical, found.rotation.clone());
        this.restPositions.set(canonical, found.position.clone());
      }
    }
  }

  private ensureSockets(): void {
    const socketNames = Object.keys(SOCKET_PARENT_BONE) as PlayerSocketName[];
    for (let i = 0; i < socketNames.length; i++) {
      const sName = socketNames[i];
      const explicitName = `Socket_${sName}`;
      let socketNode = this.root.getObjectByName(explicitName) ?? this.root.getObjectByName(sName);
      if (!socketNode) {
        const cfg = SOCKET_PARENT_BONE[sName];
        const parent = this.bones.get(cfg.bone) ?? this.bones.get('Hips') ?? this.root;
        socketNode = new THREE.Group();
        socketNode.name = explicitName;
        socketNode.position.set(cfg.offset[0], cfg.offset[1], cfg.offset[2]);
        parent.add(socketNode);
      }
      this.sockets.set(sName, socketNode);
    }
  }

  private indexRegions(): void {
    this.root.traverse((obj) => {
      const region = obj.userData?.bodyRegion as string | undefined;
      if (!region) return;
      const list = this.regionNodes.get(region) ?? [];
      list.push(obj);
      this.regionNodes.set(region, list);
    });
  }

  public validate(): SkeletonValidationResult {
    const missingRequired: HumanoidBoneName[] = [];
    for (let i = 0; i < REQUIRED_HUMANOID_BONES.length; i++) {
      const b = REQUIRED_HUMANOID_BONES[i];
      if (!this.bones.has(b)) missingRequired.push(b);
    }
    return {
      valid: missingRequired.length === 0,
      mappedCount: this.bones.size,
      missingRequired,
    };
  }

  public getBone(name: AnyPlayerBoneName): THREE.Object3D | null {
    return this.bones.get(name) ?? null;
  }

  public getRestRotation(name: AnyPlayerBoneName): THREE.Euler | null {
    return this.restRotations.get(name) ?? null;
  }

  public getRestPosition(name: AnyPlayerBoneName): THREE.Vector3 | null {
    return this.restPositions.get(name) ?? null;
  }

  public getSocket(name: PlayerSocketName): THREE.Object3D | null {
    return this.sockets.get(name) ?? null;
  }

  public setRegionVisible(region: string, visible: boolean): void {
    const nodes = this.regionNodes.get(region);
    if (!nodes) return;
    for (let i = 0; i < nodes.length; i++) {
      nodes[i].visible = visible;
    }
  }

  /**
   * Builds a clean low-poly Xuanhuan cultivator rig with full canonical humanoid hierarchy
   * and secondary cloth/hair bones as procedural fallback when no GLB is configured.
   */
  public static buildProceduralHumanoidRig(): { root: THREE.Group; halo: THREE.Object3D } {
    const root = new THREE.Group();
    root.name = 'Root';

    const jadeMat = new THREE.MeshStandardMaterial({ color: '#1b6d67', roughness: 0.78, flatShading: true });
    const innerMat = new THREE.MeshStandardMaterial({ color: '#e5dfd1', roughness: 0.85, flatShading: true });
    const goldMat = new THREE.MeshStandardMaterial({ color: '#d8ad56', roughness: 0.45, metalness: 0.35, flatShading: true });
    const skinMat = new THREE.MeshStandardMaterial({ color: '#f1c7a6', roughness: 0.8, flatShading: true });
    const hairMat = new THREE.MeshStandardMaterial({ color: '#1e2026', roughness: 0.88, flatShading: true });
    const swordMat = new THREE.MeshStandardMaterial({ color: '#b7f5e8', emissive: '#38d9a9', emissiveIntensity: 0.45, metalness: 0.6, roughness: 0.25 });

    const hips = new THREE.Group();
    hips.name = 'Hips';
    hips.position.set(0, 0.88, 0);
    root.add(hips);

    const waistMesh = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.22, 0.32), goldMat);
    waistMesh.userData.bodyRegion = 'torso';
    hips.add(waistMesh);

    const spine = new THREE.Group();
    spine.name = 'Spine';
    spine.position.set(0, 0.16, 0);
    hips.add(spine);

    const chest = new THREE.Group();
    chest.name = 'Chest';
    chest.position.set(0, 0.34, 0);
    spine.add(chest);

    const torsoMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.31, 0.56, 6), jadeMat);
    torsoMesh.castShadow = true;
    torsoMesh.userData.bodyRegion = 'torso';
    chest.add(torsoMesh);

    const innerMesh = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.48, 0.29), innerMat);
    innerMesh.position.z = 0.04;
    innerMesh.userData.bodyRegion = 'torso';
    chest.add(innerMesh);

    // Secondary cloth/hair bones
    const robe = new THREE.Group();
    robe.name = 'Robe';
    robe.position.set(0, -0.05, 0);
    hips.add(robe);
    const robeMesh = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.62, 6), jadeMat);
    robeMesh.position.y = -0.26;
    robeMesh.castShadow = true;
    robeMesh.userData.bodyRegion = 'legs';
    robe.add(robeMesh);

    const ribbon = new THREE.Group();
    ribbon.name = 'Ribbon';
    ribbon.position.set(0, 0.05, -0.24);
    chest.add(ribbon);
    const ribbonMesh = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.62, 0.04), goldMat);
    ribbonMesh.position.y = -0.28;
    ribbon.add(ribbonMesh);

    const cape = new THREE.Group();
    cape.name = 'Cape';
    cape.position.set(0, 0.18, -0.2);
    chest.add(cape);

    // Neck & Head
    const neck = new THREE.Group();
    neck.name = 'Neck';
    neck.position.set(0, 0.3, 0);
    chest.add(neck);

    const head = new THREE.Group();
    head.name = 'Head';
    head.position.set(0, 0.14, 0);
    neck.add(head);

    const headMesh = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), skinMat);
    headMesh.castShadow = true;
    headMesh.userData.bodyRegion = 'head';
    head.add(headMesh);

    const hair = new THREE.Group();
    hair.name = 'Hair';
    hair.position.set(0, 0.16, -0.04);
    head.add(hair);
    const bunMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.18, 6), hairMat);
    bunMesh.position.y = 0.1;
    bunMesh.userData.bodyRegion = 'head';
    hair.add(bunMesh);

    // Left Arm chain
    const lShoulder = new THREE.Group();
    lShoulder.name = 'LeftShoulder';
    lShoulder.position.set(-0.28, 0.2, 0);
    chest.add(lShoulder);

    const lUpperArm = new THREE.Group();
    lUpperArm.name = 'LeftUpperArm';
    lUpperArm.position.set(-0.08, 0, 0);
    lShoulder.add(lUpperArm);
    const lArmMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.34, 6), jadeMat);
    lArmMesh.position.y = -0.15;
    lArmMesh.userData.bodyRegion = 'arms';
    lUpperArm.add(lArmMesh);

    const lForearm = new THREE.Group();
    lForearm.name = 'LeftForearm';
    lForearm.position.set(0, -0.32, 0);
    lUpperArm.add(lForearm);
    const lForeMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.26, 6), innerMat);
    lForeMesh.position.y = -0.12;
    lForeMesh.userData.bodyRegion = 'arms';
    lForearm.add(lForeMesh);

    const lHand = new THREE.Group();
    lHand.name = 'LeftHand';
    lHand.position.set(0, -0.26, 0);
    lForearm.add(lHand);

    // Right Arm chain + default spirit sword
    const rShoulder = new THREE.Group();
    rShoulder.name = 'RightShoulder';
    rShoulder.position.set(0.28, 0.2, 0);
    chest.add(rShoulder);

    const rUpperArm = new THREE.Group();
    rUpperArm.name = 'RightUpperArm';
    rUpperArm.position.set(0.08, 0, 0);
    rShoulder.add(rUpperArm);
    const rArmMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.34, 6), jadeMat);
    rArmMesh.position.y = -0.15;
    rArmMesh.userData.bodyRegion = 'arms';
    rUpperArm.add(rArmMesh);

    const rForearm = new THREE.Group();
    rForearm.name = 'RightForearm';
    rForearm.position.set(0, -0.32, 0);
    rUpperArm.add(rForearm);
    const rForeMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.26, 6), innerMat);
    rForeMesh.position.y = -0.12;
    rForeMesh.userData.bodyRegion = 'arms';
    rForearm.add(rForeMesh);

    const rHand = new THREE.Group();
    rHand.name = 'RightHand';
    rHand.position.set(0, -0.26, 0);
    rForearm.add(rHand);

    const defaultSword = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.04, 1.05), swordMat);
    defaultSword.position.set(0, 0, 0.52);
    defaultSword.name = 'DefaultWeaponMesh';
    rHand.add(defaultSword);

    // Legs
    const buildLeg = (side: 'Left' | 'Right', xOff: number) => {
      const upper = new THREE.Group();
      upper.name = `${side}UpperLeg`;
      upper.position.set(xOff, -0.08, 0);
      hips.add(upper);
      const uMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.08, 0.42, 6), innerMat);
      uMesh.position.y = -0.21;
      uMesh.userData.bodyRegion = 'legs';
      upper.add(uMesh);

      const lower = new THREE.Group();
      lower.name = `${side}LowerLeg`;
      lower.position.set(0, -0.42, 0);
      upper.add(lower);
      const lMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.06, 0.34, 6), jadeMat);
      lMesh.position.y = -0.17;
      lMesh.userData.bodyRegion = 'legs';
      lower.add(lMesh);

      const foot = new THREE.Group();
      foot.name = `${side}Foot`;
      foot.position.set(0, -0.36, 0.04);
      lower.add(foot);
      const fMesh = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.24), hairMat);
      fMesh.userData.bodyRegion = 'feet';
      foot.add(fMesh);

      const toe = new THREE.Group();
      toe.name = `${side}Toe`;
      toe.position.set(0, -0.02, 0.12);
      foot.add(toe);
    };
    buildLeg('Left', -0.13);
    buildLeg('Right', 0.13);

    // Ground cultivation halo
    const halo = new THREE.Mesh(
      new THREE.RingGeometry(0.55, 0.68, 24),
      new THREE.MeshBasicMaterial({ color: '#46e0b8', side: THREE.DoubleSide, transparent: true, opacity: 0.45 })
    );
    halo.rotation.x = -Math.PI / 2;
    halo.position.y = 0.04;
    root.add(halo);

    return { root, halo };
  }
}
