import * as T from "three/webgpu";
import { relief } from "./surfaces";
import { float, normalMap, parallaxDirection, mix, positionWorld, smoothstep, texture, uv, vec2, vec3 } from "three/tsl";
import { noise, snowCover, wetness } from "./atmosphere";
import { frost } from "./foliage";

// Periodic warped ridges form long fissures. A second, shorter grain breaks up the plates.
function barkMaps() {
  const size = 512;
  const random = T.MathUtils.seededRandom;
  random(3011);
  const grid = Float32Array.from({ length: size * size }, () => random() - 0.5);
  const at = (x: number, y: number) => (y & (size - 1)) * size + (x & (size - 1));
  const lerp = T.MathUtils.lerp;
  function grain(u: number, v: number, nx: number, ny: number) {
    const x = Math.floor(u * nx), y = Math.floor(v * ny);
    const a = T.MathUtils.smoothstep(u * nx - x, 0, 1), b = T.MathUtils.smoothstep(v * ny - y, 0, 1);
    const point = (i: number, j: number) => grid[at((i + nx) % nx, (j + ny) % ny)];
    return lerp(lerp(point(x, y), point(x + 1, y), a), lerp(point(x, y + 1), point(x + 1, y + 1), a), b);
  }
  const height = new Float32Array(grid.length);
  const color = new Uint8Array(grid.length * 4), normal = new Uint8Array(color.length);
  for (let i = 0; i < grid.length; i++) {
    const u = i % size / size, v = Math.floor(i / size) / size;
    const x = u + grain(u, v, 7, 4) * 0.044 + grain(u, v, 23, 13) * 0.014;
    const fissure = Math.abs(grain(x, v, 26, 5) + grain(x, v, 61, 12) * 0.24);
    const ridge = T.MathUtils.smoothstep(fissure, 0, 0.16);
    const flakes = grain(x, v, 88, 35) * 0.36 + grain(x, v, 154, 126) * 0.24 + grid[i] * 0.13;
    height[i] = ridge * 0.54 + flakes + grain(x, v, 48, 9) * 0.31;
    const light = T.MathUtils.clamp(0.49 + height[i] * 0.97 + grain(u, v, 5, 6) * 0.32, 0.1, 1.85);
    color.set([137 * light, 112 * light, 88 * light, 255], i * 4);
  }
  const n = new T.Vector3();
  for (let i = 0; i < grid.length; i++) {
    const x = i % size, y = Math.floor(i / size);
    n.set(height[at(x - 1, y)] - height[at(x + 1, y)], height[at(x, y - 1)] - height[at(x, y + 1)], 0.57).normalize();
    normal.set([128 + n.x * 127, 128 + n.y * 127, 128 + n.z * 127, 255], i * 4);
  }
  function tile(data: Uint8Array) {
    const map = new T.DataTexture(data, size, size);
    map.wrapS = map.wrapT = T.RepeatWrapping;
    map.magFilter = T.LinearFilter;
    map.minFilter = T.LinearMipmapLinearFilter;
    map.generateMipmaps = true;
    map.anisotropy = 4;
    map.needsUpdate = true;
    return map;
  }
  const map = tile(color);
  map.colorSpace = T.SRGBColorSpace;
  return { map, normalMap: tile(normal) };
}

const maps = barkMaps();

export function barkMaterial(trunk = false) {
  const material = new T.MeshStandardNodeMaterial(maps);
  const wet = wetness.mul(snowCover.oneMinus());
  const ray = parallaxDirection as T.Node<"vec3">;
  const coords = trunk ? relief(uv(), ray.xy.mul(0.012).div(ray.z.abs().max(0.25)),
    p => texture(maps.map, p).level(float(0)).r.mul(3).clamp()) : uv();
  if (trunk) material.normalNode = normalMap(texture(maps.normalMap, coords));
  let albedo = texture(maps.map, coords).rgb;
  if (trunk) {
    const p = positionWorld.xz.add(positionWorld.y.mul(vec2(0.72, -0.41)));
    const flecks = texture(noise, p.mul(1.9)).g;
    const moss = smoothstep(0.62, 0.81, texture(noise, p.div(2.8)).r.mul(0.62)
      .add(flecks.mul(0.38)).add(uv().y.mul(-2.8).exp().mul(0.34)));
    const fine = texture(maps.map, coords.mul(vec2(4, 5))).r;
    albedo = mix(albedo, vec3(0.113, 0.141, 0.052), moss.mul(0.76)).mul(fine.mul(1.7).add(0.78));
  }
  material.colorNode = albedo.mul(wet.mul(-0.38).add(1));
  material.roughnessNode = wet.mul(-0.43).add(0.92);
  return frost(material);
}

// Flared, lobed root collar narrowing into an irregular shaft.
export function trunkGeometry() {
  const geometry = new T.CylinderGeometry(0.24, 1, 1, 16, 10);
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), z = position.getZ(i);
    const y = position.getY(i) + 0.5;
    const a = Math.atan2(x, z);
    const scale = 1 + Math.cos(7 * a + y * 3) * 0.055 + (0.57 + Math.sin(5 * a) * 0.36) * Math.exp(-y * 27);
    position.setX(i, x * scale + 0.19 * Math.sin(y * 7));
    position.setZ(i, z * scale + 0.22 * Math.sin(y * 4));
    uv.setY(i, uv.getY(i) * 4);
  }
  geometry.computeVertexNormals();
  return geometry;
}
