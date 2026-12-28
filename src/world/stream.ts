import * as T from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { read, type Building, type Catalog, type Plant } from "./catalog";
import type { Streetlights } from "./lighting";
import { terraceGrass } from "./ground";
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

async function detailed(building: Pick<Building, "x" | "z"> & { surface?: string; castShadow?: boolean }, file: string, lights: Streetlights, horizon = false) {
  const { scene } = await loader.loadAsync(file);
  scene.position.set(building.x, 0, building.z);
  scene.traverse(node => {
    if (!(node instanceof T.Mesh)) return;
    if (horizon) {
      // Distant relief spans kilometers. Keep local haze from washing out the ridgeline.
      node.material.onBeforeCompile = (shader: T.WebGLProgramParametersWithUniforms) => {
        shader.fragmentShader = shader.fragmentShader.replace("#include <fog_fragment>", `
          float haze = 1.0 - exp(-0.00028 * length(vViewPosition));
          gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, haze);
        `);
      };
      return;
    }
    node.castShadow = !building.surface && building.castShadow !== false;

    node.receiveShadow = true;
    if (node.material.name === "Terrace grass") terraceGrass(node.material);
    if (/glazing|glass/i.test(node.material.name)) {
      node.material.metalness = 0.74;
      node.material.roughness = 0.34;
      node.material.envMapIntensity = 2.1;
      node.material.color.lerp(new T.Color(0x7194a5), 0.34);
    }
    if (node.material.map) node.material.map.anisotropy = 8;
    if (node.material.name.startsWith("Pixel exterior")) {
      // Older facades bake walls and windows into one atlas. Isolate cool dark panes.
      node.material.envMapIntensity = 1.6;
      node.material.onBeforeCompile = (shader: T.WebGLProgramParametersWithUniforms) => {
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <map_fragment>", `
            #include <map_fragment>
            vec3 paint = diffuseColor.rgb;
            float pane = smoothstep(0.006, 0.038, paint.b - paint.r)
                       * (1.0 - smoothstep(0.16, 0.32, paint.g));
            diffuseColor.rgb *= mix(vec3(1.0), vec3(0.45, 0.72, 0.88), pane);
          `)
          .replace("#include <roughnessmap_fragment>", `
            #include <roughnessmap_fragment>
            roughnessFactor = mix(roughnessFactor, 0.27, pane);
          `)
          .replace("#include <metalnessmap_fragment>", `
            #include <metalnessmap_fragment>
            metalnessFactor = mix(metalnessFactor, 0.56, pane);
          `);
      };
    }
    lights?.(node.material);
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

export function campusStream(scene: T.Scene, map: Catalog, shadows: T.WebGLShadowMap, lights: Streetlights) {
  const stone = new T.MeshStandardMaterial({ color: 0xb3afa5 });
  const regions: Region[] = map.buildings.map(building => {
    const shell = massing(building, stone);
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

  let active = 0;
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
  return (camera: T.PerspectiveCamera, now: number) => {
    if (now - last < 120) return;
    last = now;
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const queue: { region: Region; tier: Tier }[] = [];
    for (const region of regions) {
      const { base, near, bounds, shell } = region;
      const distance = bounds.distanceToPoint(camera.position);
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
        const close = meters < (region.wanted === near ? 70 : 45);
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
  };
}
