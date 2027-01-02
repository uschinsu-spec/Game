import { describe, expect, it } from 'vitest';
import { GridPathfinder } from '../../src/world/Pathfinder';

describe('GridPathfinder', () => {
  it('finds a straight path in open space', () => {
    const pf = new GridPathfinder(10, 2, () => false);
    const path = pf.findPath(-4, -4, 4, 4);
    expect(path.length).toBeGreaterThan(0);
    expect(path[path.length - 1]).toEqual({ x: 4, z: 4 });
  });

  it('detours around a vertical wall obstacle', () => {
    const pf = new GridPathfinder(12, 2, (x, z) => Math.abs(x) < 1.2 && Math.abs(z) < 5);
    const path = pf.findPath(-6, 0, 6, 0);
    expect(path.length).toBeGreaterThan(1);
    expect(path[path.length - 1]).toEqual({ x: 6, z: 0 });
    // Ensure detour goes around the wall (|z| > 4 at some waypoint)
    const detoured = path.some((p) => Math.abs(p.z) >= 4);
    expect(detoured).toBe(true);
  });

  it('returns empty array when target is completely walled off', () => {
    const pf = new GridPathfinder(10, 2, (x, z) => {
      const dist = Math.hypot(x - 6, z - 6);
      return dist > 2.2 && dist < 5.5;
    });
    const path = pf.findPath(-6, -6, 6, 6, 120);
    expect(path).toEqual([]);
  });
});