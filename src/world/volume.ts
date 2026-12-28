import * as T from "three/webgpu";
import { Break, float, Fn, If, Loop, mix, smoothstep, texture, texture3D, uv, vec3, vec4 } from "three/tsl";

type Scalar = T.Node<"float">;
type Vector = T.Node<"vec3">;
type Layer = { cover: T.UniformNode<"float">; offset: T.UniformNode<"vec2"> };

// A small periodic 3D field, shared by the cloud deck and ground mist.
function densityField() {
  const size = 64;
  const values = new Float32Array(size ** 3);
  let seed = 4953;
  const fade = (x: number) => x * x * (3 - 2 * x);
  const lerp = T.MathUtils.lerp;
  for (let n = 4; n <= 32; n *= 2) {
    const grid = Float32Array.from({ length: n ** 3 }, () => (seed = seed * 16807 % 2147483647) / 2147483647 - 0.5);
    const at = (x: number, y: number, z: number) => grid[x % n + n * (y % n + n * (z % n))];
    const scale = n / size;
    const weight = (4 / n) ** 0.72;
    for (let z = 0; z < size; z++) {
      const k = Math.floor(z * scale), w = fade(z * scale - k);
      for (let y = 0; y < size; y++) {
        const j = Math.floor(y * scale), v = fade(y * scale - j);
        for (let x = 0; x < size; x++) {
          const i = Math.floor(x * scale), u = fade(x * scale - i);
          const slice = (s: number) => lerp(lerp(at(i, j, s), at(i + 1, j, s), u),
            lerp(at(i, j + 1, s), at(i + 1, j + 1, s), u), v);
          values[x + size * (y + size * z)] += weight * lerp(slice(k), slice(k + 1), w);
        }
      }
    }
  }
  const field = new T.Data3DTexture(Uint8Array.from(values, v => T.MathUtils.clamp(128 + v * 200, 0, 255)), size, size, size);
  field.format = T.RedFormat;
  field.wrapS = field.wrapT = field.wrapR = T.RepeatWrapping;
  field.magFilter = field.minFilter = T.LinearFilter;
  field.needsUpdate = true;
  return field;
}

// Intersect a sun ray with the low deck, then project into the cached sky hemisphere.
export function cloudUV(offset: Vector, sun: Vector) {
  const point = sun.mul(offset.y.negate().add(850).div(sun.y.max(0.08))).add(offset);
  const dir = point.normalize();
  return dir.xz.div(dir.y.max(0).add(1)).mul(0.5).add(0.5);
}

