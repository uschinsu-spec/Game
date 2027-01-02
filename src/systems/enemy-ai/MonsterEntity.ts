import type { MonsterAIState, MonsterDef } from '../../core/types';
import type { MonsterAnimState, MonsterRig } from '../../assets/ProceduralModels';
import type { GridPoint } from '../../world/Pathfinder';

export class MonsterEntity {
  public readonly uid: string;
  public readonly def: MonsterDef;
  public readonly rig: MonsterRig;
  public readonly spawnX: number;
  public readonly spawnZ: number;

  public x: number;
  public z: number;
  public hp: number;
  public state: MonsterAIState = 'IDLE';
  public attackTimer = 0;
  public specialTimer = 4.5 + Math.random() * 2.5;
  public stateTimer = 0;
  public hitFlashTimer = 0;
  public patrolTargetX: number;
  public patrolTargetZ: number;
  public animPhase = Math.random() * Math.PI * 2;
  public animState: MonsterAnimState = 'idle';
  private attackAnimTimer = 0;
  private spellAnimTimer = 0;
  private activeGlbState: MonsterAnimState | null = null;
  private lastAiTick = 0;
  private pathWaypoints: GridPoint[] = [];
  private pathRecalcTimer = 0;

  constructor(uid: string, def: MonsterDef, rig: MonsterRig, spawnX: number, spawnZ: number) {
    this.uid = uid;
    this.def = def;
    this.rig = rig;
    this.spawnX = spawnX;
    this.spawnZ = spawnZ;
    this.x = spawnX;
    this.z = spawnZ;
    this.hp = def.maxHp;
    this.patrolTargetX = spawnX;
    this.patrolTargetZ = spawnZ;
    this.rig.root.position.set(spawnX, 0, spawnZ);
  }

  public isAlive(): boolean {
    return this.state !== 'DEAD' && this.state !== 'RESPAWN' && this.hp > 0;
  }

  public takeDamage(amount: number): boolean {
    if (!this.isAlive()) return false;
    this.hp = Math.max(0, this.hp - amount);
    this.hitFlashTimer = 0.14;
    this.rig.hitFlashMaterials.forEach((m) => m.emissive.set('#ffffff'));

    const ratio = Math.max(0, this.hp / this.def.maxHp);
    this.rig.hpBarFill.scale.x = Math.max(0.001, ratio);
    this.rig.hpBarFill.position.x = -(1 - ratio) * 0.525;

    if (this.hp <= 0) {
      this.state = 'DEAD';
      this.stateTimer = this.def.respawnSeconds;
      this.rig.hpBarBg.visible = false;
      return true;
    }

    if (this.state === 'IDLE' || this.state === 'PATROL') {
      this.state = 'CHASE';
    }
    return false;
  }

  public update(
    dt: number,
    nowMs: number,
    aiIntervalMs: number,
    playerX: number,
    playerZ: number,
    playerAlive: boolean,
    cameraQuat: { x: number; y: number; z: number; w: number },
    onAttackPlayer: (monster: MonsterEntity) => void,
    findPath?: (sx: number, sz: number, gx: number, gz: number) => GridPoint[],
    onSpecialSkill?: (monster: MonsterEntity) => void
  ): void {
    // Billboard HP bar
    if (this.isAlive()) {
      this.rig.hpBarBg.quaternion.set(cameraQuat.x, cameraQuat.y, cameraQuat.z, cameraQuat.w);
    }

    // Hit flash recovery
    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer -= dt;
      if (this.hitFlashTimer <= 0) {
        this.rig.hitFlashMaterials[0].emissive.set('#000000');
        if (this.rig.hitFlashMaterials[1]) {
          this.rig.hitFlashMaterials[1].emissive.set(this.def.accentColor);
        }
      }
    }

    // Death & respawn cycle
    if (this.state === 'DEAD' || this.state === 'RESPAWN') {
      this.stateTimer -= dt;
      this.rig.body.scale.setScalar(Math.max(0.01, this.def.scale * Math.min(1, this.stateTimer / this.def.respawnSeconds + 0.2)));
      this.rig.root.visible = this.stateTimer > this.def.respawnSeconds - 0.55;
      if (this.stateTimer <= 0) {
        this.respawn();
      }
      return;
    }

