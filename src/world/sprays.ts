import * as T from "three/webgpu";

export type Species = "leaf" | "needle" | "willow" | "sedge";

// One instanced spray. The last UV component is flexibility, from fixed stem to free tip.
export function spray(kind: Species) {
  const random = T.MathUtils.seededRandom;
  random(1751);
  const positions: number[] = [], colors: number[] = [], uv: number[] = [], indices: number[] = [];
  const V = T.Vector3;
  function vertex(p: T.Vector3, light: number, flex: number, woody = false) {
    positions.push(p.x, p.y, p.z);
    colors.push(light * (woody ? 1.35 : 1), light * (woody ? 0.51 : 1), light * 0.72);
    uv.push(p.y + 0.5, flex);
  }

  // Blades have a raised midrib. Lateral veins slope down from the lit ridge.
  function blade(base: T.Vector3, end: T.Vector3, side: T.Vector3, fold: number, light: number, a: number, b: number) {
    const i = positions.length / 3;
    const middle = base.clone().lerp(end, 0.46);
    const f = a + (b - a) * 0.46;
    vertex(base, light * 0.55, a);
    vertex(middle.clone().sub(side), light * 0.86, f);
    vertex(middle.clone().add(new V(0, fold, 0)), light * 1.14, f);
    vertex(middle.clone().add(side), light, f);
    vertex(end, light * 1.14, b);
    indices.push(i, i+1, i+2, i, i+2, i+3, i+1, i+4, i+2, i+2, i+4, i+3);
  }

  const hanging = kind === "willow", pine = kind === "needle";
  const stems = hanging ? 9 : pine ? 8 : 12;
  if (kind === "sedge") {
    for (let j = 0; j < 25; j++) {
      const angle = j * 2.4, reach = random();
      const out = new V(Math.cos(angle), 0, Math.sin(angle));
      const side = new V(-out.z, 0, out.x).multiplyScalar(0.009 + random() * 0.012);
      const base = out.clone().multiplyScalar(reach * 0.16).setY(-0.5);
      const knee = out.clone().multiplyScalar(reach * 0.23).setY(-0.11 - reach * 0.09);
      const tip = out.clone().multiplyScalar(reach * 0.54).setY(0.31 + random() * 0.21 - reach ** 2 * 0.47);
      const i = positions.length / 3;
      vertex(base.clone().sub(side), 0.16, 0);
      vertex(base.clone().add(side), 0.23, 0);
      vertex(knee.clone().sub(side), 0.58, 0.29);
      vertex(knee.clone().add(side), 0.74, 0.29);
      vertex(tip, 0.83 + random() * 0.38, 1);
      indices.push(i, i+1, i+2, i+2, i+1, i+3, i+2, i+3, i+4);
    }
  } else for (let j = 0; j < stems; j++) {
    const angle = 2.4 * j, reach = Math.sqrt((j + 0.5) / stems);
    const out = new V(Math.cos(angle), 0, Math.sin(angle));
    const side = new V(-out.z, 0, out.x);
    const start = hanging ? out.clone().multiplyScalar(reach * 0.42).setY(0.48) : new V(0, -0.12, 0);
    const end = hanging ? start.clone().addScaledVector(out, 0.1).setY(-0.49 + random() * 0.33)
      : out.clone().multiplyScalar(0.44 * reach).setY(0.43 - reach ** 2 * (pine ? 0.53 : 0.41));
    const i = positions.length / 3;
    const width = hanging ? 0.002 : 0.008;
    for (const direction of [side, out]) {
      vertex(start.clone().addScaledVector(direction, -width), 0.54, 0, true);
      vertex(start.clone().addScaledVector(direction, width), 0.54, 0, true);
      vertex(end, 0.8, 1, true);
    }
    indices.push(i, i+1, i+2, i+3, i+4, i+5);
    const leaves = hanging ? 18 : pine ? 16 : 13;
    for (let k = 0; k < leaves; k++) {
      const t = (k + random()) / leaves;
      const base = start.clone().lerp(end, t);
      const dir = (k % 2 ? -1 : 1) * (0.6 + random() * 0.46);
      const tip = base.clone().addScaledVector(side, dir * (hanging ? 0.047 : 0.108))
        .addScaledVector(out, hanging ? random() * 0.06 : 0.046 + random() * 0.053);
      tip.y += hanging ? -0.072 : random() * 0.11 - (pine ? 0.09 : 0.043);
      if (pine) {
        // A fan of tapering needles along a lateral shoot instead of broad blades.
        const stem = positions.length / 3;
        vertex(base.clone().addScaledVector(out, -0.006), 0.44, t, true);
        vertex(base.clone().addScaledVector(out, 0.006), 0.44, t, true);
        vertex(tip, 0.65, t, true);
        indices.push(stem, stem+1, stem+2);
        for (let m = 0; m < 7; m++) {
          const f = m / 7;
          const bud = base.clone().lerp(tip, f);
          const point = bud.clone().addScaledVector(out, 0.015 + random() * 0.055)
            .addScaledVector(side, dir * (0.032 + random() * 0.037));
          point.y += (random() - 0.55) * 0.095;
          const w = (m % 2 ? side : out).clone().multiplyScalar(0.006 + random() * 0.004);
          const id = positions.length / 3;
          vertex(bud.clone().sub(w), 0.36 + t * 0.3, t);
          vertex(bud.clone().add(w), 0.53 + t * 0.28, t);
          vertex(point, 0.81 + random() * 0.44, t + 0.055);
          indices.push(id, id+1, id+2);
        }
        continue;
      }
      const across = new V(tip.z-base.z, random() * 0.09 - 0.045, base.x-tip.x)
        .setLength(hanging ? 0.009 : 0.03 + random() * 0.019);
      blade(base, tip, across, hanging ? 0.004 : 0.015, 0.58 + 0.34 * t + random() * 0.36, t, t + 0.08);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