export function volumes(layers: Layer[], sun: Vector, day: Scalar, tint: T.Node<"color">, convection: Scalar, anchor: Vector, ultra: boolean) {
  const size = ultra ? 2048 : 768;
  const steps = ultra ? 96 : 22;
  const fogSteps = ultra ? 48 : 10;
  const field = densityField();
  const sample = (p: Vector) => texture3D(field, p, float(0)).r;
  const low = layers[0], mid = layers[1];
  const cover = low.cover.max(mid.cover.mul(0.9));
  const shift = mix(low.offset, mid.offset, mid.cover.div(low.cover.add(mid.cover).max(0.01)));
  const wind = vec3(shift.x, 0, shift.y);

  // Stereographic hemisphere, shared by the camera and the lake reflection.
  const target = new T.RenderTarget(size, size, { type: T.HalfFloatType, depthBuffer: false });
  const material = new T.NodeMaterial();
  material.fragmentNode = Fn(() => {
    const disk = uv().mul(2).sub(1);
    const r2 = disk.dot(disk);
    const ray = vec3(disk.x.mul(2), r2.oneMinus(), disk.y.mul(2)).div(r2.add(1));
    const transmission = float(1).toVar();
    const radiance = vec3(0).toVar();
    If(ray.y.greaterThan(0.025).and(cover.greaterThan(0)), () => {
      const slope = ray.y.mul(ray.y).add(0.006).sqrt();
      const base = low.cover.mul(-0.09).add(0.31);
      const span = convection.mul(0.09).add(0.145);
      const step = span.div(slope).div(steps);
      const phase = ray.dot(sun).max(0).pow(9).mul(day);
      const threshold = cover.mul(-0.43).add(0.76);
      const warm = smoothstep(0, 0.36, sun.y).oneMinus();
      const scatter = mix(vec3(1, 0.97, 0.92), vec3(1.25, 0.58, 0.28), warm)
        .mul(day).mul(phase.mul(2.3).add(1.15));
      Loop(steps, ({ i }) => {
        const h = float(i).add(0.5).div(steps);
        const point = ray.mul(base.add(h.mul(span)).div(slope)).add(wind);
        const p = point.mul(vec3(1.75, 2.4, 1.75));
        const eddies = sample(p.mul(3.7).add(h.mul(0.035)));
        const billow = p.add(eddies.sub(0.5).mul(0.085));
        const profile = smoothstep(0, 0.22, h).mul(smoothstep(0.5, 1, h).oneMinus());
        const shape = sample(billow).mul(0.7).add(eddies.mul(0.2)).add(sample(p.mul(10)).mul(0.1));
        const mass = shape.sub(threshold).add(profile.sub(1).mul(0.31)).mul(4.6).clamp()
          .mul(profile).mul(smoothstep(0, 0.18, cover));
        If(mass.greaterThan(0.001), () => {
          const near = sample(p.add(sun.mul(0.038))).sub(threshold).max(0);
          const far = sample(p.add(sun.mul(0.104))).sub(threshold).max(0);
          const light = near.mul(7).add(far.mul(4)).mul(h.oneMinus()).negate().exp();
          const ambient = h.mul(0.68).add(0.28).sub(convection.mul(0.11));
          const source = tint.mul(ambient).add(scatter.mul(light).mul(1.6));
          const opacity = mass.mul(step).mul(-42).exp().oneMinus();
          radiance.addAssign(source.mul(transmission).mul(opacity));
          transmission.mulAssign(opacity.oneMinus());
        });
        If(transmission.lessThan(0.015), () => { Break(); });
      });
    });
    return vec4(radiance, transmission.oneMinus());
  })();
  const quad = new T.QuadMesh(material);
  let elapsed = 0;
  return {
    atlas: target.texture,
    update(renderer: T.WebGPURenderer, dt: number, dirty: boolean) {
      elapsed += dt;
      // A sky edit invalidates the cache immediately. Wind only moves it a
      // fraction of a texel per frame, so let the reflection reuse the same map.
      if (!ultra && !dirty && elapsed < 0.15) return;
      elapsed = 0;
      const previous = renderer.getRenderTarget();
      try {
        renderer.setRenderTarget(target);
        quad.render(renderer);
      } finally {
        renderer.setRenderTarget(previous);
      }
    },
    sky(background: Vector, ray: Vector, eye: Vector) {
      const projected = cloudUV(eye.sub(anchor), ray);
      const clouds = texture(target.texture, projected);
      const fade = smoothstep(0.025, 0.22, ray.y);
      return background.mul(clouds.a.mul(fade).oneMinus()).add(clouds.rgb.mul(fade));
    },
    fog(color: Vector, camera: Vector, segment: Vector, density: Scalar, mist: T.Node<"color">) {
      return Fn(() => {
        const length = segment.length().max(0.001);
        const ray = segment.div(length);
        const step = length.min(1100).div(fogSteps);
        const optical = float(0).toVar();
        const lit = float(0).toVar();
        Loop(fogSteps, ({ i }) => {
          const p = camera.add(ray.mul(float(i).add(0.5).mul(step)));
          const bank = sample(p.div(vec3(145, 58, 145)).add(wind.mul(5)));
          const amount = smoothstep(0.18, 0.85, bank).mul(1.1).add(0.24);
          const local = amount.mul(p.y.max(0).mul(-0.047).exp());
          const shade = texture(target.texture, cloudUV(p.sub(anchor), sun)).level(float(0)).a;
          optical.addAssign(local);
          lit.addAssign(local.mul(shade.oneMinus()));
        });
        const forward = ray.dot(sun).max(0).pow(5).mul(day).mul(1.28).mul(lit.div(optical.max(0.001)));
        const alpha = optical.mul(step).mul(density).mul(-0.9).exp().oneMinus();
        return mix(color, mist.add(forward), alpha);
      })();
    },
  };
}
