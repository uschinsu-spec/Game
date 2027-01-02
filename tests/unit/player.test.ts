import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { PlayerAnimationStateMachine } from '../../src/player/PlayerAnimationStateMachine';
import { PlayerSkeleton } from '../../src/player/PlayerSkeleton';
import { PlayerModel } from '../../src/player/PlayerModel';
import { PlayerEquipment } from '../../src/player/PlayerEquipment';
import { PlayerMountController } from '../../src/player/PlayerMountController';
import { MaterialManager } from '../../src/engine/MaterialManager';
import { ResourceManager } from '../../src/core/ResourceManager';
import { ProceduralModels } from '../../src/assets/ProceduralModels';
import { validateAndMigrateSave } from '../../src/save/SaveSchema';

describe('Player 3D System', () => {
  it('manages animation state priorities, one-shot locks, death lock, and completion events', () => {
    const fsm = new PlayerAnimationStateMachine();
    const completed: string[] = [];
    fsm.onComplete((st) => completed.push(st));

    expect(fsm.getState()).toBe('Idle');
    fsm.updateLocomotion(true, 0.5, false);
    expect(fsm.getState()).toBe('Walk');
    fsm.updateLocomotion(true, 1.0, false);
    expect(fsm.getState()).toBe('Run');

    // One-shot Cast cannot be interrupted by lower-priority Walk/Idle
    expect(fsm.requestState('Cast')).toBe(true);
    expect(fsm.getState()).toBe('Cast');
    expect(fsm.requestState('Cast')).toBe(false); // prevents spam re-trigger
    fsm.updateLocomotion(true, 1.0, false);
    expect(fsm.getState()).toBe('Cast');

    // Higher-priority SkillCast can interrupt Cast
    expect(fsm.requestState('SkillCast')).toBe(true);
    fsm.tick(0.5, false);
    expect(completed).toContain('SkillCast');
    expect(fsm.getState()).toBe('Idle');

    // Death locks locomotion until Revive
    expect(fsm.requestState('Death')).toBe(true);
    expect(fsm.isDead()).toBe(true);
    fsm.updateLocomotion(true, 1.0, false);
    expect(fsm.getState()).toBe('Death');
    expect(fsm.requestState('Walk')).toBe(false);

    expect(fsm.requestState('Revive')).toBe(true);
    expect(fsm.isDead()).toBe(false);
    fsm.tick(0.6, false);
    expect(fsm.getState()).toBe('Idle');

    // Mounted locomotion
    fsm.updateLocomotion(false, 0, true);
    expect(fsm.getState()).toBe('RideIdle');
    fsm.updateLocomotion(true, 1.0, true);
    expect(fsm.getState()).toBe('RideMove');
  });

  it('normalizes GLB/Mixamo bone aliases and resolves all attachment sockets', () => {
    const fakeRoot = new THREE.Group();
    const hips = new THREE.Group();
    hips.name = 'mixamorig:Hips';
    const spine = new THREE.Group();
    spine.name = 'mixamorig:Spine';
    const head = new THREE.Group();
    head.name = 'mixamorig:Head';
    const lArm = new THREE.Group();
    lArm.name = 'upper_arm.L';
    const rArm = new THREE.Group();
    rArm.name = 'upper_arm.R';
    const lLeg = new THREE.Group();
    lLeg.name = 'mixamorig:LeftUpLeg';
    const rLeg = new THREE.Group();
    rLeg.name = 'mixamorig:RightUpLeg';

    hips.add(spine, lLeg, rLeg);
    spine.add(head, lArm, rArm);
    fakeRoot.add(hips);

    const skel = new PlayerSkeleton(fakeRoot);
    const val = skel.validate();
    expect(val.valid).toBe(true);
    expect(skel.getBone('Hips')).toBe(hips);
    expect(skel.getBone('LeftUpperArm')).toBe(lArm);
    expect(skel.getSocket('Head')).not.toBeNull();
    expect(skel.getSocket('RightHand')).not.toBeNull();
    expect(skel.getSocket('FloatingArtifact')).not.toBeNull();
  });

  it('falls back to procedural humanoid rig when no GLB is registered and supports equip/unequip/restoreDefault', () => {
    const model = PlayerModel.create(null);
    expect(model.instance.isGLB).toBe(false);
    expect(model.skeleton.validate().valid).toBe(true);

    const res = new ResourceManager();
    const mats = new MaterialManager(res);
    const proc = new ProceduralModels(mats, res);
    const equip = new PlayerEquipment(model.skeleton, proc, null);

    const ok = equip.equip({
      id: 'weapon_t2',
      slot: 'Hands',
      variant: 't2',
      color: '#5ce1e6',
      hiddenRegions: ['arms'],
      socketConfig: { socket: 'RightHand' },
    });
    expect(ok).toBe(true);
    expect(equip.getEquippedPiece('Hands')?.id).toBe('weapon_t2');
    expect(equip.getSocketAttachment('RightHand')).not.toBeNull();

    equip.unequip('Hands');
    expect(equip.getEquippedPiece('Hands')).toBeNull();
    expect(equip.getSocketAttachment('RightHand')).toBeNull();

    equip.equip({ id: 'helmet_t1', slot: 'Head', variant: 't1' });
    equip.restoreDefault();
    expect(equip.getEquippedPiece('Head')).toBeNull();

    // Syncs all 7 inventory visual slots including boots (Feet) and ring (Ring)
    equip.syncFromInventory({
      helmet: 'helmet_t1',
      necklace: 'necklace_t1',
      armor: 'armor_t1',
      boots: 'boots_t1',
      weapon: 'weapon_t1',
      ring: 'ring_t1',
      artifact: 'artifact_t1',
      spirit_beast: null,
      mount: null,
    });
    expect(equip.getEquippedPiece('Feet')?.id).toBe('boots_t1');
    expect(equip.getEquippedPiece('Ring')?.id).toBe('ring_t1');
    expect(equip.getSocketAttachment('LeftHand')).not.toBeNull();

    // Armor hides base torso/arms and restores them on unequip
    let torsoVisible = true;
    model.skeleton.root.traverse((o) => {
      if (o.userData?.bodyRegion === 'torso') torsoVisible = o.visible;
    });
    expect(torsoVisible).toBe(false);
    equip.unequip('Body');
    model.skeleton.root.traverse((o) => {
      if (o.userData?.bodyRegion === 'torso') torsoVisible = o.visible;
    });
    expect(torsoVisible).toBe(true);

    model.instance.dispose();
    res.disposeAll();
  });

  it('handles mount lifecycle, RideSeat, flying flag, and clean dismount', () => {
    const root = new THREE.Group();
    const res = new ResourceManager();
    const mats = new MaterialManager(res);
    const proc = new ProceduralModels(mats, res);
    const mountCtrl = new PlayerMountController(root, proc, null);

    expect(mountCtrl.isMounted()).toBe(false);
    expect(mountCtrl.syncMount('mount_t7')).toBe('mounted');
    expect(mountCtrl.isMounted()).toBe(true);
    expect(mountCtrl.isFlying()).toBe(true);
    expect(mountCtrl.getRideSeat()).not.toBeNull();
    expect(mountCtrl.getRideHeight()).toBeGreaterThan(0);

    const spyWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(mountCtrl.syncMount(null)).toBe('dismounted');
    expect(mountCtrl.isMounted()).toBe(false);
    expect(mountCtrl.getRideHeight()).toBe(0);
    spyWarn.mockRestore();
    res.disposeAll();
  });

  it('preserves equipment slots across legacy save migration', () => {
    const migrated = validateAndMigrateSave({
      level: 5,
      hp: 300,
      position: { x: 2, z: 3 },
      equipment: {
        helmet: 'helmet_t2',
        necklace: 'necklace_t1',
        armor: 'armor_t2',
        boots: 'boots_t1',
        weapon: 'weapon_t2',
        ring: 'ring_t1',
        artifact: 'artifact_t2',
        spirit_beast: 'beast_t2',
        mount: 'mount_t4',
      },
    });
    expect(migrated?.equipment.mount).toBe('mount_t4');
    expect(migrated?.equipment.spirit_beast).toBe('beast_t2');
    expect(migrated?.equipment.artifact).toBe('artifact_t2');
  });
});
