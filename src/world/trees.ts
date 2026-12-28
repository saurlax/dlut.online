import * as T from "three/webgpu";
import type { Plant } from "./catalog";
import { foliage, frost } from "./foliage";

const plane = new T.PlaneGeometry();
const bark = frost(new T.MeshLambertNodeMaterial({ color: 0x735340 }));
const trunk = new T.CylinderGeometry(0.38, 1, 1, 7);
const rock = new T.IcosahedronGeometry(0.5, 1);
const points = rock.attributes.position;
for (let i = 0; i < points.count; i++) {
  const p = new T.Vector3().fromBufferAttribute(points, i);
  p.multiplyScalar(1 + 0.14 * Math.sin(p.x * 17 + p.y * 7 + p.z * 11));
  points.setXYZ(i, p.x, Math.min(p.y, 0.38), p.z);
}
const granite = frost(new T.MeshStandardNodeMaterial({ flatShading: true }));
const leaf = foliage("leaf");
const willow = foliage("willow");
const needle = foliage("needle");
const sedge = foliage("sedge");
const up = new T.Vector3(0, 1, 0);

// Geometry and materials live across chunks. Only instance buffers belong to a grove.
export class Grove extends T.Group {
  dispose() {
    for (const child of this.children) (child as T.InstancedMesh).dispose();
  }
}

export function trees(plants: Plant[], seed: number) {
  const random = T.MathUtils.seededRandom;
  random(seed);
  const batches = new Map<T.Material, { matrix: T.Matrix4; color: T.Color }[]>();
  const part = new T.Object3D();
  let elevation = 0;
  function add(material: T.Material, color: T.Color) {
    part.updateMatrix();
    part.matrix.elements[13] += elevation;
    if (!batches.has(material)) batches.set(material, []);
    batches.get(material)!.push({ matrix: part.matrix.clone(), color });
  }
  function branch(start: T.Vector3, end: T.Vector3, radius: number) {
    const delta = end.clone().sub(start);
    part.position.lerpVectors(start, end, 0.5);
    part.scale.set(radius, delta.length(), radius);
    part.quaternion.setFromUnitVectors(up, delta.normalize());
    add(bark, new T.Color().setScalar(0.58 + random() * 0.42));
  }
  for (const plant of plants) {
    elevation = plant.elevation ?? 0;
    const kind = plant.prototype.split("-")[0];
    const x = plant.x + plant.width / 2, z = plant.depth;
    const h = plant.height * (0.86 + random() * 0.28);
    const r = plant.width * (0.44 + random() * 0.14);
    const phase = random() * Math.PI * 2;
    if (kind === "stone") {
      part.position.set(x, h * 0.12, z);
      part.rotation.set(random() * 0.4, phase, random() * 0.3);
      part.scale.set(r * 2, h * 1.42, r * 1.65);
      add(granite, new T.Color(0x9e9580).multiplyScalar(0.5 + random()));
      continue;
    }
    if (kind === "sedge") {
      for (let j = 0; j < 3; j++) {
        part.position.set(x, h * 0.45 - 0.035, z);
        part.rotation.set(0, phase + j * Math.PI / 3, 0);
        part.scale.set(2 * r, h, 1);
        add(sedge, new T.Color(0xbfcf61).multiplyScalar(0.63 + random() * 0.65));
      }
      continue;
    }
    const conifer = ["pine", "cypress", "cedar"].includes(kind);
    const bush = h < 3;
    const hue = conifer ? 0.29 : kind === "willow" ? 0.21 : 0.18 + random() * 0.08;
    const tint = new T.Color().setHSL(hue, 0.42 + random() * 0.23, conifer ? 0.21 : 0.33);
    const root = new T.Vector3(x, 0, z);
    if (!bush) branch(root, new T.Vector3(x, h * (conifer ? 0.94 : 0.77), z), h * 0.023);
    const layers = bush ? 5 : conifer ? 24 : 13;
    for (let j = 0; j < layers; j++) {
      const angle = phase + j * 2.4;
      const level = (j + random()) / layers;
      const spread = r * (conifer ? (0.43 + random() * 0.35) * (1 - level) : 0.65 * Math.sqrt(1 - level));
      const y = h * (bush ? 0.36 + level * 0.25 : conifer ? 0.23 + 0.7 * level : 0.47 + 0.37 * level);
      const center = new T.Vector3(x + spread * Math.sin(angle), y, z + spread * Math.cos(angle));
      if (!bush && !conifer && j < 7) {
        branch(new T.Vector3(x, y - h * (0.16 + random() * 0.12), z), center, h * 0.011);
      }
      const width = r * (conifer ? 1.7 - 1.24 * level : 1.15 + random() * 0.42);
      const height = h * (bush ? 0.91 : conifer ? 0.32 - 0.17 * level : 0.42);
      const color = tint.clone().multiplyScalar(0.5 + level * 0.68 + random() * 0.45);
      part.position.copy(center);
      part.scale.set(width, height, 1);
      part.rotation.set(conifer ? -0.44 - random() * 0.65 : random() * 1.3 - 0.88, angle, random() - 0.5, "YXZ");
      add(conifer ? needle : leaf, kind === "calibrachoa" && j === layers - 1 ? new T.Color(0xff7692) : color);
      if (!bush && !conifer) {
        part.rotation.set(0.6, angle + Math.PI / 2, random() - 0.5, "YXZ");
        add(leaf, color);
      }
      if (kind === "willow" && j < 10) {
        part.position.lerpVectors(root, center, 1.68);
        part.position.y = y * 0.7;
        part.rotation.set(-0.14, angle, 0, "YXZ");
        part.scale.set(r * 0.92, h * (0.47 + random() * 0.26), 1);
        add(willow, color);
      }
    }
  }
  const group = new Grove();
  for (const [material, instances] of batches) {
    const geometry = material === bark ? trunk : material === granite ? rock : plane;
    const mesh = new T.InstancedMesh(geometry, material, instances.length);
    instances.forEach(({ matrix, color }, i) => {
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, color);
    });
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}
