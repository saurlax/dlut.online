import * as T from "three/webgpu";
import { Break, Fn, If, Loop, cameraPosition, float, materialColor, materialRoughness, mix,
  normalWorldGeometry, positionView, positionWorld, smoothstep, texture, time, uniform, vec2 } from "three/tsl";
import { noise, rainfall, wetness } from "./atmosphere";

export const closeDetail = uniform(0);
type UV = T.Node<"vec2">;
type Scalar = T.Node<"float">;

// Trace the view ray until it enters the height field and interpolate the crossing.
export function relief(origin: UV, direction: UV, height: (p: UV) => Scalar) {
  return Fn(() => {
    const strength = smoothstep(4, 17, positionView.length()).oneMinus().mul(closeDetail);
    const p = origin.toVar();
    If(strength.greaterThan(0.001), () => {
      const step = direction.mul(strength.div(12));
      const previous = height(p).oneMinus().toVar();
      Loop(12, ({ i }) => {
        p.subAssign(step);
        const delta = height(p).oneMinus().sub(float(i).add(1).div(12));
        If(delta.lessThanEqual(0), () => {
          p.addAssign(step.mul(delta.negate().div(previous.sub(delta).max(0.0001))));
          Break();
        });
        previous.assign(delta);
      });
    });
    return p;
  })();
}

export function mineral(brick: boolean) {
  const n = normalWorldGeometry.abs();
  const eye = cameraPosition.sub(positionWorld).normalize();
  const project = (p: T.Node<"vec3">) => n.y.greaterThan(0.7).select(p.xz,
    n.x.greaterThan(n.z).select(p.zy, p.xy));
  const height = (p: UV) => {
    const grit = texture(noise, p.mul(1.75)).level(float(0)).b;
    if (!brick) return grit;
    const row = p.y.div(0.075);
    const cell = vec2(p.x.div(0.24).add(row.floor().mul(0.5)), row).fract();
    const gap = cell.min(cell.oneMinus()).mul(vec2(0.24, 0.075));
    return smoothstep(0.002, 0.007, gap.x.min(gap.y)).mul(0.65).add(grit.mul(0.35));
  };
  const offset = project(eye).mul(0.005).div(normalWorldGeometry.dot(eye).abs().max(0.2));
  const p = relief(project(positionWorld), offset, height);
  const near = smoothstep(6, 18, positionView.length()).oneMinus().mul(closeDetail);
  return mix(1, height(p).mul(0.38).add(brick ? 0.7 : 0.81), near);
}

export function facade(material: T.MeshStandardNodeMaterial, masonry: boolean) {
  const n = normalWorldGeometry;
  const across = n.x.abs().greaterThan(n.z.abs()).select(positionWorld.z, positionWorld.x);
  const p = vec2(across, positionWorld.y);
  const path = texture(noise, p.mul(vec2(0.38, 0.08))).g;
  const strand = texture(noise, vec2(across.mul(1.9).add(path.mul(0.06)),
    positionWorld.y.add(time.mul(1.3)).mul(0.085))).r;
  const film = smoothstep(0.54, 0.82, strand).mul(rainfall).add(wetness.mul(0.15))
    .mul(n.y.abs().oneMinus()).mul(closeDetail).clamp();
  const base = material.colorNode ?? materialColor;
  let shade = masonry ? mineral(/brick/i.test(material.name)) : float(1);
  if (material.name.startsWith("Pixel exterior")) {
    // Keep the original window atlas. Add plaster grain and runoff only on opaque walls.
    const wall = smoothstep(0.1, 0.35, materialColor.r).mul(n.y.abs().oneMinus());
    const grain = texture(noise, p.div(1.5)).a.sub(0.5).mul(0.21);
    const streaks = path.sub(0.5).mul(0.17);
    const foot = smoothstep(0, 1.2, positionWorld.y).oneMinus().mul(0.3);
    shade = grain.add(streaks).sub(foot).mul(wall).add(1);
  }
  material.colorNode = base.mul(shade.mul(film.mul(-0.22).add(1)));
  material.roughnessNode = mix((material.roughnessNode as Scalar | null) ?? materialRoughness, 0.115, film);
}
