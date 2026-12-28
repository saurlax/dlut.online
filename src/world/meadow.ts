import * as T from "three";
import type { Catalog } from "./catalog";
import { elevationAt } from "./walking";
import { windTime } from "./foliage";

// Reuse one moving plot instead of storing individual blades across the whole campus.
export function meadow(scene: T.Scene, map: Catalog, lawn: Uint8Array) {
  const { width, height } = map;
  const radius = 10;
  const samples = 16;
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
  const material = new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide });
  material.onBeforeCompile = shader => {
    shader.uniforms.windTime = windTime;
    shader.vertexShader = `uniform float windTime;
      ` + shader.vertexShader.replace("#include <begin_vertex>", `
        #include <begin_vertex>
        vec3 root = instanceMatrix[3].xyz;
        transformed.x += position.y * 0.14 * sin(root.x + root.z + windTime * 2.0);
        transformed.y *= 1.0 - smoothstep(4.0, 8.0, distance(root, cameraPosition));
      `);
  };
  const patch = new T.InstancedMesh(blades, material, (2 * radius) ** 2 * samples);
  patch.instanceMatrix.setUsage(T.DynamicDrawUsage);
  scene.add(patch);
  const tuft = new T.Object3D();
  let lastX = Infinity, lastZ = Infinity;
  return (position: T.Vector3) => {
    const cx = Math.round(position.x / 3) * 3;
    const cz = Math.round(position.z / 3) * 3;
    if (cx === lastX && cz === lastZ) return;
    lastX = cx;
    lastZ = cz;
    let count = 0;
    for (let z = Math.max(0, cz - radius); z < Math.min(height, cz + radius); z++) {
      for (let x = Math.max(0, cx - radius); x < Math.min(width, cx + radius); x++) {
        const cell = z * width + x;
        if (!lawn[cell]) continue;
        random(cell);
        for (let j = 0; j < samples; j++) {
          const h = 0.06 + random() * 0.085;
          const px = x + random(), pz = z + random();
          tuft.position.set(px, elevationAt(map, px, pz) - 0.008, pz);
          tuft.rotation.y = random() * Math.PI;
          tuft.scale.set(0.21, h, 0.21);
          tuft.updateMatrix();
          patch.setMatrixAt(count++, tuft.matrix);
        }
      }
    }
    patch.count = count;
    patch.instanceMatrix.needsUpdate = true;
    patch.computeBoundingSphere();
  };
}
