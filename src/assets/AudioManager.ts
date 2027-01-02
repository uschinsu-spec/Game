/**
 * Zero-dependency Web Audio synthesizer for crisp mobile SFX without extra network downloads.
 */
export class AudioManager {
  private ctx: AudioContext | null = null;
  private enabled = true;

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  public unlock(): void {
    if (!this.ctx && typeof AudioContext !== 'undefined') {
      this.ctx = new AudioContext();
    }
    if (this.ctx?.state === 'suspended') {
      this.ctx.resume().catch(() => undefined);
    }
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType = 'triangle',
    gainPeak = 0.08
  ): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  public playAttack(): void {
    this.playTone(420, 140, 0.11, 'sawtooth', 0.045);
  }

  public playHit(isCrit = false): void {
    if (isCrit) {
      this.playTone(680, 190, 0.16, 'square', 0.055);
    } else {
      this.playTone(210, 95, 0.09, 'triangle', 0.06);
    }
  }

  public playSkill(): void {
    this.playTone(520, 960, 0.22, 'sine', 0.065);
    setTimeout(() => this.playTone(760, 310, 0.25, 'triangle', 0.05), 60);
  }

  public playHeal(): void {
    this.playTone(440, 880, 0.28, 'sine', 0.06);
  }

  public playLevelUp(): void {
    const notes = [523, 659, 784, 1046];
    notes.forEach((n, idx) => {
      setTimeout(() => this.playTone(n, n * 1.02, 0.24, 'triangle', 0.065), idx * 90);
    });
  }
}
