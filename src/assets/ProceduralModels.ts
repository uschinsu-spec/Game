import * as THREE from 'three';
import { MaterialManager } from '../engine/MaterialManager';
import { ResourceManager } from '../core/ResourceManager';
import type { MonsterDef } from '../core/types';
import { ModelRegistry } from './ModelRegistry';

export interface PlayerRig {
  root: THREE.Group;
  body: THREE.Group;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  sword: THREE.Group;
  ribbon: THREE.Mesh;
  halo: THREE.Mesh;
}

export interface MonsterAnimParts {
  head?: THREE.Object3D;
  torso?: THREE.Object3D;
  leftArm?: THREE.Object3D;
  rightArm?: THREE.Object3D;
  legs: THREE.Object3D[];
  tails: THREE.Object3D[];
  wings?: THREE.Object3D[];
  segments?: THREE.Object3D[];
  core?: THREE.Object3D;
  isFloating?: boolean;
}

export type MonsterAnimState = 'idle' | 'walk' | 'attack' | 'spell';

export interface MonsterRig {
  root: THREE.Group;
  body: THREE.Group;
  hpBarBg: THREE.Mesh;
  hpBarFill: THREE.Mesh;
  hitFlashMaterials: THREE.MeshStandardMaterial[];
  baseY: number;
  parts?: MonsterAnimParts;
  mixer?: THREE.AnimationMixer;
  actions?: Partial<Record<MonsterAnimState, THREE.AnimationAction>>;
}

/**
 * Temporary stylized low-poly procedural 3D model builders.
 * Clearly isolated here so real GLB models can be swapped in via AssetManager.
 */
export class ProceduralModels {
  constructor(
    private readonly mats: MaterialManager,
    private readonly resources: ResourceManager,
    private readonly registry?: ModelRegistry
  ) {}

