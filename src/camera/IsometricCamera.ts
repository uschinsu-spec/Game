import * as THREE from 'three';
import { GAME_CONFIG } from '../core/GameConfig';

export class IsometricCamera {
  public readonly camera: THREE.PerspectiveCamera;
  private zoom = 1.0;
  private readonly targetPos = new THREE.Vector3();
  private readonly desiredPos = new THREE.Vector3();
  private readonly lookAtPos = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(
      GAME_CONFIG.CAMERA.FOV,
      Math.max(0.4, aspect),
      GAME_CONFIG.CAMERA.NEAR,
      GAME_CONFIG.CAMERA.FAR
    );
    this.snapTo(0, 6);
  }

  public setAspect(width: number, height: number): void {
    this.camera.aspect = Math.max(0.4, width / Math.max(1, height));
    // Slightly widen FOV on portrait screens so player always stays framed
    this.camera.fov = height > width ? 46 : GAME_CONFIG.CAMERA.FOV;
    this.camera.updateProjectionMatrix();
  }

  public adjustZoom(delta: number): void {
    this.zoom = THREE.MathUtils.clamp(
      this.zoom + delta,
      GAME_CONFIG.CAMERA.MIN_ZOOM,
      GAME_CONFIG.CAMERA.MAX_ZOOM
    );
  }

  public getZoom(): number {
    return this.zoom;
  }

  public snapTo(x: number, z: number): void {
    const limit = GAME_CONFIG.WORLD.HALF_SIZE - 4;
    const cx = THREE.MathUtils.clamp(x, -limit, limit);
    const cz = THREE.MathUtils.clamp(z, -limit, limit);
    this.lookAtPos.set(cx, 1.0, cz);
    this.camera.position.set(
      cx + GAME_CONFIG.CAMERA.OFFSET_X * this.zoom,
      GAME_CONFIG.CAMERA.OFFSET_Y * this.zoom,
      cz + GAME_CONFIG.CAMERA.OFFSET_Z * this.zoom
    );
    this.camera.lookAt(this.lookAtPos);
  }

  public follow(x: number, z: number, dt: number): void {
    const limit = GAME_CONFIG.WORLD.HALF_SIZE - 5;
    const cx = THREE.MathUtils.clamp(x, -limit, limit);
    const cz = THREE.MathUtils.clamp(z, -limit, limit);

    this.targetPos.set(cx, 1.0, cz);
    this.lookAtPos.lerp(this.targetPos, Math.min(1, dt * GAME_CONFIG.CAMERA.FOLLOW_SMOOTH));

    this.desiredPos.set(
      this.lookAtPos.x + GAME_CONFIG.CAMERA.OFFSET_X * this.zoom,
      GAME_CONFIG.CAMERA.OFFSET_Y * this.zoom,
      this.lookAtPos.z + GAME_CONFIG.CAMERA.OFFSET_Z * this.zoom
    );
    this.camera.position.lerp(this.desiredPos, Math.min(1, dt * GAME_CONFIG.CAMERA.FOLLOW_SMOOTH));
    this.camera.lookAt(this.lookAtPos);
  }

  /**
   * Maps screen joystick input (x right, y down) onto fixed isometric ground axes.
   */
  public screenToWorldDir(inputX: number, inputY: number, out: THREE.Vector2): THREE.Vector2 {
    // Camera sits at (+X, +Y, +Z) looking toward origin:
    // screen right = (+1, -1), screen up = (-1, -1)
    const wx = inputX + inputY;
    const wz = -inputX + inputY;
    out.set(wx, wz);
    if (out.lengthSq() > 1) out.normalize();
    return out;
  }
}
