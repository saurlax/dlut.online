import * as T from "three";
import { Water } from "three/addons/objects/Water.js";
import type { Catalog } from "./catalog";

const colors: Record<string, number> = {
  outside: 0x89905f, grass: 0x94a858, woodland: 0x586935, water: 0x698963,
  asphalt: 0x656564, path: 0xc1b8a3, "red-walk": 0xb47a60, paving: 0xb6b1a6,
  bridge: 0xb1a58d, track: 0x9f5140, court: 0x508275, field: 0x618848,
};

function groundMap(map: Catalog) {
  const { width, height, materials, materialRuns } = map;
  const pixels = new Uint8Array(width * height * 4);
  const waterCells = new Set<number>();
  const columns = Math.ceil(width / 64);
  let offset = 0;
  for (let i = 0; i < materialRuns.length; i += 2) {
    const name = materials[materialRuns[i + 1]];
    const color = colors[name];
    for (let n = 0; n < materialRuns[i]; n++) {
      if (name === "water") {
        const cell = offset / 4;
        waterCells.add(Math.floor(cell / width / 64) * columns + Math.floor(cell % width / 64));
      }
      const shade = T.MathUtils.seededRandom() * 10 - 5;
      pixels[offset++] = (color >> 16) + shade;
      pixels[offset++] = ((color >> 8) & 255) + shade;
      pixels[offset++] = (color & 255) + shade;
      pixels[offset++] = name === "water" ? 0 : 255;
    }
  }
  const texture = new T.DataTexture(pixels, width, height);
  texture.flipY = true;
  texture.colorSpace = T.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  const waterBounds = Array.from(waterCells, cell => {
    const x = (cell % columns) * 64;
    const z = Math.floor(cell / columns) * 64;
    return new T.Box3(new T.Vector3(x, -1, z), new T.Vector3(x + 64, 0, z + 64));
  });
  return { texture, waterBounds };
}

function ripples() {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const x = (i % size) * Math.PI * 2 / size;
    const y = Math.floor(i / size) * Math.PI * 2 / size;
    const phase = 19 * x + 37 * y + 4 * Math.sin(7 * y - 5 * x);
    const cross = 11 * y - 8 * x + 3 * Math.cos(7 * x + 4 * y);
    data[i * 4] = 128 + 12 * Math.sin(phase) + 8 * Math.sin(cross);
    data[i * 4 + 1] = 128 + 16 * Math.cos(phase + 8 * y) + 8 * Math.sin(cross + y);
    data[i * 4 + 2] = 250;
    data[i * 4 + 3] = 255;
  }
  const texture = new T.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export function landscape(scene: T.Scene, map: Catalog, sun: T.Vector3) {
  const { texture, waterBounds } = groundMap(map);
  const plane = new T.PlaneGeometry(map.width, map.height);
  const land = new T.Mesh(plane, new T.MeshStandardMaterial({
    map: texture, alphaTest: 0.5, roughness: 0.94,
  }));
  land.rotation.x = -Math.PI / 2;
  land.position.set(map.width / 2, 0, map.height / 2);
  land.receiveShadow = true;
  const lake = new Water(plane, {
    waterNormals: ripples(), sunDirection: sun, sunColor: 0xffe2a0,
    waterColor: 0x155054, distortionScale: 1.2, fog: true,
  });
  lake.rotation.x = land.rotation.x;
  lake.position.copy(land.position);
  lake.position.y = -0.08;
  lake.material.uniforms.size.value = 3;
  scene.add(land, lake);
  const frustum = new T.Frustum();
  const projection = new T.Matrix4();
  return (camera: T.Camera, time: number) => {
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    lake.visible = waterBounds.some(box => frustum.intersectsBox(box));
    lake.material.uniforms.time.value = time;
  };
}
