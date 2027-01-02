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

const MONSTER_ELEMENTS: Record<string, ElementType> = {
  hac_lang: 'tho',
  linh_ho: 'moc',
  thiet_giap_yeu: 'kim',
  bang_lang: 'thuy',
  huyet_bat: 'hoa',
  huyet_ma: 'hoa',
  hu_khong_linh: 'kim',
  co_vuc_thu: 'tho',
};

export function getElementForMonster(
  monsterId: string,
  floor: number,
  explicitElement?: ElementType
): ElementType {
  if (explicitElement) return explicitElement;
  return MONSTER_ELEMENTS[monsterId] ?? ELEMENT_LIST[(floor - 1) % ELEMENT_LIST.length];
}

import type { SkillDef } from '../../core/types';

export function getElementForSkill(skillOrId: SkillDef | string, fallback: ElementType): ElementType {
  if (typeof skillOrId !== 'string') {
    return skillOrId.element ?? fallback;
  }
  if (skillOrId === 'ngu_kiem_thuat') return 'kim';
  if (skillOrId === 'thanh_lien_tran') return 'moc';
  if (skillOrId === 'loi_dong_thien') return 'hoa';
  if (skillOrId === 'hoi_xuan_phap') return 'thuy';
  return fallback;
}
