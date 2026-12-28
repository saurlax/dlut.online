import type { Catalog } from "./catalog";
import type { Motion } from "./camera";

export type Position = { x: number; z: number };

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
  const cells = new Uint8Array(map.width * map.height);
  for (let i = 0; i < map.blocked.length; i += 2) cells.fill(1, map.blocked[i], map.blocked[i + 1]);
  function open(x: number, z: number) {
    return x >= 0 && z >= 0 && x < map.width && z < map.height &&
      !cells[Math.floor(z) * map.width + Math.floor(x)];
  }
  function move(p: Position, input: Motion) {
    const step = input.ms / 1000 * (input.run ? 6.5 : 3.6);
    const x = p.x + input.x * step;
    const z = p.z + input.z * step;
    if (open(x, p.z)) p.x = x;
    if (open(p.x, z)) p.z = z;
  }
  function elevation(x: number, z: number) {
    return elevationAt(map, x, z);
  }
  return { open, move, elevation };
}
