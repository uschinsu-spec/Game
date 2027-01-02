import * as THREE from 'three';
import type { PerformanceMetrics } from '../core/types';

interface PerfMemory {
  usedJSHeapSize?: number;
}

export class PerformanceMonitor {
  private frames = 0;
  private accumTime = 0;
  private currentFps = 0;
  private currentFrameMs = 0;
  private lastEmit = 0;

  public sample(
    dt: number,
    nowMs: number,
    renderer: THREE.WebGLRenderer,
    entityCount: number,
    particleCount: number,
    textureCount: number
  ): PerformanceMetrics | null {
    this.frames++;
    this.accumTime += dt;

    if (nowMs - this.lastEmit < 500) {
      return null;
    }

    const elapsed = Math.max(this.accumTime, 0.001);
    this.currentFps = Math.round(this.frames / elapsed);
    this.currentFrameMs = Number(((elapsed / this.frames) * 1000).toFixed(1));
    this.frames = 0;
    this.accumTime = 0;
    this.lastEmit = nowMs;

    const perfWithMem = performance as Performance & { memory?: PerfMemory };
    const memoryMb =
      typeof perfWithMem.memory?.usedJSHeapSize === 'number'
        ? Math.round(perfWithMem.memory.usedJSHeapSize / (1024 * 1024))
        : null;

    return {
      fps: this.currentFps,
      frameTimeMs: this.currentFrameMs,
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      entities: entityCount,
      particles: particleCount,
      textures: textureCount,
      memoryMb,
    };
  }

  public getFps(): number {
    return this.currentFps;
  }
}
