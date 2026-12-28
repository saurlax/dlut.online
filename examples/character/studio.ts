import * as T from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const form = document.querySelector("form")!;
const file = form.querySelector("input")!;
const action = form.querySelector("select")!;
const focus = document.querySelector<HTMLButtonElement>("#focus")!;
const canvas = document.querySelector("canvas")!;
const message = document.querySelector<HTMLElement>("main p")!;
const info = document.querySelector("#info")!;
const views = document.querySelectorAll<HTMLButtonElement>(".views button");
const tabs = form.querySelectorAll<HTMLButtonElement>(".tabs button");
const panels = form.querySelectorAll("section");
const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = T.ACESFilmicToneMapping;
const scene = new T.Scene();
const camera = new T.PerspectiveCamera(25, 1, 0.01, 100);
const controls = new OrbitControls(camera, canvas);
const key = new T.DirectionalLight(0xfff2e4, 2.3);
key.position.set(-3, 4, 4);
const rim = new T.DirectionalLight(0xe1ecff, 2);
rim.position.set(2, 3, -3);
scene.add(key, rim, new T.HemisphereLight(0xfffbfa, 0xf9e7de, 1.35));

const manager = new T.LoadingManager();
manager.setURLModifier(url => {
  if (!url.startsWith("blob:") && !url.startsWith("data:")) throw Error("External resource");
  return url;
});
const loader = new GLTFLoader(manager);
let current: GLTF | undefined;
let mixer: T.AnimationMixer | undefined;
let closeUp = false;
let angle = 0;
const box = new T.Box3();

function select(buttons: NodeListOf<HTMLButtonElement>, index: number) {
  buttons.forEach((button, i) => button.setAttribute("aria-pressed", String(i === index)));
}

function frame(index: number) {
  if (!current) return;
  angle = index;
  select(views, index);
  const yaw = [0, Math.PI / 4, Math.PI / 2, Math.PI][index];
  const size = box.getSize(new T.Vector3());
  box.getCenter(controls.target);
  const width = size.x * Math.abs(Math.cos(yaw)) + size.z * Math.abs(Math.sin(yaw));
  let span = Math.max(size.y, width / camera.aspect);
  if (closeUp) {
    controls.target.y = box.max.y - size.y * 0.105;
    span = size.y * 0.24 / Math.min(1, camera.aspect);
  }
  camera.position.set(Math.sin(yaw), 0, Math.cos(yaw)).multiplyScalar(span * 2.72);
  camera.position.add(controls.target);
  controls.update();
}

new ResizeObserver(() => {
  if (!canvas.clientWidth || !canvas.clientHeight) return;
  renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  camera.aspect = canvas.clientWidth / canvas.clientHeight;
  camera.updateProjectionMatrix();
  frame(angle);
}).observe(canvas);
views.forEach((button, i) => button.onclick = () => frame(i));
tabs.forEach((button, i) => button.onclick = () => {
  select(tabs, i);
  panels.forEach((panel, j) => panel.hidden = i !== j);
});
focus.onclick = () => {
  closeUp = !closeUp;
  focus.textContent = closeUp ? "完整模型" : "面部特写";
  frame(angle);
};

function release(model: T.Group) {
  const textures = new Set<T.Texture>();
  const materials = new Set<T.Material>();
  model.removeFromParent();
  model.traverse(part => {
    if (!(part instanceof T.Mesh)) return;
    part.geometry.dispose();
    if (part instanceof T.SkinnedMesh) part.skeleton.dispose();
    for (const mat of [part.material].flat()) materials.add(mat);
  });
  for (const mat of materials) {
    for (const value of Object.values(mat)) if (value instanceof T.Texture) textures.add(value);
    mat.dispose();
  }
  for (const texture of textures) {
    texture.dispose();
    if (texture.image instanceof ImageBitmap) texture.image.close();
  }
}