  private buildMonsterRigFromGlb(glb: THREE.Group, def: MonsterDef): MonsterRig {
    const root = new THREE.Group();
    const body = new THREE.Group();
    body.add(glb);
    body.scale.setScalar(def.scale);
    root.add(body);

    // Collect unique MeshStandardMaterials, clone per-instance for independent hit-flash.
    const uniqueMats: THREE.MeshStandardMaterial[] = [];
    const matMap = new Map<string, THREE.MeshStandardMaterial>();
    glb.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!(mesh as unknown as { isMesh?: boolean }).isMesh) return;
      const remap = (m: THREE.Material): THREE.Material => {
        if (!(m as unknown as { isMeshStandardMaterial?: boolean }).isMeshStandardMaterial) return m;
        const key = m.uuid;
        let cloned = matMap.get(key);
        if (!cloned) {
          cloned = (m as THREE.MeshStandardMaterial).clone();
          matMap.set(key, cloned);
          if (uniqueMats.length < 2) uniqueMats.push(cloned);
        }
        return cloned;
      };
      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map(remap);
      } else if (mesh.material) {
        mesh.material = remap(mesh.material);
      }
    });

    // Fallback materials if GLB has no MeshStandardMaterial (e.g. unlit material).
    if (uniqueMats.length === 0) {
      uniqueMats.push(
        new THREE.MeshStandardMaterial({ color: def.bodyColor, roughness: 0.8 }),
        new THREE.MeshStandardMaterial({ color: def.accentColor, emissive: def.accentColor, emissiveIntensity: 0.45 })
      );
    }

    // Floating HP bar identical to procedural monsters
    const barY = def.id === 'thiet_giap_yeu' || def.tier === 'boss' ? 3.55 : 1.75;
    const hpBarBg = new THREE.Mesh(
      this.resources.getOrCreateGeometry('hp_bg', () => new THREE.PlaneGeometry(1.15, 0.15)),
      this.resources.getOrCreateMaterial(
        'mat_hp_bg',
        () => new THREE.MeshBasicMaterial({ color: '#141918', side: THREE.DoubleSide })
      )
    );
    hpBarBg.position.y = barY;
    const hpBarFill = new THREE.Mesh(
      this.resources.getOrCreateGeometry('hp_fill', () => new THREE.PlaneGeometry(1.05, 0.09)),
      new THREE.MeshBasicMaterial({
        color: def.tier === 'elite' ? '#f5b841' : '#e04f4f',
        side: THREE.DoubleSide,
      })
    );
    hpBarFill.position.z = 0.01;
    hpBarBg.add(hpBarFill);
    hpBarBg.add(this.createMonsterNameLabel(def));
    root.add(hpBarBg);

    let mixer: THREE.AnimationMixer | undefined;
    let actions: Partial<Record<MonsterAnimState, THREE.AnimationAction>> | undefined;
    if (this.registry) {
      const m = this.registry.createMixerForInstance(glb);
      if (m.clipsByName.size > 0) {
        mixer = m.mixer;
        const pick = (...names: string[]) => {
          for (const n of names) {
            const clip = m.clipsByName.get(n);
            if (clip) return mixer!.clipAction(clip);
          }
          return undefined;
        };
        actions = {
          idle: pick('idle', 'stand'),
          walk: pick('walk', 'run', 'move'),
          attack: pick('attack', 'slash', 'hit', 'bite'),
          spell: pick('spell', 'cast', 'skill', 'magic'),
        };
        actions.idle?.play();
      }
    }

    return {
      root,
      body,
      hpBarBg,
      hpBarFill,
      hitFlashMaterials: uniqueMats.slice(0, 2),
      baseY: 0,
      mixer,
      actions,
    };
  }

  private createMonsterNameLabel(def: MonsterDef): THREE.Mesh {
    const matKey = `monster_lbl_${def.id}_${def.level}_${def.tier}`;
    const mat = this.resources.getOrCreateMaterial(matKey, () => {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 48;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const prefix = def.tier === 'boss' ? '[Boss] ' : def.tier === 'elite' ? '★ ' : '';
        const text = `${prefix}Lv.${def.level} ${def.name}`;
        ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(8, 12, 11, 0.92)';
        ctx.strokeText(text, canvas.width / 2, canvas.height / 2);
        ctx.fillStyle =
          def.tier === 'boss' ? '#ff9be8' : def.tier === 'elite' ? '#ffd86b' : '#f2f7f4';
        ctx.fillText(text, canvas.width / 2, canvas.height / 2);
      }
      const tex = new THREE.CanvasTexture(canvas);
      tex.needsUpdate = true;
      return new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
    });

    const labelMesh = new THREE.Mesh(
      this.resources.getOrCreateGeometry('monster_name_plane', () => new THREE.PlaneGeometry(1.9, 0.36)),
      mat
    );
    labelMesh.position.set(0, 0.25, 0);
    return labelMesh;
  }

  public createPlayerRig(): PlayerRig {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const robeMain = this.mats.flatStandard('#2c6b6d', 0.78);
    const robeTrim = this.mats.flatStandard('#d7c28d', 0.65, 0.15);
    const innerWhite = this.mats.flatStandard('#e8efe9', 0.8);
    const skin = this.mats.flatStandard('#f0c9a8', 0.72);
    const hair = this.mats.flatStandard('#1d2026', 0.65);
    const boot = this.mats.flatStandard('#24272b', 0.85);
    const jadeBlade = this.mats.flatEmissive('#8ff2d8', '#33d4a9', 0.55);
    const gold = this.mats.flatStandard('#cfa243', 0.35, 0.65);

    // Legs
    const legGeo = this.resources.getOrCreateGeometry('p_leg', () => new THREE.CylinderGeometry(0.11, 0.09, 0.62, 6));
    const leftLeg = new THREE.Mesh(legGeo, boot);
    leftLeg.position.set(-0.14, 0.31, 0);
    leftLeg.castShadow = true;
    const rightLeg = new THREE.Mesh(legGeo, boot);
    rightLeg.position.set(0.14, 0.31, 0);
    rightLeg.castShadow = true;
    body.add(leftLeg, rightLeg);

    // Flowing robe skirt
    const skirt = new THREE.Mesh(
      this.resources.getOrCreateGeometry('p_skirt', () => new THREE.ConeGeometry(0.46, 0.82, 8, 1, true)),
      robeMain
    );
    skirt.position.y = 0.72;
    skirt.castShadow = true;
    skirt.material = robeMain.clone();
    (skirt.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
    body.add(skirt);

    // Torso
    const torso = new THREE.Mesh(
      this.resources.getOrCreateGeometry('p_torso', () => new THREE.CylinderGeometry(0.29, 0.24, 0.72, 7)),
      innerWhite
    );
    torso.position.y = 1.18;
    torso.castShadow = true;
    body.add(torso);

    // Outer vest & waist sash
    const vest = new THREE.Mesh(
      this.resources.getOrCreateGeometry('p_vest', () => new THREE.CylinderGeometry(0.32, 0.26, 0.52, 7)),
      robeMain
    );
    vest.position.y = 1.24;
    vest.castShadow = true;
    body.add(vest);

    const sash = new THREE.Mesh(
      this.resources.getOrCreateGeometry('p_sash', () => new THREE.TorusGeometry(0.26, 0.055, 5, 10)),
      robeTrim
    );
    sash.rotation.x = Math.PI / 2;
    sash.position.y = 0.94;
    body.add(sash);

    // Shoulder pauldrons
    const pauldronGeo = this.resources.getOrCreateGeometry('p_pauldron', () => new THREE.BoxGeometry(0.24, 0.14, 0.26));
    const pL = new THREE.Mesh(pauldronGeo, robeTrim);
    pL.position.set(-0.34, 1.44, 0);
    pL.rotation.z = 0.28;
    const pR = new THREE.Mesh(pauldronGeo, robeTrim);
    pR.position.set(0.34, 1.44, 0);
    pR.rotation.z = -0.28;
    body.add(pL, pR);

    // Head & Hair topknot
    const head = new THREE.Mesh(
      this.resources.getOrCreateGeometry('p_head', () => new THREE.DodecahedronGeometry(0.22, 0)),
      skin
    );
    head.position.y = 1.72;
    head.castShadow = true;
    body.add(head);

    const hairCap = new THREE.Mesh(
      this.resources.getOrCreateGeometry('p_hair', () => new THREE.SphereGeometry(0.235, 7, 6, 0, Math.PI * 2, 0, Math.PI * 0.62)),
      hair
    );
    hairCap.position.set(0, 1.75, -0.02);
    body.add(hairCap);

    const topknot = new THREE.Mesh(
      this.resources.getOrCreateGeometry('p_knot', () => new THREE.CylinderGeometry(0.06, 0.09, 0.18, 6)),
      hair
    );
    topknot.position.set(0, 1.98, -0.04);
    body.add(topknot);

    const hairpin = new THREE.Mesh(
      this.resources.getOrCreateGeometry('p_pin', () => new THREE.CylinderGeometry(0.015, 0.015, 0.34, 5)),
      gold
    );
    hairpin.rotation.z = Math.PI / 2;
    hairpin.position.set(0, 1.97, -0.04);
    body.add(hairpin);

    // Fluttering back ribbon
    const ribbon = new THREE.Mesh(
      this.resources.getOrCreateGeometry('p_ribbon', () => new THREE.BoxGeometry(0.11, 0.68, 0.03)),
      robeTrim
    );
    ribbon.position.set(0, 1.38, -0.28);
    ribbon.rotation.x = 0.25;
    body.add(ribbon);

    // Arms
    const armGeo = this.resources.getOrCreateGeometry('p_arm', () => new THREE.CylinderGeometry(0.085, 0.075, 0.56, 6));
    const leftArm = new THREE.Group();
    leftArm.position.set(-0.36, 1.42, 0);
    const lArmMesh = new THREE.Mesh(armGeo, robeMain);
    lArmMesh.position.y = -0.24;
    lArmMesh.castShadow = true;
    leftArm.add(lArmMesh);
    body.add(leftArm);

    const rightArm = new THREE.Group();
    rightArm.position.set(0.36, 1.42, 0);
    const rArmMesh = new THREE.Mesh(armGeo, robeMain);
    rArmMesh.position.y = -0.24;
    rArmMesh.castShadow = true;
    rightArm.add(rArmMesh);

    // Stylized jade sword
    const sword = new THREE.Group();
    sword.position.set(0, -0.48, 0.14);
    sword.rotation.x = Math.PI / 2.3;

    const hilt = new THREE.Mesh(
      this.resources.getOrCreateGeometry('sw_hilt', () => new THREE.CylinderGeometry(0.035, 0.035, 0.26, 6)),
      hair
    );
    const guard = new THREE.Mesh(
      this.resources.getOrCreateGeometry('sw_guard', () => new THREE.BoxGeometry(0.26, 0.05, 0.08)),
      gold
    );
    guard.position.y = 0.14;
    const blade = new THREE.Mesh(
      this.resources.getOrCreateGeometry('sw_blade', () => new THREE.BoxGeometry(0.085, 1.15, 0.025)),
      jadeBlade
    );
    blade.position.y = 0.72;
    blade.castShadow = true;
    const tip = new THREE.Mesh(
      this.resources.getOrCreateGeometry('sw_tip', () => new THREE.ConeGeometry(0.052, 0.22, 4)),
      jadeBlade
    );
    tip.position.y = 1.4;
    tip.rotation.y = Math.PI / 4;
    sword.add(hilt, guard, blade, tip);
    rightArm.add(sword);
    body.add(rightArm);

    // Subtle ground aura ring under player
    const halo = new THREE.Mesh(
      this.resources.getOrCreateGeometry('p_halo', () => new THREE.RingGeometry(0.58, 0.72, 24)),
      this.resources.getOrCreateMaterial(
        'mat_p_halo',
        () =>
          new THREE.MeshBasicMaterial({
            color: '#5cf2cb',
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.55,
          })
      )
    );
    halo.rotation.x = -Math.PI / 2;
    halo.position.y = 0.04;
    root.add(halo);

    return { root, body, leftLeg, rightLeg, leftArm, rightArm, sword, ribbon, halo };
  }

  public createMonsterRig(def: MonsterDef): MonsterRig {
    const glb = this.registry?.clone('monsters', def.id);
    if (glb) return this.buildMonsterRigFromGlb(glb, def);
    return this.createMonsterRigProcedural(def);
  }

  public createSpiritBeastRig(tier: number): THREE.Group {
    const safeTier = Math.max(1, Math.min(7, tier));
    const glb = this.registry?.clone('spiritBeasts', `beast_t${safeTier}`);
    if (glb) return glb;

    const root = new THREE.Group();
    const palette = ['#a8e6cf', '#5ce1e6', '#ffd166', '#ff9f43', '#ee5253', '#a55eea', '#ffeaa7'];
    const accentColor = palette[safeTier - 1];
    const glow = this.mats.flatEmissive(accentColor, accentColor, 0.7);
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), glow);
    core.name = 'sb_core';

    if (safeTier === 1) {
      // Tier 1: Thanh Mao Hồ (Spirit Fox)
      const fur = this.mats.flatStandard('#e8dfd1', 0.78);
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.32, 0.66), fur);
      body.position.y = 0.28;
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.28, 0.32), fur);
      head.position.set(0, 0.46, 0.38);
      head.name = 'sb_head';
      const earL = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.22, 4), glow);
      earL.position.set(-0.1, 0.2, -0.02);
      const earR = earL.clone();
      earR.position.x = 0.1;
      head.add(earL, earR);
      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.54, 6), glow);
      tail.rotation.x = -Math.PI / 2.6;
      tail.position.set(0, 0.34, -0.46);
      tail.name = 'sb_tail';
      core.position.set(0, 0.56, 0);
      const legGeo = new THREE.CylinderGeometry(0.045, 0.035, 0.24, 5);
      [
        [-0.14, 0.12, 0.22],
        [0.14, 0.12, 0.22],
        [-0.14, 0.12, -0.22],
        [0.14, 0.12, -0.22],
      ].forEach(([lx, ly, lz], i) => {
        const leg = new THREE.Mesh(legGeo, fur);
        leg.position.set(lx, ly, lz);
        leg.name = `sb_leg_${i}`;
        root.add(leg);
      });
      root.add(body, head, tail, core);
      return root;
    }

    if (safeTier === 2) {
      // Tier 2: Bích Ngọc Xà (Jade Serpent)
      const scale = this.mats.flatStandard('#2f9e7e', 0.58);
      const head = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.42, 6), scale);
      head.rotation.x = Math.PI / 2;
      head.position.set(0, 0.42, 0.42);
      head.name = 'sb_head';
      const seg1 = new THREE.Mesh(new THREE.SphereGeometry(0.18, 7, 6), scale);
      seg1.position.set(0, 0.35, 0.1);
      seg1.name = 'sb_seg_1';
      const seg2 = new THREE.Mesh(new THREE.SphereGeometry(0.15, 7, 6), glow);
      seg2.position.set(0, 0.32, -0.18);
      seg2.name = 'sb_seg_2';
      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.48, 5), glow);
      tail.rotation.x = -Math.PI / 2;
      tail.position.set(0, 0.3, -0.46);
      tail.name = 'sb_tail';
      core.position.set(0, 0.68, 0.1);
      root.add(head, seg1, seg2, tail, core);
      return root;
    }

    if (safeTier === 3) {
      // Tier 3: Kim Sí Điểu (Golden Winged Bird)
      const gold = this.mats.flatStandard('#f0d068', 0.45, 0.35);
      const body = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.68, 6), gold);
      body.rotation.x = Math.PI / 2;
      body.position.y = 0.55;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 7, 6), gold);
      head.position.set(0, 0.72, 0.38);
      head.name = 'sb_head';
      const crest = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.22, 4), glow);
      crest.position.set(0, 0.2, -0.04);
      head.add(crest);
      const wingGeo = new THREE.BoxGeometry(0.62, 0.04, 0.32);
      const wingL = new THREE.Mesh(wingGeo, glow);
      wingL.position.set(-0.42, 0.62, 0);
      wingL.name = 'sb_wing_l';
      const wingR = new THREE.Mesh(wingGeo, glow);
      wingR.position.set(0.42, 0.62, 0);
      wingR.name = 'sb_wing_r';
      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.58, 5), glow);
      tail.rotation.x = -Math.PI / 2.2;
      tail.position.set(0, 0.52, -0.5);
      tail.name = 'sb_tail';
      core.position.set(0, 0.88, 0);
      root.add(body, head, wingL, wingR, tail, core);
      return root;
    }

    if (safeTier === 4) {
      // Tier 4: Huyền Băng Bạch Hổ (Frost White Tiger)
      const fur = this.mats.flatStandard('#e6f2f8', 0.72);
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.42, 0.86), fur);
      body.position.y = 0.36;
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.34, 0.38), fur);
      head.position.set(0, 0.56, 0.46);
      head.name = 'sb_head';
      const hornL = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.24, 5), glow);
      hornL.position.set(-0.12, 0.24, 0);
      const hornR = hornL.clone();
      hornR.position.x = 0.12;
      head.add(hornL, hornR);
      const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.62, 6), glow);
      tail.rotation.x = -Math.PI / 3;
      tail.position.set(0, 0.4, -0.54);
      tail.name = 'sb_tail';
      core.position.set(0, 0.72, 0);
      const legGeo = new THREE.CylinderGeometry(0.06, 0.045, 0.32, 5);
      [
        [-0.18, 0.16, 0.28],
        [0.18, 0.16, 0.28],
        [-0.18, 0.16, -0.28],
        [0.18, 0.16, -0.28],
      ].forEach(([lx, ly, lz], i) => {
        const leg = new THREE.Mesh(legGeo, fur);
        leg.position.set(lx, ly, lz);
        leg.name = `sb_leg_${i}`;
        root.add(leg);
      });
      root.add(body, head, tail, core);
      return root;
    }

    if (safeTier <= 6) {
      // Tier 5: Xích Diễm Hỏa Lân / Tier 6: Cửu Vĩ Thiên Hồ
      const scaleMat = this.mats.flatStandard(safeTier === 5 ? '#d94848' : '#7b4cdb', 0.62);
      const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.14, 0.95, 7), scaleMat);
      torso.rotation.x = Math.PI / 2;
      torso.position.y = 0.55;
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.28, 0.42), scaleMat);
      head.position.set(0, 0.68, 0.55);
      head.name = 'sb_head';
      const hornL = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.3, 5), glow);
      hornL.position.set(-0.1, 0.22, -0.06);
      const hornR = hornL.clone();
      hornR.position.x = 0.1;
      head.add(hornL, hornR);
      const wingGeo = new THREE.BoxGeometry(0.58, 0.04, 0.32);
      const wingL = new THREE.Mesh(wingGeo, glow);
      wingL.position.set(-0.42, 0.64, 0.06);
      wingL.name = 'sb_wing_l';
      const wingR = new THREE.Mesh(wingGeo, glow);
      wingR.position.set(0.42, 0.64, 0.06);
      wingR.name = 'sb_wing_r';
      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.68, 6), glow);
      tail.rotation.x = -Math.PI / 2.4;
      tail.position.set(0, 0.58, -0.56);
      tail.name = 'sb_tail';
      core.position.set(0, 0.92, 0.05);
      root.add(torso, head, wingL, wingR, tail, core);
      return root;
    }

    // Tier 7: Thái Cổ Chân Long (Primordial Dragon)
    const crimson = this.mats.flatStandard('#d63838', 0.52, 0.25);
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.78, 6), crimson);
    body.rotation.x = Math.PI / 2;
    body.position.y = 0.65;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 7, 6), glow);
    head.position.set(0, 0.82, 0.44);
    head.name = 'sb_head';
    const seg1 = new THREE.Mesh(new THREE.SphereGeometry(0.16, 6, 5), crimson);
    seg1.position.set(0, 0.64, -0.25);
    seg1.name = 'sb_seg_1';
    const wingGeo = new THREE.BoxGeometry(0.75, 0.04, 0.38);
    const wingL = new THREE.Mesh(wingGeo, glow);
    wingL.position.set(-0.52, 0.72, 0.02);
    wingL.name = 'sb_wing_l';
    const wingR = new THREE.Mesh(wingGeo, glow);
    wingR.position.set(0.52, 0.72, 0.02);
    wingR.name = 'sb_wing_r';
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.72, 5), glow);
    tail.rotation.x = -Math.PI / 2.2;
    tail.position.set(0, 0.62, -0.62);
    tail.name = 'sb_tail';
    core.position.set(0, 1.05, 0.1);
    root.add(body, head, seg1, wingL, wingR, tail, core);
    return root;
  }

  public createNpcMesh(): THREE.Group {
    const glb = this.registry?.clone('props', 'npc');
    if (glb) return glb;
    return this.createNpcMeshProcedural();
  }

  public createTree(isPeach = false): THREE.Group {
    const glb = this.registry?.clone('props', isPeach ? 'tree_peach' : 'tree_pine');
    if (glb) return glb;
    return this.createTreeProcedural(isPeach);
  }

  public createRock(scale = 1): THREE.Group {
    const glb = this.registry?.clone('props', 'rock');
    if (glb) {
      glb.scale.setScalar(scale);
      return glb;
    }
    return this.createRockProcedural(scale);
  }

  public createPavilion(): THREE.Group {
    const glb = this.registry?.clone('props', 'pavilion');
    if (glb) return glb;
    return this.createPavilionProcedural();
  }

  public createPortalGate(): THREE.Group {
    const glb = this.registry?.clone('props', 'portal_gate');
    if (glb) return glb;
    return this.createPortalGateProcedural();
  }

  public createLantern(): THREE.Group {
    const glb = this.registry?.clone('props', 'lantern');
    if (glb) return glb;
    return this.createLanternProcedural();
  }

  private getMonsterArchetype(
    id: string
  ): 'wolf' | 'fox' | 'serpent' | 'turtle' | 'winged' | 'spirit' | 'ape' | 'golem' {
    if (id === 'linh_ho') return 'fox';
    if (
      id === 'hac_lang' ||
      id === 'bang_lang' ||
      id === 'truc_anh_mieu' ||
      id === 'co_bang_bao' ||
      id === 'kim_quang_bao' ||
      id === 'huyet_nhai_khuyen' ||
      id === 'suong_giap_tho' ||
      id === 'ngoc_giap_hung' ||
      id === 'han_thiet_nguu'
    ) {
      return 'wolf';
    }
    if (id === 'son_xa' || id === 'bang_nguc_xa') return 'serpent';
    if (id === 'thach_quy' || id === 'huyen_suong_quy' || id === 'tham_vuc_quy') return 'turtle';
    if (
      id === 'huyet_bat' ||
      id === 'hoa_diem_thu' ||
      id === 'thuy_linh_diep' ||
      id === 'tuyet_dieu' ||
      id === 'thai_hu_dieu' ||
      id === 'thai_co_phuong_linh'
    ) {
      return 'winged';
    }
    if (
      id === 'hu_khong_linh' ||
      id === 'moc_tinh_linh' ||
      id === 'thanh_son_vu' ||
      id === 'thanh_truc_tien' ||
      id === 'bang_tinh_linh' ||
      id === 'tuyet_vu_phap_su' ||
      id === 'han_uy_su' ||
      id === 'xich_luyen_linh' ||
      id === 'huyet_hai_vu_su' ||
      id === 'u_minh_anh' ||
      id === 'tinh_van_nhan' ||
      id === 'u_linh_thanh_su' ||
      id === 'tinh_hai_tien_linh' ||
      id === 'cuu_thien_u_linh'
    ) {
      return 'spirit';
    }
    if (
      id === 'kim_truc_hau' ||
      id === 'bich_ngoc_vien' ||
      id === 'lam_nguyet_hau' ||
      id === 'co_tuyet_ma_vien'
    ) {
      return 'ape';
    }
    return 'golem';
  }

  private createMonsterRigProcedural(def: MonsterDef): MonsterRig {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: def.bodyColor,
      roughness: 0.82,
      metalness: def.id === 'thiet_giap_yeu' ? 0.55 : 0.08,
      flatShading: true,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: def.accentColor,
      emissive: def.accentColor,
      emissiveIntensity: 0.45,
      roughness: 0.45,
      flatShading: true,
    });
    const hitFlashMaterials = [bodyMat, accentMat];
    const parts: MonsterAnimParts = { legs: [], tails: [] };
    const archetype = this.getMonsterArchetype(def.id);

    if (archetype === 'wolf') {
      // Stylized low-poly wolf
      const torso = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_wolf_torso', () => new THREE.BoxGeometry(0.62, 0.5, 1.15)),
        bodyMat
      );
      torso.position.y = 0.62;
      torso.castShadow = true;
      const head = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_wolf_head', () => new THREE.DodecahedronGeometry(0.32, 0)),
        bodyMat
      );
      head.position.set(0, 0.86, 0.62);
      const snout = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_wolf_snout', () => new THREE.ConeGeometry(0.14, 0.34, 5)),
        bodyMat
      );
      snout.rotation.x = Math.PI / 2;
      snout.position.set(0, 0.8, 0.94);

      const earGeo = this.resources.getOrCreateGeometry('m_wolf_ear', () => new THREE.ConeGeometry(0.09, 0.24, 4));
      const eL = new THREE.Mesh(earGeo, bodyMat);
      eL.position.set(-0.18, 1.15, 0.56);
      const eR = new THREE.Mesh(earGeo, bodyMat);
      eR.position.set(0.18, 1.15, 0.56);

      const eyeGeo = this.resources.getOrCreateGeometry('m_eye', () => new THREE.BoxGeometry(0.07, 0.05, 0.05));
      const eyeL = new THREE.Mesh(eyeGeo, accentMat);
      eyeL.position.set(-0.12, 0.92, 0.86);
      const eyeR = new THREE.Mesh(eyeGeo, accentMat);
      eyeR.position.set(0.12, 0.92, 0.86);

      const tail = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_wolf_tail', () => new THREE.ConeGeometry(0.12, 0.58, 5)),
        bodyMat
      );
      tail.rotation.x = -0.95;
      tail.position.set(0, 0.78, -0.72);

      const legGeo = this.resources.getOrCreateGeometry('m_wolf_leg', () => new THREE.CylinderGeometry(0.09, 0.06, 0.52, 5));
      [
        [-0.22, 0.26, 0.4],
        [0.22, 0.26, 0.4],
        [-0.22, 0.26, -0.4],
        [0.22, 0.26, -0.4],
      ].forEach(([lx, ly, lz]) => {
        const leg = new THREE.Mesh(legGeo, bodyMat);
        leg.position.set(lx, ly, lz);
        leg.castShadow = true;
        body.add(leg);
        parts.legs.push(leg);
      });

      parts.torso = torso;
      parts.head = head;
      parts.tails.push(tail);
      body.add(torso, head, snout, eL, eR, eyeL, eyeR, tail);
    } else if (archetype === 'fox') {
      // Mystical spirit fox with dual glowing tails
      const torso = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_fox_torso', () => new THREE.CylinderGeometry(0.24, 0.3, 0.95, 6)),
        bodyMat
      );
      torso.rotation.x = Math.PI / 2;
      torso.position.y = 0.58;
      torso.castShadow = true;

      const head = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_fox_head', () => new THREE.ConeGeometry(0.3, 0.52, 5)),
        bodyMat
      );
      head.rotation.x = Math.PI / 2;
      head.position.set(0, 0.85, 0.58);

      const earGeo = this.resources.getOrCreateGeometry('m_fox_ear', () => new THREE.ConeGeometry(0.09, 0.36, 4));
      const eL = new THREE.Mesh(earGeo, accentMat);
      eL.position.set(-0.18, 1.15, 0.44);
      const eR = new THREE.Mesh(earGeo, accentMat);
      eR.position.set(0.18, 1.15, 0.44);

      const tailGeo = this.resources.getOrCreateGeometry('m_fox_tail', () => new THREE.ConeGeometry(0.2, 0.85, 6));
      const tL = new THREE.Mesh(tailGeo, accentMat);
      tL.position.set(-0.22, 0.88, -0.68);
      tL.rotation.set(-0.7, 0.35, 0.3);
      const tR = new THREE.Mesh(tailGeo, accentMat);
      tR.position.set(0.22, 0.88, -0.68);
      tR.rotation.set(-0.7, -0.35, -0.3);

      const legGeo = this.resources.getOrCreateGeometry('m_fox_leg', () => new THREE.CylinderGeometry(0.065, 0.05, 0.46, 5));
      [
        [-0.18, 0.23, 0.3],
        [0.18, 0.23, 0.3],
        [-0.18, 0.23, -0.3],
        [0.18, 0.23, -0.3],
      ].forEach(([lx, ly, lz]) => {
        const leg = new THREE.Mesh(legGeo, bodyMat);
        leg.position.set(lx, ly, lz);
        body.add(leg);
        parts.legs.push(leg);
      });

      parts.torso = torso;
      parts.head = head;
      parts.tails.push(tL, tR);
      body.add(torso, head, eL, eR, tL, tR);
    } else if (archetype === 'serpent') {
      // Serpentine beast with undulating segments
      const head = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_serp_head', () => new THREE.ConeGeometry(0.28, 0.56, 6)),
        bodyMat
      );
      head.rotation.x = Math.PI / 2;
      head.position.set(0, 0.62, 0.68);
      const hornL = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_serp_horn', () => new THREE.ConeGeometry(0.06, 0.24, 4)),
        accentMat
      );
      hornL.position.set(-0.14, 0.82, 0.52);
      const hornR = hornL.clone();
      hornR.position.x = 0.14;
      const seg1 = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_serp_s1', () => new THREE.SphereGeometry(0.26, 7, 6)),
        bodyMat
      );
      seg1.position.set(0, 0.44, 0.22);
      const seg2 = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_serp_s2', () => new THREE.SphereGeometry(0.22, 7, 6)),
        accentMat
      );
      seg2.position.set(0, 0.36, -0.2);
      const seg3 = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_serp_s3', () => new THREE.ConeGeometry(0.18, 0.62, 6)),
        bodyMat
      );
      seg3.rotation.x = -Math.PI / 2;
      seg3.position.set(0, 0.3, -0.68);
      parts.head = head;
      parts.torso = seg1;
      parts.segments = [seg1, seg2, seg3];
      parts.tails.push(seg3);
      body.add(head, hornL, hornR, seg1, seg2, seg3);
    } else if (archetype === 'turtle') {
      // Armored stone/ice turtle with rune shell
      const shell = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_turt_shell', () => new THREE.SphereGeometry(0.68, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55)),
        bodyMat
      );
      shell.scale.set(1.05, 0.78, 1.25);
      shell.position.y = 0.34;
      shell.castShadow = true;
      const crest = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_turt_crest', () => new THREE.OctahedronGeometry(0.22, 0)),
        accentMat
      );
      crest.position.set(0, 0.88, 0);
      const head = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_turt_head', () => new THREE.BoxGeometry(0.34, 0.28, 0.42)),
        bodyMat
      );
      head.position.set(0, 0.44, 0.88);
      const legGeo = this.resources.getOrCreateGeometry('m_turt_leg', () => new THREE.CylinderGeometry(0.14, 0.12, 0.36, 6));
      [
        [-0.45, 0.18, 0.48],
        [0.45, 0.18, 0.48],
        [-0.45, 0.18, -0.48],
        [0.45, 0.18, -0.48],
      ].forEach(([lx, ly, lz]) => {
        const leg = new THREE.Mesh(legGeo, bodyMat);
        leg.position.set(lx, ly, lz);
        body.add(leg);
        parts.legs.push(leg);
      });
      parts.torso = shell;
      parts.head = head;
      parts.core = crest;
      body.add(shell, crest, head);
    } else if (archetype === 'winged') {
      // Winged bat / bird / butterfly / phoenix
      const torso = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_wing_torso', () => new THREE.ConeGeometry(0.28, 0.76, 6)),
        bodyMat
      );
      torso.rotation.x = Math.PI / 2;
      torso.position.y = 0.95;
      torso.castShadow = true;
      const head = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_wing_head', () => new THREE.SphereGeometry(0.22, 7, 6)),
        bodyMat
      );
      head.position.set(0, 1.12, 0.42);
      const eyeL = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_eye', () => new THREE.BoxGeometry(0.07, 0.05, 0.05)),
        accentMat
      );
      eyeL.position.set(-0.09, 0.05, 0.18);
      const eyeR = eyeL.clone();
      eyeR.position.x = 0.09;
      head.add(eyeL, eyeR);
      const wingGeo = this.resources.getOrCreateGeometry('m_wing_blade', () => new THREE.BoxGeometry(0.86, 0.05, 0.42));
      const wingL = new THREE.Mesh(wingGeo, accentMat);
      wingL.position.set(-0.56, 1.02, 0);
      const wingR = new THREE.Mesh(wingGeo, accentMat);
      wingR.position.set(0.56, 1.02, 0);
      const tail = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_wing_tail', () => new THREE.ConeGeometry(0.16, 0.56, 5)),
        accentMat
      );
      tail.rotation.x = -Math.PI / 2.2;
      tail.position.set(0, 0.9, -0.56);
      parts.torso = torso;
      parts.head = head;
      parts.wings = [wingL, wingR];
      parts.tails.push(tail);
      parts.isFloating = true;
      body.add(torso, head, wingL, wingR, tail);
    } else if (archetype === 'spirit') {
      // Floating mystical spirit / caster / eye
      const robe = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_spr_robe', () => new THREE.ConeGeometry(0.45, 1.15, 7)),
        bodyMat
      );
      robe.position.y = 0.92;
      robe.castShadow = true;
      const head = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_spr_head', () => new THREE.SphereGeometry(0.25, 8, 6)),
        bodyMat
      );
      head.position.set(0, 1.68, 0);
      const core = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_spr_core', () => new THREE.OctahedronGeometry(0.2, 0)),
        accentMat
      );
      core.position.set(0, 1.25, 0.42);
      const sleeveGeo = this.resources.getOrCreateGeometry('m_spr_arm', () => new THREE.ConeGeometry(0.14, 0.55, 5));
      const armL = new THREE.Mesh(sleeveGeo, accentMat);
      armL.position.set(-0.52, 1.22, 0.1);
      const armR = new THREE.Mesh(sleeveGeo, accentMat);
      armR.position.set(0.52, 1.22, 0.1);
      parts.torso = robe;
      parts.head = head;
      parts.core = core;
      parts.leftArm = armL;
      parts.rightArm = armR;
      parts.isFloating = true;
      body.add(robe, head, core, armL, armR);
    } else if (archetype === 'ape') {
      // Agile primate / ape with long swinging arms
      const torso = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_ape_torso', () => new THREE.BoxGeometry(0.68, 0.72, 0.48)),
        bodyMat
      );
      torso.position.y = 0.96;
      torso.castShadow = true;
      const head = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_ape_head', () => new THREE.DodecahedronGeometry(0.28, 0)),
        bodyMat
      );
      head.position.set(0, 1.48, 0.14);
      const armGeo = this.resources.getOrCreateGeometry('m_ape_arm', () => new THREE.BoxGeometry(0.22, 0.88, 0.22));
      const aL = new THREE.Mesh(armGeo, accentMat);
      aL.position.set(-0.52, 0.9, 0.14);
      const aR = new THREE.Mesh(armGeo, accentMat);
      aR.position.set(0.52, 0.9, 0.14);
      const legGeo = this.resources.getOrCreateGeometry('m_ape_leg', () => new THREE.BoxGeometry(0.22, 0.56, 0.24));
      const lL = new THREE.Mesh(legGeo, bodyMat);
      lL.position.set(-0.2, 0.3, 0);
      const lR = new THREE.Mesh(legGeo, bodyMat);
      lR.position.set(0.2, 0.3, 0);
      const tail = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_ape_tail', () => new THREE.CylinderGeometry(0.05, 0.07, 0.72, 5)),
        accentMat
      );
      tail.rotation.x = -0.85;
      tail.position.set(0, 0.78, -0.44);
      parts.torso = torso;
      parts.head = head;
      parts.leftArm = aL;
      parts.rightArm = aR;
      parts.legs.push(lL, lR);
      parts.tails.push(tail);
      body.add(torso, head, aL, aR, lL, lR, tail);
    } else {
      // Elite armored golem (Thiết Giáp Yêu)
      const pelvis = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_gol_pelvis', () => new THREE.BoxGeometry(0.8, 0.45, 0.55)),
        bodyMat
      );
      pelvis.position.y = 0.85;
      const chest = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_gol_chest', () => new THREE.DodecahedronGeometry(0.72, 0)),
        bodyMat
      );
      chest.position.y = 1.52;
      chest.scale.set(1.15, 0.95, 0.85);
      chest.castShadow = true;

      const core = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_gol_core', () => new THREE.OctahedronGeometry(0.24, 0)),
        accentMat
      );
      core.position.set(0, 1.52, 0.54);

      const head = new THREE.Mesh(
        this.resources.getOrCreateGeometry('m_gol_head', () => new THREE.BoxGeometry(0.46, 0.42, 0.44)),
        bodyMat
      );
      head.position.y = 2.25;

      const hornGeo = this.resources.getOrCreateGeometry('m_gol_horn', () => new THREE.ConeGeometry(0.1, 0.42, 4));
      const hL = new THREE.Mesh(hornGeo, accentMat);
      hL.position.set(-0.3, 2.48, 0);
      hL.rotation.z = 0.45;
      const hR = new THREE.Mesh(hornGeo, accentMat);
      hR.position.set(0.3, 2.48, 0);
      hR.rotation.z = -0.45;

      const armGeo = this.resources.getOrCreateGeometry('m_gol_arm', () => new THREE.BoxGeometry(0.38, 1.05, 0.38));
      const aL = new THREE.Mesh(armGeo, bodyMat);
      aL.position.set(-0.9, 1.32, 0.1);
      aL.castShadow = true;
      const aR = new THREE.Mesh(armGeo, bodyMat);
      aR.position.set(0.9, 1.32, 0.1);
      aR.castShadow = true;

      const legGeo = this.resources.getOrCreateGeometry('m_gol_leg', () => new THREE.BoxGeometry(0.34, 0.72, 0.36));
      const lL = new THREE.Mesh(legGeo, bodyMat);
      lL.position.set(-0.28, 0.36, 0);
      const lR = new THREE.Mesh(legGeo, bodyMat);
      lR.position.set(0.28, 0.36, 0);

      parts.torso = chest;
      parts.head = head;
      parts.core = core;
      parts.leftArm = aL;
      parts.rightArm = aR;
      parts.legs.push(lL, lR);
      body.add(pelvis, chest, core, head, hL, hR, aL, aR, lL, lR);
    }

    body.scale.setScalar(def.scale);

    // Floating world-space HP bar
    const barY = def.id === 'thiet_giap_yeu' ? 3.55 : 1.75;
    const hpBarBg = new THREE.Mesh(
      this.resources.getOrCreateGeometry('hp_bg', () => new THREE.PlaneGeometry(1.15, 0.15)),
      this.resources.getOrCreateMaterial(
        'mat_hp_bg',
        () => new THREE.MeshBasicMaterial({ color: '#141918', side: THREE.DoubleSide })
      )
    );
    hpBarBg.position.y = barY;

    const hpBarFill = new THREE.Mesh(
      this.resources.getOrCreateGeometry('hp_fill', () => new THREE.PlaneGeometry(1.05, 0.09)),
      new THREE.MeshBasicMaterial({
        color: def.tier === 'elite' ? '#f5b841' : '#e04f4f',
        side: THREE.DoubleSide,
      })
    );
    hpBarFill.position.z = 0.01;
    hpBarBg.add(hpBarFill);
    hpBarBg.add(this.createMonsterNameLabel(def));
    root.add(hpBarBg);

    return { root, body, hpBarBg, hpBarFill, hitFlashMaterials, baseY: 0, parts };
  }

  private createNpcMeshProcedural(): THREE.Group {
    const group = new THREE.Group();
    const robe = this.mats.flatStandard('#e6e2cf', 0.78);
    const gold = this.mats.flatStandard('#c99a3a', 0.4, 0.5);
    const skin = this.mats.flatStandard('#ebc2a0', 0.72);
    const beard = this.mats.flatStandard('#f0f0eb', 0.9);
    const glow = this.mats.flatEmissive('#ffd666', '#f2aa24', 0.85);

    const lower = new THREE.Mesh(new THREE.ConeGeometry(0.48, 1.1, 7), robe);
    lower.position.y = 0.55;
    lower.castShadow = true;
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.28, 0.72, 7), robe);
    torso.position.y = 1.25;
    torso.castShadow = true;
    const sash = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.05, 5, 10), gold);
    sash.rotation.x = Math.PI / 2;
    sash.position.y = 0.98;
    const head = new THREE.Mesh(new THREE.DodecahedronGeometry(0.23, 0), skin);
    head.position.y = 1.78;
    const beardMesh = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.42, 5), beard);
    beardMesh.rotation.x = Math.PI;
    beardMesh.position.set(0, 1.5, 0.16);
    const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 2.2, 5), gold);
    staff.position.set(0.42, 1.1, 0.12);
    const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), glow);
    orb.position.set(0.42, 2.3, 0.12);

    // Floating quest diamond indicator
    const marker = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), glow);
    marker.position.y = 2.65;
    marker.name = 'npc_marker';

    group.add(lower, torso, sash, head, beardMesh, staff, orb, marker);
    return group;
  }

  private createTreeProcedural(isPeach = false): THREE.Group {
    const group = new THREE.Group();
    const trunk = new THREE.Mesh(
      this.resources.getOrCreateGeometry('env_trunk', () => new THREE.CylinderGeometry(0.2, 0.34, 2.3, 6)),
      this.mats.flatStandard('#5c4030', 0.95)
    );
    trunk.position.y = 1.15;
    trunk.castShadow = true;
    group.add(trunk);

    const leafMat = this.mats.flatStandard(isPeach ? '#d98ca3' : '#2f6a4b', 0.88);
    const tierGeo = this.resources.getOrCreateGeometry('env_leaf', () => new THREE.ConeGeometry(1.45, 1.6, 7));

    const c1 = new THREE.Mesh(tierGeo, leafMat);
    c1.position.y = 2.65;
    c1.castShadow = true;
    const c2 = new THREE.Mesh(tierGeo, leafMat);
    c2.position.y = 3.55;
    c2.scale.setScalar(0.76);
    c2.rotation.y = 0.6;
    c2.castShadow = true;
    const c3 = new THREE.Mesh(tierGeo, leafMat);
    c3.position.y = 4.3;
    c3.scale.setScalar(0.5);
    c3.rotation.y = 1.2;

    group.add(c1, c2, c3);
    return group;
  }

  private createRockProcedural(scale = 1): THREE.Group {
    const group = new THREE.Group();
    const rock = new THREE.Mesh(
      this.resources.getOrCreateGeometry('env_rock', () => new THREE.DodecahedronGeometry(0.95, 0)),
      this.mats.flatStandard('#6a7372', 0.94)
    );
    rock.scale.set(1.2 * scale, 0.72 * scale, 0.95 * scale);
    rock.position.y = 0.42 * scale;
    rock.rotation.set(0.2, 0.8, 0.1);
    rock.castShadow = true;
    rock.receiveShadow = true;
    group.add(rock);
    return group;
  }

  private createPavilionProcedural(): THREE.Group {
    const group = new THREE.Group();
    const stone = this.mats.flatStandard('#858b88', 0.9);
    const redWood = this.mats.flatStandard('#7d2b24', 0.72);
    const roofTile = this.mats.flatStandard('#284b4e', 0.68, 0.18);
    const gold = this.mats.flatStandard('#d4a848', 0.35, 0.65);

    const base = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.7, 0.55, 6), stone);
    base.position.y = 0.275;
    base.receiveShadow = true;
    group.add(base);

    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 3.3, 6), redWood);
      pillar.position.set(Math.cos(a) * 2.55, 2.0, Math.sin(a) * 2.55);
      pillar.castShadow = true;
      group.add(pillar);
    }

    const roof1 = new THREE.Mesh(new THREE.ConeGeometry(4.4, 1.5, 6), roofTile);
    roof1.position.y = 4.25;
    roof1.castShadow = true;
    const roof2 = new THREE.Mesh(new THREE.ConeGeometry(2.5, 1.35, 6), roofTile);
    roof2.position.y = 5.3;
    const finial = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), gold);
    finial.position.y = 6.2;

    group.add(roof1, roof2, finial);
    return group;
  }

  private createPortalGateProcedural(): THREE.Group {
    const group = new THREE.Group();
    const stone = this.mats.flatStandard('#626e6d', 0.88);
    const rune = this.mats.flatEmissive('#5cf2cb', '#2bd9b4', 0.95);

    const pL = new THREE.Mesh(new THREE.BoxGeometry(0.9, 4.4, 0.9), stone);
    pL.position.set(-2.2, 2.2, 0);
    pL.castShadow = true;
    const pR = new THREE.Mesh(new THREE.BoxGeometry(0.9, 4.4, 0.9), stone);
    pR.position.set(2.2, 2.2, 0);
    pR.castShadow = true;
    const beam = new THREE.Mesh(new THREE.BoxGeometry(6.0, 0.75, 1.15), stone);
    beam.position.set(0, 4.65, 0);
    beam.castShadow = true;
    const cap = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.45, 1.35), stone);
    cap.position.set(0, 5.2, 0);

    const portalDisc = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 4.0), new THREE.MeshBasicMaterial({
      color: '#46e0b8',
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
    }));
    portalDisc.position.set(0, 2.1, 0);
    portalDisc.name = 'portal_energy';

    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.08, 6, 20), rune);
    ring.position.set(0, 2.1, 0);
    ring.name = 'portal_ring';

    group.add(pL, pR, beam, cap, portalDisc, ring);
    return group;
  }

  private createLanternProcedural(): THREE.Group {
    const group = new THREE.Group();
    const stone = this.mats.flatStandard('#6f7775', 0.9);
    const glow = this.mats.flatEmissive('#ffdf8a', '#f2a634', 1.1);

    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 1.45, 6), stone);
    post.position.y = 0.72;
    const lamp = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), glow);
    lamp.position.y = 1.62;
    const hat = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.28, 6), stone);
    hat.position.y = 1.92;
    group.add(post, lamp, hat);
    return group;
  }

  private createArtifactMountRig(safeTier: number): { root: THREE.Group; rideHeight: number; isFlying: boolean } {
    const root = new THREE.Group();
    const palette = ['#64f0c8', '#a56eff', '#ffd86b', '#ff6b4a', '#48dbfb', '#5cf2cb', '#ffeaa7'];
    const glowColor = palette[safeTier - 1];
    const glow = this.mats.flatEmissive(glowColor, glowColor, 0.85);
    const gold = this.mats.flatStandard('#d4a64a', 0.35, 0.6);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.08, 0.045, 6, 24), glow);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.44;
    ring.name = 'spin_ring';
    root.add(ring);

    if (safeTier === 1) {
      // Thanh Liên Bảo Tọa (Floating Lotus Throne)
      const jade = this.mats.flatStandard('#44c99e', 0.45);
      const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.52, 0.22, 8), jade);
      seat.position.y = 0.48;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const petal = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.56, 4), i % 2 === 0 ? glow : jade);
        petal.position.set(Math.cos(a) * 0.72, 0.52, Math.sin(a) * 0.72);
        petal.rotation.set(Math.sin(a) * 0.7, 0, -Math.cos(a) * 0.7);
        root.add(petal);
      }
      root.add(seat);
      return { root, rideHeight: 0.62, isFlying: true };
    }

    if (safeTier === 2) {
      // Tử Kim Hồ Lô (Giant Flying Gourd)
      const gourdMat = this.mats.flatStandard('#9e682a', 0.42, 0.45);
      const lower = new THREE.Mesh(new THREE.SphereGeometry(0.54, 10, 8), gourdMat);
      lower.scale.set(1.0, 0.85, 1.3);
      lower.position.set(0, 0.48, -0.35);
      const upper = new THREE.Mesh(new THREE.SphereGeometry(0.38, 10, 8), gourdMat);
      upper.position.set(0, 0.55, 0.48);
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.26, 0.36, 8), gold);
      neck.rotation.x = Math.PI / 2;
      neck.position.set(0, 0.58, 0.82);
      const cork = new THREE.Mesh(new THREE.SphereGeometry(0.16, 6, 5), glow);
      cork.position.set(0, 0.62, 1.06);
      root.add(lower, upper, neck, cork);
      return { root, rideHeight: 0.72, isFlying: true };
    }

    if (safeTier === 3) {
      // Bát Quái Linh Bàn (Octagonal Bagua Array)
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 0.14, 8), this.mats.flatStandard('#232e2c', 0.5, 0.35));
      disc.position.y = 0.5;
      const innerRing = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.04, 6, 16), gold);
      innerRing.rotation.x = Math.PI / 2;
      innerRing.position.y = 0.58;
      innerRing.name = 'spin_ring_2';
      root.add(disc, innerRing);
      return { root, rideHeight: 0.6, isFlying: true };
    }

    if (safeTier === 4) {
      // Chu Tước Hỏa Luân (Zhuque Flame Wheels)
      const wheelGeo = new THREE.TorusGeometry(0.55, 0.08, 6, 16);
      const wL = new THREE.Mesh(wheelGeo, glow);
      wL.rotation.y = Math.PI / 2;
      wL.position.set(-0.62, 0.55, 0);
      wL.name = 'wing_left';
      const wR = new THREE.Mesh(wheelGeo, glow);
      wR.rotation.y = Math.PI / 2;
      wR.position.set(0.62, 0.55, 0);
      wR.name = 'wing_right';
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.14, 0.62), gold);
      bridge.position.y = 0.55;
      root.add(wL, wR, bridge);
      return { root, rideHeight: 0.64, isFlying: true };
    }

    if (safeTier === 5) {
      // Huyền Vũ Quy Đỉnh (Xuanwu Spirit Cauldron)
      const cauldron = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.62, 0.55, 8), this.mats.flatStandard('#22495a', 0.4, 0.55));
      cauldron.position.y = 0.52;
      const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 0.84, 0.12, 8), gold);
      lid.position.y = 0.82;
      const rune = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), glow);
      rune.position.set(0, 0.56, 0.78);
      root.add(cauldron, lid, rune);
      return { root, rideHeight: 0.86, isFlying: true };
    }

    if (safeTier === 6) {
      // Thanh Long Vân Chu (Qinglong Spirit Boat)
      const hull = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.32, 2.55), this.mats.flatStandard('#1f6b58', 0.45, 0.35));
      hull.position.y = 0.48;
      const prow = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.95, 5), glow);
      prow.rotation.x = Math.PI / 2;
      prow.position.set(0, 0.62, 1.55);
      const wingGeo = new THREE.BoxGeometry(1.35, 0.06, 0.62);
      const wL = new THREE.Mesh(wingGeo, glow);
      wL.position.set(-0.95, 0.58, 0.1);
      wL.name = 'wing_left';
      const wR = new THREE.Mesh(wingGeo, glow);
      wR.position.set(0.95, 0.58, 0.1);
      wR.name = 'wing_right';
      root.add(hull, prow, wL, wR);
      return { root, rideHeight: 0.68, isFlying: true };
    }

    // Tier 7: Hỗn Độn Đạo Chung (Primordial Dao Bell)
    const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.92, 0.82, 10), gold);
    bell.position.y = 0.56;
    const crown = new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.07, 6, 18), glow);
    crown.rotation.x = Math.PI / 2;
    crown.position.y = 0.96;
    crown.name = 'spin_ring_2';
    root.add(bell, crown);
    return { root, rideHeight: 0.98, isFlying: true };
  }

  public createMountRig(
    tier: number,
    itemId?: string
  ): { root: THREE.Group; rideHeight: number; isFlying: boolean } {
    const safeTier = Math.max(1, Math.min(7, tier));
    if (itemId && itemId.startsWith('mount_pb_')) {
      return this.createArtifactMountRig(safeTier);
    }
    const root = new THREE.Group();

    if (safeTier === 1) {
      // Tier 1: Thanh Phong Mã (Stylized jade-breeze horse)
      const bodyMat = this.mats.flatStandard('#6a503a', 0.85);
      const maneMat = this.mats.flatStandard('#2f5d57', 0.8);
      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.58, 1.55), bodyMat);
      torso.position.y = 0.68;
      torso.castShadow = true;
      const neck = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.62, 0.36), bodyMat);
      neck.position.set(0, 1.05, 0.66);
      neck.rotation.x = -0.35;
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.28, 0.52), bodyMat);
      head.position.set(0, 1.28, 0.94);
      const mane = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.52, 0.22), maneMat);
      mane.position.set(0, 1.08, 0.48);
      const legGeo = new THREE.CylinderGeometry(0.085, 0.065, 0.58, 5);
      [[-0.24, 0.29, 0.52], [0.24, 0.29, 0.52], [-0.24, 0.29, -0.52], [0.24, 0.29, -0.52]].forEach(([x, y, z]) => {
        const leg = new THREE.Mesh(legGeo, bodyMat);
        leg.position.set(x, y, z);
        leg.castShadow = true;
        root.add(leg);
      });
      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.58, 5), maneMat);
      tail.position.set(0, 0.62, -0.92);
      tail.rotation.x = -0.75;
      root.add(torso, neck, head, mane, tail);
      return { root, rideHeight: 0.58, isFlying: false };
    }

    if (safeTier === 2) {
      // Tier 2: Hàn Vân Hạc (Spirit Cloud Crane)
      const white = this.mats.flatStandard('#e9f5f5', 0.72);
      const cyan = this.mats.flatEmissive('#5ce1e6', '#2cb3bd', 0.45);
      const gold = this.mats.flatStandard('#e3b448', 0.4, 0.5);
      const torso = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), white);
      torso.scale.set(0.95, 0.6, 1.6);
      torso.position.y = 0.72;
      const wingGeo = new THREE.BoxGeometry(1.75, 0.08, 0.72);
      const wL = new THREE.Mesh(wingGeo, cyan);
      wL.position.set(-1.05, 0.78, 0);
      wL.name = 'wing_left';
      const wR = new THREE.Mesh(wingGeo, cyan);
      wR.position.set(1.05, 0.78, 0);
      wR.name = 'wing_right';
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 0.82, 6), white);
      neck.position.set(0, 1.05, 0.78);
      neck.rotation.x = 0.45;
      const beak = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.4, 5), gold);
      beak.position.set(0, 1.32, 1.12);
      beak.rotation.x = Math.PI / 2;
      root.add(torso, wL, wR, neck, beak);
      return { root, rideHeight: 0.78, isFlying: true };
    }

    if (safeTier === 3) {
      // Tier 3: Kim Giác Thanh Ngưu (Golden-horned Jade Ox)
      const oxMat = this.mats.flatStandard('#2f4f4f', 0.82, 0.15);
      const gold = this.mats.flatEmissive('#ffd166', '#d99a26', 0.45);
      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.76, 1.7), oxMat);
      torso.position.y = 0.74;
      torso.castShadow = true;
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.56, 0.58), oxMat);
      head.position.set(0, 0.96, 1.0);
      const hornGeo = new THREE.ConeGeometry(0.1, 0.58, 5);
      const hL = new THREE.Mesh(hornGeo, gold);
      hL.position.set(-0.36, 1.24, 1.02);
      hL.rotation.z = 0.75;
      const hR = new THREE.Mesh(hornGeo, gold);
      hR.position.set(0.36, 1.24, 1.02);
      hR.rotation.z = -0.75;
      const legGeo = new THREE.BoxGeometry(0.24, 0.54, 0.24);
      [[-0.32, 0.27, 0.58], [0.32, 0.27, 0.58], [-0.32, 0.27, -0.58], [0.32, 0.27, -0.58]].forEach(([x, y, z]) => {
        const leg = new THREE.Mesh(legGeo, oxMat);
        leg.position.set(x, y, z);
        root.add(leg);
      });
      root.add(torso, head, hL, hR);
      return { root, rideHeight: 0.72, isFlying: false };
    }

    if (safeTier === 4) {
      // Tier 4: Xích Hỏa Kỳ Lân (Fiery Qilin / Flame Beast)
      const fire = this.mats.flatStandard('#8f2724', 0.7, 0.25);
      const glow = this.mats.flatEmissive('#ff9f43', '#ff5722', 0.75);
      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.68, 1.72), fire);
      torso.position.y = 0.75;
      const head = new THREE.Mesh(new THREE.DodecahedronGeometry(0.42, 0), fire);
      head.position.set(0, 1.12, 0.98);
      const mane = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.11, 5, 10), glow);
      mane.position.set(0, 1.05, 0.78);
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.5, 5), glow);
      horn.position.set(0, 1.52, 1.02);
      const legGeo = new THREE.CylinderGeometry(0.11, 0.08, 0.58, 5);
      [[-0.28, 0.29, 0.58], [0.28, 0.29, 0.58], [-0.28, 0.29, -0.58], [0.28, 0.29, -0.58]].forEach(([x, y, z]) => {
        const leg = new THREE.Mesh(legGeo, fire);
        leg.position.set(x, y, z);
        root.add(leg);
      });
      root.add(torso, head, mane, horn);
      return { root, rideHeight: 0.72, isFlying: false };
    }

    if (safeTier === 5) {
      // Tier 5: Lôi Dực Phi Kiếm (Giant Flying Thunder Sword Mount!)
      const bladeMat = this.mats.flatEmissive('#7ed6df', '#4834d4', 0.85);
      const gold = this.mats.flatStandard('#f9ca24', 0.3, 0.7);
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.12, 3.2), bladeMat);
      blade.position.y = 0.52;
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.51, 0.95, 4), bladeMat);
      tip.rotation.x = Math.PI / 2;
      tip.rotation.z = Math.PI / 4;
      tip.position.set(0, 0.52, 2.05);
      const guard = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.22, 0.28), gold);
      guard.position.set(0, 0.52, -1.2);
      const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.75, 6), gold);
      hilt.rotation.x = Math.PI / 2;
      hilt.position.set(0, 0.52, -1.7);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.05, 6, 20), this.mats.flatEmissive('#ffd84d', '#e09f2d', 0.95));
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.48;
      ring.name = 'spin_ring';
      root.add(blade, tip, guard, hilt, ring);
      return { root, rideHeight: 0.58, isFlying: true };
    }

    if (safeTier === 6) {
      // Tier 6: U Minh Băng Long (Ice Dragon)
      const ice = this.mats.flatStandard('#54a0ff', 0.35, 0.45);
      const frost = this.mats.flatEmissive('#a8e6ff', '#00a8ff', 0.75);
      const segGeo = new THREE.DodecahedronGeometry(0.42, 0);
      for (let i = 0; i < 6; i++) {
        const seg = new THREE.Mesh(segGeo, i % 2 === 0 ? ice : frost);
        const z = 1.2 - i * 0.55;
        const y = 0.68 + Math.sin(i * 0.9) * 0.22;
        const s = 1.0 - i * 0.1;
        seg.scale.set(s, s * 0.85, s * 1.15);
        seg.position.set(0, y, z);
        root.add(seg);
      }
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.52, 0.82), ice);
      head.position.set(0, 0.92, 1.65);
      const hornGeo = new THREE.ConeGeometry(0.1, 0.62, 5);
      const hL = new THREE.Mesh(hornGeo, frost);
      hL.position.set(-0.28, 1.32, 1.48);
      hL.rotation.x = -0.5;
      const hR = new THREE.Mesh(hornGeo, frost);
      hR.position.set(0.28, 1.32, 1.48);
      hR.rotation.x = -0.5;
      const wL = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.08, 0.85), frost);
      wL.position.set(-0.98, 0.82, 0.4);
      wL.name = 'wing_left';
      const wR = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.08, 0.85), frost);
      wR.position.set(0.98, 0.82, 0.4);
      wR.name = 'wing_right';
      root.add(head, hL, hR, wL, wR);
      return { root, rideHeight: 0.88, isFlying: true };
    }

    // Tier 7: Cửu Thiên Phượng Hoàng (Golden-Crimson Celestial Phoenix)
    const gold = this.mats.flatEmissive('#ffeaa7', '#f39c12', 0.85);
    const crimson = this.mats.flatEmissive('#ff6b6b', '#d63031', 0.72);
    const torso = new THREE.Mesh(new THREE.OctahedronGeometry(0.62, 0), crimson);
    torso.scale.set(1.0, 0.62, 1.75);
    torso.position.y = 0.85;
    const wingGeo = new THREE.BoxGeometry(2.35, 0.1, 1.05);
    const wL = new THREE.Mesh(wingGeo, gold);
    wL.position.set(-1.35, 0.92, 0.08);
    wL.name = 'wing_left';
    const wR = new THREE.Mesh(wingGeo, gold);
    wR.position.set(1.35, 0.92, 0.08);
    wR.name = 'wing_right';
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 0.88, 6), crimson);
    neck.position.set(0, 1.18, 0.92);
    neck.rotation.x = 0.4;
    const crest = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.52, 5), gold);
    crest.position.set(0, 1.56, 1.18);
    crest.rotation.x = -0.35;
    for (let i = -1; i <= 1; i++) {
      const plume = new THREE.Mesh(new THREE.ConeGeometry(0.14, 1.65, 5), i === 0 ? gold : crimson);
      plume.rotation.x = -Math.PI / 2.2;
      plume.position.set(i * 0.28, 0.78, -1.65);
      root.add(plume);
    }
    const halo = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.06, 6, 24), gold);
    halo.rotation.x = Math.PI / 2;
    halo.position.y = 0.72;
    halo.name = 'spin_ring';
    root.add(torso, wL, wR, neck, crest, halo);
    return { root, rideHeight: 0.95, isFlying: true };
  }

  public createArtifactRig(tier: number): THREE.Group {
    const group = new THREE.Group();
    const safeTier = Math.max(1, Math.min(7, tier));
    const colors = ['#a8e6cf', '#5ce1e6', '#ffd166', '#ff9f43', '#ee5253', '#a55eea', '#ffeaa7'];
    const c = colors[safeTier - 1];
    const mat = this.mats.flatEmissive(c, c, 0.75 + safeTier * 0.05);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.55 + safeTier * 0.04, 0.045, 6, 18), mat);
    ring.name = 'art_ring';
    const core = new THREE.Mesh(
      safeTier >= 5 ? new THREE.OctahedronGeometry(0.22, 0) : new THREE.CylinderGeometry(0.12, 0.12, 0.34, 6),
      mat
    );
    group.add(ring, core);
    return group;
  }
}
