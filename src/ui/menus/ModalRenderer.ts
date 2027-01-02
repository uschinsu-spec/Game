import type { GameUIState } from '../../store/gameStore';
import type { InventorySlot } from '../../core/types';
import { computeSetBonuses, getItemDef, ITEM_CATALOG } from '../../systems/inventory/InventorySystem';
import { getQuestDef } from '../../systems/quests/QuestSystem';
import { getTowerFloor, MAX_NAMED_TOWER_FLOORS } from '../../systems/tower/TowerSystem';
import {
  CULTIVATION_MANUALS,
  getManualUpgradeCost,
  getMaxAllowedManualLevel,
  isManualUnlocked,
} from '../../systems/cultivation/CultivationSystem';
import { ELEMENTS, ELEMENT_LIST } from '../../systems/combat/ElementSystem';
import { getEnhanceCost, getEnhanceMilestoneBonus, MAX_ENHANCE_LEVEL } from '../../systems/equipment/EnhanceSystem';
import { AFFIX_RARITY_META, formatAffixSummary, getReforgeCost } from '../../systems/equipment/AffixSystem';
import { SKILLS } from '../../core/Game';
import {
  getSkillHitCount,
  getSkillMasteryStage,
  getSkillUpgradeCost,
  isSkillUnlocked,
  MAX_SKILL_LEVEL,
} from '../../systems/skills/SkillRuntime';
import { getRealmByTier } from '../../systems/progression/RealmSystem';

const BAG_CAPACITY = 60;

function getUnequippedBagItems(s: GameUIState): InventorySlot[] {
  const equippedIds = new Set(
    Object.values(s.equipment).filter((id): id is string => typeof id === 'string' && id.length > 0)
  );
  return s.inventory.filter((slot) => slot.quantity > 0 && !equippedIds.has(slot.itemId));
}

function formatItemStatsLine(def: ReturnType<typeof getItemDef>): string {
  if (!def) return '';
  const parts: string[] = [];
  if (def.tier) parts.push(`Bậc T${def.tier}`);
  if (def.stats) {
    if (def.stats.attack) parts.push(`Công +${def.stats.attack}`);
    if (def.stats.defense) parts.push(`Thủ +${def.stats.defense}`);
    if (def.stats.maxHp) parts.push(`HP +${def.stats.maxHp}`);
    if (def.stats.maxMp) parts.push(`MP +${def.stats.maxMp}`);
    if (def.stats.critChance) parts.push(`Bạo +${Math.round(def.stats.critChance * 100)}%`);
    if (def.stats.moveSpeed) parts.push(`Tốc +${def.stats.moveSpeed}`);
  }
  if (def.healHp) parts.push(`Hồi ${def.healHp} HP`);
  if (def.healMp) parts.push(`Hồi ${def.healMp} MP`);
  if (def.gainExp) parts.push(`+${def.gainExp} EXP`);
  return parts.join(' · ');
}

