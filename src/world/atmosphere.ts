import { cloudUV, volumes } from "./volume";
import * as T from "three/webgpu";
import { cameraPosition, getViewPosition, uv, mix, positionWorld, smoothstep, texture, uniform, vec2, vec3, vec4 } from "three/tsl";
import type { SkyMesh } from "three/addons/objects/SkyMesh.js";
import type { SkyState } from "../weather";

export const snowCover = uniform(0);
export const lakeFreeze = uniform(0);
export const breeze = uniform(new T.Vector2());
export const wetness = uniform(0);
export const rainfall = uniform(0);
export const dampSoil = uniform(0);
export const mist = uniform(new T.Color());
export const density = uniform(0.001);

// Periodic multi-octave noise. Filtering the atlas avoids aliasing at grazing angles.
function weatherNoise() {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  const fade = (v: number) => v * v * (3 - 2 * v);
  const lerp = T.MathUtils.lerp;
  const random = T.MathUtils.seededRandom;
  random(327);
  for (let channel = 0; channel < 3; channel++) {
    const values = new Float32Array(size * size);
    for (let n = 4; n <= 128; n *= 2) {
      const grid = Float32Array.from({ length: n * n }, () => random() - 0.5);
      const at = (x: number, y: number) => grid[(y % n) * n + (x % n)];
      for (let i = 0; i < values.length; i++) {
        const u = (i % size) * n / size, v = Math.floor(i / size) * n / size;
        const x = Math.floor(u), y = Math.floor(v), f = fade(u - x);
        values[i] += lerp(lerp(at(x, y), at(x + 1, y), f),
          lerp(at(x, y + 1), at(x + 1, y + 1), f), fade(v - y)) * (4 / n) ** 0.76;
      }
    }
    for (let i = 0; i < values.length; i++) data[4 * i + channel] = T.MathUtils.clamp(128 + values[i] * 176, 0, 255);
  }
  for (let i = 3; i < data.length; i += 4) data[i] = random() * 256;
  const atlas = new T.DataTexture(data, size, size);
  atlas.wrapS = atlas.wrapT = T.RepeatWrapping;
  atlas.magFilter = T.LinearFilter;
  atlas.minFilter = T.LinearMipmapLinearFilter;
  atlas.generateMipmaps = true;
  atlas.needsUpdate = true;
  return atlas;
}

export const noise = weatherNoise();

