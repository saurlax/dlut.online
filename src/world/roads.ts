import { QuadraticBezierCurve, Vector2 } from "three";

// Remove sub-cell steps, keeping the points where a road actually changes direction.
function simplify(points: Vector2[]) {
  const result: Vector2[] = [];
  function split(a: number, b: number) {
    const start = points[a], end = points[b];
    const dx = end.x - start.x, dy = end.y - start.y;
    const length = Math.hypot(dx, dy);
    let farthest = 0, limit = 0.42 * length;
    for (let i = a + 1; i < b; i++) {
      const x = points[i].x - start.x, y = points[i].y - start.y;
      const error = length ? Math.abs(dx * y - dy * x) : x * x + y * y;
      if (error > limit) { limit = error; farthest = i; }
    }
    if (farthest) {
      split(a, farthest);
      split(farthest, b);
    } else result.push(start);
  }
  points.push(points[0]);
  split(0, points.length - 1);
  return result;
}

// Join tangents with quadratic arcs. Reduce the cutback at sharp intersections.
function roundCorners(line: Vector2[]) {
  const path: Vector2[] = [];
  for (let k = 0; k < line.length; k++) {
    const p = line[k];
    const incoming = line[(k + line.length - 1) % line.length].clone().sub(p);
    const outgoing = line[(k + 1) % line.length].clone().sub(p);
    const angle = incoming.angleTo(outgoing);
    const reach = Math.min(3, 0.8 / Math.cos(angle / 2));
    const a = p.clone().addScaledVector(incoming, Math.min(0.45, reach / incoming.length()));
    const b = p.clone().addScaledVector(outgoing, Math.min(0.45, reach / outgoing.length()));
    path.push(...new QuadraticBezierCurve(a, p, b).getPoints(8));
  }
  return path;
}

export function roadEdges(finish: Uint8Array, width: number, lawn: Uint8Array) {
  const height = finish.length / width;
  const sides = new Uint8Array(finish.length);
  const nx = [0, 1, 0, -1], ny = [-1, 0, 1, 0];
  const step = [-width, 1, width, -1];
  for (let i = 0; i < finish.length; i++) {
    if (finish[i] !== 0) continue;
    for (let d = 0; d < 4; d++) {
      const x = i % width + nx[d];
      if (x < 0 || x >= width || finish[i + step[d]] !== 0) sides[i] |= 1 << d;
    }
  }

  // Keep the original topology available when the walk returns to its start.
  const pending = sides.slice();

  // Store distance to the closest curb on either side of the asphalt threshold.
  function draw(a: Vector2, b: Vector2) {
    const dx = b.x - a.x, dy = b.y - a.y;
    if (!dx && !dy) return;
    const count = Math.ceil(Math.hypot(dx, dy) * 6);
    for (let j = 0; j <= count; j++) {
      const x = a.x + dx * j / count, y = a.y + dy * j / count;
      for (let z = Math.max(0, Math.ceil(y - 1.3)); z <= Math.min(height - 1, y + 1.3); z++) {
        for (let u = Math.max(0, Math.ceil(x - 1.3)); u <= Math.min(width - 1, x + 1.3); u++) {
          const i = z * width + u;
          const distance = Math.sqrt((u - x) ** 2 + (z - y) ** 2);
          if (distance < 0.8) lawn[i] = 0;
          const value = Math.round(50 * distance);
          if (finish[i] === 255 || value >= Math.abs(finish[i] - 64)) continue;
          const inside = dx * (z - y) > dy * (u - x);
          // The far side of a thin median can project past the end of an arc.
          // Only reclassify samples within half a cell of the fitted edge.
          if (value > 25 && inside !== (finish[i] < 64)) continue;
          finish[i] = inside ? 64 - value : 64 + value;
        }
      }
    }
  }

  // Traverse exposed cell sides with asphalt on the right. Diagonally touching
  // islands remain separate, including grass islands inside junctions.
  for (let start = 0; start < sides.length; start++) {
    while (pending[start]) {
      let i = start, d = 31 - Math.clz32(pending[i]);
      const ring: Vector2[] = [];
      while (pending[i] & (1 << d)) {
        pending[i] ^= 1 << d;
        ring.push(new Vector2(i % width + nx[d] / 2, Math.floor(i / width) + ny[d] / 2));
        const right = (d + 1) % 4;
        if (sides[i] & (1 << right)) d = right;
        else {
          i += step[right];
          if (!(sides[i] & (1 << d))) { i += step[d]; d = (d + 3) % 4; }
        }
      }
      if (ring.length < 12) continue;
      const n = ring.length;
      const line = simplify(ring.map((p, k) => p.clone()
        .add(ring[(k + n - 2) % n]).add(ring[(k + n - 1) % n])
        .add(ring[(k + 1) % n]).add(ring[(k + 2) % n]).multiplyScalar(0.2)));
      if (line.length < 3) continue;
      const path = roundCorners(line);
      for (let k = 0; k < path.length; k++) draw(path[k], path[(k + 1) % path.length]);
    }
  }
}
