import type { Catalog } from "./catalog";
import type { Motion } from "./camera";

export type Position = { x: number; z: number };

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
  return { open, move };
}
