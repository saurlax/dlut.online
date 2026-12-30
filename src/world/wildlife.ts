import * as T from "three/webgpu";
import type { Catalog } from "./catalog";
import { waterLevel } from "./ground";
import { elevationAt } from "./walking";

type Species = "cat" | "dog" | "boar" | "swan" | "duck";
type Route = [species: Species, x: number, z: number, phase: number, paving?: number, coat?: number];

// Centres of clear patches on the one-metre campus grids. Paired birds share a circuit.
const routes: Record<"eda" | "lingshui" | "panjin", Route[]> = {
  eda: [
    ["cat", 502, 1084, 0, 0.081], ["cat", 729, 1053, 2, 0, 0x49434a], ["cat", 968, 978, 4, 0.162],
    ["dog", 540, 1084, 3, 0.081], ["dog", 734, 746, 1, 0.024], ["boar", 485, 912, 2],
    ["duck", 521, 1065, 0], ["duck", 521, 1065, 0.8],
    ["duck", 560, 932, 2], ["duck", 560, 932, 3],
  ],
  lingshui: [
    ["cat", 1334, 1314, 2, 0.038], ["cat", 413, 785, 1, 0, 0x55535c], ["cat", 989, 1013, 0],
    ["dog", 1342, 1250, 1], ["dog", 1305, 1451, 2],
    ["swan", 992, 1006, 0], ["swan", 992, 1006, 1.3],
    ["swan", 966, 979, 2], ["swan", 966, 979, 3.4],
    ["swan", 980, 900, 1], ["swan", 980, 900, 2.4],
    ["duck", 960, 970, 2], ["duck", 960, 970, 2.8],
  ],
  panjin: [
    ["cat", 524, 781, 1, 0.038], ["cat", 327, 822, 2, 0, 0x49434a],
    ["dog", 538, 710, 3], ["dog", 814, 480, 0],
    ["duck", 459, 769, 1], ["duck", 459, 769, 1.8],
    ["duck", 440, 730, 0], ["duck", 440, 730, 1],
  ],
};

const ink = 0x17141a, cream = 0xffeed1;
const sides = [-1, 1];

