import { describe, it, expect } from 'vitest';
import { getElementForMonster, getElementMultiplier } from '../../src/systems/combat/ElementSystem';
import { createFloorBossDef, getTowerFloor, isBossFloor } from '../../src/systems/tower/TowerSystem';
import monstersData from '../../data/monsters/monsters.json';
import type { MonsterDef } from '../../src/core/types';

const monsters = monstersData as MonsterDef[];

describe('ElementSystem (Ngũ Hành Tương Khắc)', () => {
  it('applies +25% advantage and -20% disadvantage multipliers', () => {
    expect(getElementMultiplier('kim', 'moc').mult).toBe(1.25);
    expect(getElementMultiplier('moc', 'kim').mult).toBe(0.8);
    expect(getElementMultiplier('hoa', 'kim').mult).toBe(1.25);
    expect(getElementMultiplier('thuy', 'hoa').mult).toBe(1.25);
    expect(getElementMultiplier('tho', 'thuy').mult).toBe(1.25);
    expect(getElementMultiplier('moc', 'tho').mult).toBe(1.25);
    expect(getElementMultiplier('kim', 'kim').mult).toBe(1.0);
  });
});

describe('Tower Floor Bosses', () => {
  it('flags every 10th floor as a boss floor and generates a stronger Boss entity', () => {
    expect(isBossFloor(9)).toBe(false);
    expect(isBossFloor(10)).toBe(true);
    expect(isBossFloor(20)).toBe(true);
    expect(getTowerFloor(10).isBossFloor).toBe(true);

    const boss = createFloorBossDef(monsters[2], getTowerFloor(10));
    expect(boss.tier).toBe('boss');
    expect(boss.defense).toBeGreaterThanOrEqual(30);
    expect(boss.drops.length).toBeGreaterThan(2);

    expect(getElementForMonster('bang_lang', 1)).toBe('thuy');
    expect(getElementForMonster('huyet_bat', 1)).toBe('hoa');
    expect(getElementForMonster('hu_khong_linh', 1)).toBe('kim');
  });
});
