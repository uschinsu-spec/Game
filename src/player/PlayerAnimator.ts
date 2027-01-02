import * as THREE from 'three';
import type { QualityLevel } from '../core/types';
import { ANIM_CONFIGS, PlayerAnimationStateMachine } from './PlayerAnimationStateMachine';
import type { PlayerSkeleton } from './PlayerSkeleton';
import type { PlayerAnimState } from './PlayerTypes';

/**
 * Drives either embedded GLB AnimationMixer clips or smooth deltaTime-based
 * procedural skeletal animations for all 14 PlayerAnimStates + secondary cloth/hair motion.
 */
export class PlayerAnimator {
  private readonly actions = new Map<PlayerAnimState, THREE.AnimationAction>();
  private activeAction: THREE.AnimationAction | null = null;
  private activeGlbState: PlayerAnimState | null = null;
  private phase = 0;
  private castPhase = 0;
  private lastState: PlayerAnimState = 'Idle';
  private lastRequestCounter = 0;

  constructor(
    private readonly skeleton: PlayerSkeleton,
    private readonly stateMachine: PlayerAnimationStateMachine,
    private readonly mixer: THREE.AnimationMixer | null,
    clipsByName: Map<string, THREE.AnimationClip>
  ) {
    if (this.mixer && clipsByName.size > 0) {
      const states = Object.keys(ANIM_CONFIGS) as PlayerAnimState[];
      for (let i = 0; i < states.length; i++) {
        const st = states[i];
        const clip = clipsByName.get(st.toLowerCase());
        if (clip) {
          const action = this.mixer.clipAction(clip);
          const cfg = ANIM_CONFIGS[st];
          action.setLoop(cfg.loop ? THREE.LoopRepeat : THREE.LoopOnce, cfg.loop ? Infinity : 1);
          action.clampWhenFinished = !cfg.loop;
          action.timeScale = cfg.timeScale;
          this.actions.set(st, action);
        }
      }
    }
  }

  public update(
    dt: number,
    isMounted: boolean,
    rideHeight: number,
    quality: QualityLevel,
    inCombat = false
  ): void {
    const state = this.stateMachine.getState();
    const reqChanged = this.stateMachine.requestCounter !== this.lastRequestCounter;
    if (state !== this.lastState || reqChanged || (this.mixer && !this.activeAction)) {
      this.lastRequestCounter = this.stateMachine.requestCounter;
      this.lastState = state;
      this.castPhase = 0;
      this.syncGlbAction(state);
    }

    this.stateMachine.tick(dt, isMounted);

    if (this.mixer && this.activeAction) {
      const speed = state === 'Run' ? 12.5 : state === 'Walk' ? 9.0 : state === 'RideMove' ? 6.5 : 2.6;
      this.phase += dt * speed;
      this.mixer.update(dt);
      if (isMounted && state !== 'Death' && state !== 'Dismount' && state !== 'Revive') {
        const hips = this.skeleton.getBone('Hips');
        if (hips) {
          const seatedY = hips.position.y + (rideHeight - 0.78);
          hips.position.y = Math.max(rideHeight + 0.02, Math.min(rideHeight + 0.16, seatedY));
        }
      }
      return;
    }

    this.updateProceduralPose(dt, state, rideHeight, quality, inCombat);
  }

  private syncGlbAction(nextState: PlayerAnimState): void {
    if (!this.mixer) return;
    const nextAction = this.actions.get(nextState) ?? null;
    if (!nextAction) return;
    if (this.activeGlbState === nextState && ANIM_CONFIGS[nextState].loop) return;

    const fade = ANIM_CONFIGS[nextState].fadeDuration;
    for (const [, act] of this.actions) {
      if (act !== nextAction && act.isRunning()) {
        act.fadeOut(fade);
      }
    }

    nextAction.enabled = true;
    nextAction.reset();
    nextAction.setEffectiveTimeScale(ANIM_CONFIGS[nextState].timeScale);
    nextAction.setEffectiveWeight(1);
    if (this.activeAction && this.activeAction !== nextAction) {
      nextAction.fadeIn(fade);
    }
    nextAction.play();
    this.activeAction = nextAction;
    this.activeGlbState = nextState;
  }