export function wildlife(scene: T.Scene, map: Catalog, campus: keyof typeof routes) {
  const animals = routes[campus];
  const fur = new T.MeshStandardMaterial({ roughness: 0.88 });
  const bodies = new T.InstancedMesh(new T.SphereGeometry(1, 12, 8), fur, animals.length * 48);
  const ears = new T.InstancedMesh(new T.ConeGeometry(1, 2, 5), fur, animals.length * 2);
  const shade = new T.InstancedMesh(new T.CircleGeometry(1, 24),
    new T.MeshBasicMaterial({ transparent: true, opacity: 0.24, color: 0x241a12, depthWrite: false }), animals.length);
  const wake = new T.InstancedMesh(new T.RingGeometry(0.927, 1, 36, 1, -2.08, 4.16),
    new T.MeshBasicMaterial({ transparent: true, opacity: 0.46, depthWrite: false }), animals.length);
  wake.renderOrder = 1; // Draw over the transparent lake.
  const batches = [bodies, ears, shade, wake];
  for (const mesh of batches) {
    mesh.receiveShadow = mesh === bodies || mesh === ears;
    mesh.frustumCulled = false;
    scene.add(mesh);
  }
  const pose = new T.Object3D(), local = new T.Object3D(), matrix = new T.Matrix4(), color = new T.Color();

  // Local +X points forwards. Dimensions are half-extents in metres before animal scaling.
  function part(tint: number, x: number, y: number, z: number, w: number, h: number, d: number,
    tilt = 0, mesh: T.InstancedMesh = bodies) {
    local.position.set(x, y, z);
    local.rotation.set(mesh === shade || mesh === wake ? -Math.PI / 2 : 0, 0, tilt);
    local.scale.set(w, h, d);
    local.updateMatrix();
    mesh.setMatrixAt(mesh.count, matrix.multiplyMatrices(pose.matrix, local.matrix));
    mesh.setColorAt(mesh.count++, color.setHex(tint));
  }

  function walk(kind: "cat" | "dog" | "boar", t: number, step: number, coat?: number) {
    const boar = kind === "boar", cat = kind === "cat";
    const back = coat ?? (boar ? 0x503931 : cat ? 0xd48138 : 0xbb713c);
    const chest = boar ? 0x372824 : cream;
    const y = 0.31 + 0.012 * Math.cos(step * 2);
    const head = y + (boar ? -0.02 : 0.135) + 0.024 * Math.sin(t * 1.7);
    part(0xffffff, 0, 0.023, 0, 0.44, 0.19, 1, 0, shade);
    part(back, 0, y, 0, 0.32, boar ? 0.205 : 0.145, 0.14);
    part(chest, 0.2, y, 0, 0.13, 0.15, 0.126);
    part(back, 0.28, head, 0, 0.15, 0.14, 0.137);
    const nose = cat ? 0.414 : boar ? 0.548 : 0.49;
    part(chest, 0.39, head - 0.047, 0, nose - 0.376, 0.069, 0.085);
    part(boar ? 0x996960 : ink, nose, head - 0.028, 0, 0.023, boar ? 0.055 : 0.02, boar ? 0.071 : 0.027);
    for (const side of sides) {
      part(ink, 0.387, head + 0.02, side * 0.082, 0.02, 0.024, 0.016);
      if (kind === "dog") part(0x633725, 0.245, head + 0.01, side * 0.129, 0.067, 0.121, 0.033, -0.25);
      else part(back, 0.258, head + 0.125, side * 0.077, 0.072, 0.09, 0.055, 0.2, ears);
      for (const end of sides) {
        const swing = Math.sin(step) * side * end;
        const lift = Math.max(0, Math.cos(step) * side * end) * 0.055;
        const x = end * 0.193;
        part(back, x + swing * 0.039, 0.167 + lift / 2, side * 0.082, 0.052, 0.151, 0.046, swing * 0.3);
        part(chest, x + 0.018 + swing * 0.078, 0.038 + lift, side * 0.082, 0.066, 0.039, 0.046);
      }
    }
    if (boar) {
      part(0x30221e, 0.08, y + 0.148, 0, 0.218, 0.083, 0.082, 0.14);
      part(back, -0.318, y, 0, 0.016, 0.09, 0.016, -0.37);
    } else {
      for (let i = 0; i < 12; i++) {
        const u = i / 11;
        part(i > 8 ? cream : back, -0.25 - 0.19 * Math.sin(u * 2.2), y + u * (cat ? 0.35 : 0.21),
          u * 0.14 * Math.sin(t * (cat ? 2 : 6) - u), 0.041, 0.045, 0.039);
      }
      if (cat) for (let i = -1; i <= 1; i++) part(0x372520, i * 0.09, y + 0.106, 0, 0.019, 0.047, 0.099);
    }
  }

  function swim(swan: boolean, t: number) {
    const feather = swan ? 0x252530 : 0x978570;
    const neck = swan ? 0x181821 : 0x146854;
    const bob = 0.012 * Math.sin(t * 2.1);
    part(0xb6e0da, -0.33, 0.012, 0, 0.83, 0.32, 1, 0, wake);
    part(feather, 0, 0.109 + bob, 0, 0.51, 0.232, 0.25);
    part(feather, -0.44, 0.195 + bob, 0, 0.188, 0.07, 0.124, -0.31);
    for (const side of sides) {
      part(swan ? cream : 0x30446b, -0.21, 0.195 + bob, side * 0.17, 0.236, 0.084, 0.065, -0.32);
      part(feather, -0.081, 0.2 + bob, side * 0.158, 0.32, 0.126, 0.1, -0.23);
    }
    const reach = 0.06 * Math.sin(t);
    if (swan) {
      for (let i = 0; i <= 16; i++) {
        const u = i / 16;
        const r = 0.091 - u * 0.038;
        part(neck, 0.35 + u * (0.16 + reach) + 0.074 * Math.sin(6.28 * u),
          0.196 + u * 0.69 + bob, 0, r, r * 1.4, r);
      }
    } else {
      part(0x763f2b, 0.288, 0.214 + bob, 0, 0.21, 0.19, 0.2);
      part(cream, 0.36, 0.374 + bob, 0, 0.15, 0.05, 0.145);
    }
    const x = swan ? 0.54 + reach : 0.39, y = (swan ? 0.9 : 0.483) + bob;
    const size = swan ? 0.091 : 0.167;
    part(neck, x, y, 0, size * 1.22, size, size);
    for (const side of sides) part(ink, x + size * 0.59, y + 0.023, side * size * 0.84, 0.018, 0.018, 0.015);
    part(swan ? 0xe13932 : 0xf9b632, x + size + 0.062, y - 0.033, 0, 0.115, 0.036, size * 0.55, -0.18);
  }

  return (eye: T.Vector3, time: number, ice: number) => {
    for (const mesh of batches) mesh.count = 0;
    for (const [kind, cx, cz, phase, paving = 0, coat] of animals) {
      if ((cx - eye.x) ** 2 + (cz - eye.z) ** 2 > 85 ** 2) continue;
      const bird = kind === "swan" || kind === "duck";
      if (bird && ice > 0) continue;
      const t = time + phase;
      const angle = phase + (bird ? time * 0.16 : time * 0.24 + 0.36 * Math.sin(t * 0.65));
      const x = cx + 2.4 * Math.cos(angle), z = cz + 1.6 * Math.sin(angle);
      pose.position.set(x, bird ? waterLevel : elevationAt(map, x, z) + paving, z);
      pose.rotation.y = Math.atan2(-1.6 * Math.cos(angle), -2.4 * Math.sin(angle));
      pose.scale.setScalar(kind === "cat" ? 0.65 : kind === "boar" ? 1.5 : kind === "duck" ? 0.5 : 1);
      pose.updateMatrix();
      if (bird) swim(kind === "swan", t);
      else walk(kind, t, angle * (kind === "cat" ? 32 : 20), coat);
    }
    for (const mesh of batches) {
      mesh.visible = mesh.count > 0;
      if (!mesh.visible) continue;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    }
  };
}
