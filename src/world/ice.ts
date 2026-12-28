import * as T from "three/webgpu";
import { cameraPosition, Fn, If, mix, positionWorld, smoothstep, texture, vec2, vec3 } from "three/tsl";
import { lakeFreeze, mist, noise, snowCover } from "./atmosphere";

// Two-pass chamfer distance in thirds of a metre, saturated at 85 m offshore.
function shoreMap({ data, width, height }: T.DataTexture["image"]) {
  const d = new Uint8Array(width * height);
  for (let i = 0; i < d.length; i++) if (data![i * 4 + 3] === 0) d[i] = 255;
  for (const step of [1, -1]) {
    const row = width * step;
    for (let i = step === 1 ? 0 : d.length - 1; i >= 0 && i < d.length; i += step) {
      if (!d[i]) continue;
      const x = i % width;
      if (!x || x === width - 1 || i < width || i >= d.length - width) {
        d[i] = 3;
        continue;
      }
      d[i] = Math.min(d[i], d[i - step] + 3, d[i - row] + 3,
        d[i - row - 1] + 4, d[i - row + 1] + 4);
    }
  }
  const map = new T.DataTexture(d, width, height, T.RedFormat);
  map.magFilter = map.minFilter = T.LinearFilter;
  map.needsUpdate = true;
  return map;
}

// Red holds branching stress fractures, green the bubbles deeper in the ice.
function inclusions() {
  const canvas = document.createElement("canvas");
  const size = 1024;
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  let seed = 9817;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  ctx.fillStyle = "black";
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = "lighter";
  function crack(x: number, y: number, angle: number, width: number, count: number) {
    for (let j = 0; j < count; j++) {
      const length = 6 + random() * 27;
      angle += (random() - 0.5) * 0.55;
      const dx = Math.cos(angle) * length, dy = Math.sin(angle) * length;
      ctx.beginPath();
      for (const u of [x, x > size / 2 ? x - size : x + size]) {
        for (const v of [y, y > size / 2 ? y - size : y + size]) {
          ctx.moveTo(u, v);
          ctx.lineTo(u + dx, v + dy);
        }
      }
      ctx.lineWidth = width * (1 - j / count) + 0.45;
      ctx.strokeStyle = "rgba(255,0,0,0.73)";
      ctx.stroke();
      ctx.lineWidth *= 4;
      ctx.strokeStyle = "rgba(255,0,0,0.1)";
      ctx.stroke();
      x = (x + dx + size) % size;
      y = (y + dy + size) % size;
      if (width > 0.65 && random() < 0.18) crack(x, y, angle + (random() < 0.5 ? -1 : 1), width * 0.45, 9);
    }
  }
  for (let i = 0; i < 24; i++) crack(random() * size, random() * size, random() * 6.28, 1.8, 23);
  for (let i = 0; i < 130; i++) {
    const x = random() * size, y = random() * size;
    for (let j = 0; j < 15; j++) {
      ctx.beginPath();
      ctx.arc(x + random() * 46, y + random() * 46, random() ** 3 * 4 + 0.55, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(0,255,0,0.35)";
      ctx.fill();
      ctx.lineWidth = 0.9;
      ctx.strokeStyle = "rgba(0,255,0,0.65)";
      ctx.stroke();
    }
  }
  const atlas = new T.CanvasTexture(canvas);
  atlas.wrapS = atlas.wrapT = T.RepeatWrapping;
  atlas.anisotropy = 4;
  return atlas;
}

export function winterLake(land: T.DataTexture, water: T.Node<"vec3">, rings: T.Node<"float">) {
  const shore = shoreMap(land.image);
  const atlas = inclusions();
  return Fn(() => {
    const result = water.add(rings.mul(0.19)).toVar();
    If(lakeFreeze.greaterThan(0), () => {
      const p = positionWorld.xz;
      const distance = texture(shore, p.div(vec2(shore.image.width, shore.image.height))).r;
      const large = texture(noise, p.div(29)).r;
      const fine = texture(noise, p.div(3.7)).g;
      const grain = texture(noise, p.mul(1.6)).b;
      const edge = distance.mul(0.78).add(large.mul(0.13)).add(fine.mul(0.06)).add(grain.mul(0.02));
      const ice = smoothstep(-0.016, 0.016, lakeFreeze.sub(edge));
      const rim = ice.mul(ice.oneMinus()).mul(2.6);
      const eye = cameraPosition.sub(positionWorld).normalize();
      const fresnel = eye.y.abs().oneMinus().pow(4);
      const uv = p.div(7).add(fine.mul(0.006));
      const cracks = texture(atlas, uv).r;
      const deep = texture(atlas, uv.add(eye.xz.mul(0.012))).g;
      const stress = texture(atlas, uv.yx.mul(vec2(0.48, -0.48))).r;
      const frost = smoothstep(0.27, 0.85, large.mul(0.62).add(fine.mul(0.38)));
      const body = mix(vec3(0.022, 0.11, 0.19), vec3(0.32, 0.64, 0.81), frost)
        .add(cracks.mul(1.1)).add(stress.mul(0.85)).add(deep.mul(0.65)).add(rim);
      const glaze = mix(body.mul(mist), water, fresnel.mul(0.62).add(0.12));
      const streaks = texture(noise, p.div(vec2(12, 2.4)).add(large.mul(0.17))).b;
      const drift = large.mul(0.42).add(fine.mul(0.22)).add(grain.mul(0.1)).add(streaks.mul(0.26));
      const powder = smoothstep(0.87, 1.04, drift.add(snowCover.mul(0.62))).mul(smoothstep(0, 0.25, snowCover));
      const white = vec3(0.85, 0.97, 1.08).mul(mist).mul(grain.mul(0.28).add(0.84));
      result.assign(mix(result, mix(glaze, white, powder), ice));
    });
    return result;
  })();
}
