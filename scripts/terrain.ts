type Surface = [material: number, points: [number, number][]];

export type Terrain = {
  ground: Surface[];
  roads: Surface[];
};

export function materialRuns(width: number, height: number, materials: string[], terrain: Terrain) {
  const outside = materials.indexOf("outside");
  if (outside < 0) throw new Error("Ground must include an outside material");
  const grid = new Uint8Array(width * height).fill(outside);
  const paintable = materials.map(name => name === "grass" || name === "woodland");

  // Intersect polygon edges with the centers of one-meter map rows.
  function paint([material, points]: Surface, overlay: boolean) {
    let top = height, bottom = 0;
    for (const [, z] of points) {
      top = Math.min(top, Math.ceil(z - 0.5));
      bottom = Math.max(bottom, Math.ceil(z - 0.5));
    }
    for (let row = Math.max(0, top); row < Math.min(height, bottom); row++) {
      const z = row + 0.5;
      const hits: number[] = [];
      let [x0, z0] = points[points.length - 1];
      for (const [x1, z1] of points) {
        if ((z0 > z) !== (z1 > z)) hits.push(Math.ceil(x0 + (z - z0) * (x1 - x0) / (z1 - z0) - 0.5));
        x0 = x1;
        z0 = z1;
      }
      hits.sort((a, b) => a - b);
      for (let j = 1; j < hits.length; j += 2) {
        const start = row * width + Math.max(0, hits[j - 1]);
        const end = row * width + Math.min(width, hits[j]);
        if (start >= end) continue;
        if (!overlay) grid.fill(material, start, end);
        else for (let i = start; i < end; i++) {
          if (paintable[grid[i]]) grid[i] = material;
        }
      }
    }
  }

  for (const face of terrain.ground) paint(face, false);
  for (const face of terrain.roads) paint(face, true);
  const runs: number[] = [];
  for (let start = 0; start < grid.length;) {
    let end = start + 1;
    while (end < grid.length && grid[end] === grid[start]) end++;
    runs.push(end - start, grid[start]);
    start = end;
  }
  return runs;
}
