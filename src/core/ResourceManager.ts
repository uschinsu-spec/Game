import * as THREE from 'three';

/**
 * Tracks shared geometries, materials, and textures so they can be reused
 * across entities and cleanly disposed on map transitions or shutdown.
 */
export class ResourceManager {
  private geometries = new Map<string, THREE.BufferGeometry>();
  private materials = new Map<string, THREE.Material>();
  private textures = new Map<string, THREE.Texture>();

  public getOrCreateGeometry<T extends THREE.BufferGeometry>(key: string, factory: () => T): T {
    const existing = this.geometries.get(key);
    if (existing) return existing as T;
    const created = factory();
    this.geometries.set(key, created);
    return created;
  }

  public getOrCreateMaterial<T extends THREE.Material>(key: string, factory: () => T): T {
    const existing = this.materials.get(key);
    if (existing) return existing as T;
    const created = factory();
    this.materials.set(key, created);
    return created;
  }

  public registerTexture(key: string, texture: THREE.Texture): THREE.Texture {
    this.textures.set(key, texture);
    return texture;
  }

  public getTextureCount(): number {
    return this.textures.size;
  }

  public disposeAll(): void {
    this.geometries.forEach((g) => g.dispose());
    this.geometries.clear();
    this.materials.forEach((m) => m.dispose());
    this.materials.clear();
    this.textures.forEach((t) => t.dispose());
    this.textures.clear();
  }
}