    const distToPlayer = Math.hypot(playerX - this.x, playerZ - this.z);
    // Distance culling for AI updates far from player
    if (distToPlayer > 32 && nowMs - this.lastAiTick < aiIntervalMs * 4) {
      return;
    }

    this.attackTimer = Math.max(0, this.attackTimer - dt);
    this.specialTimer = Math.max(0, this.specialTimer - dt);
    this.pathRecalcTimer = Math.max(0, this.pathRecalcTimer - dt);
    this.attackAnimTimer = Math.max(0, this.attackAnimTimer - dt);
    this.spellAnimTimer = Math.max(0, this.spellAnimTimer - dt);
    this.animPhase += dt * (this.state === 'CHASE' ? 10 : this.state === 'PATROL' ? 6.2 : 2.8);

    if (nowMs - this.lastAiTick >= aiIntervalMs) {
      this.lastAiTick = nowMs;
      const distFromSpawn = Math.hypot(this.x - this.spawnX, this.z - this.spawnZ);

      if (!playerAlive || distFromSpawn > this.def.leashRadius) {
        this.state = 'PATROL';
        this.patrolTargetX = this.spawnX;
        this.patrolTargetZ = this.spawnZ;
      } else if (distToPlayer <= this.def.attackRange) {
        this.state = 'ATTACK';
      } else if (distToPlayer <= this.def.detectRadius || this.state === 'CHASE') {
        this.state = 'CHASE';
      } else if (this.state === 'IDLE') {
        this.stateTimer -= aiIntervalMs / 1000;
        if (this.stateTimer <= 0) {
          this.state = 'PATROL';
          const angle = Math.random() * Math.PI * 2;
          const r = Math.random() * this.def.patrolRadius;
          this.patrolTargetX = this.spawnX + Math.cos(angle) * r;
          this.patrolTargetZ = this.spawnZ + Math.sin(angle) * r;
          this.stateTimer = 2.4 + Math.random() * 2.2;
        }
      }
    }

    if (this.state === 'CHASE' && playerAlive) {
      if (findPath && distToPlayer <= 16 && distToPlayer > 2.2) {
        if (this.pathRecalcTimer <= 0 || this.pathWaypoints.length === 0) {
          this.pathWaypoints = findPath(this.x, this.z, playerX, playerZ);
          this.pathRecalcTimer = 0.75;
        }
        while (this.pathWaypoints.length > 0) {
          const wp = this.pathWaypoints[0];
          if (Math.hypot(wp.x - this.x, wp.z - this.z) < 1.1) {
            this.pathWaypoints.shift();
          } else {
            break;
          }
        }
      } else {
        this.pathWaypoints = [];
      }
      const nextWp = this.pathWaypoints[0];
      this.moveToward(nextWp ? nextWp.x : playerX, nextWp ? nextWp.z : playerZ, this.def.moveSpeed, dt);
    } else if (this.state === 'PATROL') {
      this.pathWaypoints = [];
      const distTarget = this.moveToward(this.patrolTargetX, this.patrolTargetZ, this.def.moveSpeed * 0.55, dt);
      if (distTarget < 0.45) {
        this.state = 'IDLE';
        this.stateTimer = 1.6 + Math.random() * 2.0;
      }
    } else if (this.state === 'ATTACK' && playerAlive) {
      this.pathWaypoints = [];
      this.rig.body.rotation.y = Math.atan2(playerX - this.x, playerZ - this.z);
      if (
        onSpecialSkill &&
        (this.def.tier === 'elite' || this.def.tier === 'boss') &&
        this.specialTimer <= 0
      ) {
        this.specialTimer = this.def.tier === 'boss' ? 5.2 : 7.0;
        this.spellAnimTimer = 0.62;
        onSpecialSkill(this);
      } else if (this.attackTimer <= 0) {
        this.attackTimer = this.def.attackCooldown;
        if (this.def.attackRange >= 4.0) {
          this.spellAnimTimer = 0.52;
        } else {
          this.attackAnimTimer = 0.42;
        }
        onAttackPlayer(this);
      }
    }

