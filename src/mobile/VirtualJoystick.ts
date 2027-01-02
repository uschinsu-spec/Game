export interface JoystickOutput {
  x: number;
  y: number;
  active: boolean;
}

/**
 * Pure controller converting touch/pointer drag into normalized 8-direction-ready vector.
 */
export class VirtualJoystick {
  private pointerId: number | null = null;
  private centerX = 0;
  private centerY = 0;
  private readonly maxRadius: number;
  public readonly output: JoystickOutput = { x: 0, y: 0, active: false };

  constructor(
    private readonly zoneEl: HTMLElement,
    private readonly knobEl: HTMLElement,
    maxRadius = 46
  ) {
    this.maxRadius = maxRadius;
    this.zoneEl.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
  }

  private onDown = (e: PointerEvent): void => {
    if (this.pointerId !== null) return;
    e.preventDefault();
    this.pointerId = e.pointerId;
    const rect = this.zoneEl.getBoundingClientRect();
    this.centerX = rect.left + rect.width / 2;
    this.centerY = rect.top + rect.height / 2;
    this.output.active = true;
    this.zoneEl.classList.add('visible');
    this.updateKnob(e.clientX, e.clientY);
  };

  /**
   * Dynamically positions the joystick at the touch point and starts tracking immediately.
   */
  public startFromPointer(e: PointerEvent): void {
    if (this.pointerId !== null) return;
    e.preventDefault();
    const halfW = (this.zoneEl.offsetWidth || 116) / 2;
    const halfH = (this.zoneEl.offsetHeight || 116) / 2;
    const cx = Math.max(halfW + 8, Math.min(window.innerWidth - halfW - 8, e.clientX));
    const cy = Math.max(halfH + 8, Math.min(window.innerHeight - halfH - 8, e.clientY));
    this.zoneEl.style.left = `${cx - halfW}px`;
    this.zoneEl.style.top = `${cy - halfH}px`;
    this.zoneEl.style.bottom = 'auto';
    this.pointerId = e.pointerId;
    this.centerX = cx;
    this.centerY = cy;
    this.output.active = true;
    this.zoneEl.classList.add('visible');
    this.updateKnob(e.clientX, e.clientY);
  }

  private onMove = (e: PointerEvent): void => {
    if (this.pointerId !== e.pointerId) return;
    e.preventDefault();
    this.updateKnob(e.clientX, e.clientY);
  };

  private onUp = (e: PointerEvent): void => {
    if (this.pointerId !== e.pointerId) return;
    this.pointerId = null;
    this.output.x = 0;
    this.output.y = 0;
    this.output.active = false;
    this.zoneEl.classList.remove('visible');
    this.knobEl.style.transform = 'translate(0px, 0px)';
  };

  private updateKnob(clientX: number, clientY: number): void {
    const dx = clientX - this.centerX;
    const dy = clientY - this.centerY;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, this.maxRadius);
    const angle = Math.atan2(dy, dx);
    const ox = Math.cos(angle) * clamped;
    const oy = Math.sin(angle) * clamped;

    this.knobEl.style.transform = `translate(${ox.toFixed(1)}px, ${oy.toFixed(1)}px)`;

    const norm = clamped / this.maxRadius;
    if (norm < 0.14) {
      this.output.x = 0;
      this.output.y = 0;
      return;
    }

    // Snap gently to 8 directions when pushed firmly for crisp VLTK1 feel
    const snapAngle = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
    const blendAngle = norm > 0.4 ? snapAngle : angle;
    this.output.x = Math.cos(blendAngle) * norm;
    this.output.y = Math.sin(blendAngle) * norm;
  }

  public dispose(): void {
    this.zoneEl.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onUp);
  }
}
