import { SKILLS } from '../../core/Game';
import type { GameUIState } from '../../store/gameStore';

/**
 * Builds the combat buttons once and updates only cooldown overlays and AUTO label.
 * Keeps button nodes persistent so rapid multi-touch taps never get dropped.
 */
export class CombatBar {
  private readonly cdEls = new Map<string, HTMLElement>();
  private readonly autoBtn: HTMLButtonElement;
  private readonly autoTextEl: HTMLElement;

  constructor(container: HTMLElement) {
    const skillHtml = SKILLS.map(
      (sk) => `
        <button class="skill-btn" data-action="skill" data-arg="${sk.id}" aria-label="${sk.name}">
          <span>${sk.icon}</span>
          <small>${sk.name}</small>
          <span class="skill-cd" id="cd-${sk.id}" style="display:none"></span>
        </button>
      `
    ).join('');

    container.innerHTML = `
      ${skillHtml}
      <button class="auto-btn" id="btn-auto" data-action="auto" aria-label="Tự động chiến đấu">
        AUTO<br/><span id="auto-state">TẮT</span>
      </button>
      <button class="attack-btn" data-action="attack" aria-label="Đánh thường">⚔️</button>
    `;

    SKILLS.forEach((sk) => {
      const el = container.querySelector<HTMLElement>(`#cd-${sk.id}`);
      if (el) this.cdEls.set(sk.id, el);
    });
    this.autoBtn = container.querySelector<HTMLButtonElement>('#btn-auto')!;
    this.autoTextEl = container.querySelector<HTMLElement>('#auto-state')!;
  }

  public update(s: GameUIState): void {
    SKILLS.forEach((sk) => {
      const el = this.cdEls.get(sk.id);
      if (!el) return;
      const cd = s.skillCooldowns[sk.id] ?? 0;
      if (cd > 0.05) {
        el.style.display = 'flex';
        el.textContent = cd.toFixed(1);
      } else {
        el.style.display = 'none';
      }
    });

    this.autoBtn.classList.toggle('on', s.autoCombat);
    this.autoTextEl.textContent = s.autoCombat ? 'BẬT' : 'TẮT';
  }
}
