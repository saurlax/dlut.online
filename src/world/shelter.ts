import * as T from "three/webgpu";
import { smoothstep, texture, uniform } from "three/tsl";
import type { Catalog } from "./catalog";
import { Grove } from "./trees";

// A local height mask covers the 24 m precipitation volume with a margin for walking.
// Red stores the top elevation in half-metres, green the fraction intercepted.
export function shelter(map: Catalog, scene: T.Scene) {
  const span = 32;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  const mask = new T.CanvasTexture(canvas);
  mask.flipY = mask.generateMipmaps = false;
  mask.minFilter = T.LinearFilter;
  const origin = uniform(new T.Vector2());
  const roofs = map.buildings.map(building => {
    const shape = new Path2D();
    for (const ring of [building.footprint, ...(building.holes ?? [])]) {
      ring.forEach(([x, z], i) => i ? shape.lineTo(x, z) : shape.moveTo(x, z));
      shape.closePath();
    }
    const bounds = new T.Box2().setFromPoints(building.footprint.map(([x, z]) => new T.Vector2(x, z)));
    return { shape, bounds, height: building.height };
  });
  const area = new T.Box2();
  let last = -Infinity;
  function update(eye: T.Vector3, elapsed: number) {
    if (elapsed - last < 0.65 && Math.abs(eye.x - origin.value.x - span / 2) < 3 &&
        Math.abs(eye.z - origin.value.y - span / 2) < 3) return;
    last = elapsed;
    const x = Math.floor(eye.x) - span / 2, z = Math.floor(eye.z) - span / 2;
    origin.value.set(x, z);
    area.min.set(x, z);
    area.max.set(x + span, z + span);
    ctx.setTransform(8, 0, 0, 8, -x * 8, -z * 8);
    ctx.clearRect(x, z, span, span);
    // Channel-wise maxima keep overlapping crowns from punching holes in each other.
    ctx.globalCompositeOperation = "lighten";
    for (const node of scene.children) {
      if (!(node instanceof Grove)) continue;
      for (const crown of node.crowns) {
        const r = crown.radius;
        if (crown.x < x-r || crown.z < z-r || crown.x > x+span+r || crown.z > z+span+r) continue;
        const shade = ctx.createRadialGradient(crown.x, crown.z, r * 0.34, crown.x, crown.z, r);
        shade.addColorStop(0, `rgb(${Math.round(crown.top * 2)},225,0)`);
        shade.addColorStop(1, `rgb(${Math.round(crown.top * 2)},0,0)`);
        ctx.fillStyle = shade;
        ctx.beginPath();
        ctx.arc(crown.x, crown.z, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    for (const roof of roofs) {
      if (!area.intersectsBox(roof.bounds)) continue;
      ctx.fillStyle = `rgb(${Math.round(roof.height * 2)},255,0)`;
      ctx.fill(roof.shape, "evenodd");
    }
    mask.needsUpdate = true;
  }
  function exposure(point: T.Node<"vec3">) {
    const cover = texture(mask, point.xz.sub(origin).div(span));
    const below = smoothstep(-0.3, 0.3, cover.r.mul(127.5).sub(point.y));
    return below.mul(cover.g).oneMinus();
  }
  return { update, exposure };
}
