import { Game } from '../core/Game';
import { VirtualJoystick } from '../mobile/VirtualJoystick';
import { useGameStore, type GameUIState } from '../store/gameStore';
import { MAX_NAMED_TOWER_FLOORS } from '../systems/tower/TowerSystem';
import type { QualityLevel } from '../core/types';
import { HudPanel } from './hud/HudPanel';
import { MinimapPanel } from './hud/MinimapPanel';
import { CombatBar } from './skills/CombatBar';
import { renderModalContent } from './menus/ModalRenderer';

export class GameUI {
  private readonly joystick: VirtualJoystick;
  private readonly hud: HudPanel;
  private readonly minimap: MinimapPanel;
  private readonly combatBar: CombatBar;
  private readonly unsubscribe: () => void;
  private readonly root: HTMLElement;
  private readonly modalEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly floatEl: HTMLElement;
  private readonly respawnEl: HTMLElement;
  private readonly importInputEl: HTMLInputElement;

  private towerPageOffset = 0;
  private selectedBagItemId: string | null = null;
  private lastModalSignature = '';
  private lastToastText: string | null = null;
  private lastDeadState = false;
  private joyRafId = 0;

  constructor(private readonly game: Game, container: HTMLElement) {
    this.root = container;
    this.root.innerHTML = `
      <div class="hud-top-left" id="hud-top-left"></div>
      <div id="hud-target"></div>
      <div class="hud-top-right" id="hud-top-right"></div>
      <div class="joystick-zone" id="joystick-zone">
        <div class="joystick-knob" id="joystick-knob"></div>
      </div>
      <div class="combat-cluster" id="combat-cluster"></div>
      <div id="modal-container"></div>
      <div id="toast-container"></div>
      <div id="float-container"></div>
      <div id="respawn-container"></div>
    `;

    this.hud = new HudPanel(
      this.root.querySelector('#hud-top-left')!,
      this.root.querySelector('#hud-target')!
    );
    this.minimap = new MinimapPanel(this.root.querySelector('#hud-top-right')!);
    this.combatBar = new CombatBar(this.root.querySelector('#combat-cluster')!);

    this.modalEl = this.root.querySelector('#modal-container')!;
    this.toastEl = this.root.querySelector('#toast-container')!;
    this.floatEl = this.root.querySelector('#float-container')!;
    this.respawnEl = this.root.querySelector('#respawn-container')!;

    this.importInputEl = document.createElement('input');
    this.importInputEl.type = 'file';
    this.importInputEl.accept = 'application/json,.json';
    this.importInputEl.style.display = 'none';
    this.importInputEl.addEventListener('change', () => {
      const file = this.importInputEl.files?.[0];
      if (!file) return;
      file
        .text()
        .then((txt) => void this.game.importSaveJson(txt))
        .catch(() => undefined);
      this.importInputEl.value = '';
    });
    this.root.appendChild(this.importInputEl);

    const zone = this.root.querySelector<HTMLElement>('#joystick-zone')!;
    const knob = this.root.querySelector<HTMLElement>('#joystick-knob')!;
    this.joystick = new VirtualJoystick(zone, knob, 44);

    const syncJoy = () => {
      this.game.setJoystickInput(this.joystick.output.x, this.joystick.output.y);
      this.joyRafId = requestAnimationFrame(syncJoy);
    };
    this.joyRafId = requestAnimationFrame(syncJoy);

    this.bindStaticEvents();
    this.unsubscribe = useGameStore.subscribe((state) => this.render(state));
    this.render(useGameStore.getState());
  }