function buildControls(model: GLTF) {
  action.replaceChildren(new Option("静止", "-1", true, true));
  model.animations.forEach((clip, i) => action.add(new Option(clip.name || String(i), String(i))));
  action.disabled = model.animations.length === 0;
  for (const panel of panels) panel.replaceChildren();

  const shapes = new Map<string, Array<(value: number) => void>>();
  model.scene.traverse(part => {
    if (!(part instanceof T.Mesh)) return;
    const label = document.createElement("label");
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.defaultChecked = part.visible;
    toggle.oninput = () => { part.visible = toggle.checked; };
    label.append(toggle, part.name || part.uuid);
    panels[1].append(label);
    for (const [name, index] of Object.entries(part.morphTargetDictionary ?? {})) {
      const weights = part.morphTargetInfluences!;
      const initial = weights[index];
      if (!shapes.has(name)) shapes.set(name, []);
      shapes.get(name)!.push(value => { weights[index] = initial + value; });
    }
  });
  for (const [name, setters] of shapes) {
    const label = document.createElement("label");
    const slider = document.createElement("input");
    const value = document.createElement("output");
    slider.type = "range";
    slider.min = "-100";
    slider.max = "100";
    slider.defaultValue = "0";
    value.defaultValue = "0";
    slider.oninput = () => {
      value.value = slider.value;
      setters.forEach(set => set(slider.valueAsNumber / 100));
    };
    label.append(name, value, slider);
    panels[0].append(label);
  }
  if (!shapes.size) panels[0].textContent = "模型未包含形态键。";
  tabs[shapes.size ? 0 : 1].click();
  return shapes.size;
}

action.onchange = () => {
  mixer!.stopAllAction();
  const clip = current!.animations[Number(action.value)];
  if (clip) mixer!.clipAction(clip).play();
};
form.onreset = () => requestAnimationFrame(() => {
  mixer?.stopAllAction();
  form.querySelectorAll("section input").forEach(input => input.dispatchEvent(new Event("input")));
  closeUp = false;
  focus.textContent = "面部特写";
  frame(0);
});

let loading = false;
async function openModel(input: File) {
  if (loading) return;
  loading = true;
  message.hidden = false;
  message.textContent = "正在读取模型…";
  try {
    const bytes = await input.arrayBuffer();
    if (new DataView(bytes).getUint32(0, true) !== 0x46546c67) throw Error("Expected GLB");
    const model = await loader.parseAsync(bytes, "");
    const bounds = new T.Box3().setFromObject(model.scene, true);
    const scale = bounds.getSize(new T.Vector3()).length();
    if (!Number.isFinite(scale) || scale === 0) {
      release(model.scene);
      throw Error("Empty model");
    }
    mixer?.stopAllAction();
    if (current) release(current.scene);
    current = model;
    mixer = new T.AnimationMixer(model.scene);
    box.copy(bounds);
    scene.add(model.scene);
    camera.near = scale / 1000;
    camera.far = scale * 100;
    camera.updateProjectionMatrix();
    controls.minDistance = scale / 12;
    controls.maxDistance = scale * 15;
    form.querySelector("fieldset")!.hidden = false;
    document.querySelector<HTMLElement>(".views")!.hidden = false;
    const count = buildControls(model);
    info.textContent = `${input.name} · ${count} 个形态键 · ${model.animations.length} 段动作`;
    closeUp = false;
    focus.textContent = "面部特写";
    frame(0);
    message.hidden = true;
  } catch {
    message.textContent = "无法读取，请选择内嵌贴图的未压缩 GLB 文件。";
  } finally {
    loading = false;
  }
}

document.querySelector("#open")!.addEventListener("click", () => file.click());
file.onchange = () => {
  if (file.files?.[0]) void openModel(file.files[0]);
  file.value = "";
};
window.ondragover = event => event.preventDefault();
window.ondrop = event => {
  event.preventDefault();
  if (event.dataTransfer?.files[0]) void openModel(event.dataTransfer.files[0]);
};

let last = performance.now();
renderer.setAnimationLoop(now => {
  mixer?.update(Math.min((now - last) / 1000, 0.06));
  last = now;
  if (current) renderer.render(scene, camera);
});
