import * as T from "three";

export const windTime = { value: 0 };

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
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new T.MeshLambertMaterial({ map: texture, side: T.DoubleSide, alphaTest: 0.36 });
  material.onBeforeCompile = shader => {
    shader.uniforms.windTime = windTime;
    shader.uniforms.hanging = { value: hanging };
    shader.vertexShader = `uniform float windTime;
      uniform bool hanging;
      ` + shader.vertexShader.replace("#include <begin_vertex>", `
        #include <begin_vertex>
        float phase = dot(instanceMatrix[3].xz, vec2(0.6, 0.23)) + windTime * 1.7;
        float tip = hanging ? 1.0 - uv.y : uv.y;
        transformed.x += tip * tip * (0.028 * sin(phase) + 0.012 * sin(phase * 2.7));
      `);
  };
  return material;
}