  private bindStaticEvents(): void {
    // Auto-hide touch joystick: appears dynamically where touched in bottom-left zone
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      if (useGameStore.getState().activePanel !== 'none' || useGameStore.getState().playerDead) return;
      if ((e.target as HTMLElement | null)?.closest('[data-action]')) return;
      if (e.clientX <= window.innerWidth * 0.45 && e.clientY >= window.innerHeight * 0.45) {
        this.joystick.startFromPointer(e);
      }
    });

    // Multi-touch combat buttons trigger immediately on pointerdown even while holding joystick
    this.root.addEventListener('pointerdown', (e) => {
      const target = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
      if (!target) return;
      const action = target.dataset.action;
      const arg = target.dataset.arg ?? '';
      if (action === 'attack') {
        e.preventDefault();
        this.game.triggerBasicAttack();
      } else if (action === 'skill') {
        e.preventDefault();
        this.game.useSkill(arg);
      } else if (action === 'auto') {
        e.preventDefault();
        this.game.toggleAutoCombat();
      }
    });

    this.root.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
      if (!target) return;
      const action = target.dataset.action;
      const arg = target.dataset.arg ?? '';

      if (action === 'panel') this.game.setActivePanel(arg as GameUIState['activePanel']);
      else if (action === 'select-bag-item') {
        this.selectedBagItemId = arg;
        this.lastModalSignature = '';
        this.render(useGameStore.getState());
      } else if (action === 'use-item') this.game.useInventoryItem(arg);
      else if (action === 'sell-item') this.game.sellInventoryItem(arg);
      else if (action === 'claim-quest') this.game.claimQuest(arg);
      else if (action === 'buy-item') this.game.buyShopItem(arg);
      else if (action === 'goto-floor') this.game.goToFloor(Number(arg));
      else if (action === 'upgrade-manual') this.game.upgradeManual(arg);
      else if (action === 'set-element') this.game.setPlayerElement(arg as GameUIState['playerElement']);
      else if (action === 'alloc-stat') this.game.allocateStat(arg as 'str' | 'agi' | 'vit' | 'int');
      else if (action === 'reset-stats') this.game.resetAttributes();
      else if (action === 'enhance-slot') this.game.enhanceSlot(arg as keyof GameUIState['equipment']);
      else if (action === 'reforge-slot') this.game.reforgeSlot(arg as keyof GameUIState['equipment']);
      else if (action === 'tower-page') {
        const delta = Number(arg);
        if (delta === 999) {
          this.towerPageOffset =
            Math.max(0, Math.floor((useGameStore.getState().highestUnlockedFloor - 1) / 10) * 10);
        } else {
          this.towerPageOffset = Math.max(0, Math.min(MAX_NAMED_TOWER_FLOORS - 10, this.towerPageOffset + delta));
        }
        this.lastModalSignature = '';
        this.render(useGameStore.getState());
      } else if (action === 'quality') this.game.setQuality(arg as QualityLevel);
      else if (action === 'toggle-perf') this.game.togglePerfMonitor();
      else if (action === 'toggle-sound') this.game.toggleSound();
      else if (action === 'zoom-in') this.game.adjustZoom(-0.14);
      else if (action === 'zoom-out') this.game.adjustZoom(0.14);
      else if (action === 'save') void this.game.saveNow(true);
      else if (action === 'export-save') this.handleExportSave();
      else if (action === 'import-save') this.importInputEl.click();
      else if (action === 'reset-save') {
        if (window.confirm('Bạn có chắc muốn xóa dữ liệu hiện tại và chơi lại từ đầu?')) {
          void this.game.resetSave();
        }
      } else if (action === 'respawn') this.game.respawnPlayer();
    });
  }

  private handleExportSave(): void {
    const json = this.game.exportSaveJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tien-dao-save.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  private render(s: GameUIState): void {
    this.hud.update(s);
    this.minimap.update(s);
    this.combatBar.update(s);

    const modalSig =
      s.activePanel === 'none'
        ? 'none'
        : JSON.stringify([
            s.activePanel,
            s.currency,
            s.stats.level,
            s.stats.maxHp,
            s.stats.attack,
            s.stats.defense,
            s.currentFloor,
            s.highestUnlockedFloor,
            s.floorKills,
            this.towerPageOffset,
            this.selectedBagItemId,
            s.inventory,
            s.equipment,
            s.quests,
            s.cultivation,
            s.playerElement,
            s.attributes,
            s.statPoints,
            s.enhance,
            s.gearAffixes,
            s.settings,
            s.saveStatus,
          ]);
    if (modalSig !== this.lastModalSignature) {
      this.lastModalSignature = modalSig;
      this.modalEl.innerHTML = renderModalContent(s, this.towerPageOffset, this.selectedBagItemId);
    }

    if (s.toast !== this.lastToastText) {
      this.lastToastText = s.toast;
      this.toastEl.innerHTML = s.toast ? `<div class="toast-banner">${s.toast}</div>` : '';
    }

    this.floatEl.innerHTML = s.floatingTexts
      .map(
        (f) =>
          `<div class="float-text ${f.isCrit ? 'crit' : ''}" style="left:${f.x.toFixed(0)}px;top:${f.y.toFixed(0)}px;color:${f.color}">${f.text}</div>`
      )
      .join('');

    if (s.playerDead !== this.lastDeadState) {
      this.lastDeadState = s.playerDead;
      this.respawnEl.innerHTML = s.playerDead
        ? `<div class="respawn-overlay">
            <h2>Bạn Đã Trọng Thương</h2>
            <button data-action="respawn">Hồi Sinh Tại Thanh Vân Sơn</button>
          </div>`
        : '';
    }
  }

  public dispose(): void {
    cancelAnimationFrame(this.joyRafId);
    this.joystick.dispose();
    this.unsubscribe();
  }
}