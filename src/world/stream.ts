import * as T from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { read, type Building, type Catalog, type Plant } from "./catalog";
import { trees } from "./trees";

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

async function detailed(building: Building, file: string) {
  const { scene } = await loader.loadAsync(file);
  scene.position.set(building.x, 0, building.z);
  scene.traverse(node => {
    if (!(node instanceof T.Mesh)) return;
    node.castShadow = node.receiveShadow = true;
    if (/glazing|glass/i.test(node.material.name)) {
      node.material.metalness = 0.74;
      node.material.roughness = 0.28;
      node.material.envMapIntensity = 2.8;
    }
    if (node.material.map) node.material.map.anisotropy = 8;
  });
  return scene;
}

// Each streamed group owns its geometries and materials. Far shells stay resident.
function release(group: T.Group) {
  group.removeFromParent();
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

export function campusStream(scene: T.Scene, map: Catalog, shadows: T.WebGLShadowMap) {
  const stone = new T.MeshStandardMaterial({ color: 0xb3afa5 });
  const regions: Region[] = map.buildings.map(building => {
    const shell = massing(building, stone);
    scene.add(shell);
    shell.geometry.computeBoundingSphere();
    shell.geometry.computeBoundingBox();
    const tier = (file?: string) => file ? { load: () => detailed(building, file) } : undefined;
    return { shell, bounds: shell.geometry.boundingSphere!, base: tier(building.file),
      near: tier(building.detail), priority: 0 };
  });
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
