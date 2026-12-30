import { canvasFont } from "./font";
import { foldedMap } from "./paper";
import { read, type Catalog } from "./world/catalog";
import { terrain, type Position } from "./world/walking";

const names = { eda: "开发区", lingshui: "凌水", panjin: "盘锦" };
export type Campus = keyof typeof names;
const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function campusMap({ width, height, materials, materialRuns, buildings }: Catalog) {
  const ground = document.createElement("canvas");
  ground.width = width;
  ground.height = height;
  const surface = ground.getContext("2d")!;
  const colors: Record<string, string> = {
    outside: "#e1e9df", grass: "#c1d9be", woodland: "#94bf9f", water: "#83bed4",
    asphalt: "#ffffff", path: "#fffbed", "red-walk": "#dfa58b", track: "#d98e71",
    field: "#a4ce8a", court: "#79b9a5",
  };
  let offset = 0;
  for (let i = 0; i < materialRuns.length; i += 2) {
    surface.fillStyle = colors[materials[materialRuns[i+1]]] ?? "#dedad0";
    const end = offset + materialRuns[i];
    while (offset < end) {
      const n = Math.min(end - offset, width - offset % width);
      surface.fillRect(offset % width, Math.floor(offset / width), n, 1);
      offset += n;
    }
  }
  surface.fillStyle = "#778d99";
  surface.strokeStyle = "#536d78";
  for (const b of buildings) {
    surface.beginPath();
    for (const ring of [b.footprint, ...(b.holes ?? [])]) {
      surface.moveTo(...ring[0]);
      for (const p of ring) surface.lineTo(...p);
      surface.closePath();
    }
    surface.fill("evenodd");
    surface.stroke();
  }
  return ground;
}

