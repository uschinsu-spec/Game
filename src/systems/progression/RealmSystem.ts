import realmsData from '../../../data/progression/realms.json';
import type { RealmDef } from '../../core/types';

export const REALMS: RealmDef[] = realmsData as RealmDef[];
export const SUB_REALMS = ['Sơ Kỳ', 'Trung Kỳ', 'Hậu Kỳ', 'Đỉnh Phong'] as const;
export type SubRealmName = (typeof SUB_REALMS)[number];

export interface FullRealmInfo {
  realm: RealmDef;
  subRealmIndex: number; // 0..3
  subRealmName: SubRealmName;
  fullName: string; // e.g. "Trúc Cơ Hậu Kỳ"
  effectiveMult: number; // includes sub-realm multiplier
}

export function getRealmByTier(tier: number): RealmDef {
  const clamped = Math.max(1, Math.min(REALMS.length, Math.floor(tier)));
  return REALMS[clamped - 1];
}

/**
 * 7 major realms x 4 sub-realms (Sơ Kỳ, Trung Kỳ, Hậu Kỳ, Đỉnh Phong) = 28 stages.
 * Lv 1-4: Luyện Khí, Lv 5-8: Trúc Cơ, ..., Lv 25+: Đại Thừa.
 */
export function getFullRealmByLevel(level: number): FullRealmInfo {
  const safeLv = Math.max(1, Math.floor(level));
  const stageIdx = Math.min(REALMS.length * 4 - 1, safeLv - 1);
  const realmIdx = Math.floor(stageIdx / 4);
  const subIdx = stageIdx % 4;
  const realm = REALMS[realmIdx];
  const subName = SUB_REALMS[subIdx];
  const subMult = 1 + subIdx * 0.28; // Sơ 1.0x, Trung 1.28x, Hậu 1.56x, Đỉnh 1.84x

  return {
    realm,
    subRealmIndex: subIdx,
    subRealmName: subName,
    fullName: `${realm.name} ${subName}`,
    effectiveMult: Number((realm.statMult * subMult).toFixed(2)),
  };
}

export function getRealmByLevel(level: number): RealmDef {
  return getFullRealmByLevel(level).realm;
}

export function formatRealmLabel(tier: number, subIndex?: number): string {
  const r = getRealmByTier(tier);
  if (typeof subIndex === 'number' && subIndex >= 0 && subIndex < SUB_REALMS.length) {
    return `Cấp ${r.tier} · ${r.name} ${SUB_REALMS[subIndex]}`;
  }
  return `Cấp ${r.tier} · ${r.name}`;
}
