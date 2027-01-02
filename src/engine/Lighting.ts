import * as THREE from 'three';
import { QUALITY_PRESETS } from '../core/GameConfig';
import type { QualityLevel } from '../core/types';

export class Lighting {
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly fillLight: THREE.DirectionalLight;

  constructor(scene: THREE.Scene, initialQuality: QualityLevel) {
    this.hemiLight = new THREE.HemisphereLight('#d4f0ec', '#4a5a42', 1.15);
    scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff2d2', 1.65);
    this.sunLight.position.set(22, 34, 18);
    this.sunLight.castShadow = QUALITY_PRESETS[initialQuality].shadowsEnabled;
    this.sunLight.shadow.mapSize.set(
      QUALITY_PRESETS[initialQuality].shadowMapSize,
      QUALITY_PRESETS[initialQuality].shadowMapSize
    );
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 95;
    const d = 26;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0006;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    // Cool rim/fill light for low-poly silhouette separation (no shadow cost)
    this.fillLight = new THREE.DirectionalLight('#7ec7c4', 0.45);
    this.fillLight.position.set(-18, 12, -20);
    scene.add(this.fillLight);
  }

  public followTarget(x: number, z: number): void {
    this.sunLight.position.set(x + 22, 34, z + 18);
    this.sunLight.target.position.set(x, 0, z);
    this.sunLight.target.updateMatrixWorld();
  }

  public applyQuality(quality: QualityLevel): void {
    const preset = QUALITY_PRESETS[quality];
    this.sunLight.castShadow = preset.shadowsEnabled;
    if (this.sunLight.shadow.mapSize.x !== preset.shadowMapSize) {
      this.sunLight.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }
  }
}
