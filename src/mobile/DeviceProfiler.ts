import type { QualityLevel } from '../core/types';

/**
 * Estimates initial graphics quality from hardware concurrency, device memory,
 * pixel ratio, and WebGL renderer info (never relies on user-agent alone).
 */
export function detectInitialQuality(gl: WebGLRenderingContext | WebGL2RenderingContext | null): QualityLevel {
  const cores = typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : 4;
  const navMem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const memoryGb = typeof navMem === 'number' ? navMem : 4;
  const dpr = window.devicePixelRatio || 1;

  let rendererHint = '';
  if (gl) {
    try {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) {
        rendererHint = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '').toLowerCase();
      }
    } catch {
      rendererHint = '';
    }
  }

  const isLowGpu = /mali-4|mali-g3|adreno 3|adreno 4|powervr|swiftshader|llvmpipe/.test(rendererHint);
  if (isLowGpu || cores <= 2 || memoryGb <= 2) {
    return 'LOW';
  }
  if (cores >= 6 && memoryGb >= 6 && dpr >= 1.5 && !/adreno 5/.test(rendererHint)) {
    return 'HIGH';
  }
  return 'MEDIUM';
}
