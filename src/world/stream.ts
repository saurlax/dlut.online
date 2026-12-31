import type { Preset } from "../quality";
import * as T from "three/webgpu";
import { materialColor, materialRoughness, materialMetalness, mix, output, positionView, smoothstep, vec3, vec4 } from "three/tsl";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { read, type Building, type Catalog, type Plant } from "./catalog";
import type { Streetlights } from "./lighting";
import { density, mist } from "./atmosphere";
import { facade } from "./surfaces";
import { pavement, terraceGrass } from "./ground";
import { frost } from "./foliage";
import { Grove, trees } from "./trees";

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

function massing(building: Building, material: T.Material) {
  const project = ([x, z]: number[]) => new T.Vector2(x, -z);
  const shape = new T.Shape(building.footprint.map(project));
  for (const ring of building.holes ?? []) shape.holes.push(new T.Path(ring.map(project)));
  const geometry = new T.ExtrudeGeometry(shape, { depth: building.height, bevelEnabled: false });
  geometry.rotateX(-Math.PI / 2);
  const mesh = new T.Mesh(geometry, material);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

// The GLB stores each hand upright with its local +Z pointing out of the dial.
const clockHands = new WeakMap<T.Group, ((minutes: number) => void)[]>();

function clockHand(group: T.Group, node: T.Mesh) {
  const match = /^Clock(Hour|Minute)_\d+$/.exec(node.name);
  if (!match) return;
  const period = match[1] === "Hour" ? 720 : 60;
  const upright = node.quaternion.clone();
  if (!clockHands.has(group)) clockHands.set(group, []);
  clockHands.get(group)!.push(minutes => {
    node.quaternion.copy(upright);
    node.rotateZ(-2 * Math.PI * (minutes % period) / period);
  });
}

const panes = new WeakMap<T.Group, T.MeshPhysicalNodeMaterial[]>();
function refraction(group: T.Group, ultra: boolean) {
  const glass = panes.get(group);
  if (!glass || (glass[0].transmission > 0) === ultra) return;
  for (const material of glass) {
    material.transmission = ultra ? 0.62 : 0;
    material.ior = 1.52;
    material.thickness = 0.018;
    material.metalness = ultra ? 0.03 : 0.74;
    material.roughness = ultra ? 0.095 : 0.34;
    material.needsUpdate = true;
  }
}

async function detailed(building: Pick<Building, "x" | "z"> & { surface?: string; castShadow?: boolean }, file: string, lights: Streetlights, horizon = false) {
  const { scene } = await loader.loadAsync(file);
  scene.position.set(building.x, 0, building.z);
  scene.traverse(node => {
    if (!(node instanceof T.Mesh)) return;
    clockHand(scene, node);
    // gltfpack omits constant UVs when both texture transform scales are zero.
    const map = node.material.map;
    if (map && !node.geometry.hasAttribute("uv") && map.repeat.lengthSq() === 0) {
      const count = node.geometry.getAttribute("position").count;
      node.geometry.setAttribute("uv", new T.BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (map) map.anisotropy = 8;
    const paved = /^(Road · |EPDM granules|Ivory edge|Graphite asphalt|Center line|Plaza granite|Granite inlay|Coral walkway)/.test(node.material.name);
    const hedge = /^(Topiary|Hedge tips|Barberry)/.test(node.material.name);
    const glass = /glazing|glass/i.test(node.material.name) && !/opaque|photo/i.test(node.material.name);
    const masonry = /brick|masonry|stone|granite/i.test(node.material.name);
    const wall = !horizon && !lights && !paved;
    const material = glass ? new T.MeshPhysicalNodeMaterial() : new T.MeshStandardNodeMaterial();
    if (material instanceof T.MeshPhysicalNodeMaterial) {
      if (!panes.has(scene)) panes.set(scene, []);
      panes.get(scene)!.push(material);
    }
    T.MeshStandardMaterial.prototype.copy.call(material, node.material);
    node.material = material;
    if (horizon) {
      material.fog = false;
      const haze = positionView.length().mul(density).mul(-0.45).exp().oneMinus();
      // Apply airlight after lighting so terrain vertex colors do not tint the haze.
      material.outputNode = vec4(mix(output.rgb, mist, haze), output.a);
      if (!paved) {
        node.layers.enable(1);
        return;
      }
    }
    node.castShadow = !horizon && !building.surface && building.castShadow !== false;

    node.receiveShadow = true;
    if (node.material.name === "Terrace grass") terraceGrass(node.material);
    if (/glazing|glass/i.test(node.material.name)) {
      node.material.metalness = 0.74;
      node.material.roughness = 0.34;
      node.material.envMapIntensity = 2.1;
      node.material.color.lerp(new T.Color(0x7194a5), 0.34);
    }
    if (node.material.name.startsWith("Pixel exterior")) {
      // Older facades bake walls and windows into one atlas. Isolate cool dark panes.
      node.material.envMapIntensity = 1.6;
      const material: T.MeshStandardNodeMaterial = node.material;
      const pane = smoothstep(0.006, 0.038, materialColor.b.sub(materialColor.r))
        .mul(smoothstep(0.16, 0.32, materialColor.g).oneMinus());
      material.colorNode = materialColor.mul(mix(vec3(1), vec3(0.45, 0.72, 0.88), pane));
      material.roughnessNode = mix(materialRoughness, 0.27, pane);
      material.metalnessNode = mix(materialMetalness, 0.56, pane);
    }
    if (wall && !hedge && node.material.name !== "Terrace grass") facade(node.material, masonry);
    if (hedge) frost(node.material);
    if (!paved) node.layers.enable(1);
    const reflection = paved ? pavement(material) : null;
    lights?.(material);
    if (reflection) material.emissiveNode = material.emissiveNode ? (material.emissiveNode as T.Node<"vec3">).add(reflection) : reflection;
  });
  return scene;
}

// Far shells stay resident. Loaded GLTF scenes own their textures and meshes.
function release(group: T.Group) {
  group.removeFromParent();
  if (group instanceof Grove) return group.dispose();
  const materials = new Set<T.MeshStandardMaterial>();
  group.traverse(node => {
    if (!(node instanceof T.Mesh)) return;
    if (node instanceof T.InstancedMesh) node.dispose();
    node.geometry.dispose();
    materials.add(node.material);
  });
  for (const material of materials) {
    for (const texture of Object.values(material)) {
      if (!(texture instanceof T.Texture)) continue;
      texture.dispose();
      if (texture.image instanceof ImageBitmap) texture.image.close();
    }
    material.dispose();
  }
}

interface Tier {
  load: () => Promise<T.Group>;
  group?: T.Group;
  failed?: boolean;
}

interface Region {
  bounds: T.Sphere;
  shell?: T.Mesh;
  base?: Tier;
  near?: Tier;
  wanted?: Tier;
  pending?: Tier;
  priority: number;
}

function unload(tier?: Tier) {
  if (!tier) return;
  if (tier.group) release(tier.group);
  tier.group = undefined;
  tier.failed = false;
}

export function campusStream(scene: T.Scene, map: Catalog, shadows: T.DirectionalLightShadow, lights: Streetlights) {
  const stone = new T.MeshStandardMaterial({ color: 0xb3afa5 });
  const regions: Region[] = map.buildings.map(building => {
    const shell = massing(building, stone);
    shell.layers.enable(1);
    scene.add(shell);
    shell.geometry.computeBoundingSphere();
    shell.geometry.computeBoundingBox();
    const tier = (file?: string) => file ? { load: () => detailed(building, file, undefined) } : undefined;
    return { shell, bounds: shell.geometry.boundingSphere!, base: tier(building.file),
      near: tier(building.detail), priority: 0 };
  });
  const horizon = map.horizon;
  if (horizon) {
    regions.push({
      bounds: new T.Sphere(new T.Vector3(horizon.x, 0, horizon.z), Math.hypot(map.width, map.height)),
      base: { load: () => detailed(horizon, horizon.file, undefined, true) },
      priority: 0,
    });
  }
  for (const item of map.scenery ?? []) {
    regions.push({
      bounds: new T.Sphere(new T.Vector3(item.x, 0, item.z), item.radius),
      base: { load: () => detailed(item, item.file, lights) },
      priority: 0,
    });
  }
  for (const { x, z, file } of map.groves) {
    regions.push({
      bounds: new T.Sphere(new T.Vector3(x, 5, z), 100),
      base: { load: async () => trees(await read<Plant[]>(file), x * 4096 + z) },
      priority: 0,
    });
  }

  let minuteOfDay = 0;
  const clocks = new Set<T.Group>();
  function setTime(minutes: number) {
    minuteOfDay = minutes;
    for (const group of clocks) for (const turn of clockHands.get(group)!) turn(minutes);
  }

  let active = 0, ultra = false;
  const frustum = new T.Frustum();
  const projection = new T.Matrix4();
  function show(region: Region) {
    const { shell, base, near } = region;
    if (shell) shell.visible = !base?.group && !near?.group;
    if (base?.group) base.group.visible = !near?.group;
    shadows.needsUpdate = true;
  }
  async function request(region: Region, tier: Tier) {
    active++;
    region.pending = tier;
    try {
      const group = await tier.load();
      if (!region.wanted || (tier === region.near && region.wanted !== tier)) {
        release(group);
        return;
      }
      refraction(group, ultra);
      const hands = clockHands.get(group);
      if (hands) {
        clocks.add(group);
        group.addEventListener("removed", () => clocks.delete(group));
        for (const turn of hands) turn(minuteOfDay);
      }
      tier.group = group;
      scene.add(group);
      show(region);
    } catch (error) {
      console.error("Campus resource failed", error);
      tier.failed = true;
    } finally {
      region.pending = undefined;
      active--;
    }
  }

  let last = -Infinity;
  function stream(camera: T.PerspectiveCamera, now: number, preset: Preset) {
    if (now - last < 120) return;
    last = now;
    ultra = preset.ultra;
    const range = preset.ultra ? 120 : preset.volume ? 26 : preset.grass ? 12 : 0;
    const detailDistance = preset.ultra ? 300 : 45;
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
    const queue: { region: Region; tier: Tier }[] = [];
    for (const region of regions) {
      const { base, near, bounds, shell } = region;
      if (base?.group) refraction(base.group, ultra);
      if (near?.group) refraction(near.group, ultra);
      const distance = bounds.distanceToPoint(camera.position);
      if (base?.group instanceof Grove && (distance < range + 14 || base.group.hasDetail)) {
        if (distance >= range + 14) base.group.hasDetail = false;
        for (const update of base.group.updates) if (update(camera.position, range)) shadows.needsUpdate = true;
      }
      const visible = frustum.intersectsSphere(bounds);
      const enter = visible ? 360 : 110;
      const leave = visible ? 460 : 240;
      if (distance > leave) {
        const hadModel = base?.group || near?.group;
        unload(near);
        unload(base);
        region.wanted = undefined;
        if (hadModel) show(region);
        continue;
      }
      if (distance >= enter && !region.wanted) continue;

      // Use distance to the facade, not the oversized bounding sphere of long buildings.
      let target = base;
      if (near && shell) {
        const meters = shell.geometry.boundingBox!.distanceToPoint(camera.position);
        const close = meters < detailDistance + (region.wanted === near ? 25 : 0);
        if (close && !near.failed && (visible || meters < 12 || region.wanted === near)) {
          target = near;
        } else if (!close && (near.group || near.failed)) {
          unload(near);
          show(region);
        }
      }
      region.wanted = target;
      // Display the smaller model while the close-up mesh downloads.
      const next = base && !base.group && !base.failed ? base : target;
      if (next && !next.group && !next.failed && !region.pending) {
        region.priority = distance + (visible ? 0 : 200) + (shell ? 0 : 45);
        queue.push({ region, tier: next });
      }
    }
    queue.sort((a, b) => a.region.priority - b.region.priority);
    for (const { region, tier } of queue.slice(0, 4 - active)) void request(region, tier);
    return active === 0 && queue.length === 0;
  }
  return { stream, setTime };
}
