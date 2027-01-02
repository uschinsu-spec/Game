export interface GridPoint {
  x: number;
  z: number;
}

interface AStarNode {
  gx: number;
  gz: number;
  g: number;
  f: number;
  parent: AStarNode | null;
}

const DIRS: ReadonlyArray<{ dx: number; dz: number; cost: number }> = [
  { dx: 1, dz: 0, cost: 1 },
  { dx: -1, dz: 0, cost: 1 },
  { dx: 0, dz: 1, cost: 1 },
  { dx: 0, dz: -1, cost: 1 },
  { dx: 1, dz: 1, cost: Math.SQRT2 },
  { dx: 1, dz: -1, cost: Math.SQRT2 },
  { dx: -1, dz: 1, cost: Math.SQRT2 },
  { dx: -1, dz: -1, cost: Math.SQRT2 },
];

/**
 * Lightweight 8-directional A* grid pathfinder (zero Three.js dependencies).
 * Designed for coarse mobile-friendly navigation (e.g., cellSize = 2.0m).
 */
export class GridPathfinder {
  private readonly cols: number;
  private readonly rows: number;
  private readonly minX: number;
  private readonly minZ: number;
  private readonly blocked: Uint8Array;

  constructor(
    public readonly halfSize: number,
    public readonly cellSize: number,
    isBlockedWorld: (wx: number, wz: number) => boolean
  ) {
    this.minX = -halfSize;
    this.minZ = -halfSize;
    this.cols = Math.ceil((halfSize * 2) / cellSize);
    this.rows = Math.ceil((halfSize * 2) / cellSize);
    this.blocked = new Uint8Array(this.cols * this.rows);

    for (let gz = 0; gz < this.rows; gz++) {
      for (let gx = 0; gx < this.cols; gx++) {
        const w = this.gridToWorld(gx, gz);
        if (isBlockedWorld(w.x, w.z)) {
          this.blocked[gz * this.cols + gx] = 1;
        }
      }
    }
  }

  private worldToGrid(wx: number, wz: number): { gx: number; gz: number } {
    const gx = Math.max(0, Math.min(this.cols - 1, Math.floor((wx - this.minX) / this.cellSize)));
    const gz = Math.max(0, Math.min(this.rows - 1, Math.floor((wz - this.minZ) / this.cellSize)));
    return { gx, gz };
  }

  private gridToWorld(gx: number, gz: number): GridPoint {
    return {
      x: this.minX + (gx + 0.5) * this.cellSize,
      z: this.minZ + (gz + 0.5) * this.cellSize,
    };
  }

  private isWalkable(gx: number, gz: number): boolean {
    if (gx < 0 || gz < 0 || gx >= this.cols || gz >= this.rows) return false;
    return this.blocked[gz * this.cols + gx] === 0;
  }

  private heuristic(ax: number, az: number, bx: number, bz: number): number {
    const dx = Math.abs(ax - bx);
    const dz = Math.abs(az - bz);
    return dx + dz + (Math.SQRT2 - 2) * Math.min(dx, dz);
  }

  private findNearestWalkable(gx: number, gz: number): { gx: number; gz: number } | null {
    if (this.isWalkable(gx, gz)) return { gx, gz };
    for (let r = 1; r <= 3; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          if (this.isWalkable(gx + dx, gz + dz)) return { gx: gx + dx, gz: gz + dz };
        }
      }
    }
    return null;
  }

  public findPath(startX: number, startZ: number, goalX: number, goalZ: number, maxIterations = 600): GridPoint[] {
    const sRaw = this.worldToGrid(startX, startZ);
    const gRaw = this.worldToGrid(goalX, goalZ);
    if (sRaw.gx === gRaw.gx && sRaw.gz === gRaw.gz) {
      return [{ x: goalX, z: goalZ }];
    }

    const start = this.findNearestWalkable(sRaw.gx, sRaw.gz);
    const goal = this.findNearestWalkable(gRaw.gx, gRaw.gz);
    if (!start || !goal) return [];

    const total = this.cols * this.rows;
    const closed = new Uint8Array(total);
    const bestG = new Float32Array(total);
    bestG.fill(Infinity);

    const open: AStarNode[] = [
      {
        gx: start.gx,
        gz: start.gz,
        g: 0,
        f: this.heuristic(start.gx, start.gz, goal.gx, goal.gz),
        parent: null,
      },
    ];
    bestG[start.gz * this.cols + start.gx] = 0;

    let iterations = 0;
    while (open.length > 0 && iterations++ < maxIterations) {
      let bestIdx = 0;
      for (let i = 1; i < open.length; i++) {
        if (open[i].f < open[bestIdx].f) bestIdx = i;
      }
      const cur = open.splice(bestIdx, 1)[0];
      const curKey = cur.gz * this.cols + cur.gx;
      if (closed[curKey]) continue;
      closed[curKey] = 1;

      if (cur.gx === goal.gx && cur.gz === goal.gz) {
        return this.reconstruct(cur, goalX, goalZ);
      }

      for (let i = 0; i < DIRS.length; i++) {
        const d = DIRS[i];
        const nx = cur.gx + d.dx;
        const nz = cur.gz + d.dz;
        if (!this.isWalkable(nx, nz)) continue;

        // Prevent diagonal corner cutting through blocked tiles
        if (d.dx !== 0 && d.dz !== 0) {
          if (!this.isWalkable(cur.gx + d.dx, cur.gz) || !this.isWalkable(cur.gx, cur.gz + d.dz)) {
            continue;
          }
        }

        const nKey = nz * this.cols + nx;
        if (closed[nKey]) continue;
        const ng = cur.g + d.cost;
        if (ng < bestG[nKey]) {
          bestG[nKey] = ng;
          open.push({
            gx: nx,
            gz: nz,
            g: ng,
            f: ng + this.heuristic(nx, nz, goal.gx, goal.gz),
            parent: cur,
          });
        }
      }
    }

    return [];
  }

  private reconstruct(endNode: AStarNode, goalX: number, goalZ: number): GridPoint[] {
    const raw: Array<{ gx: number; gz: number }> = [];
    let cur: AStarNode | null = endNode;
    while (cur) {
      raw.push({ gx: cur.gx, gz: cur.gz });
      cur = cur.parent;
    }
    raw.reverse();
    if (raw.length <= 1) return [{ x: goalX, z: goalZ }];

    // Simplify colinear intermediate waypoints
    const waypoints: GridPoint[] = [];
    let prevDx = 0;
    let prevDz = 0;
    for (let i = 1; i < raw.length; i++) {
      const dx = raw[i].gx - raw[i - 1].gx;
      const dz = raw[i].gz - raw[i - 1].gz;
      if (i < raw.length - 1 && dx === prevDx && dz === prevDz) {
        continue;
      }
      prevDx = dx;
      prevDz = dz;
      waypoints.push(this.gridToWorld(raw[i].gx, raw[i].gz));
    }
    // Snap final waypoint to exact goal position
    if (waypoints.length > 0) {
      waypoints[waypoints.length - 1] = { x: goalX, z: goalZ };
    }
    return waypoints;
  }
}