import { collisionMesh } from "./collision.ts";
import type { Catalog } from "./catalog";
import type { Motion } from "./camera";

export type Position = { x: number; y: number; z: number };

export const jumpDuration = 700;

export function jumpHeight(remainingMs: number) {
  const t = Math.max(0, Math.min(1, remainingMs / jumpDuration));
  return 4 * 0.6 * t * (1 - t);
}

function ramp(value: number, [start, low, high, end]: number[]) {
  return Math.max(0, Math.min(1, (value - start) / (low - start), (end - value) / (end - high)));
}

export function elevationAt(map: Catalog, x: number, z: number) {
  let height = 0;
  for (const terrace of map.terraces ?? []) {
    height = Math.max(height, terrace.height * ramp(x, terrace.x) * ramp(z, terrace.z));
  }
  return height;
}

export function terrain(map: Catalog) {
  const hits = collisionMesh(map.collision ?? [], map.width, map.height);
  const cells = new Uint8Array(map.width * map.height);
  for (let i = 0; i < map.blocked.length; i += 2) cells.fill(1, map.blocked[i], map.blocked[i + 1]);

  // The grid supplies ground. A model can supply several floors at the same point.
  function floor(x: number, z: number, y = 0) {
    if (x < 0 || z < 0 || x >= map.width || z >= map.height) return;
    let foot = cells[Math.floor(z) * map.width + Math.floor(x)] ? -Infinity : 0;
    let ceiling = Infinity;
    for (const [ax, az, ay, bx, bz, by, cx, cz, cy] of map.floors ?? []) {
      if (x < Math.min(ax, bx, cx) || x > Math.max(ax, bx, cx) ||
          z < Math.min(az, bz, cz) || z > Math.max(az, bz, cz)) continue;
      const det = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
      const u = ((x - ax) * (cz - az) - (z - az) * (cx - ax)) / det;
      const v = ((z - az) * (bx - ax) - (x - ax) * (bz - az)) / det;
      if (u < -1e-7 || v < -1e-7 || u + v > 1.0000001) continue;
      const h = ay + u * (by - ay) + v * (cy - ay);
      if (h <= y + 0.32) foot = Math.max(foot, h);
      else ceiling = Math.min(ceiling, h);
    }
    if (foot >= y - 0.32 && foot <= y + 0.32 && ceiling - foot >= 1.95 &&
        !hits(x, z, foot + elevationAt(map, x, z))) return foot;
  }

  function move(p: Position, input: Motion) {
    if (!input.x && !input.z) return;
    const distance = input.ms / 1000 * (input.run ? 6.5 : 3.6);
    const steps = map.floors ? Math.max(1, Math.ceil(distance / 0.15)) : 1;
    for (let i = 0; i < steps; i++) {
      const x = p.x + input.x * distance / steps;
      const z = p.z + input.z * distance / steps;
      const across = floor(x, p.z, p.y);
      if (across !== undefined) { p.x = x; p.y = across; }
      const along = floor(p.x, z, p.y);
      if (along !== undefined) { p.z = z; p.y = along; }
    }
  }

  function elevation(x: number, z: number) {
    return elevationAt(map, x, z);
  }
  return { floor, move, elevation };
}
