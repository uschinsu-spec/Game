import type { GameUIState } from '../../store/gameStore';
import { GAME_CONFIG } from '../../core/GameConfig';

/**
 * Minimap radar + compact collapsible Menu toggle so portrait screens (390x844)
 * never suffer overlapping icon bars.
 */
export class MinimapPanel {
  private readonly dotsLayer: HTMLElement;
  private readonly playerDot: HTMLElement;
  private readonly labelEl: HTMLElement;
  private readonly floorBadgeEl: HTMLElement;
  private readonly navDrawerEl: HTMLElement;
  private readonly menuBtnEl: HTMLButtonElement;
  private menuOpen = false;
  private lastDotSig = '';
  private lastMetaSig = '';

  constructor(container: HTMLElement) {
    container.innerHTML = `
      <div class="minimap-wrap">
        <div id="mm-dots"></div>
        <span id="mm-player" class="minimap-dot dot-player"></span>
        <span id="mm-label" class="minimap-label"></span>
      </div>
      <div id="mm-floor-badge" class="minimap-badge"></div>
      <button id="mm-menu-toggle" class="menu-toggle-btn" type="button" aria-label="Menu">☰ Menu</button>
      <div id="mm-nav-drawer" class="quick-nav-drawer" style="display:none">
        <button class="icon-btn" data-action="panel" data-arg="tower">🗼 Tháp</button>
        <button class="icon-btn" data-action="panel" data-arg="cultivation">📖 Công pháp</button>
        <button class="icon-btn" data-action="panel" data-arg="shop">🛒 Cửa hàng</button>
        <button class="icon-btn" data-action="panel" data-arg="inventory">🎒 Túi đồ</button>
        <button class="icon-btn" data-action="panel" data-arg="character">👤 Trang bị</button>
        <button class="icon-btn" data-action="panel" data-arg="quests">📜 Nhiệm vụ</button>
        <button class="icon-btn" data-action="panel" data-arg="settings">⚙️ Cài đặt</button>
      </div>
    `;

    this.dotsLayer = container.querySelector('#mm-dots')!;
    this.playerDot = container.querySelector('#mm-player')!;
    this.labelEl = container.querySelector('#mm-label')!;
    this.floorBadgeEl = container.querySelector('#mm-floor-badge')!;
    this.navDrawerEl = container.querySelector('#mm-nav-drawer')!;
    this.menuBtnEl = container.querySelector<HTMLButtonElement>('#mm-menu-toggle')!;

    this.menuBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.menuOpen = !this.menuOpen;
      this.navDrawerEl.style.display = this.menuOpen ? 'flex' : 'none';
      this.menuBtnEl.classList.toggle('active', this.menuOpen);
    });

    // Auto-collapse drawer when player picks a panel on small screens
    this.navDrawerEl.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-action="panel"]')) {
        this.menuOpen = false;
        this.navDrawerEl.style.display = 'none';
        this.menuBtnEl.classList.remove('active');
      }
    });
  }

  public update(s: GameUIState): void {
    const half = GAME_CONFIG.WORLD.HALF_SIZE;
    const toPct = (v: number) => Math.max(6, Math.min(94, ((v + half) / (half * 2)) * 100));
    this.playerDot.style.left = `${toPct(s.playerPos.x).toFixed(1)}%`;
    this.playerDot.style.top = `${toPct(s.playerPos.z).toFixed(1)}%`;

    const metaSig = `${s.mapName}|${s.currentFloor}|${s.floorKills}|${s.floorKillTarget}|${s.activePanel}`;
    if (metaSig !== this.lastMetaSig) {
      this.lastMetaSig = metaSig;
      this.labelEl.textContent = `Tầng ${s.currentFloor}`;
      this.floorBadgeEl.textContent = `T${s.currentFloor} · Hạ ${s.floorKills}/${s.floorKillTarget}`;
      this.navDrawerEl.querySelectorAll<HTMLElement>('[data-action="panel"]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.arg === s.activePanel);
      });
    }

    const dotSig = s.minimapDots
      .map((d) => `${d.type}:${Math.round(d.x)}:${Math.round(d.z)}`)
      .join('|');
    if (dotSig !== this.lastDotSig) {
      this.lastDotSig = dotSig;
      this.dotsLayer.innerHTML = s.minimapDots
        .map(
          (d) =>
            `<span class="minimap-dot dot-${d.type}" style="left:${toPct(d.x).toFixed(1)}%;top:${toPct(d.z).toFixed(1)}%"></span>`
        )
        .join('');
    }
  }
}