    this.updateAnimation(dt);
    this.rig.root.position.set(this.x, 0, this.z);
  }

  private updateAnimation(dt: number): void {
    const nextState: MonsterAnimState =
      this.spellAnimTimer > 0
        ? 'spell'
        : this.attackAnimTimer > 0
          ? 'attack'
          : this.state === 'CHASE' || this.state === 'PATROL'
            ? 'walk'
            : 'idle';
    this.animState = nextState;

    // GLB AnimationMixer path
    if (this.rig.mixer && this.rig.actions) {
      this.rig.mixer.update(dt);
      if (this.activeGlbState !== nextState) {
        const nextAction =
          this.rig.actions[nextState] ??
          (nextState === 'spell' ? this.rig.actions.attack : undefined) ??
          this.rig.actions.idle;
        const prevAction = this.activeGlbState ? this.rig.actions[this.activeGlbState] : undefined;
        if (nextAction && nextAction !== prevAction) {
          prevAction?.fadeOut(0.15);
          nextAction.reset().fadeIn(0.15).play();
        }
        this.activeGlbState = nextState;
      }
      return;
    }

    const parts = this.rig.parts;
    const damp = Math.max(0, 1 - dt * 12);
    const floatBase = parts?.isFloating ? 0.22 : 0;

    if (nextState === 'spell') {
      const dur = this.def.attackRange >= 4.0 ? 0.52 : 0.62;
      const p = Math.min(1, Math.max(0, 1 - this.spellAnimTimer / dur));
      const arc = Math.sin(p * Math.PI);
      this.rig.body.position.y = floatBase + arc * 0.28;
      this.rig.body.rotation.x = -arc * 0.16;
      if (parts) {
        if (parts.head) parts.head.rotation.x = -arc * 0.24;
        if (parts.leftArm) {
          parts.leftArm.rotation.x = -arc * 2.05;
          parts.leftArm.rotation.z = -arc * 0.35;
        }
        if (parts.rightArm) {
          parts.rightArm.rotation.x = -arc * 2.05;
          parts.rightArm.rotation.z = arc * 0.35;
        }
        if (parts.wings && parts.wings.length >= 2) {
          const flap = Math.sin(this.animPhase * 3.5) * 0.55;
          parts.wings[0].rotation.z = flap;
          parts.wings[1].rotation.z = -flap;
        }
        if (parts.segments) {
          for (let i = 0; i < parts.segments.length; i++) {
            parts.segments[i].position.x = Math.sin(this.animPhase * 2.2 - i * 0.85) * 0.14;
          }
        }
        if (parts.core) {
          parts.core.rotation.y += dt * 10;
          parts.core.scale.setScalar(1 + arc * 0.35);
        }
        for (let i = 0; i < parts.legs.length; i++) parts.legs[i].rotation.x *= damp;
      }
      return;
    }

    if (nextState === 'attack') {
      const p = Math.min(1, Math.max(0, 1 - this.attackAnimTimer / 0.42));
      const arc = Math.sin(p * Math.PI);
      this.rig.body.position.y = floatBase + arc * 0.18;
      this.rig.body.rotation.x = arc * 0.28;
      if (parts) {
        if (parts.head) parts.head.rotation.x = arc * 0.24;
        if (parts.leftArm) {
          parts.leftArm.rotation.x = -arc * 1.25;
          parts.leftArm.rotation.z *= damp;
        }
        if (parts.rightArm) {
          parts.rightArm.rotation.x = -arc * 1.55;
          parts.rightArm.rotation.z *= damp;
        }
        if (parts.wings && parts.wings.length >= 2) {
          parts.wings[0].rotation.z = -arc * 0.65;
          parts.wings[1].rotation.z = arc * 0.65;
        }
        if (parts.legs.length >= 2) {
          parts.legs[0].rotation.x = -arc * 0.45;
          parts.legs[1].rotation.x = arc * 0.35;
        }
      }
      return;
    }

    if (nextState === 'walk') {
      const isChase = this.state === 'CHASE';
      const stride = Math.sin(this.animPhase);
      this.rig.body.position.y = floatBase + Math.abs(stride) * (isChase ? 0.13 : 0.06);
      this.rig.body.rotation.x = isChase ? 0.1 : 0.04;
      if (parts) {
        const swing = stride * (isChase ? 0.58 : 0.36);
        for (let i = 0; i < parts.legs.length; i++) {
          const sign = i % 2 === 0 ? 1 : -1;
          parts.legs[i].rotation.x = swing * sign;
        }
        if (parts.leftArm) {
          parts.leftArm.rotation.x = -swing * 0.5;
          parts.leftArm.rotation.z *= damp;
        }
        if (parts.rightArm) {
          parts.rightArm.rotation.x = swing * 0.5;
          parts.rightArm.rotation.z *= damp;
        }
        if (parts.wings && parts.wings.length >= 2) {
          const flap = Math.sin(this.animPhase * 1.6) * (isChase ? 0.45 : 0.28);
          parts.wings[0].rotation.z = flap;
          parts.wings[1].rotation.z = -flap;
        }
        if (parts.segments) {
          for (let i = 0; i < parts.segments.length; i++) {
            parts.segments[i].position.x = Math.sin(this.animPhase * 1.1 - i * 0.9) * 0.16;
          }
        }
        if (parts.head) {
          parts.head.rotation.x *= damp;
          parts.head.rotation.y = Math.sin(this.animPhase * 0.5) * 0.06;
        }
        for (let i = 0; i < parts.tails.length; i++) {
          parts.tails[i].rotation.z = Math.sin(this.animPhase * 1.3 + i) * 0.25;
        }
        if (parts.core) {
          parts.core.rotation.y += dt * 2.2;
          parts.core.scale.setScalar(1);
        }
      }
      return;
    }

    // Idle breathing & subtle motion
    const breathe = Math.sin(this.animPhase);
    this.rig.body.position.y = floatBase + breathe * 0.04;
    this.rig.body.rotation.x *= damp;
    if (parts) {
      if (parts.torso) parts.torso.scale.y = 1 + breathe * 0.025;
      if (parts.head) {
        parts.head.rotation.y = Math.sin(this.animPhase * 0.55) * 0.12;
        parts.head.rotation.x = breathe * 0.04;
      }
      for (let i = 0; i < parts.legs.length; i++) parts.legs[i].rotation.x *= damp;
      if (parts.leftArm) {
        parts.leftArm.rotation.x *= damp;
        parts.leftArm.rotation.z *= damp;
      }
      if (parts.rightArm) {
        parts.rightArm.rotation.x *= damp;
        parts.rightArm.rotation.z *= damp;
      }
      if (parts.wings && parts.wings.length >= 2) {
        const flap = Math.sin(this.animPhase * 1.2) * 0.18;
        parts.wings[0].rotation.z = flap;
        parts.wings[1].rotation.z = -flap;
      }
      if (parts.segments) {
        for (let i = 0; i < parts.segments.length; i++) {
          parts.segments[i].position.x = Math.sin(this.animPhase * 0.7 - i * 0.8) * 0.07;
        }
      }
      for (let i = 0; i < parts.tails.length; i++) {
        parts.tails[i].rotation.z = Math.sin(this.animPhase * 0.9 + i) * 0.14;
      }
      if (parts.core) {
        parts.core.rotation.y += dt * 1.4;
        parts.core.scale.setScalar(1);
      }
    }
  }

  private moveToward(tx: number, tz: number, speed: number, dt: number): number {
    const dx = tx - this.x;
    const dz = tz - this.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.05) return dist;
    const step = Math.min(dist, speed * dt);
    this.x += (dx / dist) * step;
    this.z += (dz / dist) * step;
    this.rig.body.rotation.y = Math.atan2(dx, dz);
    return dist;
  }

  public respawn(): void {
    this.x = this.spawnX;
    this.z = this.spawnZ;
    this.hp = this.def.maxHp;
    this.state = 'IDLE';
    this.animState = 'idle';
    this.attackAnimTimer = 0;
    this.spellAnimTimer = 0;
    this.stateTimer = 1.5;
    this.hitFlashTimer = 0;
    this.rig.root.visible = true;
    this.rig.root.position.set(this.x, 0, this.z);
    this.rig.body.scale.setScalar(this.def.scale);
    this.rig.hpBarBg.visible = true;
    this.rig.hpBarFill.scale.x = 1;
    this.rig.hpBarFill.position.x = 0;
    this.rig.hitFlashMaterials[0].emissive.set('#000000');
  }
}
