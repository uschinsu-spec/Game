import * as THREE from 'three';

export class SceneManager {
  public readonly scene: THREE.Scene;

  constructor() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#8cb5b2');
    this.scene.fog = new THREE.Fog('#9bc2be', 28, 72);
  }

  public setFogDistance(far: number): void {
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.near = Math.max(18, far * 0.44);
      this.scene.fog.far = far;
    }
  }

  public setAtmosphereColor(hex: string): void {
    const color = new THREE.Color(hex);
    this.scene.background = color;
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.copy(color);
    }
  }

  public clearGroup(group: THREE.Group): void {
    while (group.children.length > 0) {
      group.remove(group.children[0]);
    }
  }

  public disposeObject(obj: THREE.Object3D): void {
    obj.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material.dispose();
        }
      }
    });
  }
}
