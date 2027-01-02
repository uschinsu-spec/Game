import * as THREE from 'three';
import { ModelRegistry } from '../assets/ModelRegistry';
import { PlayerSkeleton } from './PlayerSkeleton';
import type { PlayerModelInstance } from './PlayerTypes';

/**
 * Loads the player base 3D model from ModelRegistry (`player.base` in assetManifest)
 * and validates its humanoid skeleton, falling back to the procedural humanoid rig
 * when no valid GLB is present.
 */
export class PlayerModel {
  public readonly instance: PlayerModelInstance;
  public readonly skeleton: PlayerSkeleton;
  public readonly mixer: THREE.AnimationMixer | null;
  public readonly clipsByName: Map<string, THREE.AnimationClip>;

  private constructor(
    instance: PlayerModelInstance,
    skeleton: PlayerSkeleton,
    mixer: THREE.AnimationMixer | null,
    clipsByName: Map<string, THREE.AnimationClip>
  ) {
    this.instance = instance;
    this.skeleton = skeleton;
    this.mixer = mixer;
    this.clipsByName = clipsByName;
  }

  public static create(registry?: ModelRegistry | null): PlayerModel {
    const glbRoot = registry?.clone('player', 'base') ?? null;
    if (glbRoot) {
      const skel = new PlayerSkeleton(glbRoot);
      const validation = skel.validate();
      if (validation.valid) {
        const { mixer, clipsByName } = registry!.createMixerForInstance(glbRoot);
        const halo = glbRoot.getObjectByName('halo') ?? null;
        return new PlayerModel(
          {
            root: glbRoot,
            isGLB: true,
            clips: Array.from(clipsByName.values()),
            halo,
            dispose: () => {
              mixer.stopAllAction();
              ModelRegistry.disposeInstance(glbRoot);
            },
          },
          skel,
          mixer,
          clipsByName
        );
      }
      console.warn(
        `[PlayerModel] GLB player.base missing required bones (${validation.missingRequired.join(', ')}), falling back to procedural rig.`
      );
      ModelRegistry.disposeInstance(glbRoot);
    }

    const { root, halo } = PlayerSkeleton.buildProceduralHumanoidRig();
    const skel = new PlayerSkeleton(root);
    return new PlayerModel(
      {
        root,
        isGLB: false,
        clips: [],
        halo,
        dispose: () => ModelRegistry.disposeInstance(root),
      },
      skel,
      null,
      new Map()
    );
  }
}
