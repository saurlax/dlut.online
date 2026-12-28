import * as T from "three/webgpu";
import { time } from "three/tsl";
import { lens } from "./world/optics";
import type { Preset } from "./quality";
import type { campusStream } from "./world/stream";

type XYZ = [number, number, number];
interface Key {
  t: number;
  eye: XYZ;
  aim: XYZ;
  focus: number;
  mm: number;
}
interface Shot {
  keys: Key[];
  fps: number;
  aperture: number;
  shutter: number;
  grade: number;
  vignette: number;
  flare: number;
}

// Only the local director build exposes this stepping API. The caller awaits each
// completed frame before taking a screenshot or advancing the simulation.
export function director(camera: T.PerspectiveCamera, preset: Preset, stream: ReturnType<typeof campusStream>["stream"],
  resize: (width: number, height: number, preset: Preset) => void, render: (eye: T.Vector3, dt: number) => void, lockSky: () => void) {
  document.querySelectorAll<HTMLElement>("body > :not(canvas)").forEach(el => el.style.setProperty("display", "none", "important"));
  let clock = 0, tick = 0;
  time.onRenderUpdate(() => clock);
  return (shot: Shot) => {
    const { keys, fps } = shot;
    const finite = (v: XYZ) => v.length === 3 && v.every(Number.isFinite);
    if (!Number.isFinite(fps) || fps <= 0 || keys.length < 2 || keys[0].t !== 0 ||
      keys.some((k, i) => !finite(k.eye) || !finite(k.aim) || !Number.isFinite(k.t) ||
        (i && k.t <= keys[i - 1].t) || !(k.mm >= 8 && k.mm <= 400 && k.focus > k.mm / 1000)) ||
      !(shot.aperture >= 0.7 && shot.aperture <= 64) ||
      ![shot.shutter, shot.grade, shot.vignette, shot.flare].every(v => v >= 0 && v <= 1)) {
      throw new Error("Invalid shot parameters");
    }
    const path = (name: "eye" | "aim") => new T.CatmullRomCurve3(keys.map(k => new T.Vector3(...k[name])));
    const eye = path("eye"), aim = path("aim");
    lens.aperture.value = shot.aperture;
    lens.shutter.value = shot.shutter;
    lens.grade.value = shot.grade;
    lens.vignette.value = shot.vignette;
    lens.flare.value = shot.flare;
    let index = 0;
    lockSky();
    resize(document.body.clientWidth, document.body.clientHeight, preset);
    return async () => {
      clock = index / fps;
      const i = keys.findIndex(k => k.t >= clock && k.t > 0);
      if (i < 0) return false;
      const a = keys[i - 1], b = keys[i];
      const f = (clock - a.t) / (b.t - a.t);
      const u = (i - 1 + f) / (keys.length - 1);
      camera.position.copy(eye.getPoint(u));
      camera.lookAt(aim.getPoint(u));
      const ease = T.MathUtils.smoothstep(f, 0, 1);
      lens.focus.value = 1 / T.MathUtils.lerp(1 / a.focus, 1 / b.focus, ease);
      const mm = T.MathUtils.lerp(a.mm, b.mm, ease);
      lens.focal.value = mm / 1000;
      camera.filmGauge = 36;
      camera.setFocalLength(mm);
      while (!stream(camera, tick += 125, preset)) await new Promise(resolve => setTimeout(resolve, 16));
      // Three advances the frame ID on animation ticks. Each temporal pass needs its own tick.
      for (let n = index === 0 ? 5 : 0; n >= 0; n--) {
        await new Promise(requestAnimationFrame);
        render(camera.position, index === 0 ? 0 : 1 / fps);
      }
      index++;
      return true;
    };
  };
}