  private updateProceduralPose(
    dt: number,
    state: PlayerAnimState,
    rideHeight: number,
    quality: QualityLevel,
    inCombat: boolean
  ): void {
    const hips = this.skeleton.getBone('Hips');
    const spine = this.skeleton.getBone('Spine');
    const chest = this.skeleton.getBone('Chest');
    const head = this.skeleton.getBone('Head');
    const lUpperArm = this.skeleton.getBone('LeftUpperArm');
    const rUpperArm = this.skeleton.getBone('RightUpperArm');
    const lForearm = this.skeleton.getBone('LeftForearm');
    const rForearm = this.skeleton.getBone('RightForearm');
    const lUpperLeg = this.skeleton.getBone('LeftUpperLeg');
    const rUpperLeg = this.skeleton.getBone('RightUpperLeg');
    const lLowerLeg = this.skeleton.getBone('LeftLowerLeg');
    const rLowerLeg = this.skeleton.getBone('RightLowerLeg');

    const speed = state === 'Run' ? 12.5 : state === 'Walk' ? 9.0 : state === 'RideMove' ? 6.5 : 2.6;
    this.phase += dt * speed;
    this.castPhase += dt;

    const restHipsY = this.skeleton.getRestPosition('Hips')?.y ?? 0.88;
    const damp = Math.min(1, dt * 14);
    const lerpRot = (obj: THREE.Object3D | null, x: number, y = 0, z = 0) => {
      if (!obj) return;
      obj.rotation.x += (x - obj.rotation.x) * damp;
      obj.rotation.y += (y - obj.rotation.y) * damp;
      obj.rotation.z += (z - obj.rotation.z) * damp;
    };

    if (state === 'Death') {
      if (hips) hips.position.y += (0.28 - hips.position.y) * damp;
      lerpRot(hips, -1.35, 0, 0.25);
      lerpRot(spine, 0.2);
      lerpRot(lUpperArm, -0.4, 0, 0.7);
      lerpRot(rUpperArm, -0.4, 0, -0.7);
      lerpRot(lUpperLeg, 0.15);
      lerpRot(rUpperLeg, -0.1);
      return;
    }

    if (state === 'Revive') {
      const t = Math.min(1, this.castPhase / ANIM_CONFIGS.Revive.duration);
      if (hips) hips.position.y = 0.3 + (restHipsY - 0.3) * t;
      lerpRot(hips, -1.2 * (1 - t), 0, 0);
      lerpRot(lUpperArm, -1.1 * (1 - t), 0, -0.4 * (1 - t));
      lerpRot(rUpperArm, -1.1 * (1 - t), 0, 0.4 * (1 - t));
      return;
    }

    // Mounted seated pose (also preserved during Cast/SkillCast/Hit while mounted)
    if (rideHeight > 0 || state === 'RideIdle' || state === 'RideMove' || state === 'Mount') {
      const bob = state === 'RideMove' ? Math.abs(Math.sin(this.phase)) * 0.04 : Math.sin(this.phase) * 0.02;
      if (hips) hips.position.y = rideHeight + 0.06 + bob;
      lerpRot(hips, 0.06, 0, 0);
      lerpRot(spine, state === 'RideMove' ? 0.12 : 0.03);
      lerpRot(lUpperLeg, -1.15, 0, -0.22);
      lerpRot(rUpperLeg, -1.15, 0, 0.22);
      lerpRot(lLowerLeg, 0.95);
      lerpRot(rLowerLeg, 0.95);
      lerpRot(lUpperArm, -0.45, 0, -0.15);
      lerpRot(rUpperArm, -0.35, 0, 0.15);
      lerpRot(lForearm, -0.35);
      lerpRot(rForearm, -0.25);
      if (state === 'Cast' || state === 'SkillCast') {
        const dur = Math.max(0.08, this.stateMachine.getOneShotDuration() || ANIM_CONFIGS[state].duration);
        const t = Math.min(1, this.castPhase / dur);
        const swing = Math.sin(t * Math.PI);
        lerpRot(rUpperArm, -1.45 * swing + 0.35 * t, 0, 0.35 * swing);
        lerpRot(rForearm, -0.35 * swing);
        if (state === 'SkillCast') {
          lerpRot(lUpperArm, -0.95 * swing, 0, -0.25 * swing);
          lerpRot(chest, 0.12 * swing, 0.25 * swing, 0);
        }
      } else if (state === 'Hit') {
        lerpRot(spine, -0.26);
        lerpRot(head, -0.18);
      }
      this.updateSecondaryBones(dt, state, quality);
      return;
    }

    // Ground locomotion & idle
    if (state === 'Walk' || state === 'Run') {
      const amp = state === 'Run' ? 0.65 : 0.48;
      if (hips) hips.position.y = restHipsY + Math.abs(Math.sin(this.phase)) * 0.06;
      lerpRot(hips, 0, 0, Math.sin(this.phase) * 0.03);
      lerpRot(spine, state === 'Run' ? 0.14 : 0.06);
      lerpRot(chest, 0, Math.sin(this.phase) * 0.08, 0);
      lerpRot(head, -0.05);
      lerpRot(lUpperLeg, Math.sin(this.phase) * amp);
      lerpRot(rUpperLeg, -Math.sin(this.phase) * amp);
      lerpRot(lLowerLeg, Math.max(0, -Math.sin(this.phase)) * 0.45);
      lerpRot(rLowerLeg, Math.max(0, Math.sin(this.phase)) * 0.45);
      lerpRot(lUpperArm, -Math.sin(this.phase) * (amp * 0.78), 0, -0.08);
      lerpRot(rUpperArm, Math.sin(this.phase) * (amp * 0.78), 0, 0.08);
      lerpRot(lForearm, -0.25);
      lerpRot(rForearm, -0.2);
    } else if (state === 'TurnLeft' || state === 'TurnRight') {
      const lean = state === 'TurnLeft' ? 0.12 : -0.12;
      if (hips) hips.position.y = restHipsY;
      lerpRot(hips, 0, 0, lean);
      lerpRot(head, 0, lean * 1.5, 0);
      lerpRot(lUpperLeg, 0.08);
      lerpRot(rUpperLeg, -0.08);
    } else if (inCombat) {
      // Combat-ready cultivator stance (knees bent, sword arm poised forward)
      if (hips) hips.position.y = restHipsY + rideHeight - 0.06 + Math.sin(this.phase * 1.3) * 0.02;
      lerpRot(hips, 0.08, -0.18, 0);
      lerpRot(spine, 0.1, 0.12, 0);
      lerpRot(chest, 0.05, 0.12, 0);
      lerpRot(head, -0.05, -0.1, 0);
      lerpRot(lUpperLeg, -0.25, 0, -0.08);
      lerpRot(rUpperLeg, 0.22, 0, 0.08);
      lerpRot(lLowerLeg, 0.25);
      lerpRot(rLowerLeg, 0.15);
      lerpRot(lUpperArm, -0.55, 0.2, -0.18);
      lerpRot(rUpperArm, -0.82, -0.15, 0.22);
      lerpRot(lForearm, -0.45);
      lerpRot(rForearm, -0.35);
    } else {
      // Idle breathing & subtle sway
      if (hips) hips.position.y = restHipsY + rideHeight + Math.sin(this.phase) * 0.025;
      lerpRot(hips, 0, 0, 0);
      lerpRot(spine, Math.sin(this.phase * 0.8) * 0.02);
      lerpRot(chest, Math.sin(this.phase) * 0.025);
      lerpRot(head, Math.sin(this.phase * 0.7) * 0.03, Math.cos(this.phase * 0.4) * 0.04, 0);
      lerpRot(lUpperLeg, 0);
      lerpRot(rUpperLeg, 0);
      lerpRot(lLowerLeg, 0);
      lerpRot(rLowerLeg, 0);
      lerpRot(lUpperArm, 0.04, 0, -0.1);
      lerpRot(rUpperArm, -0.08, 0, 0.1);
      lerpRot(lForearm, -0.15);
      lerpRot(rForearm, -0.22);
    }

    // One-shot upper-body combat overlays
    if (state === 'Cast' || state === 'SkillCast') {
      const dur = Math.max(0.08, this.stateMachine.getOneShotDuration() || ANIM_CONFIGS[state].duration);
      const t = Math.min(1, this.castPhase / dur);
      const swing = Math.sin(t * Math.PI);
      lerpRot(rUpperArm, -1.45 * swing + 0.35 * t, 0, 0.35 * swing);
      lerpRot(rForearm, -0.35 * swing);
      if (state === 'SkillCast') {
        lerpRot(lUpperArm, -0.95 * swing, 0, -0.25 * swing);
        lerpRot(chest, 0.12 * swing, 0.25 * swing, 0);
      }
    } else if (state === 'Hit') {
      lerpRot(spine, -0.26);
      lerpRot(head, -0.18);
    }

    this.updateSecondaryBones(dt, state, quality);
  }

  private updateSecondaryBones(dt: number, state: PlayerAnimState, quality: QualityLevel): void {
    if (quality === 'LOW') return; // Skip secondary cloth/hair animation on LOW mobile preset
    const hair = this.skeleton.getBone('Hair');
    const robe = this.skeleton.getBone('Robe');
    const cape = this.skeleton.getBone('Cape');
    const ribbon = this.skeleton.getBone('Ribbon');

    const moving = state === 'Walk' || state === 'Run' || state === 'RideMove';
    const baseTilt = moving ? 0.42 : 0.18;
    const wave = Math.sin(this.phase * (moving ? 0.9 : 0.7)) * (moving ? 0.14 : 0.05);
    const damp = Math.min(1, dt * 10);

    if (ribbon) ribbon.rotation.x += (baseTilt + wave - ribbon.rotation.x) * damp;
    if (cape) cape.rotation.x += (baseTilt * 0.8 + wave - cape.rotation.x) * damp;
    if (robe) robe.rotation.x += ((moving ? 0.16 : 0.04) + wave * 0.4 - robe.rotation.x) * damp;
    if (hair) hair.rotation.x += ((moving ? 0.2 : 0.05) + wave * 0.6 - hair.rotation.x) * damp;
  }
}
