import * as THREE from 'three';

interface ParticleItem {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  active: boolean;
  scaleStart: number;
  scaleEnd: number;
  gravity: number;
}

interface RingEffect {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  maxScale: number;
  active: boolean;
  blink: boolean;
}

export interface ProjectileTarget {
  x: number;
  z: number;
  isAlive(): boolean;
}

export interface SkillProjectileOptions<T extends ProjectileTarget = ProjectileTarget> {
  fromX: number;
  fromY: number;
  fromZ: number;
  dirX: number;
  dirZ: number;
  spreadRad?: number;
  color: string;
  speed?: number;
  scale?: number;
  maxLife?: number;
  hitRadius?: number;
  pierceCount?: number;
  turnRate?: number;
  arcHeight?: number;
  getTargetPos?: (() => { x: number; y: number; z: number } | null) | null;
  targets?: readonly T[] | null;
  onHit?: ((x: number, z: number) => void) | null;
  onHitTarget?: ((target: T, x: number, z: number) => void) | null;
  onExpire?: ((x: number, z: number) => void) | null;
}

interface ProjectileItem {
  mesh: THREE.Mesh;
  glow: THREE.Mesh;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  getTargetPos: (() => { x: number; y: number; z: number } | null) | null;
  targets: readonly ProjectileTarget[] | null;
  hitRefs: Set<object>;
  hitRadius: number;
  pierceLeft: number;
  turnRate: number;
  arcHeight: number;
  speed: number;
  life: number;
  maxLife: number;
  active: boolean;
  trailTimer: number;
  trailColor: string;
  onHit: ((x: number, z: number) => void) | null;
  onHitTarget: ((target: ProjectileTarget, x: number, z: number) => void) | null;
  onExpire: ((x: number, z: number) => void) | null;
}

export type ImpactElement = 'kim' | 'moc' | 'thuy' | 'hoa' | 'tho';

interface DelayedEffect {
  timer: number;
  run: () => void;
}

/**
 * Pooled particle, ring, and ranged projectile VFX system designed to eliminate
 * per-frame allocations and respect mobile quality budgets.
 *
 * Lifecycle: cast charge -> release flash -> projectile flight (core + glow + trail)
 * -> layered impact (flash + element burst + wave ring + fading decal) -> pool recycle.
 */
export class SkillVFXPool {
  public readonly group = new THREE.Group();
  private readonly particles: ParticleItem[] = [];
  private readonly rings: RingEffect[] = [];
  private readonly projectiles: ProjectileItem[] = [];
  private readonly delayed: DelayedEffect[] = [];
  private maxBudget = 120;
  private activeParticles = 0;
  private activeRings = 0;
  private activeProjectiles = 0;
  private lowQuality = false;

  constructor() {
    const pGeo = new THREE.OctahedronGeometry(0.14, 0);
    for (let i = 0; i < 160; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: '#46e0b8', transparent: true, opacity: 1 });
      const mesh = new THREE.Mesh(pGeo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.particles.push({
        mesh,
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.5,
        active: false,
        scaleStart: 1,
        scaleEnd: 0.1,
        gravity: 7.8,
      });
    }

