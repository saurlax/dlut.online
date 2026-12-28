import { breeze, noise, snowCover, wetness } from "./atmosphere";
import * as T from "three/webgpu";

import { closeDetail } from "./surfaces";
import { cameraPosition, uniform, diffuseColor, mix, normalWorldGeometry, positionLocal, positionWorld, smoothstep, texture as sample, time, uv, vec2, vec3 } from "three/tsl";

export const canopyLight = uniform(0);
export const sunRay = uniform(new T.Vector3());
export const sunlight = uniform(0);

// Thin-sheet approximation: broad wrapped light and a forward lobe through the leaf.
export function translucency() {
  const eye = cameraPosition.sub(positionWorld).normalize();
  const normal = normalWorldGeometry;
  const back = normal.dot(eye).mul(normal.dot(sunRay)).negate().max(0);
  const forward = eye.dot(sunRay).negate().max(0).pow(5);
  return back.mul(0.46).add(forward.mul(0.78)).mul(sunlight).mul(closeDetail).mul(snowCover.oneMinus());
}

// Apply after Three multiplies the per-instance leaf tint, before lighting.
export function frost<M extends T.MeshLambertNodeMaterial | T.MeshStandardNodeMaterial>(material: M,
  surface: "spray" | "blade" | "solid" = "solid") {
  const n = normalWorldGeometry;
  const p = positionWorld.xz.add(positionWorld.y.mul(vec2(0.37, 0.64)));
  const clumps = sample(noise, p.div(3.2)).r.mul(0.34).add(sample(noise, p.div(0.68)).b.mul(0.16));
  // Sprays are two-sided crossed cards. Keep the underside green and load their upper tips.
  const facing = surface === "blade" ? uv().x.mul(0.34).add(n.y.abs().mul(0.43)) :
    surface === "spray" ? uv().y.mul(0.58).add(n.y.abs().mul(0.24)) : n.y.max(0).mul(0.8);
  const windward = n.xz.dot(breeze).clamp(-9, 9).mul(0.008);
  const exposure = facing.add(clumps).sub(windward);
  const amount = smoothstep(1.05, 1.34, exposure.add(snowCover.mul(0.86)))
    .mul(smoothstep(0, 0.16, snowCover));
  const snow = vec3(0.94, 1.07, 1.18).mul(clumps.mul(0.6).add(0.84));
  // Keep the graph visible to Three's material observer even on static branches and rocks.
  const coated = Object.assign(material, { snowNode: mix(diffuseColor.rgb, snow, amount) });
  const setup = material.setupDiffuseColor.bind(material);
  material.setupDiffuseColor = builder => {
    setup(builder);
    diffuseColor.rgb.assign(coated.snowNode);
  };
  return material;
}

// Each texture is one spray of foliage, reused at different angles throughout the grove.
export function foliage(kind: "leaf" | "willow" | "needle" | "sedge") {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  const random = T.MathUtils.seededRandom;
  random(841);
  const grass = kind === "sedge";
  const hanging = kind === "willow";
  const needle = kind === "needle";
  const count = grass ? 108 : hanging ? 24 : 40;
  for (let i = 0; i < count; i++) {
    const side = random() * 2 - 1;
    const x = 128 + side * (grass ? 45 : hanging ? 96 : 103);
    const y = 9 + 120 * random() + side ** 2 * (needle ? 104 : 45);
    const light = 140 + random() * 115;
    if (grass) {
      const root = 128 + side * 66;
      const color = ctx.createLinearGradient(0, y, 0, 256);
      color.addColorStop(0, `rgb(${light},${light},${light * 0.7})`);
      color.addColorStop(1, "#4d3926");
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(root - 4, 256);
      ctx.quadraticCurveTo(root, y, x + 145 * (random() - 0.5), y);
      ctx.quadraticCurveTo(root + 5, y, root + 4, 256);
      ctx.fill();
      continue;
    }
    const root = hanging ? x : 128;
    const base = hanging ? 0 : 244;
    const tip = hanging ? 125 + random() * 123 : y;
    const end = hanging ? x + side * 20 : x;
    ctx.strokeStyle = "#726340";
    ctx.lineWidth = hanging ? 1.4 : 2;
    ctx.beginPath();
    ctx.moveTo(root, base);
    ctx.lineTo(end, tip);
    ctx.stroke();
    for (let j = 0; j < 29; j++) {
      const t = random();
      const a = hanging ? Math.PI / 2 : Math.atan2(tip - base, end - root);
      const angle = a + Math.sign(random() - 0.5) * (0.3 + random());
      const shade = light * (0.68 + random() * 0.32);
      ctx.fillStyle = `rgb(${shade},${shade},${shade * 0.93})`;
      ctx.beginPath();
      ctx.ellipse(root + (end - root) * t + Math.cos(angle) * 11,
        base + (tip - base) * t + Math.sin(angle) * 11,
        needle ? 12 : 8, hanging ? 1.9 : needle ? 3.5 : 4.8, angle, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const texture = new T.CanvasTexture(canvas);
  // The painted grayscale is a linear multiplier for the instance tint.
  texture.colorSpace = T.NoColorSpace;
  texture.anisotropy = 4;
  const material = new T.MeshLambertNodeMaterial({ map: texture, side: T.DoubleSide, alphaTest: 0.36 });
  const phase = positionLocal.xz.dot(vec2(0.6, 0.23)).add(time.mul(1.7));
  const tip = hanging ? uv().y.oneMinus() : uv().y;
  const sway = phase.sin().mul(0.028).add(phase.mul(2.7).sin().mul(0.012));
  const bend = breeze.mul(tip.mul(tip)).mul(sway.add(0.044)).mul(0.18);
  material.positionNode = positionLocal.add(vec3(bend.x, 0, bend.y));
  material.emissiveNode = diffuseColor.rgb.mul(0.16).mul(canopyLight).mul(snowCover.oneMinus());
  return frost(material, "spray");
}

// Separate short leaf flutter from the slower, shared branch movement.
export function blades() {
  const material = new T.MeshStandardNodeMaterial({ vertexColors: true, side: T.DoubleSide });
  const phase = positionLocal.xz.dot(vec2(0.6, 0.23)).add(time.mul(1.7));
  const flutter = positionLocal.y.mul(14).add(phase.mul(4)).sin().mul(0.0018);
  const flex = uv().y;
  const load = snowCover.mul(0.075).add(wetness.mul(0.014));
  const sway = phase.sin().mul(0.005).add(0.009).add(flutter).mul(load.mul(-5).add(1));
  const bend = breeze.mul(flex.pow(2)).mul(sway);
  material.positionNode = positionLocal.add(vec3(bend.x, flex.mul(load).negate(), bend.y));
  material.roughnessNode = wetness.mul(-0.43).add(0.81);
  // Thin foliage transmits some skylight even when the visible face is in shadow.
  material.emissiveNode = diffuseColor.rgb.mul(canopyLight.mul(0.045).mul(snowCover.oneMinus()).add(translucency()));
  return frost(material, "blade");
}
