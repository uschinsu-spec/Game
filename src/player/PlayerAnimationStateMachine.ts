import type { AnimTransitionConfig, PlayerAnimState } from './PlayerTypes';

export const ANIM_CONFIGS: Record<PlayerAnimState, AnimTransitionConfig> = {
  Idle: { state: 'Idle', loop: true, priority: 1, fadeDuration: 0.18, duration: 0, timeScale: 1 },
  Walk: { state: 'Walk', loop: true, priority: 2, fadeDuration: 0.14, duration: 0, timeScale: 1 },
  Run: { state: 'Run', loop: true, priority: 3, fadeDuration: 0.12, duration: 0, timeScale: 1.2 },
  TurnLeft: { state: 'TurnLeft', loop: true, priority: 2, fadeDuration: 0.12, duration: 0, timeScale: 1 },
  TurnRight: { state: 'TurnRight', loop: true, priority: 2, fadeDuration: 0.12, duration: 0, timeScale: 1 },
  RideIdle: { state: 'RideIdle', loop: true, priority: 2, fadeDuration: 0.16, duration: 0, timeScale: 1 },
  RideMove: { state: 'RideMove', loop: true, priority: 3, fadeDuration: 0.14, duration: 0, timeScale: 1.1 },
  Mount: { state: 'Mount', loop: false, priority: 5, fadeDuration: 0.1, duration: 0.35, timeScale: 1 },
  Dismount: { state: 'Dismount', loop: false, priority: 5, fadeDuration: 0.1, duration: 0.3, timeScale: 1 },
  Cast: { state: 'Cast', loop: false, priority: 6, fadeDuration: 0.08, duration: 0.28, timeScale: 1 },
  SkillCast: { state: 'SkillCast', loop: false, priority: 7, fadeDuration: 0.08, duration: 0.36, timeScale: 1 },
  Hit: { state: 'Hit', loop: false, priority: 6, fadeDuration: 0.06, duration: 0.22, timeScale: 1 },
  Revive: { state: 'Revive', loop: false, priority: 8, fadeDuration: 0.12, duration: 0.45, timeScale: 1 },
  Death: { state: 'Death', loop: false, priority: 10, fadeDuration: 0.15, duration: 0.6, timeScale: 1 },
};

export type AnimCompletionListener = (state: PlayerAnimState) => void;

/**
 * Pure TypeScript animation state machine enforcing priority, one-shot locking,
 * death/revive lifecycle, and smooth locomotion transitions.
 */
export class PlayerAnimationStateMachine {
  /** Monotonic counter incremented whenever requestState accepts a transition/re-trigger. */
  public requestCounter = 0;
  private current: PlayerAnimState = 'Idle';
  private oneShotTimer = 0;
  private oneShotDuration = 0;
  private isDeadLocked = false;
  private readonly listeners: AnimCompletionListener[] = [];

  public getState(): PlayerAnimState {
    return this.current;
  }

  public getConfig(): AnimTransitionConfig {
    return ANIM_CONFIGS[this.current];
  }

  public isDead(): boolean {
    return this.isDeadLocked;
  }

  public onComplete(listener: AnimCompletionListener): () => void {
    this.listeners.push(listener);
    return () => {
      const idx = this.listeners.indexOf(listener);
      if (idx >= 0) this.listeners.splice(idx, 1);
    };
  }

  public getOneShotDuration(): number {
    return this.oneShotDuration;
  }

  public requestState(next: PlayerAnimState, force = false, speedScale = 1): boolean {
    if (this.isDeadLocked && next !== 'Revive' && next !== 'Death') {
      return false;
    }

    if (next === this.current && !force) {
      // Prevent one-shot animation from continuously restarting on same state
      if (!ANIM_CONFIGS[next].loop) return false;
      return false;
    }

    const curCfg = ANIM_CONFIGS[this.current];
    const nextCfg = ANIM_CONFIGS[next];

    if (next !== 'Revive' && !force && !curCfg.loop && this.oneShotTimer > 0 && nextCfg.priority < curCfg.priority) {
      return false;
    }

    const scale = Math.max(0.5, speedScale);
    this.requestCounter += 1;
    this.current = next;
    if (next === 'Death') {
      this.isDeadLocked = true;
      this.oneShotDuration = nextCfg.duration;
      this.oneShotTimer = nextCfg.duration;
    } else if (next === 'Revive') {
      this.isDeadLocked = false;
      this.oneShotDuration = nextCfg.duration;
      this.oneShotTimer = nextCfg.duration;
    } else {
      const scaledDur = nextCfg.loop ? 0 : nextCfg.duration / scale;
      this.oneShotDuration = scaledDur;
      this.oneShotTimer = scaledDur;
    }
    return true;
  }

  public updateLocomotion(moving: boolean, speedRatio: number, isMounted: boolean, turnDelta = 0): void {
    if (this.isDeadLocked) return;
    if (!ANIM_CONFIGS[this.current].loop && this.oneShotTimer > 0) return;

    if (isMounted) {
      this.requestState(moving ? 'RideMove' : 'RideIdle');
      return;
    }

    if (moving) {
      this.requestState(speedRatio >= 0.72 ? 'Run' : 'Walk');
      return;
    }

    if (Math.abs(turnDelta) > 0.08) {
      this.requestState(turnDelta > 0 ? 'TurnLeft' : 'TurnRight');
      return;
    }

    this.requestState('Idle');
  }

  public tick(dt: number, isMounted: boolean): void {
    if (this.oneShotTimer <= 0) return;
    this.oneShotTimer = Math.max(0, this.oneShotTimer - dt);
    if (this.oneShotTimer === 0) {
      const finished = this.current;
      for (let i = 0; i < this.listeners.length; i++) {
        this.listeners[i](finished);
      }
      if (!this.isDeadLocked && finished !== 'Death') {
        this.current = isMounted ? 'RideIdle' : 'Idle';
      }
    }
  }
}
