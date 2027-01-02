import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * Provides a clean GLB/GLTF loading pipeline for replacing temporary procedural
 * models with real low-poly assets stored under public/assets/.
 */
export class AssetManager {
  private readonly gltfLoader = new GLTFLoader();
  private readonly cache = new Map<string, THREE.Group>();

  public async loadGLB(url: string): Promise<THREE.Group> {
    const cached = this.cache.get(url);
    if (cached) return cached.clone(true);

    const gltf = await this.gltfLoader.loadAsync(url);
    this.cache.set(url, gltf.scene);
    return gltf.scene.clone(true);
  }

  public hasAsset(url: string): boolean {
    return this.cache.has(url);
  }

  public dispose(): void {
    this.cache.clear();
  }
}
