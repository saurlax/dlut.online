import "./style.css";
import { observeWeather, type SkyState } from "./weather";
import { graphics, rendererPreference, ultra } from "./quality";
import { controls } from "./interface";
import { connect } from "./network";
import { firstPerson, type Motion } from "./world/camera";
import { request, type Catalog } from "./world/catalog";
import { createView } from "./world/render";
import { campusStream } from "./world/stream";
import { visitors } from "./world/visitors";
import { jumpDuration, jumpHeight, terrain } from "./world/walking";

if (!/Windows NT/.test(navigator.userAgent)) document.documentElement.classList.add("touch-controls");

// A mobile keyboard can shrink the visible area without changing the layout viewport.
const viewport = window.visualViewport;
if (viewport) {
  const sync = () => {
    const style = document.documentElement.style;
    if (viewport.scale !== 1) return;
    style.setProperty("--visible-height", viewport.height + "px");
    style.setProperty("--view-top", viewport.offsetTop + "px");
  };
  viewport.addEventListener("resize", sync);
  viewport.addEventListener("scroll", sync);
  document.addEventListener("fullscreenchange", sync);
  sync();
}

const query = new URLSearchParams(location.search);
const campus = query.get("campus");
const id = campus === "lingshui" || campus === "panjin" ? campus : "eda";
const index = await request(`/campuses/${id}/stream/index.json`);
const multiplayer = index.headers.get("X-DLUT-Multiplayer") === "1";
const map: Catalog = await index.json();
const preference = rendererPreference();
const { scene, camera, renderer, render, resize, lights, shadow, gpu, setSky } = await createView(map, id, preference === "gl");
const recording = import.meta.env.MODE === "director" && !multiplayer;
const { stream, setTime } = campusStream(scene, map, shadow, lights);
function applySky(state: SkyState) {
  setTime(state.minuteOfDay);
  setSky(state);
}
let nextSky: SkyState;
const weather = observeWeather(id, multiplayer, query.get("time"),
  recording ? state => { nextSky = state; } : applySky, history.state?.weather);
const ground = terrain(map);
const people = multiplayer ? visitors(scene, ground.elevation) : undefined;
const position = { x: map.spawn[0], y: 0, z: map.spawn[1] };
let landsAt = 0;
let seq = 0, revision = 0, pendingTeleport = 0;
let previous = performance.now(), elapsed = 0, lastYaw = NaN;
let pending: (Motion & { seq: number })[] = [];
let arrival: typeof position | undefined;
function parameter(key: string) {
  const value = query.get(key)?.trim();
  if (value && Number.isFinite(Number(value))) return Number(value);
}

const x = parameter("x"), z = parameter("z");
if (x !== undefined && z !== undefined) {
  const y = ground.floor(x, z, parameter("y"));
  if (y !== undefined) arrival = { x, y, z };
}
const view = firstPerson(camera, renderer.domElement,
  arrival && parameter("yaw"), arrival && parameter("pitch"));
if (query.has("x") || query.has("z")) {
  for (const key of ["x", "y", "z", "yaw", "pitch"]) query.delete(key);
  history.replaceState(null, "", "?" + query);
}
if (!multiplayer && arrival) Object.assign(position, arrival);

let viewpoint = { ...position };
const ui = controls(id, map, {
  multiplayer, timePreview: weather.timePreview,
  pause: view.pause,
  viewpoint() {
    return { ...viewpoint, yaw: camera.rotation.y, pitch: camera.rotation.x };
  },
  teleport(p, spawn) {
    if (spawn) view.faceNorth();
    if (!session) { Object.assign(position, p); landsAt = 0; return; }
    pendingTeleport = ++seq;
    session.teleport(p, seq);
  },
  chat(text) { session?.chat(text); },
});

const session = multiplayer ? connect(id, {
  chat: ui.chat,
  status(label, online) {
    ui.status(label, online);
    if (!online) {
      lastYaw = NaN;
      people?.sync([]);
      landsAt = 0;
      pending = [];
      pendingTeleport = 0;
    }
  },
  state([self, ...others]) {
    ui.name(self.name);
    people?.sync(others);
    if (pendingTeleport <= self.ack) pendingTeleport = 0;
    if (revision !== self.revision) landsAt = 0;
    revision = self.revision;
    position.x = self.x;
    position.y = self.y;
    position.z = self.z;
    if (pending.some(input => input.jump && input.seq <= self.ack)) {
      landsAt = Math.min(landsAt, performance.now() + (self.jumpMs ?? 0));
    }
    // Replay only movement that the server has not yet acknowledged.
    pending = pending.filter(input => input.seq > self.ack);
    for (const input of pending) ground.move(position, input);
    if (arrival) {
      pendingTeleport = ++seq;
      session!.teleport(arrival, seq);
      arrival = undefined;
    }
  },
}) : undefined;

// Resizing clears the canvas even when the map is covering the scene.
let needsResize = true;
let viewHeight = 0;
const quality = graphics(gpu, preference, () => { needsResize = true; }, () => {
  // Reuse the existing arrival path, including server validation in multiplayer.
  const url = new URL(location.href);
  const target = multiplayer && arrival ? arrival : position;
  url.searchParams.set("x", String(target.x));
  url.searchParams.set("z", String(target.z));
  if (target.y !== 0) url.searchParams.set("y", String(target.y));
  url.searchParams.set("yaw", String(camera.rotation.y));
  url.searchParams.set("pitch", String(camera.rotation.x));
  history.replaceState({ weather: weather.snapshot() }, "", url);
  location.reload();
});
document.addEventListener("visibilitychange", quality.reset);
new ResizeObserver(() => { needsResize = true; quality.reset(); }).observe(document.body);
if (recording) {
  const { director } = await import("./shot");
  Object.assign(window, { director: director(camera, ultra, stream, resize, render, () => applySky(nextSky)) });
} else renderer.setAnimationLoop(now => {
  const dt = Math.min(Math.max(now - previous, 0), 100);
  previous = now;
  // Keep the last campus frame behind the paper while network updates continue.
  if (document.hidden) return;
  if (ui.mapOpen && !needsResize) return;
  if (needsResize) {
    const { clientWidth, clientHeight } = document.body;
    if (!clientWidth || !clientHeight) return;
    viewHeight = clientHeight;
    resize(clientWidth, clientHeight, quality.preset);
    needsResize = false;
  }
  elapsed = Math.min(elapsed + dt, 100);
  const jump = view.takeJump() && now >= landsAt;
  if (!session) {
    if (jump) landsAt = now + jumpDuration;
    ground.move(position, view.input(dt));
  } else if (session.online && !pendingTeleport && (elapsed >= 50 || (jump && elapsed > 0)) && pending.length < 60) {
    const input = view.input(elapsed);
    if (jump) {
      landsAt = now + jumpDuration;
      input.jump = true;
    }
    if (jump || input.x || input.z || lastYaw !== input.yaw) {
      ground.move(position, input);
      lastYaw = input.yaw;
      pending.push({ ...input, seq: ++seq });
      session.move(input, seq, revision);
    }
    elapsed = 0;
  }
  const predicted = { ...position };
  if (session?.online && !pendingTeleport && pending.length < 60) ground.move(predicted, view.input(elapsed));
  viewpoint = predicted;
  camera.position.set(predicted.x, 1.65 + predicted.y + jumpHeight(landsAt - now) + ground.elevation(predicted.x, predicted.z), predicted.z);
  stream(camera, now, quality.preset);
  people?.update(camera, now, dt / 1000, viewHeight);
  ui.updateMinimap();
  render(camera.position, dt / 1000);
  if (!ui.mapOpen) quality.sample(now);
});
