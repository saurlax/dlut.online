import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const form = document.querySelector("form")!;
const sections = form.querySelectorAll("section");
const canvas = document.querySelector("canvas")!;
const message = document.querySelector("p")!;
const views = document.querySelectorAll<HTMLButtonElement>(".views button");
const tabs = form.querySelectorAll<HTMLButtonElement>(".tabs button");

const shapeControls = [
  ["Jaw", "下颌宽度", -10], ["Chin", "下巴长度", 8],
  ["EyeSize", "眼睛大小", 10], ["Tilt", "眼尾高度", 5],
  ["Bridge", "鼻梁高度", 5], ["Smile", "嘴角弧度", 8],
  ["Shoulders", "肩宽", 35], ["Torso", "躯干宽度", -22],
] as const;

function buildControls() {
  for (const [name, text, initial] of shapeControls) {
    const label = document.createElement("label");
    const slider = document.createElement("input");
    const value = document.createElement("output");
    slider.type = "range";
    slider.min = "-100";
    slider.max = "100";
    slider.name = name;
    slider.defaultValue = String(initial);
    slider.setAttribute("aria-label", text);
    label.append(text, value, slider);
    sections[name === "Shoulders" || name === "Torso" ? 1 : 0].append(label);
  }
  for (const [text, color] of Object.entries({
    霜白: "#aaa89e", 雾蓝: "#567498", 松绿: "#38625d", 酒红: "#873b49", 墨黑: "#393948",
  })) {
    const swatch = document.createElement("input");
    swatch.type = "radio";
    swatch.name = "dye";
    swatch.value = color;
    swatch.style.background = color;
    swatch.setAttribute("aria-label", text);
    swatch.title = text;
    swatch.defaultChecked = text === "墨黑";
    form.querySelector(".colors")!.append(swatch);
  }
}

function select(buttons: NodeListOf<HTMLButtonElement>, index: number) {
  buttons.forEach((button, i) => button.setAttribute("aria-pressed", String(i === index)));
}

async function start() {
  const { scene: model } = await new GLTFLoader().loadAsync("./studio.glb");
  const scene = new T.Scene();
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const camera = new T.PerspectiveCamera(26, 1, 0.02, 20);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.minDistance = 0.46;
  controls.maxDistance = 2.4;
  controls.minPolarAngle = 0.9;
  controls.maxPolarAngle = 2.1;
  scene.add(model, new T.HemisphereLight(0xfffbfa, 0xffeeee, 2.44));
  const key = new T.DirectionalLight(0xfff9ff, 1.05);
  key.position.set(-3, 4, 4);
  scene.add(key);
  let view = 0;
  function frame(index: number) {
    view = index;
    select(views, index);
    const [height, distance] = [[1.665, 0.98], [1.642, 1.18], [1.552, 1.59]][index];
    controls.target.set(0, height, 0.03);
    camera.position.set(0.04, 0.02, 1).setLength(distance / Math.min(1, camera.aspect / 0.86));
    camera.position.add(controls.target);
    controls.update();
  }
  new ResizeObserver(() => {
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    camera.aspect = canvas.clientWidth / canvas.clientHeight;
    camera.updateProjectionMatrix();
    frame(view);
  }).observe(canvas);
  views.forEach((button, i) => button.onclick = () => frame(i));
  tabs.forEach((button, i) => button.onclick = () => {
    select(tabs, i);
    sections.forEach((section, j) => section.hidden = i !== j);
    frame(i === 0 ? 0 : 2);
  });

  const mesh = (name: string) => model.getObjectByName(name) as T.Mesh<T.BufferGeometry, T.MeshLambertMaterial>;
  const eyes = mesh("Eyes");
  let eyeSize = 0;
  const jacket = mesh("Jacket");
  const shirt = mesh("Shirt");
  for (const part of model.children) {
    if (part instanceof T.Mesh) {
      part.material = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
    }
  }
  function update() {
    const data = new FormData(form);
    const outer = data.get("outfit") === "jacket";
    jacket.visible = mesh("Piping").visible = outer;
    mesh("Jewel").visible = data.get("jewel") === "on";
    shirt.material.color.setRGB(1, 1, 1);
    const color = new T.Color(String(data.get("dye")));
    (outer ? jacket : shirt).material.color.copy(color).multiplyScalar(18);
    for (const slider of form.querySelectorAll<HTMLInputElement>("input[type=range]")) {
      if (slider.name === "EyeSize") eyeSize = slider.valueAsNumber / 100;
      slider.previousElementSibling!.textContent = slider.value;
      for (const part of model.children) {
        if (!(part instanceof T.Mesh)) continue;
        const slot = part.morphTargetDictionary?.[slider.name];
        if (slot !== undefined) part.morphTargetInfluences![slot] = slider.valueAsNumber / 100;
      }
    }
  }
  buildControls();
  form.querySelector("fieldset")!.disabled = false;
  form.oninput = update;
  form.onreset = () => requestAnimationFrame(() => { update(); frame(view); });
  update();
  message.hidden = true;
  renderer.setAnimationLoop(now => {
    const blink = Math.max(0, 1 - Math.abs(now % 4700 - 2300) / 110);
    const slots = eyes.morphTargetDictionary!;
    const weights = eyes.morphTargetInfluences!;
    weights[slots.EyeSize] = eyeSize * (1 - blink);
    weights[slots.Blink] = blink * 0.94;
    renderer.render(scene, camera);
  });
}

start().catch(error => {
  console.error(error);
  message.textContent = "角色加载失败，请检查 Blender 导出文件和浏览器的 WebGL 支持后刷新。";
});