export function skyLayers(sky: SkyMesh, camera: T.Camera, light: T.DirectionalLight, center: T.Vector3) {
  const ray = positionWorld.sub(cameraPosition).normalize();
  const day = uniform(1), convection = uniform(0);
  const moon = uniform(new T.Vector3());
  const cloudTint = uniform(new T.Color());
  const layers = [0, 1, 2].map(() => ({ cover: uniform(0), offset: uniform(new T.Vector2()) }));
  const inverseProjection = uniform(camera.projectionMatrixInverse);
  const viewToWorld = uniform(camera.matrixWorld);
  let volume: ReturnType<typeof volumes> | undefined;
  const decks = new Map<boolean, ReturnType<typeof volumes>>();
  let dirty = true;
  // Integrate the denser ground layer separately after reflections. A shared depth
  // reconstruction keeps the extra noise lookup out of every transparent fragment.
  function groundFog(color: T.Node<"vec3">, depth: T.Node<"float">) {
    const view = getViewPosition(uv(), depth, inverseProjection);
    if (volume) {
      const segment = viewToWorld.mul(vec4(view, 0)).xyz;
      const veiled = volume.fog(color, viewToWorld.mul(vec4(0, 0, 0, 1)).xyz, segment, density, mist);
      return depth.lessThan(1).select(veiled, color);
    }
    const midpoint = viewToWorld.mul(vec4(view.mul(0.5), 1)).xyz;
    const bank = texture(noise, midpoint.xz.div(130).add(layers[0].offset.mul(6))).g;
    const low = smoothstep(1, 32, midpoint.y).oneMinus();
    const distance = view.length().mul(density);
    const optical = distance.mul(bank.mul(0.85).add(0.34)).mul(low);
    const mask = optical.mul(optical).negate().exp().oneMinus().mul(depth.lessThan(1).select(1, 0));
    return mix(color, mist, mask);
  }

  // Project the drifting lower deck onto the ground in the direction of sunlight.
  const irradiance = uniform(new T.Color());
  const shadowUV = positionWorld.xz.div(3200).add(layers[0].offset)
    .add(sky.sunPosition.xz.mul(0.24).div(sky.sunPosition.y.max(0).add(0.075)));
  const flatShadow = smoothstep(0.93, 1.26, texture(noise, shadowUV).r.add(layers[0].cover.mul(1.18)));
  const anchor = uniform(center);
  const eye = uniform(camera.position);
  const volumetric = uniform(0);
  const atlas = texture(noise.clone(), cloudUV(positionWorld.sub(anchor), sky.sunPosition));
  const shadow = mix(flatShadow, atlas.a, volumetric.mul(smoothstep(0.045, 0.18, sky.sunPosition.y)));
  const colorNode = irradiance.mul(shadow.mul(-0.48).add(1));
  Object.assign(light, { colorNode });
  const altitude = ray.y.max(0);
  const horizon = smoothstep(0, 0.22, altitude);
  const disc = ray.sub(moon).div(0.014);
  const radius = disc.length();
  const normal = disc.sub(moon.mul(radius.pow(2).oneMinus().max(0).sqrt()));
  const lit = smoothstep(-0.065, 0.065, normal.dot(sky.sunPosition));
  const lunar = smoothstep(0.86, 1, radius).oneMinus().mul(lit.mul(3.8).add(0.045));
  const halo = radius.mul(-0.32).exp().mul(moon.dot(sky.sunPosition).oneMinus()).mul(0.12);
  const stars = texture(noise, ray.xz.div(altitude.add(1)).mul(2.8)).a;
  const starlight = smoothstep(0.92, 1, stars).mul(horizon).mul(1.7);
  const night = mix(vec3(0.047, 0.082, 0.16), vec3(0.004, 0.009, 0.035), altitude.sqrt())
    .add(vec3(0.77, 0.87, 1).mul(lunar.add(halo).add(starlight)));
  const scattering = (sky.material.colorNode as T.Node<"vec4">).rgb;
  let skyColor = mix(night, scattering, day);
  let upper = skyColor;
  const projection = ray.xz.div(altitude.add(0.075));
  const forward = ray.dot(sky.sunPosition).max(0).pow(12);
  for (const i of [2, 1, 0]) {
    const layer = layers[i];
    const p = projection.mul(i === 2 ? vec2(0.29, 0.72) : vec2(0.24 + i * 0.13)).add(layer.offset);
    const field = texture(noise, p);
    const height = [field.r, field.g, field.b][i].mul(0.78).add(texture(noise, p.mul(3.6)).b.mul(0.22));
    const thickness = height.add(layer.cover.mul(i === 2 ? 1.12 : 0.91)).sub(0.93);
    const alpha = smoothstep(0, 0.33, thickness).mul(i === 2 ? 0.5 : 0.84)
      .mul(horizon).mul(smoothstep(0, 0.05, layer.cover));
    // Approximate self-shadow from a second sample toward the light.
    const ahead = texture(noise, p.add(sky.sunPosition.xz.mul(0.024)));
    const relief = [field.r, field.g, field.b][i].sub([ahead.r, ahead.g, ahead.b][i]);
    const silver = forward.mul(alpha.oneMinus()).mul(day).mul(3);
    const shade = relief.mul(1.5).add(1.08).sub(thickness.mul(0.52)).sub(convection.mul(0.16)).clamp(0.26, 1.6);
    skyColor = mix(skyColor, cloudTint.mul(shade).add(silver), alpha);
    if (i === 2) upper = skyColor;
  }
  const wash = density.mul(145).clamp(0, 0.96).mul(altitude.mul(0.68).oneMinus());
  const flat = vec4(mix(skyColor, mist, wash), 1);
  sky.material.colorNode = flat;
  sky.cloudCoverage.value = 0;
  return {
    groundFog, colorNode,
    quality(enabled: boolean, ultra: boolean) {
      const next = enabled ? decks.get(ultra) ?? volumes(layers, sky.sunPosition, day, cloudTint, convection, anchor, ultra) : undefined;
      if (next === volume) return;
      volume = next;
      volumetric.value = volume ? 1 : 0;
      dirty = true;
      if (volume) {
        decks.set(ultra, volume);
        atlas.value = volume.atlas;
        sky.material.colorNode = vec4(mix(volume.sky(upper, ray, eye), mist, wash), 1);
      } else {
        sky.material.colorNode = flat;
      }
      sky.material.needsUpdate = true;
    },
    set(state: SkyState) {
      dirty = true;
      day.value = state.twilight;
      convection.value = state.convection;
      moon.value.copy(state.moon);
      cloudTint.value.setRGB(0.045, 0.063, 0.102).lerp(
        new T.Color(2.5, 2.68, 2.95).lerp(new T.Color(3.5, 1.7, 0.91), 1 - Math.min(1, Math.max(0, state.sun.y) * 4)),
        state.twilight).multiplyScalar(1 - state.clouds * 0.44);
      layers.forEach((layer, i) => { layer.cover.value = state.layers[i]; });
    },
    move(state: SkyState, dt: number, renderer: T.WebGPURenderer) {
      irradiance.value.copy(light.color).multiplyScalar(light.intensity);
      layers.forEach(({ offset }, i) => {
        const wind = state.currents[i];
        const step = dt / [3200, 7300, 14500][i];
        offset.value.x -= wind.x * step;
        offset.value.y -= wind.z * step;
      });
      if (volume) {
        const drifting = state.currents.some(({ x, z }, i) => i < 2 && state.layers[i] > 0 && (x !== 0 || z !== 0));
        if (dirty || drifting) volume.update(renderer, dt, dirty);
      }
      dirty = false;
    },
  };
}
