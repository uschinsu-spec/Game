import * as THREE from 'three';
import { ResourceManager } from '../core/ResourceManager';

export class MaterialManager {
  constructor(private readonly resources: ResourceManager) {}

  public flatStandard(color: string, roughness = 0.85, metalness = 0.05): THREE.MeshStandardMaterial {
    const key = `std_${color}_${roughness}_${metalness}`;
    return this.resources.getOrCreateMaterial(
      key,
      () =>
        new THREE.MeshStandardMaterial({
          color,
          roughness,
          metalness,
          flatShading: true,
        })
    );
  }

  public flatEmissive(color: string, emissive: string, intensity = 0.65): THREE.MeshStandardMaterial {
    const key = `emi_${color}_${emissive}_${intensity}`;
    return this.resources.getOrCreateMaterial(
      key,
      () =>
        new THREE.MeshStandardMaterial({
          color,
          emissive,
          emissiveIntensity: intensity,
          roughness: 0.4,
          metalness: 0.2,
          flatShading: true,
        })
    );
  }

  public waterMaterial(): THREE.MeshStandardMaterial {
    return this.resources.getOrCreateMaterial(
      'mat_water_pond',
      () =>
        new THREE.MeshStandardMaterial({
          color: '#2c8b96',
          emissive: '#0e3c47',
          emissiveIntensity: 0.28,
          roughness: 0.22,
          metalness: 0.35,
          transparent: true,
          opacity: 0.82,
          flatShading: true,
        })
    );
  }
}
