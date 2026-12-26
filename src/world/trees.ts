import * as T from "three";
import type { Plant } from "./catalog";

export function trees(plants: Plant[], seed: number) {
  const group = new T.Group();
  T.MathUtils.seededRandom(seed);
  const random = T.MathUtils.seededRandom;
  const trunks = new T.InstancedMesh(new T.CylinderGeometry(0.06, 0.19, 1, 7),
    new T.MeshStandardMaterial({ color: 0x634132 }), plants.length);
  const crown = new T.IcosahedronGeometry(1, 1);
  const points = crown.attributes.position;
  for (let i = 0; i < points.count; i++) {
    const p = new T.Vector3().fromBufferAttribute(points, i);
    p.multiplyScalar(1 + 0.22 * Math.sin(p.x * 24 + p.y * 15 + p.z * 34));
    points.setXYZ(i, p.x, p.y, p.z);
  }
  const leaves = new T.InstancedMesh(crown,
    new T.MeshStandardMaterial({ roughness: 0.87 }), plants.length * 7);
  const part = new T.Object3D();
  for (const [i, plant] of plants.entries()) {
    const x = plant.x + plant.width / 2;
    const z = plant.depth;
    const h = plant.height * (0.78 + random() * 0.35);
    const r = plant.width * 0.5;
    const evergreen = plant.prototype.startsWith("cypress");
    part.position.set(x, h * 0.29, z);
    part.scale.set(r * 0.33, h * 0.58, r * 0.33);
    part.rotation.y = random() * 6.28;
    part.updateMatrix();
    trunks.setMatrixAt(i, part.matrix);
    const hue = evergreen ? 0.27 : 0.18 + random() * 0.075;
    for (let j = 0; j < 7; j++) {
      const angle = j * 2.4 + i;
      const spread = j === 0 ? 0 : r * (evergreen ? 0.27 : 0.53);
      const radius = r * (0.48 + random() * 0.28);
      part.position.set(x + spread * Math.cos(angle), h * (j ? 0.51 + random() * 0.24 : 0.78),
        z + spread * Math.sin(angle));
      part.scale.set(radius, h * (evergreen ? 0.31 : 0.22), radius);
      part.rotation.y = angle;
      part.updateMatrix();
      leaves.setMatrixAt(i * 7 + j, part.matrix);
      leaves.setColorAt(i * 7 + j, new T.Color().setHSL(hue, 0.54, 0.045 + random() * 0.12));
    }
  }
  for (const mesh of [trunks, leaves]) {
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}
