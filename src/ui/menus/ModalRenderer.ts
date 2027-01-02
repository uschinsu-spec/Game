import type { GameUIState } from '../../store/gameStore';
import type { InventorySlot } from '../../core/types';
import { getItemDef, ITEM_CATALOG } from '../../systems/inventory/InventorySystem';
import { getQuestDef } from '../../systems/quests/QuestSystem';
import { getTowerFloor, MAX_NAMED_TOWER_FLOORS } from '../../systems/tower/TowerSystem';
import { CULTIVATION_MANUALS, getManualUpgradeCost } from '../../systems/cultivation/CultivationSystem';
import { ELEMENTS, ELEMENT_LIST } from '../../systems/combat/ElementSystem';
import { getEnhanceCost, MAX_ENHANCE_LEVEL } from '../../systems/equipment/EnhanceSystem';
import { AFFIX_RARITY_META, formatAffixSummary, getReforgeCost } from '../../systems/equipment/AffixSystem';

const BAG_CAPACITY = 60;

function getUnequippedBagItems(s: GameUIState): InventorySlot[] {
  const equippedIds = new Set(
    Object.values(s.equipment).filter((id): id is string => typeof id === 'string' && id.length > 0)
  );
  return s.inventory.filter((slot) => slot.quantity > 0 && !equippedIds.has(slot.itemId));
}

function renderBagSection(bagItems: InventorySlot[], selectedBagItemId: string | null): string {
  const activeSlot =
    bagItems.find((slot) => slot.itemId === selectedBagItemId) ?? bagItems[0] ?? null;
  const activeDef = activeSlot ? getItemDef(activeSlot.itemId) : undefined;

  const detailBar =
    activeSlot && activeDef
      ? `<div class="bag-detail-bar">
          <div class="bag-detail-left">
            ${activeDef.iconAsset ? `<img class="item-icon" src="${activeDef.iconAsset}" alt="${activeDef.name}" />` : `<span>${activeDef.icon}</span>`}
            <div class="bag-detail-text">
              <b>${activeDef.name} <span class="jade-text">x${activeSlot.quantity}</span></b>
              <small>${activeDef.description}</small>
            </div>
          </div>
          <div class="row-actions">
            <button data-action="use-item" data-arg="${activeDef.id}">${activeDef.type === 'consumable' ? 'Dùng' : 'Trang bị'}</button>
            <button class="btn-sell" data-action="sell-item" data-arg="${activeDef.id}">Bán</button>
          </div>
        </div>`
      : `<div class="bag-detail-bar bag-detail-empty">Túi đồ đang trống (0/${BAG_CAPACITY} ô). Hạ quái hoặc mua đan dược để lấp đầy hành trang.</div>`;

  const cells = Array.from({ length: BAG_CAPACITY }, (_, idx) => {
    const slot = bagItems[idx];
    if (!slot) {
      return `<div class="bag-cell empty" title="Ô trống #${idx + 1}"></div>`;
    }
    const def = getItemDef(slot.itemId);
    if (!def) {
      return `<div class="bag-cell empty"></div>`;
    }
    const isSelected = activeDef?.id === def.id;
    const rarityCls = `rarity-${def.rarity}`;
    const iconHtml = def.iconAsset
      ? `<img src="${def.iconAsset}" alt="${def.name}" />`
      : `<span>${def.icon}</span>`;
    const qtyBadge =
      slot.quantity > 1 ? `<span class="bag-qty">${slot.quantity}</span>` : '';
    const tierBadge = def.tier ? `<span class="bag-tier">T${def.tier}</span>` : '';
    return `<button type="button" class="bag-cell filled ${rarityCls} ${isSelected ? 'selected' : ''}" data-action="select-bag-item" data-arg="${def.id}" title="${def.name} (x${slot.quantity})">
      ${iconHtml}${tierBadge}${qtyBadge}
    </button>`;
  }).join('');

  return `${detailBar}<div class="bag-grid-60">${cells}</div>`;
}

