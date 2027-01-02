import { SKILLS } from '../../core/Game';
import type { GameUIState } from '../../store/gameStore';
import { ELEMENTS } from '../../systems/combat/ElementSystem';
import { getItemDef } from '../../systems/inventory/InventorySystem';
import { getSkillHitCount, getSkillMasteryStage } from '../../systems/skills/SkillRuntime';

const EXP_PILL_IDS = [
  'dan_exp_dai_thua',
  'dan_exp_luyen_hu',
  'dan_exp_hoa_than',
  'dan_exp_nguyen_anh',
  'dan_exp_kim_dan',
  'dan_exp_truc_co',
  'dan_exp_luyen_khi',
];

/**
 * Thiên Long Bát Bộ style horizontal bottom hotbar:
 * 10 skill slots (keys 1..9, 0) + 3 pill slots (HP, MP, EXP) + AUTO + Pet/Mount pills.
 */
export class CombatBar {
  private readonly slotEls: Array<{
    btn: HTMLButtonElement;
    iconEl: HTMLElement;
    cdEl: HTMLElement;
  }> = [];
  private readonly pillEls: Array<{
    btn: HTMLButtonElement;
    iconEl: HTMLElement;
    qtyEl: HTMLElement;
    cdEl: HTMLElement;
  }> = [];
  private readonly autoBtn: HTMLButtonElement;
  private readonly autoTextEl: HTMLElement;
  private readonly beastBtn: HTMLButtonElement;
  private readonly beastLabelEl: HTMLElement;
  private readonly beastCdEl: HTMLElement;
  private readonly mountBtn: HTMLButtonElement;
  private readonly mountLabelEl: HTMLElement;
  private readonly tooltipEl: HTMLElement;
  private latestState: GameUIState | null = null;
  private lastLoadoutSig = '';

