import "./style.css";
import { controls } from "./interface";
import { connect } from "./network";
import { firstPerson, type Motion } from "./world/camera";
import { request, type Catalog } from "./world/catalog";
import { createView } from "./world/render";
import { campusStream } from "./world/stream";
import { visitors } from "./world/visitors";
import { terrain } from "./world/walking";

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
const { scene, camera, renderer, render, resize, lights } = createView(map, query.get("time") === "night");
const stream = campusStream(scene, map, renderer.shadowMap, lights);
const ground = terrain(map);
const people = multiplayer ? visitors(scene, ground.elevation) : undefined;
const view = firstPerson(camera, renderer.domElement, id === "eda" ? Math.PI : 0);
const position = { x: map.spawn[0], z: map.spawn[1] };
let seq = 0, revision = 0, pendingJump = 0;
let previous = performance.now(), elapsed = 0, lastYaw = NaN;
let pending: (Motion & { seq: number })[] = [];
let arrival: { x: number; z: number } | undefined;
if (query.has("x") && query.has("z")) {
  const x = Number(query.get("x")), z = Number(query.get("z"));
  query.delete("x");
  query.delete("z");
  history.replaceState(null, "", "?" + query);
  if (ground.open(x, z)) arrival = { x, z };
}
if (!multiplayer && arrival) Object.assign(position, arrival);

const ui = controls(id, map, {
  multiplayer,
  pause: view.pause,
  position,
  jump(p) {
    if (!session) { Object.assign(position, p); return; }
    pendingJump = ++seq;
    session.jump(p, seq);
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
      pending = [];
      pendingJump = 0;
    }
  },
  state([self, ...others]) {
    ui.name(self.name);
    people?.sync(others);
    if (pendingJump <= self.ack) pendingJump = 0;
    revision = self.revision;
    position.x = self.x;
    position.z = self.z;
    // Replay only movement that the server has not yet acknowledged.
    pending = pending.filter(input => input.seq > self.ack);
    for (const input of pending) ground.move(position, input);
    if (arrival) {
      pendingJump = ++seq;
      session!.jump(arrival, seq);
      arrival = undefined;
    }
  },
}) : undefined;

// Resizing clears the WebGL canvas even when the map is covering the scene.
let needsResize = true;
let viewHeight = 0;
new ResizeObserver(() => { needsResize = true; }).observe(document.body);
renderer.setAnimationLoop(now => {
  const dt = Math.min(Math.max(now - previous, 0), 100);
  previous = now;
  // Keep the last campus frame behind the paper while network updates continue.
  if (ui.mapOpen && !needsResize) return;
  if (needsResize) {
    const { clientWidth, clientHeight } = document.body;
    if (!clientWidth || !clientHeight) return;
    viewHeight = clientHeight;
    resize(clientWidth, clientHeight);
    needsResize = false;
  }
  elapsed = Math.min(elapsed + dt, 100);
  if (!session) {
    ground.move(position, view.input(dt));
  } else if (session.online && !pendingJump && elapsed >= 50 && pending.length < 60) {
    const input = view.input(elapsed);
    if (input.x || input.z || lastYaw !== input.yaw) {
      ground.move(position, input);
      lastYaw = input.yaw;
      pending.push({ ...input, seq: ++seq });
      session.move(input, seq, revision);
    }
    elapsed = 0;
  }
  const predicted = { ...position };
  if (session?.online && !pendingJump && pending.length < 60) ground.move(predicted, view.input(elapsed));
  camera.position.set(predicted.x, 1.65 + ground.elevation(predicted.x, predicted.z), predicted.z);
  stream(camera, now);
  people?.update(camera, now, dt / 1000, viewHeight);
  render(now, dt / 1000, camera.position);
});
