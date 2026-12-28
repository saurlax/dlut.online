import * as T from "three/webgpu";
import { materialColor, materialEmissive, positionWorld, smoothstep, texture as sample, vec2, vec3 } from "three/tsl";
import type { Catalog } from "./catalog";

// Bake overlapping pools once, keeping the cost independent of the number of streetlights.
export function streetlights(map: Catalog, strength: T.UniformNode<"float">) {
  if (!map.lamps?.length) return;
  const canvas = document.createElement("canvas");
  canvas.width = map.width;
  canvas.height = map.height;
  const ctx = canvas.getContext("2d")!;
  ctx.globalCompositeOperation = "lighter";
  for (const [x, z] of map.lamps) {
    const pool = ctx.createRadialGradient(x, z, 0, x, z, 15);
    pool.addColorStop(0, "#fff");
    pool.addColorStop(0.38, "#999");
    pool.addColorStop(1, "#000");
    ctx.fillStyle = pool;
    ctx.fillRect(x - 15, z - 15, 30, 30);
  }
  const texture = new T.CanvasTexture(canvas);
  texture.flipY = false;
  const size = vec2(map.width, map.height);
  const lit = new WeakSet<T.MeshStandardNodeMaterial>();
  return (material: T.MeshStandardNodeMaterial) => {
    if (lit.has(material)) return;
    lit.add(material);
    if (material.name === "Lamp diffuser") {
      material.emissive.set(0xffdaa2);
      material.emissiveIntensity = 28;
    }
    const pool = sample(texture, positionWorld.xz.div(size)).r;
    const falloff = smoothstep(2.5, 9, positionWorld.y).oneMinus();
    const paint = material.colorNode ? (material.colorNode as T.Node<"vec4">).rgb : materialColor;
    const glow = paint.mul(vec3(1.42, 0.99, 0.65)).mul(pool).mul(falloff).mul(paint.g.mul(0.44).oneMinus());
    const base = material.name === "Lamp diffuser" ? materialEmissive.mul(strength) : materialEmissive;
    material.emissiveNode = base.add(glow.mul(strength));
  };
}

export type Streetlights = ReturnType<typeof streetlights>;
