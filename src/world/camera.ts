import * as T from "three";

export type Motion = { x: number; z: number; yaw: number; run: boolean; jump?: boolean; ms: number };

const defaultPitch = 0.12;
const pitchLimit = 1.47;

export function firstPerson(camera: T.PerspectiveCamera, canvas: HTMLCanvasElement, yaw = 0, pitch = defaultPitch) {
  camera.rotation.order = "YXZ";
  camera.rotation.y = T.MathUtils.euclideanModulo(yaw, 2 * Math.PI);
  camera.rotation.x = T.MathUtils.clamp(pitch, -pitchLimit, pitchLimit);
  const keys = new Set<string>();
  let enabled = true;
  let jumpRequested = false;
  const jumpButton = document.querySelector<HTMLButtonElement>("#jumpButton")!;
  jumpButton.onpointerdown = event => {
    if (enabled && event.button === 0) jumpRequested = true;
  };
  jumpButton.onclick = event => {
    if (enabled && event.detail === 0) jumpRequested = true;
    jumpButton.blur();
  };
  const stick = document.querySelector<HTMLElement>("#stick")!;
  const knob = stick.firstElementChild as HTMLElement;
  const axis = new T.Vector2();

  function turn(dx: number, dy: number) {
    camera.rotation.y = T.MathUtils.euclideanModulo(camera.rotation.y - dx * 0.003, 2 * Math.PI);
    camera.rotation.x = T.MathUtils.clamp(camera.rotation.x - dy * 0.003, -pitchLimit, pitchLimit);
  }
  canvas.addEventListener("click", event => {
    if (enabled && event.pointerType === "mouse" && !document.pointerLockElement) {
      canvas.requestPointerLock?.()?.catch(() => canvas.focus());
    }
  });
  document.addEventListener("mousemove", event => {
    if (enabled && document.pointerLockElement === canvas) turn(event.movementX, event.movementY);
  });
  let look: { id: number; x: number; y: number } | undefined;
  canvas.addEventListener("pointerdown", e => {
    if (!enabled || document.pointerLockElement) return;
    canvas.setPointerCapture(e.pointerId);
    look = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener("pointermove", e => {
    if (enabled && look?.id === e.pointerId && !document.pointerLockElement) {
      turn(e.clientX - look.x, e.clientY - look.y);
      look.x = e.clientX;
      look.y = e.clientY;
    }
  });
  canvas.addEventListener("lostpointercapture", () => { look = undefined; });
  function steer(e: PointerEvent) {
    const rect = stick.getBoundingClientRect();
    axis.set(e.clientX - rect.left - rect.width / 2, e.clientY - rect.top - rect.height / 2)
      .divideScalar(rect.width * 0.34).clampLength(0, 1);
    knob.style.transform = `translate(${axis.x * 32}px, ${axis.y * 32}px)`;
  }
  stick.onpointerdown = e => { stick.setPointerCapture(e.pointerId); steer(e); };
  stick.onpointermove = e => { if (stick.hasPointerCapture(e.pointerId)) steer(e); };
  function reset() {
    jumpRequested = false;
    keys.clear();
    axis.set(0, 0);
    knob.style.transform = "";
    look = undefined;
  }
  stick.onlostpointercapture = reset;
  addEventListener("blur", reset);
  addEventListener("keydown", e => {
    if (!enabled || e.repeat || e.isComposing) return;
    if (e.code === "Space") {
      if (e.target instanceof HTMLButtonElement || e.ctrlKey || e.altKey || e.metaKey) return;
      e.preventDefault();
      jumpRequested = true;
    } else keys.add(e.code);
  });
  addEventListener("keyup", e => keys.delete(e.code));
  return {
    faceNorth() { camera.rotation.set(defaultPitch, 0, 0); },
    pause(value: boolean) {
      enabled = !value;
      reset();
      if (value && document.pointerLockElement) document.exitPointerLock();
    },
    takeJump() {
      const requested = jumpRequested;
      jumpRequested = false;
      return requested;
    },
    input(ms: number): Motion {
      const yaw = camera.rotation.y;
      const right = axis.x + Number(keys.has("KeyD")) - Number(keys.has("KeyA"));
      const forward = -axis.y + Number(keys.has("KeyW")) - Number(keys.has("KeyS"));
      const length = Math.max(1, Math.hypot(right, forward));
      return {
        x: (Math.cos(yaw) * right - Math.sin(yaw) * forward) / length,
        z: (-Math.sin(yaw) * right - Math.cos(yaw) * forward) / length,
        run: keys.has("ShiftLeft") || keys.has("ShiftRight") || axis.length() > 0.95, yaw, ms,
      };
    },
  };
}
