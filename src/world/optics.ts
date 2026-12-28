import * as T from "three/webgpu";
import { Fn, Loop, float, mix, smoothstep, texture, texture3D, uniform, uv, vec2, vec3, vec4 } from "three/tsl";

export const lens = {
  focus: uniform(8), aperture: uniform(4), focal: uniform(0.035), shutter: uniform(0.5),
  grade: uniform(0.32), vignette: uniform(0.32), flare: uniform(0.35),
};

// A 33³ display-referred LUT with a gentle toe, cool shadows and warm highlights.
function filmStock() {
  const size = 33;
  const data = new Uint8ClampedArray(size ** 3 * 4);
  let i = 0;
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
    const luma = (r * 0.213 + g * 0.715 + b * 0.072) / (size - 1);
    const tint = (luma - 0.4) * (1 - luma);
    for (const v of [r / 32 + tint * 0.085, g / 32 + tint * 0.012, b / 32 - tint * 0.12]) {
      data[i++] = 255 * (0.016 + 0.98 * v + 0.23 * v * (1 - v) * (v - 0.5));
    }
    data[i++] = 255;
  }
  const lut = new T.Data3DTexture(new Uint8Array(data.buffer), size, size, size);
  lut.minFilter = lut.magFilter = T.LinearFilter;
  lut.needsUpdate = true;
  return lut;
}
const stock = filmStock();

export function grade(input: T.Node<"vec4">) {
  const sample = texture3D(stock, input.rgb.clamp().mul(32 / 33).add(0.5 / 33));
  return vec4(mix(input.rgb, sample.rgb, lens.grade), input.a);
}

// Thin lens, metres, 36 mm horizontal gate. Reject distant taps bleeding over a near silhouette.
export function photograph(image: T.TextureNode, depth: T.TextureNode, velocity: T.TextureNode, camera: T.PerspectiveCamera) {
  const aspect = uniform(1).onRenderUpdate(() => camera.aspect);
  const viewZ = (p: T.Node<"vec2">) => float(camera.near * camera.far)
    .div(float(camera.far).sub(depth.sample(p).r.mul(camera.far - camera.near)));
  return Fn(() => {
    const center = uv();
    const z = viewZ(center);
    const radius = lens.focal.pow(2).div(lens.aperture.mul(lens.focus.sub(lens.focal).max(0.001)))
      .mul(z.sub(lens.focus).abs().div(z)).div(0.072).min(0.035);
    const streak = velocity.sample(center).xy.mul(vec2(0.5, -0.5)).mul(lens.shutter).clamp(-0.06, 0.06);
    const sum = image.sample(center).rgb.toVar();
    const weight = float(1).toVar();
    Loop(32, ({ i }) => {
      const f = float(i).add(0.5).div(32);
      const a = float(i).mul(2.399963);
      const disk = vec2(a.cos(), a.sin().mul(aspect)).mul(f.sqrt()).mul(radius);
      const p = center.add(disk).add(streak.mul(f.sub(0.5))).clamp();
      const tap = smoothstep(0.02, 0.25, viewZ(p).sub(z).div(z)).oneMinus();
      sum.addAssign(image.sample(p).rgb.mul(tap));
      weight.addAssign(tap);
    });
    return vec4(sum.div(weight), 1);
  })();
}

// Read one byte of log luminance from the completed HDR pass, never the full frame.
export function meter(renderer: T.WebGPURenderer, source: T.Texture) {
  const target = new T.RenderTarget(1, 1, { depthBuffer: false });
  const material = new T.NodeMaterial();
  material.fragmentNode = Fn(() => {
    const total = float(0).toVar();
    Loop(36, ({ i }) => {
      const p = vec2(float(i).mod(6), float(i).div(6).floor()).add(0.5).div(6);
      const l = texture(source, p).level(float(0)).rgb.dot(vec3(0.213, 0.715, 0.072));
      total.addAssign(l.clamp(0.004, 16).log2());
    });
    return vec4(vec3(total.div(36).add(8).div(12)), 1);
  })();
  const quad = new T.QuadMesh(material);
  let elapsed = 0, pending = false, stopped = false, targetGain = 1, gain = 1;
  return {
    update(dt: number, baseline: number) {
      gain = T.MathUtils.damp(gain, targetGain, gain > targetGain ? 4 : 1.3, dt);
      renderer.toneMappingExposure = baseline * gain;
      elapsed += dt;
      if (pending || stopped || elapsed < 0.25) return;
      elapsed = 0;
      const previous = renderer.getRenderTarget();
      try {
        renderer.setRenderTarget(target);
        quad.render(renderer);
      } finally {
        renderer.setRenderTarget(previous);
      }
      pending = true;
      void renderer.readRenderTargetPixelsAsync(target, 0, 0, 1, 1).then(bytes => {
        const luminance = 2 ** (bytes[0] / 255 * 12 - 8);
        targetGain = T.MathUtils.clamp((0.18 / (luminance * baseline)) ** 0.36, 0.72, 1.65);
      }).catch(error => {
        stopped = true;
        console.warn("Exposure metering unavailable", error);
      }).finally(() => { pending = false; });
    },
    dispose() { target.dispose(); material.dispose(); },
  };
}

export const shaftOrigin = uniform(new T.Vector2());
export const contactLight = uniform(0);
export const shaftColor = uniform(new T.Color());

// Short depth rays add ground contact. Longer rays estimate the fraction of sky
// visible towards the sun, including gaps in fine foliage.
export function sunlightField(depth: T.TextureNode, camera: T.PerspectiveCamera) {
  return Fn(() => {
    const origin = uv();
    const delta = shaftOrigin.sub(origin);
    const open = float(0).toVar(), contact = float(0).toVar();
    const distance = (p: T.Node<"vec2">) => float(camera.near * camera.far)
      .div(float(camera.far).sub(depth.sample(p).level(float(0)).r.mul(camera.far - camera.near)));
    const z = distance(origin);
    Loop(16, ({ i }) => {
      const f = float(i).add(0.5).div(16);
      const p = origin.add(delta.mul(f.mul(0.82)));
      open.addAssign(smoothstep(700, 1600, distance(p.clamp())).mul(p.sub(p.clamp()).length().lessThan(0.0001).select(1, 0)));
      const ray = delta.mul(f.mul(0.42).div(z.max(1)));
      const gap = z.sub(distance(origin.add(ray).clamp()));
      contact.addAssign(smoothstep(0.015, 0.08, gap).mul(smoothstep(0.1, 0.55, gap).oneMinus()));
    });
    const visibility = open.div(16).mul(delta.dot(delta).mul(-4.8).exp());
    return vec4(shaftColor.mul(visibility), contact.div(16).mul(contactLight).mul(smoothstep(4, 24, z).oneMinus()));
  })();
}
