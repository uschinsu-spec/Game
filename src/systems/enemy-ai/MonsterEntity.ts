import type { MonsterAIState, MonsterDef } from '../../core/types';
import type { MonsterRig } from '../../assets/ProceduralModels';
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
    this.animPhase += dt * (this.state === 'CHASE' ? 10 : 3.2);

    // Subtle idle/walk bob animation
    this.rig.body.position.y = Math.abs(Math.sin(this.animPhase)) * (this.state === 'CHASE' ? 0.12 : 0.04);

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
        onSpecialSkill(this);
      } else if (this.attackTimer <= 0) {
        this.attackTimer = this.def.attackCooldown;
        onAttackPlayer(this);
      }
    }

    this.rig.root.position.set(this.x, 0, this.z);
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
