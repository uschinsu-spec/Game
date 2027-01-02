import './ui/styles.css';
import { Game } from './core/Game';
import { GameUI } from './ui/GameUI';

function registerServiceWorker(): void {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => undefined);
    });
  }
}

async function bootstrap(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#game-canvas');
  const uiLayer = document.querySelector<HTMLElement>('#ui-layer');
  const loadingScreen = document.querySelector<HTMLElement>('#loading-screen');
  const loadingBar = document.querySelector<HTMLElement>('#loading-bar-fill');
  const loadingStatus = document.querySelector<HTMLElement>('#loading-status');

  if (!canvas || !uiLayer) {
    throw new Error('Không tìm thấy #game-canvas hoặc #ui-layer');
  }

  const updateProgress = (pct: number, text: string) => {
    if (loadingBar) loadingBar.style.width = `${pct}%`;
    if (loadingStatus) loadingStatus.textContent = text;
  };

  const game = new Game(canvas);
  new GameUI(game, uiLayer);
  await game.init(updateProgress);

  loadingScreen?.classList.add('hidden');
  registerServiceWorker();
}

bootstrap().catch((err) => {
  const status = document.querySelector<HTMLElement>('#loading-status');
  if (status) status.textContent = `Lỗi khởi tạo: ${String(err)}`;
});
