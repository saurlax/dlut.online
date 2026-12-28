import type { Triangle } from "./catalog";

// A 48 cm wide player box above the step clearance. Coordinates are x, z, height.
const radius = 0.24;
const tile = 4;

function intersects(t: Triangle, x: number, z: number, foot: number) {
  const [ax, az, ay, bx, bz, by, cx, cz, cy] = t;
  if (x + radius <= Math.min(ax, bx, cx) || x - radius >= Math.max(ax, bx, cx) ||
      z + radius <= Math.min(az, bz, cz) || z - radius >= Math.max(az, bz, cz) ||
      foot + .32 >= Math.max(ay, by, cy) || foot + 1.95 <= Math.min(ay, by, cy)) return false;

  // Separating axes: box normals above, triangle normal and nine edge cross products below.
  function separates(u: number, v: number, w: number) {
    const center = x*u + z*v + (foot + 1.135)*w;
    const extent = radius*(Math.abs(u) + Math.abs(v)) + .815*Math.abs(w);
    const a = ax*u + az*v + ay*w, b = bx*u + bz*v + by*w, c = cx*u + cz*v + cy*w;
    return center + extent < Math.min(a,b,c) || center - extent > Math.max(a,b,c);
  }
  function edge(u: number, v: number, w: number) {
    return separates(0,w,-v) || separates(-w,0,u) || separates(v,-u,0);
  }
  const u = bx-ax, v = bz-az, w = by-ay, p = cx-ax, q = cz-az, r = cy-ay;
  return !separates(v*r-w*q, w*p-u*r, u*q-v*p) &&
    !edge(u,v,w) && !edge(p,q,r) && !edge(cx-bx,cz-bz,cy-by);
}

export function collisionMesh(triangles: Triangle[], width: number, height: number) {
  const columns = Math.ceil(width / tile), rows = Math.ceil(height / tile);
  const bins: Triangle[][] = [];
  for (const t of triangles) {
    const left = Math.max(0, Math.floor((Math.min(t[0],t[3],t[6])-radius)/tile));
    const right = Math.min(columns-1, Math.floor((Math.max(t[0],t[3],t[6])+radius)/tile));
    const top = Math.max(0, Math.floor((Math.min(t[1],t[4],t[7])-radius)/tile));
    const bottom = Math.min(rows-1, Math.floor((Math.max(t[1],t[4],t[7])+radius)/tile));
    for (let i = top; i <= bottom; i++) for (let j = left; j <= right; j++) {
      (bins[i*columns+j] ??= []).push(t);
    }
  }
  return (x: number, z: number, y: number) => {
    const nearby = bins[Math.floor(z/tile)*columns + Math.floor(x/tile)];
    if (nearby) for (const t of nearby) if (intersects(t,x,z,y)) return true;
    return false;
  };
}
