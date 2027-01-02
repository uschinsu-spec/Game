import type { QualityLevel } from './types';

export interface QualityPreset {
  level: QualityLevel;
  pixelRatioMax: number;
  antialias: boolean;
  shadowsEnabled: boolean;
  shadowMapSize: number;
  maxParticles: number;
  aiTickIntervalMs: number;
  farAnimationThrottleMs: number;
  viewDistance: number;
}

export const QUALITY_PRESETS: Record<QualityLevel, QualityPreset> = {
  LOW: {
    level: 'LOW',
    pixelRatioMax: 1.0,
    antialias: false,
    shadowsEnabled: false,
    shadowMapSize: 512,
    maxParticles: 60,
    aiTickIntervalMs: 140,
    farAnimationThrottleMs: 180,
    viewDistance: 46,
  },
  MEDIUM: {
    level: 'MEDIUM',
    pixelRatioMax: 1.5,
    antialias: true,
    shadowsEnabled: true,
    shadowMapSize: 1024,
    maxParticles: 120,
    aiTickIntervalMs: 90,
    farAnimationThrottleMs: 110,
    viewDistance: 58,
  },
  HIGH: {
    level: 'HIGH',
    pixelRatioMax: 2.0,
    antialias: true,
    shadowsEnabled: true,
    shadowMapSize: 1024,
    maxParticles: 200,
    aiTickIntervalMs: 50,
    farAnimationThrottleMs: 60,
    viewDistance: 72,
  },
};

export const GAME_CONFIG = {
  FIXED_DT: 1 / 60,
  MAX_FRAME_DT: 0.05,
  AUTO_SAVE_INTERVAL_MS: 20000,
  AUTO_SAVE_MIN_GAP_MS: 4000,
  CAMERA: {
    FOV: 38,
    OFFSET_X: 16,
    OFFSET_Y: 18,
    OFFSET_Z: 16,
    MIN_ZOOM: 0.72,
    MAX_ZOOM: 1.38,
    FOLLOW_SMOOTH: 7.5,
    NEAR: 0.5,
    FAR: 130,
  },
  WORLD: {
    HALF_SIZE: 24,
    CHUNK_SIZE: 24,
    PLAYER_RADIUS: 0.6,
  },
  SAVE: {
    DB_NAME: 'tien-dao-mobile-3d-db',
    DB_VERSION: 1,
    STORE_NAME: 'saves',
    KEY: 'slot_main',
  },
} as const;
