export type ElementType = 'kim' | 'moc' | 'thuy' | 'hoa' | 'tho';

export interface ElementMeta {
  id: ElementType;
  label: string;
  color: string;
  counters: ElementType;
}

export const ELEMENTS: Record<ElementType, ElementMeta> = {
  kim: { id: 'kim', label: 'Kim', color: '#ffe066', counters: 'moc' },
  moc: { id: 'moc', label: 'Mộc', color: '#69db7c', counters: 'tho' },
  tho: { id: 'tho', label: 'Thổ', color: '#d4a373', counters: 'thuy' },
  thuy: { id: 'thuy', label: 'Thủy', color: '#4dabf7', counters: 'hoa' },
  hoa: { id: 'hoa', label: 'Hỏa', color: '#ff6b6b', counters: 'kim' },
};

export const ELEMENT_LIST: ElementType[] = ['kim', 'moc', 'thuy', 'hoa', 'tho'];

/**
 * Five Elements damage multiplier (Võ Lâm Truyền Kỳ style):
 * - Advantage (attacker counters defender): 1.25 (+25%)
 * - Disadvantage (defender counters attacker): 0.80 (-20%)
 * - Neutral: 1.0
 */
export function getElementMultiplier(
  attacker: ElementType,
  defender: ElementType
): { mult: number; relation: 'advantage' | 'disadvantage' | 'neutral' } {
  if (ELEMENTS[attacker].counters === defender) {
    return { mult: 1.25, relation: 'advantage' };
  }
  if (ELEMENTS[defender].counters === attacker) {
    return { mult: 0.8, relation: 'disadvantage' };
  }
  return { mult: 1.0, relation: 'neutral' };
}

export function getElementForMonster(monsterId: string, floor: number): ElementType {
  if (monsterId === 'hac_lang') return 'tho';
  if (monsterId === 'linh_ho') return 'moc';
  if (monsterId === 'thiet_giap_yeu') return 'kim';
  return ELEMENT_LIST[(floor - 1) % ELEMENT_LIST.length];
}

export function getElementForSkill(skillId: string, fallback: ElementType): ElementType {
  if (skillId === 'ngu_kiem_thuat') return 'kim';
  if (skillId === 'thanh_lien_tran') return 'moc';
  if (skillId === 'loi_dong_thien') return 'hoa';
  if (skillId === 'hoi_xuan_phap') return 'thuy';
  return fallback;
}