function renderBagSection(bagItems: InventorySlot[], selectedBagItemId: string | null): string {
  const activeSlot =
    bagItems.find((slot) => slot.itemId === selectedBagItemId) ?? bagItems[0] ?? null;
  const activeDef = activeSlot ? getItemDef(activeSlot.itemId) : undefined;
  const statsLine = formatItemStatsLine(activeDef);

  const detailBar =
    activeSlot && activeDef
      ? `<div class="bag-detail-bar">
          <div class="bag-detail-left">
            ${activeDef.iconAsset ? `<img class="item-icon" src="${activeDef.iconAsset}" alt="${activeDef.name}" />` : `<span>${activeDef.icon}</span>`}
            <div class="bag-detail-text">
              <b>${activeDef.name} <span class="jade-text">x${activeSlot.quantity}</span></b>
              ${statsLine ? `<small class="jade-text">${statsLine}</small>` : ''}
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
  selectedBagItemId: string | null = null,
  selectedSkillSlot = 0,
  hoveredSkillId: string | null = null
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
      const milestone = getEnhanceMilestoneBonus(enhLv);
      const glowStyle = milestone.glowColor ? `style="box-shadow:0 0 8px ${milestone.glowColor}55;border-color:${milestone.glowColor}"` : '';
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
      const unequipBtn = def
        ? `<button class="btn-enh" data-action="unequip-slot" data-arg="${slotKey}" title="Gỡ trang bị về túi đồ">Gỡ</button>`
        : '';
      return `<div class="equip-slot ${rarityCls} ${extraClass}" ${glowStyle}>
        ${img}
        <div class="equip-slot-text">
          <small>${label}${enhLv > 0 ? ` <b style="color:#ffd84d">+${enhLv}</b>` : ''}${roll && roll.rarity !== 'common' && rollMeta ? ` <b style="color:${rollMeta.color}">[${rollMeta.label}]</b>` : ''}</small>
          <b>${def ? def.name : 'Trống'}</b>
          ${rollSummary ? `<small class="affix-line" style="color:${rollMeta?.color ?? '#9be8d2'}">${rollSummary}</small>` : ''}
        </div>
        <div class="equip-slot-actions">${enhBtn}${reforgeBtn}${unequipBtn}</div>
      </div>`;
    };
    const setBonus = computeSetBonuses(s.equipment);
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
            <small class="stat-line" style="color:${setBonus.activeTier > 0 ? '#5cf2cb' : '#8da39d'}">${setBonus.label}</small>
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
          <b>📊 Toàn Bộ Thuộc Tính Nhân Vật:</b>
          <div class="item-row"><span>Cảnh giới & Cấp độ</span><b style="color:${s.stats.realmColor}">${s.stats.realmName} (Lv.${s.stats.level})</b></div>
          <div class="item-row"><span>Kinh nghiệm (EXP)</span><b>${s.stats.exp.toLocaleString('vi-VN')} / ${s.stats.expToNext.toLocaleString('vi-VN')}</b></div>
          <div class="item-row"><span>Sinh lực (HP)</span><b>${Math.round(s.stats.hp)} / ${s.stats.maxHp}</b></div>
          <div class="item-row"><span>Linh lực (MP)</span><b>${Math.round(s.stats.mp)} / ${s.stats.maxMp}</b></div>
          <div class="item-row"><span>Công kích (ATK)</span><b>${s.stats.attack}</b></div>
          <div class="item-row"><span>Phòng ngự (DEF)</span><b>${s.stats.defense}</b></div>
          <div class="item-row"><span>Tỉ lệ chí mạng</span><b>${Math.round(s.stats.critChance * 100)}%</b></div>
          <div class="item-row"><span>Sát thương chí mạng</span><b>${Math.round(s.stats.critMultiplier * 100)}%</b></div>
          <div class="item-row"><span>Tốc độ di chuyển</span><b>${s.stats.moveSpeed.toFixed(2)}</b></div>
          <div class="item-row"><span>Tầm đánh cơ bản</span><b>${s.stats.attackRange.toFixed(1)} m</b></div>
          <div class="item-row"><span>Tốc độ đánh</span><b>${(1 / Math.max(0.1, s.stats.attackCooldown)).toFixed(2)} đòn/s (${s.stats.attackCooldown.toFixed(2)}s)</b></div>
          <div class="item-row"><span>Hệ Ngũ Hành</span><b style="color:${ELEMENTS[s.playerElement].color}">${ELEMENTS[s.playerElement].label}</b></div>
          <div class="item-row"><span>Linh thú xuất chiến</span><b>${s.equipment.spirit_beast ? `${s.spiritBeastHp}/${s.spiritBeastMaxHp} HP` : 'Chưa mặc'}</b></div>
          <div class="item-row"><span>Tổng quái đã hạ / Tầng cao nhất</span><b>${s.kills.toLocaleString('vi-VN')} / Tầng ${s.highestUnlockedFloor}</b></div>
        </div>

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
      .filter((item) => (item.type === 'consumable' || item.id.startsWith('mount_pb_')) && typeof item.price === 'number')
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

  if (s.activePanel === 'skills') {
    const slotLabel = (idx: number) => (idx === 9 ? '0' : String(idx + 1));
    const slotBtns = Array.from({ length: 10 }, (_, slotIdx) => {
      const sid = s.equippedSkills[slotIdx];
      const sk = sid ? SKILLS.find((x) => x.id === sid) : undefined;
      const activeCls = slotIdx === selectedSkillSlot ? 'active' : '';
      return `<button class="kt-slot-btn ${activeCls}" data-action="select-skill-slot" data-arg="${slotIdx}" title="Chọn Ô ${slotLabel(slotIdx)}">
        <span class="kt-slot-key">${slotLabel(slotIdx)}</span>
        <span class="kt-slot-ic">${sk ? sk.icon : '＋'}</span>
        <span class="kt-slot-nm">${sk ? sk.name : 'Trống'}</span>
      </button>`;
    }).join('');

    const activeSkill =
      SKILLS.find((x) => x.id === hoveredSkillId) ??
      SKILLS.find((x) => x.id === s.equippedSkills[selectedSkillSlot]) ??
      SKILLS[0];
    const activeSkillLv = s.skillLevels[activeSkill.id] ?? 1;
    const activeStage = getSkillMasteryStage(activeSkillLv);
    const activeHits = getSkillHitCount(activeSkill, activeSkillLv);
    const activeUnlocked = isSkillUnlocked(activeSkill, s.stats.realmTier);
    const activeReqRealm = getRealmByTier(activeSkill.unlockRealm ?? 1).name;
    const activeElMeta = activeSkill.element ? ELEMENTS[activeSkill.element] : ELEMENTS[s.playerElement];
    const activeEquippedSlot = s.equippedSkills.indexOf(activeSkill.id);
    const activeUpgCost = getSkillUpgradeCost(activeSkill, activeSkillLv);

    const nextStageHint =
      activeSkillLv < 4
        ? 'Tiểu Thành (Cấp 4)'
        : activeSkillLv < 7
          ? 'Đại Thành (Cấp 7)'
          : activeSkillLv < 10
            ? 'Viên Mãn (Cấp 10)'
            : 'Đã Đỉnh Phong';

    const statRows: Array<[string, string]> = [
      ['Cảnh Giới Chiêu', `<span style="color:${activeStage.color}">${activeStage.name}</span>`],
      ['Mốc Kế Tiếp', nextStageHint],
      ['Hệ Ngũ Hành', `<span style="color:${activeElMeta.color}">${activeElMeta.label}</span>`],
      ['Cảnh Giới Yêu Cầu', activeReqRealm],
      ['Nội Lực (MP)', `${activeSkill.manaCost}`],
      ['Thời Gian Hồi', `${activeSkill.cooldown} giây`],
    ];
    if (activeSkill.targetType === 'self_heal') {
      statRows.push(['Hiệu Quả', `Hồi +${activeSkill.flatBonus} & 25% Sinh Lực`]);
    } else if (activeSkill.targetType === 'buff') {
      statRows.push([
        'Hộ Thể Khiên',
        `Giảm ${Math.round((activeSkill.buffDamageReducePct ?? 0) * 100)}% ST (${activeSkill.buffDuration ?? 0}s)`,
      ]);
    } else {
      statRows.push(['Số Đòn Nhảy', `${activeHits} lần`]);
      statRows.push(['Sát Thương', `${Math.round(activeSkill.damageMultiplier * 100)}% + ${activeSkill.flatBonus}`]);
      statRows.push(['Tầm Thi Triển', `${activeSkill.range}m`]);
      if ((activeSkill.projectileCount ?? 1) > 1) {
        statRows.push(['Số Tia Đạn', `${activeSkill.projectileCount} tia (Xòe ${activeSkill.spreadDeg ?? 0}°)`]);
      }
      if ((activeSkill.pierceCount ?? 0) > 0) statRows.push(['Xuyên Mục Tiêu', `${activeSkill.pierceCount} mục tiêu`]);
      if ((activeSkill.explodeRadius || activeSkill.aoeRadius) > 0) {
        statRows.push(['Phạm Vi Nổ', `${activeSkill.explodeRadius || activeSkill.aoeRadius}m`]);
      }
      if ((activeSkill.chainCount ?? 0) > 0) {
        statRows.push(['Sét Lan', `${activeSkill.chainCount} mục tiêu (${activeSkill.chainRange ?? 5}m)`]);
      }
      if ((activeSkill.castDelay ?? 0) > 0) statRows.push(['Độ Trễ Nổ', `${activeSkill.castDelay}s`]);
    }

    const detailUpgBtn =
      activeUnlocked && activeSkillLv < MAX_SKILL_LEVEL
        ? `<button class="kt-btn kt-btn-gold" data-action="upgrade-skill" data-arg="${activeSkill.id}">⬆ Tăng Cấp (${activeUpgCost} Lượng)</button>`
        : `<button class="kt-btn kt-btn-muted" disabled>${!activeUnlocked ? `🔒 Cần ${activeReqRealm}` : '★ Đã Tối Đa'}</button>`;

    const detailEquipBtn = !activeUnlocked
      ? ''
      : activeEquippedSlot >= 0
        ? `<span class="kt-equipped-tag">✓ Đang gắn Ô ${slotLabel(activeEquippedSlot)}</span>`
        : `<button class="kt-btn kt-btn-jade" data-action="equip-skill" data-arg="${activeSkill.id}">⚔ Gắn Vào Ô ${slotLabel(selectedSkillSlot)}</button>`;

    const detailPane = `<div class="kt-detail-pane" style="--el-accent:${activeElMeta.color}">
      <div class="kt-detail-head">
        <div class="kt-node-box lg">${activeSkill.icon}<span class="kt-lv-badge">${activeSkillLv}/${MAX_SKILL_LEVEL}</span></div>
        <div class="kt-detail-title">
          <h4>${activeSkill.name}</h4>
          <div class="kt-detail-sub">Cấp ${activeSkillLv}/${MAX_SKILL_LEVEL} · <b style="color:${activeStage.color}">${activeStage.name}</b> · <span style="color:${activeElMeta.color}">${activeElMeta.label}</span></div>
        </div>
      </div>
      <p class="kt-detail-desc">${activeSkill.description}</p>
      <div class="kt-stat-table">
        ${statRows.map(([k, v]) => `<div class="kt-stat-row"><span>${k}</span><b>${v}</b></div>`).join('')}
      </div>
      <div class="kt-detail-actions">${detailUpgBtn}${detailEquipBtn}</div>
    </div>`;

    const tierGroups = [1, 2, 3, 4, 5, 6, 7]
      .map((tier) => {
        const tierSkills = SKILLS.filter((sk) => (sk.unlockRealm ?? 1) === tier);
        if (tierSkills.length === 0) return '';
        const realmName = getRealmByTier(tier).name;
        const tierUnlocked = s.stats.realmTier >= tier;
        const nodesHtml = tierSkills
          .map((sk) => {
            const unlocked = isSkillUnlocked(sk, s.stats.realmTier);
            const skLv = s.skillLevels[sk.id] ?? 1;
            const skStage = getSkillMasteryStage(skLv);
            const equippedSlot = s.equippedSkills.indexOf(sk.id);
            const elMeta = sk.element ? ELEMENTS[sk.element] : ELEMENTS[s.playerElement];
            const isSelected = sk.id === activeSkill.id;
            const upgCost = getSkillUpgradeCost(sk, skLv);
            const quickUpg =
              unlocked && skLv < MAX_SKILL_LEVEL
                ? `<button class="kt-quick-plus" data-action="upgrade-skill" data-arg="${sk.id}" title="Nâng cấp (${upgCost} Lượng)">+</button>`
                : '';
            const slotBadge =
              equippedSlot >= 0 ? `<span class="kt-slot-badge">Ô${slotLabel(equippedSlot)}</span>` : '';
            const equipAction = unlocked ? `data-action="equip-skill" data-arg="${sk.id}"` : '';
            return `<div class="kt-node ${isSelected ? 'selected' : ''} ${!unlocked ? 'locked' : ''}" style="--el-accent:${elMeta.color}" data-skill-id="${sk.id}">
              <div class="kt-node-box" ${equipAction} title="${unlocked ? `Bấm để gắn vào Ô ${slotLabel(selectedSkillSlot)}` : `Cần ${realmName}`}">
                <span class="kt-node-ic">${sk.icon}</span>
                <span class="kt-lv-badge">${skLv}/${MAX_SKILL_LEVEL}</span>
                ${slotBadge}
                ${quickUpg}
              </div>
              <span class="kt-node-name">${sk.name}</span>
              <span class="kt-stage-tag" style="color:${skStage.color}">${skStage.name}</span>
            </div>`;
          })
          .join('');
        return `<div class="kt-tier-row ${tierUnlocked ? '' : 'locked'}">
          <div class="kt-tier-label">${realmName}</div>
          <div class="kt-tier-nodes">${nodesHtml}</div>
        </div>`;
      })
      .join('');

    return `<div class="panel-modal panel-wide kt-modal">
      <div class="panel-header kt-header"><h3>⚔ Võ Công · Tàng Kinh Các</h3><button class="icon-btn" data-action="panel" data-arg="none">✕</button></div>
      <div class="kt-hotbar-strip">${slotBtns}</div>
      <div class="kt-skill-layout">
        <div class="kt-tree-scroll">${tierGroups}</div>
        ${detailPane}
      </div>
    </div>`;
  }

  if (s.activePanel === 'cultivation') {
    const rows = CULTIVATION_MANUALS.map((m) => {
      const unlocked = isManualUnlocked(m, s.stats.level);
      const lvl = s.cultivation[m.id] ?? 1;
      const allowedMax = getMaxAllowedManualLevel(m, s.stats.level);
      const cost = getManualUpgradeCost(m, lvl);
      const isMax = lvl >= m.maxLevel;
      const atLevelCap = !isMax && lvl >= allowedMax;
      const pct = Math.min(100, Math.round((lvl / m.maxLevel) * 100));
      const iconHtml = m.iconAsset
        ? `<img class="item-icon" src="${m.iconAsset}" alt="${m.name}" />`
        : `<span style="font-size:20px">${m.icon}</span>`;
      const actionHtml = !unlocked
        ? `<span class="muted">Cần Lv.${m.unlockLevel ?? 1} 🔒</span>`
        : isMax
          ? '<span class="jade-text">Viên mãn</span>'
          : atLevelCap
            ? `<span class="muted">Cần Lv.${s.stats.level + 1}</span>`
            : `<button data-action="upgrade-manual" data-arg="${m.id}">Nâng ${cost}🪙</button>`;
      return `<div class="item-row item-card">
        <div class="item-row-left" style="flex:1;min-width:0">
          ${iconHtml}
          <div style="flex:1;min-width:0">
            <b>${m.categoryLabel}: ${m.name}</b> <small class="jade-text">(Cấp ${lvl}/${allowedMax} · Tối đa ${m.maxLevel})</small>
            <br/><small>${m.description}</small>
            <div class="mini-progress"><span style="width:${pct}%"></span></div>
          </div>
        </div>
        ${actionHtml}
      </div>`;
    }).join('');
    return `<div class="panel-modal panel-wide">
      <div class="panel-header"><h3>📖 Công Pháp · Tu Luyện (12 Bộ)</h3><div class="header-right">${goldPill}<button class="icon-btn" data-action="panel" data-arg="none">✕</button></div></div>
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
