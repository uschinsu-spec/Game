import type * as THREE from 'three';
import type { EquipSlot, QualityLevel } from '../core/types';

export type HumanoidBoneName =
  | 'Root'
  | 'Hips'
  | 'Spine'
  | 'Chest'
  | 'Neck'
  | 'Head'
  | 'LeftShoulder'
  | 'LeftUpperArm'
  | 'LeftForearm'
  | 'LeftHand'
  | 'RightShoulder'
  | 'RightUpperArm'
  | 'RightForearm'
  | 'RightHand'
  | 'LeftUpperLeg'
  | 'LeftLowerLeg'
  | 'LeftFoot'
  | 'LeftToe'
  | 'RightUpperLeg'
  | 'RightLowerLeg'
  | 'RightFoot'
  | 'RightToe';

export type SecondaryBoneName = 'Hair' | 'Robe' | 'Cape' | 'Ribbon';

export type AnyPlayerBoneName = HumanoidBoneName | SecondaryBoneName;

export type PlayerSocketName =
  | 'Head'
  | 'LeftHand'
  | 'RightHand'
  | 'Back'
  | 'Waist'
  | 'ShoulderLeft'
  | 'ShoulderRight'
  | 'FloatingArtifact';

export type PlayerAnimState =
  | 'Idle'
  | 'Walk'
  | 'Run'
  | 'TurnLeft'
  | 'TurnRight'
  | 'Cast'
  | 'SkillCast'
  | 'Hit'
  | 'Death'
  | 'Revive'
  | 'Mount'
  | 'RideIdle'
  | 'RideMove'
  | 'Dismount';

export type OutfitSlot = 'Body' | 'Head' | 'Hands' | 'Feet' | 'Back' | 'Accessory' | 'Ring';

export type BodyRegion = 'torso' | 'head' | 'arms' | 'legs' | 'feet' | 'back';

export interface SocketTransformConfig {
  socket: PlayerSocketName;
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: [number, number, number] | number;
}

export interface OutfitPieceConfig {
  id: string;
  slot: OutfitSlot;
  assetKey?: string;
  color?: string;
  accentColor?: string;
  hiddenRegions?: BodyRegion[];
  variant?: string;
  socketConfig?: SocketTransformConfig;
}

export interface MountVisualConfig {
  id: string;
  tier: number;
  assetKey?: string;
  isFlying: boolean;
  rideHeight: number;
  seatOffset: [number, number, number];
  seatFacingOffset: number;
}

export interface AnimTransitionConfig {
  state: PlayerAnimState;
  loop: boolean;
  priority: number;
  fadeDuration: number;
  duration: number;
  timeScale: number;
}

export interface PlayerVisualUpdateInput {
  dt: number;
  elapsedTime: number;
  x: number;
  z: number;
  facing: number;
  moving: boolean;
  speedRatio: number;
  inCombat?: boolean;
  isDead: boolean;
  quality: QualityLevel;
  beastX: number;
  beastZ: number;
  beastFacing: number;
  beastVisible: boolean;
}

export interface PlayerEquipmentVisualMap {
  equipSlotToOutfit: Partial<Record<EquipSlot, OutfitSlot>>;
}

export interface PlayerModelInstance {
  root: THREE.Group;
  isGLB: boolean;
  clips: THREE.AnimationClip[];
  halo: THREE.Object3D | null;
  dispose: () => void;
}
