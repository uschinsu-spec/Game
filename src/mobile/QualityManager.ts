import { QUALITY_PRESETS, type QualityPreset } from '../core/GameConfig';
import type { QualityLevel } from '../core/types';
import { Renderer } from '../engine/Renderer';
import { Lighting } from '../engine/Lighting';
import { SceneManager } from '../core/SceneManager';

export class QualityManager {
  private current: QualityLevel;

  constructor(
    initial: QualityLevel,
    private readonly renderer: Renderer,
    private readonly lighting: Lighting,
    private readonly sceneManager: SceneManager
  ) {
    this.current = initial;
  }

  public getLevel(): QualityLevel {
    return this.current;
  }

  public getPreset(): QualityPreset {
    return QUALITY_PRESETS[this.current];
  }

  public setLevel(level: QualityLevel): void {
    this.current = level;
    this.renderer.applyQuality(level);
    this.lighting.applyQuality(level);
    this.sceneManager.setFogDistance(QUALITY_PRESETS[level].viewDistance);
  }
}
