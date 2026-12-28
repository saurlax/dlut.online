import { translucency } from "./foliage";
import { breeze } from "./atmosphere";
import * as T from "three/webgpu";
import type { Catalog } from "./catalog";
import { elevationAt } from "./walking";
import { materialColor, attribute, float, cameraPosition, Fn, instanceIndex, positionLocal, smoothstep, texture, textureStore,
  time, uvec2, vec2, vec3, vec4 } from "three/tsl";

// Reuse one moving plot instead of storing individual blades across the whole campus.
export function meadow(scene: T.Scene, map: Catalog, lawn: Uint8Array, gpu: boolean, snowCover: T.UniformNode<"float">) {
  const { width, height } = map;
  const radius = 10;
  const samples = 16;
  const denseSamples = samples * 4;
  const vertices: number[] = [], colors: number[] = [];
  const random = T.MathUtils.seededRandom;
  random(802);
  for (let i = 0; i < 9; i++) {
    const x = random() - 0.5, z = random() - 0.5;
    const length = 0.45 + random() * 0.55;
    vertices.push(x - 0.044, 0, z, x + 0.044, 0, z, x * 1.4, length, z * 1.4);
    colors.push(0.12, 0.16, 0.045, 0.12, 0.16, 0.045, 0.54, 0.62, 0.19);
  }
  const blades = new T.BufferGeometry();
  blades.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  blades.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  blades.computeVertexNormals();
  const material = new T.MeshBasicNodeMaterial({ vertexColors: true, side: T.DoubleSide });
  material.colorNode = materialColor.mul(translucency().add(1));
  // Compute a repeating wind field once per frame instead of per blade vertex.
  const field = new T.StorageTexture(64, 64);
  field.wrapS = field.wrapT = T.RepeatWrapping;
  const wind = Fn(() => {
    const cell = uvec2(instanceIndex.mod(64), instanceIndex.div(64));
    const phase = vec2(cell).dot(vec2(3, 2)).mul(Math.PI / 32).add(time.mul(2));
    const gust = phase.sin().mul(0.35).add(phase.mul(3).sin().mul(0.15));
    textureStore(field, cell, vec4(gust.add(0.5), 0, 0, 1));
  })().compute(64 * 64);
  const gust = gpu ? texture(field, positionLocal.xz.div(16)).level(float(0)).r.sub(0.5).mul(2)
    : positionLocal.x.add(positionLocal.z).add(time.mul(2)).sin();
  const fade = smoothstep(4, 8, positionLocal.distance(cameraPosition)).oneMinus();
  const roots = new T.InstancedBufferAttribute(new Float32Array((2 * radius) ** 2 * denseSamples), 1);
  blades.setAttribute("rootHeight", roots);
  const root = attribute("rootHeight", "float");
  const bladeHeight = positionLocal.y.sub(root).mul(snowCover.oneMinus());
  const bend = breeze.mul(bladeHeight).mul(fade).mul(gust.mul(0.022).add(0.035));
  material.positionNode = vec3(positionLocal.x.add(bend.x),
    root.add(bladeHeight.mul(fade)), positionLocal.z.add(bend.y));
  const patch = new T.InstancedMesh(blades, material, roots.count);
  patch.instanceMatrix.setUsage(T.DynamicDrawUsage);
  scene.add(patch);
  const tuft = new T.Object3D();
  let lastX = Infinity, lastZ = Infinity, lastSamples = 0;
  return (position: T.Vector3, renderer: T.WebGPURenderer, enabled: boolean, night: boolean, ultra: boolean) => {
    material.color.setScalar(night ? 0.075 : 1 - 0.55 * snowCover.value);
    patch.visible = enabled && snowCover.value < 1;
    if (!patch.visible) return;
    if (gpu) renderer.compute(wind);
    const cx = Math.round(position.x / 3) * 3;
    const cz = Math.round(position.z / 3) * 3;
    const density = ultra ? denseSamples : samples;
    if (cx === lastX && cz === lastZ && density === lastSamples) return;
    lastSamples = density;
    lastX = cx;
    lastZ = cz;
    let count = 0;
    for (let z = Math.max(0, cz - radius); z < Math.min(height, cz + radius); z++) {
      for (let x = Math.max(0, cx - radius); x < Math.min(width, cx + radius); x++) {
        const cell = z * width + x;
        if (!lawn[cell]) continue;
        random(cell);
        for (let j = 0; j < density; j++) {
          const h = 0.06 + random() * 0.085;
          const px = x + random(), pz = z + random();
          tuft.position.set(px, elevationAt(map, px, pz) - 0.008, pz);
          tuft.rotation.y = random() * Math.PI;
          tuft.scale.set(0.21, h, 0.21);
          tuft.updateMatrix();
          roots.setX(count, tuft.position.y);
          patch.setMatrixAt(count++, tuft.matrix);
        }
      }
    }
    patch.count = count;
    roots.needsUpdate = true;
    patch.instanceMatrix.needsUpdate = true;
    patch.computeBoundingSphere();
  };
}
