import * as T from "three/webgpu";
import { screenUV, smoothstep, texture, uniform, positionWorld, positionView, vec2 } from "three/tsl";
import { wetness } from "./atmosphere";

// The reflection camera sees scenery, sky and trees on layer 1. Ground and water
// stay on layer 0 so neither can sample its own unfinished reflection.
const plane = uniform(0);
const strength = uniform(0);
const target = new T.RenderTarget(1, 1, { type: T.HalfFloatType });
const mirror = new T.PerspectiveCamera();
const up = new T.Vector3(0, 1, 0);
const forward = new T.Vector3(), size = new T.Vector2();

export function puddleLight(pool: T.Node<"float">, rings: T.Node<"float">) {
  const local = smoothstep(0.06, 0.3, positionWorld.y.sub(plane).abs()).oneMinus()
    .mul(smoothstep(10, 36, positionView.length()).oneMinus());
  const reflected = texture(target.texture, screenUV.flipX().add(vec2(0, rings.mul(0.012))));
  return reflected.rgb.mul(local).mul(pool).mul(strength);
}

export function reflectPuddles(renderer: T.WebGPURenderer, scene: T.Scene, camera: T.PerspectiveCamera,
  enabled: boolean, elevation: number) {
  plane.value = elevation;
  strength.value = enabled && wetness.value > 0.08 ? 0.32 : 0;
  if (!strength.value) {
    if (target.width === 1) renderer.initRenderTarget(target);
    return;
  }
  renderer.getDrawingBufferSize(size);
  const ratio = Math.min(0.5, 1536 / Math.max(size.x, size.y));
  target.setSize(Math.max(1, Math.floor(size.x * ratio)), Math.max(1, Math.floor(size.y * ratio)));
  mirror.copy(camera, false);
  mirror.layers.set(1);
  mirror.position.y = 2 * elevation - camera.position.y;
  mirror.up.set(0, 1, 0).applyQuaternion(camera.quaternion).reflect(up);
  camera.getWorldDirection(forward).reflect(up);
  mirror.lookAt(forward.add(mirror.position));
  const previous = renderer.getRenderTarget();
  try {
    renderer.setRenderTarget(target);
    renderer.render(scene, mirror);
  } finally {
    renderer.setRenderTarget(previous);
  }
}
