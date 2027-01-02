import * as THREE from 'three';
import { QUALITY_PRESETS } from '../core/GameConfig';
import type { QualityLevel } from '../core/types';

export class Renderer {
  public readonly instance: THREE.WebGLRenderer;
  private quality: QualityLevel;
  private dynamicScale = 1.0;
  private width = window.innerWidth;
  private height = window.innerHeight;

  constructor(canvas: HTMLCanvasElement, initialQuality: QualityLevel) {
    this.quality = initialQuality;
    const preset = QUALITY_PRESETS[initialQuality];

    this.instance = new THREE.WebGLRenderer({
      canvas,
      antialias: preset.antialias,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });

    this.instance.outputColorSpace = THREE.SRGBColorSpace;
    this.instance.toneMapping = THREE.ACESFilmicToneMapping;
    this.instance.toneMappingExposure = 1.08;
    this.instance.shadowMap.enabled = preset.shadowsEnabled;
    this.instance.shadowMap.type = THREE.PCFSoftShadowMap;
    this.instance.info.autoReset = false;

    this.resize(window.innerWidth, window.innerHeight);
  }

  public applyQuality(quality: QualityLevel): void {
    this.quality = quality;
    const preset = QUALITY_PRESETS[quality];
    this.instance.shadowMap.enabled = preset.shadowsEnabled;
    this.dynamicScale = 1.0;
    this.resize(this.width, this.height);
  }

  public setDynamicResolutionScale(scale: number): void {
    const clamped = Math.min(1.0, Math.max(0.72, scale));
    if (Math.abs(clamped - this.dynamicScale) < 0.04) return;
    this.dynamicScale = clamped;
    this.resize(this.width, this.height);
  }

  public resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    const preset = QUALITY_PRESETS[this.quality];
    const dpr = Math.min(window.devicePixelRatio || 1, preset.pixelRatioMax) * this.dynamicScale;
    this.instance.setPixelRatio(Math.max(0.75, dpr));
    this.instance.setSize(this.width, this.height, false);
  }

  public render(scene: THREE.Scene, camera: THREE.Camera): void {
    this.instance.info.reset();
    this.instance.render(scene, camera);
  }

  public dispose(): void {
    this.instance.dispose();
  }
}
