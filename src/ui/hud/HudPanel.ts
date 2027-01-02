import type { GameUIState } from '../../store/gameStore';
import { formatRealmLabel } from '../../systems/progression/RealmSystem';
import { ELEMENTS } from '../../systems/combat/ElementSystem';

/**
 * Builds the top-left player card, optional FPS monitor, and target bar once.
 * Subsequent updates only mutate textContent/style so CSS bar transitions run smoothly.
 */
export class HudPanel {
  private readonly realmEl: HTMLElement;
  private readonly offlineEl: HTMLElement;
  private readonly currencyEl: HTMLElement;
  private readonly hpFillEl: HTMLElement;
  private readonly hpTextEl: HTMLElement;
  private readonly mpFillEl: HTMLElement;
  private readonly mpTextEl: HTMLElement;
  private readonly expFillEl: HTMLElement;
  private readonly perfEl: HTMLElement;

  private readonly targetCardEl: HTMLElement;
  private readonly targetNameEl: HTMLElement;
  private readonly targetHpFillEl: HTMLElement;
  private readonly targetHpTextEl: HTMLElement;

  private lastKey = '';

  constructor(topLeftRoot: HTMLElement, targetRoot: HTMLElement) {
    topLeftRoot.innerHTML = `
      <div class="player-card">
        <div class="player-header">
          <span class="ph-realm-wrap"><span id="hud-realm"></span><span id="hud-offline" class="offline-badge" style="display:none">OFF</span></span>
          <span id="hud-currency"></span>
        </div>
        <div class="bar-row">
          <div id="hud-hp-fill" class="bar-fill bar-hp"></div>
          <span id="hud-hp-text" class="bar-label"></span>
        </div>
        <div class="bar-row">
          <div id="hud-mp-fill" class="bar-fill bar-mp"></div>
          <span id="hud-mp-text" class="bar-label"></span>
        </div>
        <div class="bar-row bar-exp-row">
          <div id="hud-exp-fill" class="bar-fill bar-exp"></div>
        </div>
      </div>
      <div id="hud-perf" class="perf-box" style="display:none"></div>
    `;

    targetRoot.innerHTML = `
      <div id="hud-target-card" class="hud-target" style="display:none">
        <div id="hud-target-name" class="target-name"></div>
        <div class="bar-row">
          <div id="hud-target-hp-fill" class="bar-fill bar-hp"></div>
          <span id="hud-target-hp-text" class="bar-label"></span>
        </div>
      </div>
    `;

    this.realmEl = topLeftRoot.querySelector('#hud-realm')!;
    this.offlineEl = topLeftRoot.querySelector('#hud-offline')!;
    this.currencyEl = topLeftRoot.querySelector('#hud-currency')!;
    this.hpFillEl = topLeftRoot.querySelector('#hud-hp-fill')!;
    this.hpTextEl = topLeftRoot.querySelector('#hud-hp-text')!;
    this.mpFillEl = topLeftRoot.querySelector('#hud-mp-fill')!;
    this.mpTextEl = topLeftRoot.querySelector('#hud-mp-text')!;
    this.expFillEl = topLeftRoot.querySelector('#hud-exp-fill')!;
    this.perfEl = topLeftRoot.querySelector('#hud-perf')!;

    this.targetCardEl = targetRoot.querySelector('#hud-target-card')!;
    this.targetNameEl = targetRoot.querySelector('#hud-target-name')!;
    this.targetHpFillEl = targetRoot.querySelector('#hud-target-hp-fill')!;
    this.targetHpTextEl = targetRoot.querySelector('#hud-target-hp-text')!;
  }

  public update(s: GameUIState): void {
    const tId = s.target?.id ?? '';
    const tHp = s.target?.hp ?? 0;
    const key = `${s.stats.level}|${s.stats.hp}|${s.stats.maxHp}|${s.stats.mp}|${s.stats.maxMp}|${s.stats.exp}|${s.currency}|${s.offline}|${s.settings.showPerfMonitor}|${s.perf.fps}|${tId}|${tHp}`;
    if (key === this.lastKey) return;
    this.lastKey = key;

    const hpPct = Math.max(0, Math.min(100, (s.stats.hp / Math.max(1, s.stats.maxHp)) * 100));
    const mpPct = Math.max(0, Math.min(100, (s.stats.mp / Math.max(1, s.stats.maxMp)) * 100));
    const expPct = Math.max(0, Math.min(100, (s.stats.exp / Math.max(1, s.stats.expToNext)) * 100));

    this.realmEl.textContent = `${s.stats.realmName} · Lv.${s.stats.level}`;
    this.realmEl.style.color = s.stats.realmColor;
    this.offlineEl.style.display = s.offline ? 'inline-block' : 'none';
    this.currencyEl.textContent = `🪙 ${s.currency}`;

    this.hpFillEl.style.width = `${hpPct.toFixed(1)}%`;
    this.hpTextEl.textContent = `${Math.ceil(s.stats.hp)} / ${s.stats.maxHp}`;
    this.mpFillEl.style.width = `${mpPct.toFixed(1)}%`;
    this.mpTextEl.textContent = `${Math.ceil(s.stats.mp)} / ${s.stats.maxMp}`;
    this.expFillEl.style.width = `${expPct.toFixed(1)}%`;

    if (s.settings.showPerfMonitor) {
      this.perfEl.style.display = 'block';
      this.perfEl.textContent = `FPS ${s.perf.fps} (${s.perf.frameTimeMs}ms) · ${s.settings.quality}\nDC ${s.perf.drawCalls} · Tri ${s.perf.triangles} · FX ${s.perf.particles}`;
    } else {
      this.perfEl.style.display = 'none';
    }

    if (s.target) {
      this.targetCardEl.style.display = 'block';
      const bossTag = s.target.tier === 'boss' ? '[BOSS] ' : '';
      const elLabel = ELEMENTS[s.target.element]?.label ?? 'Thổ';
      this.targetNameEl.textContent = `${bossTag}${s.target.name} [${elLabel}] · ${formatRealmLabel(s.target.realmTier)}`;
      const tPct = Math.max(0, Math.min(100, (s.target.hp / Math.max(1, s.target.maxHp)) * 100));
      this.targetHpFillEl.style.width = `${tPct.toFixed(1)}%`;
      this.targetHpTextEl.textContent = `${s.target.hp} / ${s.target.maxHp}`;
    } else {
      this.targetCardEl.style.display = 'none';
    }
  }
}
