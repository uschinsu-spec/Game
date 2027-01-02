import * as THREE from 'three';

interface ParticleItem {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  active: boolean;
  scaleStart: number;
  scaleEnd: number;
}

interface RingEffect {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  maxScale: number;
  active: boolean;
}

/**
 * Pooled particle and skill ring VFX system designed to eliminate per-frame allocations
 * and respect mobile quality budgets.
 */
export class SkillVFXPool {
  public readonly group = new THREE.Group();
  private readonly particles: ParticleItem[] = [];
  private readonly rings: RingEffect[] = [];
  private maxBudget = 120;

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
      });
    }
  }

  public setBudget(maxParticles: number): void {
    this.maxBudget = maxParticles;
  }

  public getActiveCount(): number {
    let count = 0;
    for (let i = 0; i < this.particles.length; i++) {
      if (this.particles[i].active) count++;
    }
    for (let i = 0; i < this.rings.length; i++) {
      if (this.rings[i].active) count++;
    }
    return count;
  }

  public spawnBurst(x: number, y: number, z: number, color: string, count = 10, speed = 4.2): void {
    let spawned = 0;
    let activeNow = this.getActiveCount();
    for (let i = 0; i < this.particles.length && spawned < count; i++) {
      if (activeNow >= this.maxBudget) break;
      const p = this.particles[i];
      if (p.active) continue;
      p.active = true;
      p.life = 0;
      p.maxLife = 0.28 + Math.random() * 0.26;
      p.scaleStart = 0.9 + Math.random() * 0.6;
      p.scaleEnd = 0.08;
      p.mesh.visible = true;
      p.mesh.position.set(x, y, z);
      const angle = Math.random() * Math.PI * 2;
      const hSpeed = speed * (0.35 + Math.random() * 0.75);
      p.vel.set(Math.cos(angle) * hSpeed, 1.4 + Math.random() * 3.4, Math.sin(angle) * hSpeed);
      (p.mesh.material as THREE.MeshBasicMaterial).color.set(color);
      spawned++;
      activeNow++;
    }
  }

  public spawnRing(x: number, z: number, color: string, maxScale = 4.5, duration = 0.48): void {
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      if (r.active) continue;
      r.active = true;
      r.life = 0;
      r.maxLife = duration;
      r.maxScale = maxScale;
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
    for (let h = 0.5; h <= 6.5; h += 0.85) {
      this.spawnBurst(x, h, z, color, 3, 2.2);
    }
  }

  public update(dt: number): void {
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life += dt;
      const t = p.life / p.maxLife;
      if (t >= 1) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      p.mesh.position.x += p.vel.x * dt;
      p.mesh.position.y += p.vel.y * dt;
      p.mesh.position.z += p.vel.z * dt;
      p.vel.y -= 7.8 * dt;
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
        r.mesh.visible = false;
        continue;
      }
      const easeOut = 1 - (1 - t) * (1 - t);
      r.mesh.scale.setScalar(0.35 + r.maxScale * easeOut);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = 0.88 * (1 - t);
    }
  }
}