export function controls(id: Campus, current: Catalog, actions: {
  multiplayer: boolean;
  timePreview: () => "night" | "day" | undefined;
  pause: (paused: boolean) => void;
  viewpoint: () => Position & { yaw: number; pitch: number };
  teleport: (p: Position, spawn: boolean) => void;
  chat: (text: string) => void;
}) {
  const settings = element<HTMLDialogElement>("settings");
  const atlas = element<HTMLDialogElement>("atlas");
  const climate = element<HTMLDialogElement>("climate");
  const conversation = element<HTMLDialogElement>("conversation");
  const form = conversation.querySelector("form")!;
  const input = form.querySelector("input")!;
  const messages = element("messages");
  const recent = element("recent");
  const [west, east] = atlas.querySelectorAll("canvas");
  const canvas = document.createElement("canvas");
  const pins = element("pins");
  const hint = element("hint");
  const share = element<HTMLButtonElement>("shareView");
  const tabs = element("tabs");
  const paper = foldedMap(atlas);
  const identity = element("identity");
  let selected = id;
  let map: Catalog | undefined;
  let online = false;
  let scale = 1, left = 0, top = 0;
  input.placeholder = "发送到" + names[id] + "校区";

  const localMap = campusMap(current);
  const mini = element("mapButton").querySelector("canvas")!.getContext("2d")!;
  const center = mini.canvas.width / 2;
  let lastX = NaN, lastZ = NaN, lastYaw = NaN;

  function updateMinimap() {
    const { x, z, yaw } = actions.viewpoint();
    if (x === lastX && z === lastZ && yaw === lastYaw) return;
    lastX = x;
    lastZ = z;
    lastYaw = yaw;
    mini.setTransform(1, 0, 0, 1, center, center);
    mini.fillStyle = "#e1e9df";
    mini.fillRect(-center, -center, center * 2, center * 2);
    mini.drawImage(localMap, -x, -z);
    mini.rotate(-yaw);
    mini.beginPath();
    mini.moveTo(0, -21);
    mini.lineTo(15, 15);
    mini.lineTo(0, 9);
    mini.lineTo(-15, 15);
    mini.closePath();
    mini.fillStyle = "#db4229";
    mini.fill();
    mini.lineJoin = "round";
    mini.lineWidth = 4;
    mini.strokeStyle = "white";
    mini.stroke();
  }

  const markerFont = canvasFont(12, "0123456789", draw);

  function draw() {
    if (!map || !atlas.open) return;
    const { width, height, landmarks } = map;
    const w = west.clientWidth + east.clientWidth, h = west.clientHeight;
    scale = Math.min(w / width, h / height);
    left = (w - width * scale) / 2;
    top = (h - height * scale) / 2;
    const ratio = Math.min(2, devicePixelRatio);
    canvas.width = w * ratio;
    canvas.height = h * ratio;
    const ctx = canvas.getContext("2d")!;
    ctx.scale(ratio, ratio);
    ctx.translate(left, top);
    ctx.scale(scale, scale);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(map === current ? localMap : campusMap(map), 0, 0);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.font = markerFont;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    function marker(x: number, z: number, number?: number) {
      const px = left + x * scale, py = top + z * scale;
      ctx.beginPath();
      ctx.arc(px, py, number ? 10 : 6, 0, Math.PI * 2);
      ctx.fillStyle = number ? "#163e54" : "#db4229";
      ctx.fill();
      ctx.strokeStyle = "#fffaf0";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = "white";
      if (number) ctx.fillText(String(number), px, py);
    }
    landmarks.forEach(([, x, z], i) => marker(x, z, i + 1));
    if (selected === id) {
      const { x, z, yaw } = actions.viewpoint();
      ctx.save();
      ctx.translate(left + x * scale, top + z * scale);
      ctx.rotate(-yaw);
      ctx.beginPath();
      ctx.moveTo(0, -17);
      ctx.lineTo(-6, -5);
      ctx.lineTo(6, -5);
      ctx.closePath();
      ctx.fillStyle = "#db4229";
      ctx.fill();
      ctx.strokeStyle = "#fffaf0";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
      marker(x, z);
    }
    // Split the same print at the hinge so each leaf can rotate independently.
    for (const leaf of [west, east]) {
      leaf.width = Math.round(leaf.clientWidth * ratio);
      leaf.height = canvas.height;
      leaf.getContext("2d")!.drawImage(canvas, leaf === west ? 0 : -west.width, 0);
      leaf.onclick = e => {
        const x = e.offsetX + (leaf === west ? 0 : west.clientWidth);
        const z = e.offsetY;
        const pin = landmarks.find(([, px, pz]) =>
          Math.hypot(left + px * scale - x, top + pz * scale - z) <= 12);
        if (pin) choose(pin[1], pin[2]);
        else choose((x - left) / scale, (z - top) / scale);
      };
    }
  }

  function choose(x: number, z: number, spawn = false) {
    if (!map || atlas.classList.contains("folding")) return;
    if (actions.multiplayer && !online) { hint.textContent = "连接恢复后可传送"; return; }
    if (x < 0 || z < 0 || x >= map.width || z >= map.height) { hint.textContent = "请选择校区范围内的地点"; return; }
    const { floor } = terrain(map);
    // Find the closest walkable cell around a building or shoreline.
    let target: Position | undefined;
    let best = 100 ** 2;
    for (let dx = -100; dx <= 100; dx++) {
      for (let dz = -100; dz <= 100; dz++) {
        const d = dx * dx + dz * dz;
        if (d >= best) continue;
        const px = Math.floor(x) + dx + 0.5, pz = Math.floor(z) + dz + 0.5;
        const y = floor(px, pz);
        if (y !== undefined) { best = d; target = { x: px, y, z: pz }; }
      }
    }
    if (!target) { hint.textContent = "附近没有可通行地面"; return; }
    if (selected === id) {
      actions.teleport(target, spawn);
      fold();
    } else {
      const params = destination(selected, target);
      void fold().then(() => { location.search = params.toString(); });
    }
  }
  element("spawn").onclick = () => { if (map) choose(...map.spawn, true); };
  function destination(campus: Campus, { x, y, z }: Position) {
    // Keep millimeter rounding inside the original walkable cell.
    const meters = (value: number) => String(Math.min(+value.toFixed(3), Math.floor(value) + 0.999));
    const params = new URLSearchParams({ campus, x: meters(x), z: meters(z) });
    if (y !== 0) params.set("y", y.toFixed(4));
    const preview = actions.timePreview();
    if (preview) params.set("time", preview);
    return params;
  }
  share.onclick = async () => {
    const token = request;
    const pose = actions.viewpoint();
    const url = new URL(location.pathname, location.origin);
    url.search = destination(id, pose).toString();
    url.searchParams.set("yaw", String(+pose.yaw.toFixed(5)));
    url.searchParams.set("pitch", String(+pose.pitch.toFixed(5)));
    if (navigator.share && matchMedia("(pointer: coarse)").matches) {
      try {
        await navigator.share({ title: names[id] + "校区 · DLUT Online", url: url.href });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url.href);
      if (token === request) hint.textContent = "视角链接已复制";
    } catch {
      if (token !== request) return;
      const link = document.createElement("input");
      link.readOnly = true;
      link.value = url.href;
      link.setAttribute("aria-label", "手动复制视角链接");
      link.onclick = () => link.select();
      hint.replaceChildren(link);
      link.focus();
      link.select();
    }
  };
  let request = 0;
  async function select(campus: Campus, animate = false) {
    const token = ++request;
    const forward = Object.keys(names).indexOf(campus) > Object.keys(names).indexOf(selected);
    const flip = animate && campus !== selected;

    selected = campus;
    share.hidden = campus !== id;
    map = undefined;
    element("mapTitle").textContent = names[campus] + "校区";
    if (!animate) west.width = east.width = 1;
    pins.replaceChildren();
    hint.textContent = "正在加载地图";
    for (const child of tabs.children) child.setAttribute("aria-pressed", String(child.id === campus));
    try {
      const data = campus === id ? current : await read<Catalog>(`/campuses/${campus}/stream/index.json`);
      if (token !== request || !atlas.open) return;
      map = data;
      hint.textContent = "点选地点传送";
      data.landmarks.forEach(([label, x, z], i) => {
        const button = document.createElement("button");
        button.textContent = label;
        button.dataset.index = String(i + 1);
        button.onclick = () => choose(x, z);
        pins.append(button);
      });
      if (flip) paper.turn(forward ? east : west, forward ? west : east, draw);
      else draw();
    } catch {
      if (token === request) hint.textContent = "加载失败，点击校区重试";
    }
  }
  for (const campus of Object.keys(names) as Campus[]) {
    const tab = document.createElement("button");
    tab.id = campus;
    tab.textContent = names[campus];
    tab.onclick = () => {
      paper.center();
      void select(campus, true);
    };
    tabs.append(tab);
  }
  new ResizeObserver(() => {
    if (!atlas.open) return;
    paper.center();
    draw();
  }).observe(atlas);
  function show(dialog: HTMLDialogElement) {
    actions.pause(true);
    dialog.showModal();
    if (dialog === atlas) {
      paper.center();
      void select(id);
      atlas.classList.add("raised");
    } else if (dialog === conversation) {
      recent.replaceChildren();
      input.focus();
      messages.scrollTop = messages.scrollHeight;
    }
  }
  async function fold() {
    if (atlas.classList.contains("folding")) return;
    atlas.classList.add("folding");
    request++;
    atlas.querySelector(".turn")?.remove();
    await paper.fold();
    atlas.close();
    atlas.classList.remove("raised", "folding");
  }
  atlas.oncancel = e => { e.preventDefault(); fold(); };
  for (const dialog of [atlas, conversation, settings, climate]) {
    const close = dialog === atlas ? fold : () => dialog.close();
    for (const button of dialog.querySelectorAll<HTMLButtonElement>(".close")) button.onclick = close;
    dialog.onclose = () => {
      if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
      actions.pause(false);
    };
    dialog.onclick = e => {
      if (e.target === atlas) fold();
      if (dialog !== atlas && e.target === dialog) {
        const b = dialog.getBoundingClientRect();
        if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) close();
      }
    };
  }
  const fullscreen = element<HTMLButtonElement>("fullscreenButton");
  if (document.fullscreenEnabled) {
    fullscreen.hidden = false;
    function syncFullscreen() {
      fullscreen.querySelector("span")!.textContent = document.fullscreenElement ? "退出全屏" : "全屏";
    }
    document.addEventListener("fullscreenchange", syncFullscreen);
    syncFullscreen();
    fullscreen.onclick = async () => {
      fullscreen.blur();
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen({ navigationUI: "hide" });
      } catch (error) {
        console.warn("Fullscreen request failed", error);
      }
    };
  }
  const categories = Array.from(settings.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  function selectCategory(selected: HTMLButtonElement) {
    for (const tab of categories) {
      const active = tab === selected;
      tab.tabIndex = active ? 0 : -1;
      tab.autofocus = active;
      tab.setAttribute("aria-selected", String(active));
      element(tab.getAttribute("aria-controls")!).hidden = !active;
    }
    settings.scrollTop = 0;
    selected.focus({ preventScroll: true });
  }
  categories.forEach((tab, i) => {
    tab.onclick = () => selectCategory(tab);
    tab.onkeydown = event => {
      const count = categories.length;
      let next: number;
      switch (event.key) {
        case "ArrowLeft": next = (i + count - 1) % count; break;
        case "ArrowRight": next = (i + 1) % count; break;
        case "Home": next = 0; break;
        case "End": next = count - 1; break;
        default: return;
      }
      event.preventDefault();
      selectCategory(categories[next]);
    };
  });
  element<HTMLButtonElement>("settingsButton").disabled = false;
  element("settingsButton").onclick = () => show(settings);
  element("mapButton").onclick = () => show(atlas);
  if (actions.multiplayer) {
    const chat = element("chatButton");
    chat.hidden = false;
    chat.onclick = () => show(conversation);
  } else {
    const adjust = element("adjust");
    adjust.hidden = false;
    adjust.onclick = () => show(climate);
  }
  addEventListener("keydown", e => {
    if (e.repeat || e.isComposing || settings.open || climate.open || conversation.open || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.code === "KeyM") {
      e.preventDefault();
      if (atlas.open) fold(); else show(atlas);
    } else if (actions.multiplayer && e.key === "Enter" && !atlas.open && !(e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement)) {
      e.preventDefault();
      show(conversation);
    }
  });
  form.onsubmit = e => {
    e.preventDefault();
    if (online && input.value.trim()) {
      actions.chat(input.value.trim());
      input.value = "";
      conversation.close();
    }
  };
  return {
    updateMinimap,
    get mapOpen() { return atlas.open; },
    status(label: string, connected: boolean) {
      online = connected;
      identity.title = label;
      identity.classList.toggle("online", connected);
      if (!connected) element("name").textContent = label;
      form.querySelector("button")!.disabled = !connected;
    },
    name(value: string) {
      const name = element("name");
      if (name.textContent !== value) name.textContent = value;
    },
    chat(text: string, name?: string) {
      const line = document.createElement("p");
      if (name) {
        const author = document.createElement("b");
        author.textContent = name;
        line.append(author, " ");
      }
      if (!name) line.className = "notice";
      line.append(text);
      messages.append(line);
      if (messages.childElementCount > 80) messages.firstElementChild!.remove();
      messages.scrollTop = messages.scrollHeight;
      if (!conversation.open) {
        const copy = line.cloneNode(true) as HTMLElement;
        recent.append(copy);
        if (recent.childElementCount > 3) recent.firstElementChild!.remove();
        setTimeout(() => copy.remove(), 5500);
      }
    },
  };
}
