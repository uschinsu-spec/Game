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
  private readonly prevFloorBtnEl: HTMLButtonElement;
  private readonly nextFloorBtnEl: HTMLButtonElement;
  private readonly navDrawerEl: HTMLElement;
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
      <div class="floor-nav-row">
        <button id="mm-prev-floor" class="prev-floor-btn" data-action="prev-floor" type="button" style="display:none">⬇️ Tầng trước</button>
        <button id="mm-next-floor" class="next-floor-btn" data-action="next-floor" type="button" style="display:none">⬆️ Lên tầng</button>
      </div>
      <div id="mm-nav-drawer" class="quick-nav-drawer">
        <button class="icon-btn" data-action="panel" data-arg="tower">🗼 Tháp</button>
        <button class="icon-btn" data-action="panel" data-arg="skills">✨ Kỹ năng</button>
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
    this.prevFloorBtnEl = container.querySelector<HTMLButtonElement>('#mm-prev-floor')!;
    this.nextFloorBtnEl = container.querySelector<HTMLButtonElement>('#mm-next-floor')!;
    this.navDrawerEl = container.querySelector('#mm-nav-drawer')!;
  }

  public update(s: GameUIState): void {
    const half = GAME_CONFIG.WORLD.HALF_SIZE;
    const toPct = (v: number) => Math.max(6, Math.min(94, ((v + half) / (half * 2)) * 100));
    this.playerDot.style.left = `${toPct(s.playerPos.x).toFixed(1)}%`;
    this.playerDot.style.top = `${toPct(s.playerPos.z).toFixed(1)}%`;

    const metaSig = `${s.mapName}|${s.currentFloor}|${s.highestUnlockedFloor}|${s.floorKills}|${s.floorKillTarget}|${s.activePanel}`;
    if (metaSig !== this.lastMetaSig) {
      this.lastMetaSig = metaSig;
      this.labelEl.textContent = `Tầng ${s.currentFloor}`;
      this.floorBadgeEl.textContent = `T${s.currentFloor} · Hạ ${s.floorKills}/${s.floorKillTarget}`;
      const canRetreat = s.currentFloor > 1;
      this.prevFloorBtnEl.style.display = canRetreat ? 'inline-flex' : 'none';
      if (canRetreat) {
        this.prevFloorBtnEl.textContent = `⬇️ Tầng ${s.currentFloor - 1}`;
      }
      const canAdvance = s.highestUnlockedFloor > s.currentFloor;
      this.nextFloorBtnEl.style.display = canAdvance ? 'inline-flex' : 'none';
      if (canAdvance) {
        this.nextFloorBtnEl.textContent = `⬆️ Tầng ${s.currentFloor + 1}`;
      }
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