  constructor(container: HTMLElement) {
    const slotsHtml = Array.from({ length: 10 }, (_, idx) => {
      const keyLabel = idx === 9 ? '0' : String(idx + 1);
      return `
        <button class="tlbb-slot skill-slot-btn" id="skill-slot-${idx}" data-action="skill" data-slot="${idx}" data-arg="" aria-label="Kỹ năng ${keyLabel}">
          <span class="slot-key">${keyLabel}</span>
          <span class="slot-icon" id="skill-icon-${idx}">＋</span>
          <span class="skill-cd" id="skill-cd-${idx}" style="display:none"></span>
        </button>
      `;
    }).join('');

    const pillLabels = ['HP', 'MP', 'EXP'];
    const pillsHtml = [0, 1, 2]
      .map(
        (idx) => `
        <button class="tlbb-slot pill-slot-btn" id="pill-slot-${idx}" data-action="pill" data-arg="" aria-label="Đan ${pillLabels[idx]}">
          <span class="slot-key">${pillLabels[idx]}</span>
          <span class="slot-icon" id="pill-icon-${idx}">💊</span>
          <span class="pill-qty" id="pill-qty-${idx}">0</span>
          <span class="skill-cd" id="pill-cd-${idx}" style="display:none"></span>
        </button>
      `
      )
      .join('');

    container.innerHTML = `
      <div class="combat-utility-row">
        <button class="utility-pill-btn" id="btn-beast" data-action="toggle-beast" aria-label="Gọi hoặc Thu linh thú">
          <span>🐾</span><span id="beast-label">Thu thú</span>
          <span class="skill-cd" id="cd-beast" style="display:none"></span>
        </button>
        <button class="utility-pill-btn" id="btn-mount" data-action="toggle-mount" aria-label="Lên hoặc Xuống thú cưỡi">
          <span>🐎</span><span id="mount-label">Xuống</span>
        </button>
      </div>
      <div class="hotbar-tooltip" id="hotbar-tooltip" style="display:none"></div>
      <div class="tlbb-hotbar" id="tlbb-hotbar">
        <div class="tlbb-group">${slotsHtml}</div>
        <div class="tlbb-divider"></div>
        <div class="tlbb-group">${pillsHtml}</div>
      </div>
      <button class="auto-btn auto-corner-btn" id="btn-auto" data-action="auto" aria-label="Tự động chiến đấu">
        <span class="auto-title">AUTO</span>
        <span class="auto-sub" id="auto-state">TẮT</span>
      </button>
    `;

    for (let i = 0; i < 10; i++) {
      this.slotEls.push({
        btn: container.querySelector<HTMLButtonElement>(`#skill-slot-${i}`)!,
        iconEl: container.querySelector<HTMLElement>(`#skill-icon-${i}`)!,
        cdEl: container.querySelector<HTMLElement>(`#skill-cd-${i}`)!,
      });
    }
    for (let i = 0; i < 3; i++) {
      this.pillEls.push({
        btn: container.querySelector<HTMLButtonElement>(`#pill-slot-${i}`)!,
        iconEl: container.querySelector<HTMLElement>(`#pill-icon-${i}`)!,
        qtyEl: container.querySelector<HTMLElement>(`#pill-qty-${i}`)!,
        cdEl: container.querySelector<HTMLElement>(`#pill-cd-${i}`)!,
      });
    }

    this.autoBtn = container.querySelector<HTMLButtonElement>('#btn-auto')!;
    this.autoTextEl = container.querySelector<HTMLElement>('#auto-state')!;
    this.beastBtn = container.querySelector<HTMLButtonElement>('#btn-beast')!;
    this.beastLabelEl = container.querySelector<HTMLElement>('#beast-label')!;
    this.beastCdEl = container.querySelector<HTMLElement>('#cd-beast')!;
    this.mountBtn = container.querySelector<HTMLButtonElement>('#btn-mount')!;
    this.mountLabelEl = container.querySelector<HTMLElement>('#mount-label')!;
    this.tooltipEl = container.querySelector<HTMLElement>('#hotbar-tooltip')!;

    const hotbar = container.querySelector<HTMLElement>('#tlbb-hotbar')!;
    hotbar.addEventListener('pointerover', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>('.tlbb-slot');
      if (!btn || !this.latestState) return;
      this.showTooltipFor(btn, this.latestState);
    });
    hotbar.addEventListener('pointerleave', () => {
      this.tooltipEl.style.display = 'none';
    });
  }

  private showTooltipFor(btn: HTMLElement, s: GameUIState): void {
    const action = btn.dataset.action;
    const arg = btn.dataset.arg ?? '';

    if (action === 'skill') {
      if (!arg) {
        const slotIdx = Number(btn.dataset.slot ?? 0) + 1;
        this.tooltipEl.innerHTML = `<b>Ô kỹ năng ${slotIdx === 10 ? 0 : slotIdx} (Trống)</b><br/><small class="muted">Nhấn giữ hoặc chuột phải để gắn kỹ năng</small>`;
      } else {
        const sk = SKILLS.find((x) => x.id === arg);
        if (!sk) return;
        const lv = s.skillLevels[sk.id] ?? 1;
        const stage = getSkillMasteryStage(lv);
        const hits = getSkillHitCount(sk, lv);
        const elMeta = sk.element ? ELEMENTS[sk.element] : ELEMENTS[s.playerElement];
        const stats: string[] = [`Lv.${lv} (${stage.name})`, `MP: ${sk.manaCost}`, `Hồi: ${sk.cooldown}s`];
        if (sk.targetType === 'self_heal') {
          stats.push(`Hồi: +${sk.flatBonus} hoặc 25% HP`);
        } else if (sk.targetType === 'buff') {
          stats.push(`Giảm ST: ${Math.round((sk.buffDamageReducePct ?? 0) * 100)}% (${sk.buffDuration ?? 0}s)`);
        } else {
          stats.push(`${hits} đòn · ${Math.round(sk.damageMultiplier * 100)}% + ${sk.flatBonus}`);
          stats.push(`Tầm: ${sk.range}m`);
          if ((sk.projectileCount ?? 1) > 1) stats.push(`${sk.projectileCount} tia (${sk.spreadDeg ?? 0}°)`);
          if ((sk.pierceCount ?? 0) > 0) stats.push(`Xuyên ${sk.pierceCount}`);
          if ((sk.explodeRadius || sk.aoeRadius) > 0) stats.push(`Nổ ${sk.explodeRadius || sk.aoeRadius}m`);
          if ((sk.chainCount ?? 0) > 0) stats.push(`Sét lan ${sk.chainCount}`);
          if ((sk.castDelay ?? 0) > 0) stats.push(`Trễ ${sk.castDelay}s`);
        }
        this.tooltipEl.innerHTML = `
          <div class="tt-title">${sk.icon} <b>${sk.name}</b> <span style="color:${elMeta.color}">[${elMeta.label}]</span></div>
          <div class="tt-stats">${stats.join(' · ')}</div>
          <div class="tt-desc">${sk.description}</div>
          <div class="tt-hint">Đè hoặc chuột phải để đổi chiêu</div>
        `;
      }
    } else if (action === 'pill') {
      const def = getItemDef(arg);
      if (!def) return;
      const qty = s.inventory.find((i) => i.itemId === arg)?.quantity ?? 0;
      this.tooltipEl.innerHTML = `
        <div class="tt-title"><b>${def.name}</b> <span class="jade-text">(x${qty})</span></div>
        <div class="tt-desc">${def.description}</div>
      `;
    } else {
      return;
    }

    this.tooltipEl.style.display = 'block';
  }

  public update(s: GameUIState): void {
    this.latestState = s;
    const loadoutSig = s.equippedSkills.join('|');
    if (loadoutSig !== this.lastLoadoutSig) {
      this.lastLoadoutSig = loadoutSig;
      for (let i = 0; i < 10; i++) {
        const slot = this.slotEls[i];
        const skillId = s.equippedSkills[i] ?? '';
        const sk = skillId ? SKILLS.find((item) => item.id === skillId) : undefined;
        if (sk) {
          slot.btn.dataset.arg = sk.id;
          slot.btn.classList.remove('empty-slot');
          slot.btn.title = `${sk.name} (Đè/Chuột phải để đổi)`;
          slot.iconEl.textContent = sk.icon;
        } else {
          slot.btn.dataset.arg = '';
          slot.btn.classList.add('empty-slot');
          slot.btn.title = `Ô ${i + 1} trống (Đè/Chuột phải để gắn)`;
          slot.iconEl.textContent = '＋';
        }
      }
    }

    for (let i = 0; i < 10; i++) {
      const slot = this.slotEls[i];
      const skillId = s.equippedSkills[i];
      if (!skillId) {
        slot.cdEl.style.display = 'none';
        continue;
      }
      const cd = s.skillCooldowns[skillId] ?? 0;
      if (cd > 0.05) {
        slot.cdEl.style.display = 'flex';
        slot.cdEl.textContent = cd.toFixed(1);
      } else {
        slot.cdEl.style.display = 'none';
      }
    }

    // Update 3 pill slots: HP, MP, EXP
    const expSlot =
      EXP_PILL_IDS.map((id) => s.inventory.find((inv) => inv.itemId === id && inv.quantity > 0)).find(Boolean) ??
      null;
    const pillIds = ['dan_hoi_huyet', 'dan_hoi_linh', expSlot?.itemId ?? 'dan_exp_luyen_khi'];

    for (let i = 0; i < 3; i++) {
      const pEl = this.pillEls[i];
      const pid = pillIds[i];
      const inv = s.inventory.find((item) => item.itemId === pid);
      const qty = inv?.quantity ?? 0;
      const def = getItemDef(pid);
      pEl.btn.dataset.arg = pid;
      pEl.btn.title = def ? `${def.name} (x${qty})` : pid;
      pEl.btn.classList.toggle('empty-slot', qty <= 0);
      pEl.iconEl.innerHTML = def?.iconAsset
        ? `<img src="${def.iconAsset}" alt="${def.name}" />`
        : def?.icon ?? '💊';
      pEl.qtyEl.textContent = String(qty);

      if (i < 2 && s.pillCooldown > 0.05) {
        pEl.cdEl.style.display = 'flex';
        pEl.cdEl.textContent = s.pillCooldown.toFixed(0);
      } else {
        pEl.cdEl.style.display = 'none';
      }
    }

    const hasBeast = Boolean(s.equipment.spirit_beast);
    this.beastBtn.style.display = hasBeast ? 'inline-flex' : 'none';
    if (hasBeast) {
      this.beastLabelEl.textContent = s.spiritBeastSummoned
        ? s.spiritBeastHp > 0
          ? 'Thu thú'
          : 'Hồi sinh'
        : 'Gọi thú';
      if (s.spiritBeastToggleCd > 0.05) {
        this.beastCdEl.style.display = 'flex';
        this.beastCdEl.textContent = s.spiritBeastToggleCd.toFixed(1);
      } else {
        this.beastCdEl.style.display = 'none';
      }
    }

    const hasMount = Boolean(s.equipment.mount);
    this.mountBtn.style.display = hasMount ? 'inline-flex' : 'none';
    if (hasMount) {
      this.mountLabelEl.textContent = s.mountActive ? 'Xuống' : 'Lên thú';
    }

    this.autoBtn.classList.toggle('on', s.autoCombat);
    this.autoTextEl.textContent = s.autoCombat ? 'BẬT' : 'TẮT';
  }
}