    const rGeo = new THREE.RingGeometry(0.75, 1.0, 28);
    rGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 12; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#6de8ff',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
      });
      const mesh = new THREE.Mesh(rGeo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.rings.push({
        mesh,
        life: 0,
        maxLife: 0.55,
        maxScale: 4,
        active: false,
        blink: false,
      });
    }

    const projGeo = new THREE.ConeGeometry(0.16, 0.72, 6);
    projGeo.rotateX(Math.PI / 2);
    const glowGeo = new THREE.SphereGeometry(0.24, 8, 6);
    for (let i = 0; i < 32; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#8ff2d8',
        transparent: true,
        opacity: 0.95,
      });
      const mesh = new THREE.Mesh(projGeo, mat);
      mesh.visible = false;
      const glowMat = new THREE.MeshBasicMaterial({
        color: '#8ff2d8',
        transparent: true,
        opacity: 0.4,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const glow = new THREE.Mesh(glowGeo, glowMat);
      mesh.add(glow);
      this.group.add(mesh);
      this.projectiles.push({
        mesh,
        glow,
        pos: new THREE.Vector3(),
        dir: new THREE.Vector3(0, 0, 1),
        getTargetPos: null,
        targets: null,
        hitRefs: new Set<object>(),
        hitRadius: 1.0,
        pierceLeft: 0,
        turnRate: 7.0,
        arcHeight: 0,
        speed: 22,
        life: 0,
        maxLife: 1.0,
        active: false,
        trailTimer: 0,
        trailColor: '#8ff2d8',
        onHit: null,
        onHitTarget: null,
        onExpire: null,
      });
    }
  }

  public setBudget(maxParticles: number): void {
    this.maxBudget = maxParticles;
  }

  public setLowQuality(low: boolean): void {
    this.lowQuality = low;
  }

  public getActiveCount(): number {
    return this.activeParticles + this.activeRings + this.activeProjectiles;
  }

  public hasPendingEffects(): boolean {
    return this.delayed.length > 0;
  }

  /**
   * Schedules a visual/gameplay follow-up (multishot spacing, chain lightning hops).
   * Used sparsely on cast only, so the small closure allocation is acceptable.
   */
  public schedule(delay: number, run: () => void): void {
    this.delayed.push({ timer: Math.max(0, delay), run });
  }

  public spawnProjectile(
    fromX: number,
    fromY: number,
    fromZ: number,
    dirX: number,
    dirZ: number,
    color: string,
    speed = 22,
    scale = 1,
    maxLife = 0.75,
    getTargetPos: (() => { x: number; y: number; z: number } | null) | null = null,
    onHit: (() => void) | null = null
  ): void {
    this.spawnSkillProjectile({
      fromX,
      fromY,
      fromZ,
      dirX,
      dirZ,
      color,
      speed,
      scale,
      maxLife,
      turnRate: 9.0,
      getTargetPos,
      onHit: onHit ? () => onHit() : null,
    });
  }

  public spawnSkillProjectile<T extends ProjectileTarget>(opts: SkillProjectileOptions<T>): void {
    const angle = opts.spreadRad ?? 0;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const rx = opts.dirX * cos - opts.dirZ * sin;
    const rz = opts.dirX * sin + opts.dirZ * cos;

    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      if (p.active) continue;
      p.active = true;
      this.activeProjectiles++;
      p.life = 0;
      p.maxLife = opts.maxLife ?? 0.75;
      p.speed = opts.speed ?? 24;
      p.hitRadius = opts.hitRadius ?? 1.0;
      p.pierceLeft = Math.max(0, opts.pierceCount ?? 0);
      p.turnRate = opts.turnRate ?? 6.5;
      p.arcHeight = opts.arcHeight ?? 0;
      p.trailTimer = 0;
      p.trailColor = opts.color;
      p.getTargetPos = opts.getTargetPos ?? null;
      p.targets = opts.targets ?? null;
      p.hitRefs.clear();
      p.onHit = opts.onHit ?? null;
      p.onHitTarget = (opts.onHitTarget as ((t: ProjectileTarget, x: number, z: number) => void) | null) ?? null;
      p.onExpire = opts.onExpire ?? null;
      p.pos.set(opts.fromX, opts.fromY, opts.fromZ);
      p.dir.set(rx, 0, rz).normalize();
      p.mesh.visible = true;
      p.mesh.position.copy(p.pos);
      p.mesh.scale.setScalar(opts.scale ?? 1);
      p.mesh.lookAt(opts.fromX + p.dir.x, opts.fromY, opts.fromZ + p.dir.z);
      (p.mesh.material as THREE.MeshBasicMaterial).color.set(opts.color);
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = 0.95;
      (p.glow.material as THREE.MeshBasicMaterial).color.set(opts.color);
      p.glow.visible = !this.lowQuality;
      // Release flash at spawn point
      this.spawnFlash(opts.fromX, opts.fromY, opts.fromZ, opts.color, (opts.scale ?? 1) * 0.45);
      return;
    }

    // Pool exhausted: show a small warning flash, then resolve immediately so damage is never dropped
    this.spawnFlash(opts.fromX, opts.fromY, opts.fromZ, opts.color, 0.5);
    opts.onHit?.(opts.fromX, opts.fromZ);
    if (opts.targets && opts.onHitTarget) {
      for (let i = 0; i < opts.targets.length; i++) {
        const t = opts.targets[i];
        if (t.isAlive()) {
          opts.onHitTarget(t, t.x, t.z);
          break;
        }
      }
    }
    opts.onExpire?.(opts.fromX, opts.fromZ);
  }

  /**
   * Phase 0 wind-up: ground rune ring plus particles converging toward the caster's hand.
   */
  public spawnCastCharge(x: number, z: number, color: string): void {
    this.spawnRing(x, z, color, 1.7, 0.24);
    const count = this.lowQuality ? 5 : 9;
    let spawned = 0;
    for (let i = 0; i < this.particles.length && spawned < count && this.activeParticles < this.maxBudget; i++) {
      const p = this.particles[i];
      if (p.active) continue;
      const angle = (Math.PI * 2 * spawned) / count + Math.random() * 0.4;
      const radius = 0.85 + Math.random() * 0.35;
      const px = x + Math.cos(angle) * radius;
      const pz = z + Math.sin(angle) * radius;
      const py = 0.35 + Math.random() * 0.7;
      const targetX = x + Math.sin(angle) * 0.25;
      const targetZ = z + Math.cos(angle) * 0.25;
      const life = 0.16 + Math.random() * 0.05;
      p.active = true;
      this.activeParticles++;
      p.life = 0;
      p.maxLife = life;
      p.gravity = 0;
      p.scaleStart = 0.45;
      p.scaleEnd = 1.1;
      p.mesh.visible = true;
      p.mesh.position.set(px, py, pz);
      p.vel.set((targetX - px) / life, (1.15 - py) / life, (targetZ - pz) / life);
      (p.mesh.material as THREE.MeshBasicMaterial).color.set(color);
      spawned++;
    }
  }

  public spawnTelegraphRing(x: number, z: number, color: string, radius = 3.5, duration = 0.45): void {
    this.spawnRing(x, z, color, radius, duration, true);
  }

  /**
   * Phase 3 impact: layered flash + element-tuned burst + wave ring + fading ground decal.
   */
  public spawnImpact(
    x: number,
    z: number,
    color: string,
    element: ImpactElement | string = 'kim',
    radius = 1.4,
    strong = false
  ): void {
    const y = 1.15;
    this.spawnFlash(x, y, z, color, (strong ? 0.9 : 0.55) + radius * 0.12);

    let count = 10;
    let speed = 4.2;
    switch (element) {
      case 'kim':
        count = 12;
        speed = 4.8;
        break;
      case 'moc':
        count = 10;
        speed = 3.4;
        break;
      case 'thuy':
        count = 12;
        speed = 4.0;
        break;
      case 'hoa':
        count = 14;
        speed = 5.0;
        break;
      case 'tho':
        count = 12;
        speed = 3.8;
        break;
    }
    if (strong) count = Math.round(count * 1.3);
    if (this.lowQuality) {
      count = Math.ceil(count * 0.5);
      this.spawnRing(x, z, color, radius, strong ? 0.42 : 0.34);
      this.spawnBurst(x, y, z, color, count, speed);
      return;
    }

    this.spawnRing(x, z, color, radius, strong ? 0.5 : 0.38);
    this.spawnRing(x, z, color, radius * 0.72, 0.68);
    this.spawnBurst(x, y, z, color, count, speed);
  }

  /**
   * Phase 3 chain lightning: jagged particle arc from one target to the next.
   */
  public spawnArc(x1: number, z1: number, x2: number, z2: number, color: string): void {
    const steps = this.lowQuality ? 4 : 7;
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz) || 1;
    const perpX = -dz / len;
    const perpZ = dx / len;
    const y = 1.15;
    let spawned = 0;
    for (let i = 0; i < steps; i++) {
      const t = (i + 0.5) / steps;
      const jitter = (Math.random() - 0.5) * 0.9;
      const px = x1 + dx * t + perpX * jitter;
      const pz = z1 + dz * t + perpZ * jitter;
      for (let j = 0; j < this.particles.length && spawned < steps && this.activeParticles < this.maxBudget; j++) {
        const p = this.particles[j];
        if (p.active) continue;
        p.active = true;
        this.activeParticles++;
        p.life = 0;
        p.maxLife = 0.16 + Math.random() * 0.08;
        p.gravity = 0;
        p.scaleStart = 0.8;
        p.scaleEnd = 0.35;
        p.mesh.visible = true;
        p.mesh.position.set(px, y + (Math.random() - 0.5) * 0.35, pz);
        p.vel.set(0, 0, 0);
        (p.mesh.material as THREE.MeshBasicMaterial).color.set(color);
        spawned++;
        break;
      }
    }
    this.spawnFlash(x2, y, z2, color, 0.6);
  }

  public spawnBurst(x: number, y: number, z: number, color: string, count = 10, speed = 4.2): void {
    let spawned = 0;
    for (let i = 0; i < this.particles.length && spawned < count; i++) {
      if (this.activeParticles >= this.maxBudget) break;
      const p = this.particles[i];
      if (p.active) continue;
      p.active = true;
      this.activeParticles++;
      p.life = 0;
      p.maxLife = 0.28 + Math.random() * 0.26;
      p.gravity = 7.8;
      p.scaleStart = this.lowQuality ? 0.7 : 0.9 + Math.random() * 0.6;
      p.scaleEnd = 0.08;
      p.mesh.visible = true;
      p.mesh.position.set(x, y, z);
      const angle = Math.random() * Math.PI * 2;
      const hSpeed = speed * (0.35 + Math.random() * 0.75);
      p.vel.set(Math.cos(angle) * hSpeed, 1.4 + Math.random() * 3.4, Math.sin(angle) * hSpeed);
      (p.mesh.material as THREE.MeshBasicMaterial).color.set(color);
      spawned++;
    }
  }

  public spawnRing(x: number, z: number, color: string, maxScale = 4.5, duration = 0.48, blink = false): void {
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      if (r.active) continue;
      r.active = true;
      this.activeRings++;
      r.life = 0;
      r.maxLife = Math.max(0.05, duration);
      r.maxScale = maxScale;
      r.blink = blink;
      r.mesh.visible = true;
      r.mesh.position.set(x, 0.12, z);
      r.mesh.scale.setScalar(0.3);
      (r.mesh.material as THREE.MeshBasicMaterial).color.set(color);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = 0.9;
      return;
    }
  }

  public spawnLightningBeam(x: number, z: number, color = '#f7d45c'): void {
    this.spawnRing(x, z, color, 3.6, 0.42);
    this.spawnFlash(x, 1.3, z, color, 1.1);
    const step = this.lowQuality ? 1.4 : 0.85;
    for (let h = 0.5; h <= 6.5; h += step) {
      this.spawnBurst(x, h, z, color, this.lowQuality ? 2 : 3, 2.2);
    }
  }

  private spawnFlash(x: number, y: number, z: number, color: string, size: number): void {
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (p.active) continue;
      p.active = true;
      this.activeParticles++;
      p.life = 0;
      p.maxLife = 0.09;
      p.gravity = 0;
      p.scaleStart = size;
      p.scaleEnd = size * 1.9;
      p.mesh.visible = true;
      p.mesh.position.set(x, y, z);
      p.vel.set(0, 0, 0);
      (p.mesh.material as THREE.MeshBasicMaterial).color.set(color);
      return;
    }
  }

  private spawnTrailDot(x: number, y: number, z: number, color: string, size: number, life: number): void {
    for (let i = 0; i < this.particles.length; i++) {
      if (this.activeParticles >= this.maxBudget) return;
      const p = this.particles[i];
      if (p.active) continue;
      p.active = true;
      this.activeParticles++;
      p.life = 0;
      p.maxLife = life;
      p.gravity = 0.8;
      p.scaleStart = size;
      p.scaleEnd = 0.05;
      p.mesh.visible = true;
      p.mesh.position.set(x, y, z);
      p.vel.set(0, 0.25, 0);
      (p.mesh.material as THREE.MeshBasicMaterial).color.set(color);
      return;
    }
  }

  public update(dt: number): void {
    // Delayed follow-ups (multishot spacing, chain hops) run before simulation
    for (let i = this.delayed.length - 1; i >= 0; i--) {
      const d = this.delayed[i];
      d.timer -= dt;
      if (d.timer <= 0) {
        this.delayed.splice(i, 1);
        d.run();
      }
    }

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life += dt;
      const t = p.life / p.maxLife;
      if (t >= 1) {
        p.active = false;
        this.activeParticles--;
        p.mesh.visible = false;
        continue;
      }
      p.mesh.position.x += p.vel.x * dt;
      p.mesh.position.y += p.vel.y * dt;
      p.mesh.position.z += p.vel.z * dt;
      p.vel.y -= p.gravity * dt;
      const s = p.scaleStart + (p.scaleEnd - p.scaleStart) * t;
      p.mesh.scale.setScalar(s);
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - t;
    }

    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      if (!r.active) continue;
      r.life += dt;
      const t = r.life / r.maxLife;
      if (t >= 1) {
        r.active = false;
        this.activeRings--;
        r.mesh.visible = false;
        continue;
      }
      const easeOut = 1 - (1 - t) * (1 - t);
      r.mesh.scale.setScalar(0.35 + r.maxScale * easeOut);
      const mat = r.mesh.material as THREE.MeshBasicMaterial;
      if (r.blink) {
        mat.opacity = 0.4 + 0.5 * Math.abs(Math.sin(r.life * 24));
      } else {
        mat.opacity = 0.88 * (1 - t);
      }
    }

    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        const expX = p.pos.x;
        const expZ = p.pos.z;
        const expireCb = p.onExpire;
        this.releaseProjectile(p);
        expireCb?.(expX, expZ);
        continue;
      }

      const targetPos = p.getTargetPos?.();
      if (targetPos) {
        const dx = targetPos.x - p.pos.x;
        const dy = targetPos.y - p.pos.y;
        const dz = targetPos.z - p.pos.z;
        const dist = Math.hypot(dx, dy, dz);
        const step = p.speed * dt;
        if (dist <= Math.max(0.55, step)) {
          p.pos.set(targetPos.x, targetPos.y, targetPos.z);
          p.mesh.position.copy(p.pos);
          const hitCb = p.onHit;
          this.releaseProjectile(p);
          hitCb?.(p.pos.x, p.pos.z);
          continue;
        }
        // Limited turn rate for smooth homing curves instead of instant snapping
        const desiredX = dx / dist;
        const desiredY = dy / dist;
        const desiredZ = dz / dist;
        const dot = Math.max(-1, Math.min(1, p.dir.x * desiredX + p.dir.y * desiredY + p.dir.z * desiredZ));
        const angle = Math.acos(dot);
        const maxTurn = p.turnRate * dt;
        if (angle > 1e-4) {
          const k = Math.min(1, maxTurn / angle);
          p.dir.x += (desiredX - p.dir.x) * k;
          p.dir.y += (desiredY - p.dir.y) * k;
          p.dir.z += (desiredZ - p.dir.z) * k;
          p.dir.normalize();
        }
      }

      p.pos.addScaledVector(p.dir, p.speed * dt);
      p.mesh.position.copy(p.pos);
      if (p.arcHeight > 0) {
        const progress = Math.min(1, p.life / p.maxLife);
        p.mesh.position.y += Math.sin(progress * Math.PI) * p.arcHeight;
      }
      p.mesh.lookAt(p.mesh.position.x + p.dir.x, p.mesh.position.y + p.dir.y, p.mesh.position.z + p.dir.z);
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = Math.min(0.95, 1.15 - p.life / p.maxLife);

      // Glow halo pulse (disabled on LOW quality)
      if (!this.lowQuality) {
        const pulse = 1 + Math.sin(p.life * 26) * 0.14;
        p.glow.scale.setScalar(pulse);
        (p.glow.material as THREE.MeshBasicMaterial).opacity = 0.35 * Math.max(0, 1 - p.life / p.maxLife);
      }

      // Trail dots behind the projectile
      p.trailTimer -= dt;
      if (p.trailTimer <= 0 && this.activeParticles < this.maxBudget) {
        p.trailTimer = this.lowQuality ? 0.06 : 0.03;
        const back = 0.28;
        const baseScale = p.mesh.scale.x;
        this.spawnTrailDot(
          p.pos.x - p.dir.x * back,
          p.pos.y - p.dir.y * back,
          p.pos.z - p.dir.z * back,
          p.trailColor,
          Math.max(0.25, baseScale * 0.5),
          this.lowQuality ? 0.16 : 0.24
        );
      }

      // Straight-line / piercing collision check against target list (zero allocations)
      if (p.targets && p.onHitTarget) {
        const rSq = p.hitRadius * p.hitRadius;
        for (let j = 0; j < p.targets.length; j++) {
          const t = p.targets[j];
          if (!t.isAlive() || p.hitRefs.has(t)) continue;
          const dx = t.x - p.pos.x;
          const dz = t.z - p.pos.z;
          if (dx * dx + dz * dz <= rSq) {
            p.hitRefs.add(t);
            p.onHitTarget(t, p.pos.x, p.pos.z);
            if (p.pierceLeft > 0) {
              p.pierceLeft--;
              p.mesh.scale.multiplyScalar(0.85);
              this.spawnFlash(p.pos.x, p.pos.y, p.pos.z, p.trailColor, 0.45);
            } else {
              const hitCb = p.onHit;
              this.releaseProjectile(p);
              hitCb?.(p.pos.x, p.pos.z);
              break;
            }
          }
        }
      }
    }
  }

  private releaseProjectile(p: ProjectileItem): void {
    p.active = false;
    this.activeProjectiles--;
    p.mesh.visible = false;
    p.onHit = null;
    p.onHitTarget = null;
    p.onExpire = null;
    p.getTargetPos = null;
    p.targets = null;
    p.hitRefs.clear();
  }
}