export function renderModalContent(
  s: GameUIState,
  towerPageOffset: number,
  selectedBagItemId: string | null = null
): string {
  if (s.activePanel === 'none') return '';

  const goldPill = `<span class="gold-pill">🪙 ${s.currency.toLocaleString('vi-VN')}</span>`;

  if (s.activePanel === 'inventory') {
    const bagItems = getUnequippedBagItems(s);
    return `<div class="panel-modal panel-wide">
      <div class="panel-header">
        <h3>🎒 Túi Đồ (${bagItems.length}/${BAG_CAPACITY} Ô)</h3>
        <div class="header-right">${goldPill}<button class="icon-btn" data-action="panel" data-arg="none">✕</button></div>
      </div>
      <div class="panel-scroll">${renderBagSection(bagItems, selectedBagItemId)}</div>
    </div>`;
  }

  if (s.activePanel === 'character') {
    const bagItems = getUnequippedBagItems(s);
    const renderSlot = (slotKey: keyof typeof s.equipment, label: string, extraClass = '') => {
      const id = s.equipment[slotKey];
      const def = id ? getItemDef(id) : undefined;
      const rarityCls = def ? `rarity-${def.rarity}` : '';
      const img = def?.iconAsset
        ? `<img src="${def.iconAsset}" alt="${def.name}" />`
        : `<span class="slot-empty">◇</span>`;
      const enhLv = s.enhance[slotKey] ?? 0;
      const roll = s.gearAffixes[slotKey];
      const rollMeta = roll ? AFFIX_RARITY_META[roll.rarity] : null;
      const rollSummary = formatAffixSummary(roll);
      const enhBtn =
        enhLv < MAX_ENHANCE_LEVEL
          ? `<button class="btn-enh" data-action="enhance-slot" data-arg="${slotKey}" title="Cường hóa (${getEnhanceCost(enhLv, def?.tier ?? 1)} Lượng)">+${enhLv + 1}</button>`
          : '<span class="jade-text" style="font-size:9px">MAX</span>';
      const reforgeBtn = def
        ? `<button class="btn-enh" data-action="reforge-slot" data-arg="${slotKey}" title="Tẩy luyện dòng phụ (${getReforgeCost(def.tier ?? 1)} Lượng)">↻</button>`
        : '';
      return `<div class="equip-slot ${rarityCls} ${extraClass}">
        ${img}
        <div class="equip-slot-text">
          <small>${label}${enhLv > 0 ? ` <b style="color:#ffd84d">+${enhLv}</b>` : ''}${roll && roll.rarity !== 'common' && rollMeta ? ` <b style="color:${rollMeta.color}">[${rollMeta.label}]</b>` : ''}</small>
          <b>${def ? def.name : 'Trống'}</b>
          ${rollSummary ? `<small class="affix-line" style="color:${rollMeta?.color ?? '#9be8d2'}">${rollSummary}</small>` : ''}
        </div>
        <div class="equip-slot-actions">${enhBtn}${reforgeBtn}</div>
      </div>`;
    };
    const combatPower = Math.round(
      s.stats.attack * 4 + s.stats.defense * 3 + s.stats.maxHp * 0.4 + s.stats.maxMp * 0.25 + s.stats.critChance * 200
    );
    return `<div class="panel-modal panel-wide">
      <div class="panel-header">
        <h3>👤 Nhân Vật & Trang Bị (9 Ô)</h3>
        <div class="header-right">${goldPill}<button class="icon-btn" data-action="panel" data-arg="none">✕</button></div>
      </div>
      <div class="panel-scroll">
        <div class="equip-paperdoll">
          <div class="equip-col">
            ${renderSlot('helmet', 'Nón / Mũ')}
            ${renderSlot('necklace', 'Dây chuyền')}
            ${renderSlot('armor', 'Áo / Đạo bào')}
            ${renderSlot('boots', 'Giày / Ngoa')}
          </div>
          <div class="equip-center">
            <div style="font-size:30px;line-height:1">🧘</div>
            <b style="color:${s.stats.realmColor};margin-top:4px">${s.stats.realmName}</b>
            <small class="muted">Lv.${s.stats.level}</small>
            <div class="power-badge">Chiến lực: ${combatPower.toLocaleString('vi-VN')}</div>
            <small class="stat-line">ATK ${s.stats.attack} · DEF ${s.stats.defense}</small>
            <small class="stat-line">HP ${s.stats.maxHp} · MP ${s.stats.maxMp}</small>
            <small class="stat-line">Tốc ${s.stats.moveSpeed.toFixed(1)} · Crit ${Math.round(s.stats.critChance * 100)}%</small>
          </div>
          <div class="equip-col">
            ${renderSlot('weapon', 'Vũ khí')}
            ${renderSlot('ring', 'Nhẫn')}
            ${renderSlot('artifact', 'Pháp bảo')}
            ${renderSlot('spirit_beast', 'Linh thú')}
          </div>
          ${renderSlot('mount', 'Thú cưỡi / Phi kiếm', 'equip-mount-row')}
        </div>

        <div class="ui-section-title">🎒 Túi Đồ Chưa Mặc (${bagItems.length}/${BAG_CAPACITY} Ô)</div>
        ${renderBagSection(bagItems, selectedBagItemId)}

        <div class="setting-group" style="margin-top:10px">
          <b>Ngũ Hành Bản Mệnh:</b> <span style="color:${ELEMENTS[s.playerElement].color}">${ELEMENTS[s.playerElement].label}</span>
          <div class="btn-row">
            ${ELEMENT_LIST.map((el) => `<button class="icon-btn ${s.playerElement === el ? 'active' : ''}" data-action="set-element" data-arg="${el}">${ELEMENTS[el].label}</button>`).join('')}
          </div>
        </div>
        <div class="setting-group">
          <b>Điểm Tiềm Năng: <span class="jade-text">${s.statPoints}</span></b>
          <div class="item-row"><span>Sức Mạnh (+ATK)</span><b>${s.attributes.str} <button data-action="alloc-stat" data-arg="str">+</button></b></div>
          <div class="item-row"><span>Thân Pháp (+Tốc/Crit)</span><b>${s.attributes.agi} <button data-action="alloc-stat" data-arg="agi">+</button></b></div>
          <div class="item-row"><span>Sinh Khí (+HP/DEF)</span><b>${s.attributes.vit} <button data-action="alloc-stat" data-arg="vit">+</button></b></div>
          <div class="item-row"><span>Nội Công (+MP/Hồi)</span><b>${s.attributes.int} <button data-action="alloc-stat" data-arg="int">+</button></b></div>
          <div class="btn-row"><button class="icon-btn" data-action="reset-stats">Tẩy điểm (Hoàn 100%)</button></div>
        </div>
        <div class="item-row"><span>Quái đã hạ</span><b>${s.kills}</b></div>
      </div>
    </div>`;
  }

  if (s.activePanel === 'quests') {
    const rows = s.quests
      .map((qp) => {
        const def = getQuestDef(qp.questId);
        if (!def) return '';
        const pct = Math.min(100, Math.round((qp.progress / Math.max(1, def.requiredCount)) * 100));
        const status = qp.claimed
          ? '<span class="muted">Đã nhận ✓</span>'
          : qp.completed
            ? `<button class="btn-claim" data-action="claim-quest" data-arg="${def.id}">Nhận thưởng</button>`
            : `<span class="jade-text">${qp.progress}/${def.requiredCount}</span>`;
        return `<div class="item-row item-card">
          <div style="flex:1;min-width:0">
            <b>${def.title}</b>
            <br/><small>${def.description}</small>
            <div class="mini-progress"><span style="width:${pct}%"></span></div>
          </div>
          ${status}
        </div>`;
      })
      .join('');
    return `<div class="panel-modal panel-wide">
      <div class="panel-header"><h3>📜 Nhiệm Vụ</h3><div class="header-right">${goldPill}<button class="icon-btn" data-action="panel" data-arg="none">✕</button></div></div>
      <div class="panel-scroll">${rows}</div>
    </div>`;
  }

  if (s.activePanel === 'shop') {
    const shopItems = Object.values(ITEM_CATALOG)
      .filter((item) => item.type === 'consumable' && typeof item.price === 'number')
      .sort((a, b) => (a.tier ?? 1) - (b.tier ?? 1));
    const rows = shopItems
      .map(
        (item) => `<div class="item-row item-card">
          <div class="item-row-left">${item.iconAsset ? `<img class="item-icon" src="${item.iconAsset}" alt="${item.name}" />` : item.icon}<div><b>${item.name}</b><br/><small>${item.description}</small></div></div>
          <button data-action="buy-item" data-arg="${item.id}">Mua ${item.price}🪙</button>
        </div>`
      )
      .join('');
    return `<div class="panel-modal panel-wide">
      <div class="panel-header"><h3>🛒 Tiên Dược Các</h3><div class="header-right">${goldPill}<button class="icon-btn" data-action="panel" data-arg="none">✕</button></div></div>
      <p class="panel-hint">Hồi HP/MP có hồi chiêu chung 8 giây. Mua đan EXP để đột phá nhanh.</p>
      <div class="panel-scroll">${rows}</div>
    </div>`;
  }

  if (s.activePanel === 'cultivation') {
    const rows = CULTIVATION_MANUALS.map((m) => {
      const lvl = s.cultivation[m.id] ?? 1;
      const cost = getManualUpgradeCost(m, lvl);
      const isMax = lvl >= m.maxLevel;
      const pct = Math.min(100, Math.round((lvl / m.maxLevel) * 100));
      const iconHtml = m.iconAsset
        ? `<img class="item-icon" src="${m.iconAsset}" alt="${m.name}" />`
        : m.icon;
      return `<div class="item-row item-card">
        <div class="item-row-left" style="flex:1;min-width:0">
          ${iconHtml}
          <div style="flex:1;min-width:0">
            <b>${m.categoryLabel}: ${m.name}</b> <small class="jade-text">(Cấp ${lvl}/${m.maxLevel})</small>
            <br/><small>${m.description}</small>
            <div class="mini-progress"><span style="width:${pct}%"></span></div>
          </div>
        </div>
        ${isMax ? '<span class="jade-text">Viên mãn</span>' : `<button data-action="upgrade-manual" data-arg="${m.id}">Nâng ${cost}🪙</button>`}
      </div>`;
    }).join('');
    return `<div class="panel-modal panel-wide">
      <div class="panel-header"><h3>📖 Công Pháp · Tu Luyện</h3><div class="header-right">${goldPill}<button class="icon-btn" data-action="panel" data-arg="none">✕</button></div></div>
      <div class="panel-scroll">${rows}</div>
    </div>`;
  }

  if (s.activePanel === 'tower') {
    const startFloor = towerPageOffset + 1;
    const endFloor = Math.min(MAX_NAMED_TOWER_FLOORS, startFloor + 9);
    const rows = Array.from({ length: endFloor - startFloor + 1 }, (_, idx) => {
      const fNum = startFloor + idx;
      const fDef = getTowerFloor(fNum);
      const unlocked = fNum <= s.highestUnlockedFloor;
      const isCur = fNum === s.currentFloor;
      const actionBtn = isCur
        ? '<span class="jade-text">Đang ở đây</span>'
        : unlocked
          ? `<button data-action="goto-floor" data-arg="${fNum}">Vào</button>`
          : '<span class="muted">Khóa 🔒</span>';
      return `<div class="item-row item-card ${isCur ? 'current-floor' : ''}">
        <div><b>Tầng ${fDef.floor}: ${fDef.name}${fDef.isBossFloor ? ' <span class="boss-tag">BOSS</span>' : ''}</b><br/><small>HP x${fDef.hpMult} · Thưởng x${fDef.rewardMult} · +${fDef.monsterCountBonus} quái</small></div>
        ${actionBtn}
      </div>`;
    }).join('');
    return `<div class="panel-modal panel-wide">
      <div class="panel-header"><h3>🗼 Thông Thiên Tháp (Mở: ${s.highestUnlockedFloor}/300)</h3><button class="icon-btn" data-action="panel" data-arg="none">✕</button></div>
      <div class="btn-row" style="margin-bottom:8px">
        <button class="icon-btn" data-action="tower-page" data-arg="-50">-50</button>
        <button class="icon-btn" data-action="tower-page" data-arg="-10">-10</button>
        <button class="icon-btn" data-action="tower-page" data-arg="10">+10</button>
        <button class="icon-btn" data-action="tower-page" data-arg="50">+50</button>
        <button class="icon-btn" data-action="tower-page" data-arg="999">Cao nhất</button>
      </div>
      <div class="panel-scroll">${rows}</div>
    </div>`;
  }

  return `<div class="panel-modal panel-wide">
    <div class="panel-header"><h3>⚙️ Cài Đặt</h3><button class="icon-btn" data-action="panel" data-arg="none">✕</button></div>
    <div class="panel-scroll">
      <div class="setting-group">
        <b>Chất lượng đồ họa:</b>
        <div class="btn-row">
          <button class="icon-btn ${s.settings.quality === 'LOW' ? 'active' : ''}" data-action="quality" data-arg="LOW">LOW</button>
          <button class="icon-btn ${s.settings.quality === 'MEDIUM' ? 'active' : ''}" data-action="quality" data-arg="MEDIUM">MEDIUM</button>
          <button class="icon-btn ${s.settings.quality === 'HIGH' ? 'active' : ''}" data-action="quality" data-arg="HIGH">HIGH</button>
        </div>
      </div>
      <div class="setting-group">
        <b>Camera & Hiển thị:</b>
        <div class="btn-row">
          <button class="icon-btn" data-action="zoom-in">Phóng (+)</button>
          <button class="icon-btn" data-action="zoom-out">Thu (-)</button>
          <button class="icon-btn ${s.settings.showPerfMonitor ? 'active' : ''}" data-action="toggle-perf">FPS Monitor</button>
          <button class="icon-btn ${s.settings.soundEnabled ? 'active' : ''}" data-action="toggle-sound">Âm thanh</button>
        </div>
      </div>
      <div class="setting-group">
        <b>Lưu trữ thiết bị (IndexedDB):</b> ${s.saveStatus}
        <div class="btn-row">
          <button class="icon-btn" data-action="save">Lưu ngay</button>
          <button class="icon-btn" data-action="export-save">Xuất JSON</button>
          <button class="icon-btn" data-action="import-save">Nhập JSON</button>
          <button class="icon-btn btn-danger" data-action="reset-save">Chơi lại</button>
        </div>
      </div>
    </div>
  </div>`;
}
