import type { Building } from "../src/world/catalog.ts";

type Terrain = {
  width: number; height: number;
  materials: string[]; materialRuns: number[];
  collision?: unknown[];
  buildings: Pick<Building, "footprint" | "holes">[];
};

// Sample cell centers. Even-odd intersections leave inner courtyards open.
export function blockedCells(map: Terrain) {
  const { width, height, materialRuns, materials } = map;
  const solid = new Uint8Array(width * height);
  let offset = 0;
  for (let i = 0; i < materialRuns.length; i += 2) {
    const end = offset + materialRuns[i];
    const name = materials[materialRuns[i + 1]];
    if (name === "water" || (name === "outside" && !map.collision)) solid.fill(1, offset, end);
    offset = end;
  }

  for (const { footprint, holes } of map.buildings) {
    const rings = [footprint, ...(holes ?? [])];
    const zs = footprint.map(p => p[1]);
    const bottom = Math.min(height, Math.ceil(Math.max(...zs)));
    for (let row = Math.max(0, Math.floor(Math.min(...zs))); row < bottom; row++) {
      const z = row + 0.5;
      const hits: number[] = [];
      for (const ring of rings) {
        let [x0, z0] = ring[ring.length - 1];
        for (const [x1, z1] of ring) {
          if ((z0 > z) !== (z1 > z)) hits.push(x0 + (x1 - x0) * (z - z0) / (z1 - z0));
          x0 = x1;
          z0 = z1;
        }
      }
      hits.sort((a, b) => a - b);
      for (let i = 0; i < hits.length; i += 2) {
        const left = Math.max(0, Math.round(hits[i]));
        const right = Math.min(width, Math.round(hits[i + 1]));
        if (left < right) solid.fill(1, row * width + left, row * width + right);
      }
    }
  }
  // Store half-open intervals, shared by server collision and client prediction.
  const blocked: number[] = [];
  let start = 0;
  while ((start = solid.indexOf(1, start)) >= 0) {
    const end = solid.indexOf(0, start);
    blocked.push(start, end < 0 ? solid.length : end);
    if (end < 0) break;
    start = end;
  }
  return blocked;
}
