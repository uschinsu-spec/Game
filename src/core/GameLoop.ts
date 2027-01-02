import { GAME_CONFIG } from './GameConfig';

export type FixedUpdateFn = (fixedDt: number) => void;
export type RenderFn = (dt: number, elapsedTime: number) => void;

export class GameLoop {
  private rafId: number | null = null;
  private running = false;
  private lastTime = 0;
  private accumulator = 0;
  private elapsedTime = 0;

  constructor(
    private readonly onFixedUpdate: FixedUpdateFn,
    private readonly onRender: RenderFn
  ) {}

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.accumulator = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  public stop(): void {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public isRunning(): boolean {
    return this.running;
  }

  private tick = (now: number): void => {
    if (!this.running) return;

    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const clampedDt = Math.min(Math.max(rawDt, 0), GAME_CONFIG.MAX_FRAME_DT);

    this.elapsedTime += clampedDt;
    this.accumulator += clampedDt;

    let steps = 0;
    while (this.accumulator >= GAME_CONFIG.FIXED_DT && steps < 4) {
      this.onFixedUpdate(GAME_CONFIG.FIXED_DT);
      this.accumulator -= GAME_CONFIG.FIXED_DT;
      steps++;
    }

    this.onRender(clampedDt, this.elapsedTime);
    this.rafId = requestAnimationFrame(this.tick);
  };
}
