import * as T from "three";
import { Water } from "three/addons/objects/Water.js";
import type { Streetlights } from "./lighting";
import { meadow } from "./meadow";
import type { Catalog } from "./catalog";

const colors: Record<string, number> = {
  outside: 0x89905f, grass: 0x94a858, woodland: 0x586935, water: 0x698963,
  asphalt: 0x656564, path: 0xc1b8a3, "red-walk": 0xb47a60, paving: 0xb6b1a6,
  bridge: 0xb1a58d, track: 0x9f5140, court: 0x508275, field: 0x618848,
};

function groundMap(map: Catalog) {
  const { width, height, materials, materialRuns } = map;
  const pixels = new Uint8Array(width * height * 4);
  const lawn = new Uint8Array(width * height);
  const finish = new Uint8Array(width * height);
  const waterCells = new Set<number>();
  const columns = Math.ceil(width / 64);
  const modeled = new Set(map.scenery?.map(item => item.surface));
  const pathCells: number[] = [];
  let offset = 0;
  for (let i = 0; i < materialRuns.length; i += 2) {
    const name = materials[materialRuns[i + 1]];
    // A modeled path supplies its own precise edges. Keep its grid cells for the map.
    const path = modeled.has(name);
    const color = path ? colors.grass : colors[name];
    const end = offset / 4 + materialRuns[i];
    const paving = name === "paving" || name === "path";
    if (name === "grass" || name === "woodland") lawn.fill(1, offset / 4, end);
    finish.fill(paving ? 255 : name === "asphalt" ? 0 : 128, offset / 4, end);
    for (let n = 0; n < materialRuns[i]; n++) {
      if (path) pathCells.push(offset / 4);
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
  // Keep grass off the curved lip beyond the center-sampled path cells.
  for (const cell of pathCells) {
    const x = cell % width;
    for (const row of [cell - width, cell, cell + width]) {
      if (row < 0 || row >= lawn.length) continue;
      lawn.fill(0, x ? row - 1 : row, x === width - 1 ? row + 1 : row + 2);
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
  // Smooth the meter-grid staircase along diagonal asphalt edges. Paths keep their width.
  const source = finish.slice();
  for (let i = width + 1; i < source.length - width - 1; i++) {
    if (source[i] === 255 || i % width === 0 || i % width === width - 1) continue;
    const cross = source[i - 1] + source[i + 1] + source[i - width] + source[i + width];
    const corners = source[i - width - 1] + source[i - width + 1] + source[i + width - 1] + source[i + width + 1];
    if (cross + corners < 1024) finish[i] = (source[i] * 4 + cross * 2 + corners) / 16;
  }
  const surfaces = new T.DataTexture(finish, width, height, T.RedFormat);
  surfaces.flipY = true;
  surfaces.generateMipmaps = true;
  surfaces.minFilter = T.LinearMipmapLinearFilter;
  surfaces.magFilter = T.LinearFilter;
  surfaces.needsUpdate = true;
  return { texture, waterBounds, surfaces, lawn };
}

// Tile a small detail layer in meters so the campus grid can stay at one texel per meter.
function surfaceDetail() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  const random = T.MathUtils.seededRandom;
  random(671);
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 56000; i++) {
    const x = random() * 512, y = random() * 512;
    ctx.strokeStyle = random() < 0.5 ? "#0c0c0c60" : "#ffffffe0";
    ctx.globalAlpha = i < 4000 ? 0.045 : 0.47;
    ctx.lineWidth = i < 4000 ? 22 : 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + random() * 10 - 5, y - random() * 9);
    ctx.stroke();
  }
  const tile = new T.CanvasTexture(canvas);
  tile.wrapS = tile.wrapT = T.RepeatWrapping;
  tile.anisotropy = 8;
  return tile;
}

const tile = surfaceDetail();
const grain = `
  float flecks = texture2D(detailMap, p / 4.0).r - 0.61;
  float patches = texture2D(detailMap, p / 39.0).r - 0.61;
  diffuseColor.rgb *= 1.0 + (flecks + 0.66 * patches) * mix(0.48, 1.25, grass);
`;

// Match the flat ground UVs across separately streamed, elevated lawns.
export function terraceGrass(material: T.MeshStandardMaterial) {
  material.color.setHex(colors.grass);
  material.roughness = 0.94;
  material.onBeforeCompile = shader => {
    shader.uniforms.detailMap = { value: tile };
    shader.vertexShader = "varying vec2 lawnXZ;\n" + shader.vertexShader.replace("#include <project_vertex>", `
      #include <project_vertex>
      lawnXZ = (modelMatrix * vec4(transformed, 1.0)).xz;
    `);
    shader.fragmentShader = `varying vec2 lawnXZ;
      uniform sampler2D detailMap;
    ` + shader.fragmentShader.replace("#include <map_fragment>", `
      vec2 p = lawnXZ;
      float grass = 1.0;
      ${grain}
    `);
  };
}

function ripples() {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const x = (i % size) * Math.PI * 2 / size;
    const y = Math.floor(i / size) * Math.PI * 2 / size;
    const bend = 2 * Math.sin(5 * x - 3 * y) + Math.cos(9 * x + 4 * y);
    const swell = Math.cos(6 * x + 31 * y + bend);
    const chop = Math.sin(21 * x - 42 * y + 2 * bend);
    const riffle = Math.cos(17 * x + 64 * y - 3 * bend);
    data[i * 4] = 127.5 + 2 * swell + 4 * chop + 2 * riffle;
    data[i * 4 + 1] = 127.5 + 9 * swell - 8 * chop + 6 * riffle;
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

export function landscape(scene: T.Scene, map: Catalog, sun: T.Vector3, night: boolean, lights: Streetlights) {
  const { texture, waterBounds, surfaces, lawn } = groundMap(map);
  const updateGrass = meadow(scene, map, lawn);
  const plane = new T.PlaneGeometry(map.width, map.height);
  const land = new T.Mesh(plane, new T.MeshStandardMaterial({
    map: texture, alphaTest: 0.5, roughness: 0.94,
  }));
  land.material.onBeforeCompile = shader => {
    shader.uniforms.surfaces = { value: surfaces };
    shader.uniforms.detailMap = { value: tile };
    shader.uniforms.meters = { value: new T.Vector2(map.width, map.height) };
    shader.fragmentShader = `uniform sampler2D detailMap;
      uniform sampler2D surfaces;
      uniform vec2 meters;
      ` + shader.fragmentShader.replace("#include <map_fragment>", `
        #include <map_fragment>
        vec2 p = vec2(vMapUv.x, 1.0 - vMapUv.y) * meters;
        float surface = texture2D(surfaces, vMapUv).r;
        float street = 1.0 - smoothstep(0.23, 0.29, surface);
        float plaza = smoothstep(0.69, 0.81, surface);
        vec2 slab = p / vec2(0.8, 0.45);
        vec2 size = max(fwidth(slab), vec2(0.001));
        vec2 edge = abs(fract(slab + 0.5) - 0.5);
        vec2 joint = 1.0 - smoothstep(vec2(0.0), size + 0.016, edge);
        float seam = max(joint.x, joint.y) * (1.0 - smoothstep(0.08, 0.4, max(size.x, size.y)));
        float stone = texture2D(detailMap, floor(slab) * 0.057, 2.0).r;
        float grit = texture2D(detailMap, p * 1.8).r;
        vec3 concrete = vec3(0.55, 0.525, 0.48) * (0.85 + 0.24 * stone - 0.38 * seam);
        vec3 asphalt = vec3(0.125, 0.13, 0.135) * (0.65 + 0.56 * grit);
        diffuseColor.rgb = mix(diffuseColor.rgb, asphalt, street);
        diffuseColor.rgb = mix(diffuseColor.rgb, concrete, plaza);
        float curb = 1.0 - smoothstep(0.01, 0.032, abs(surface - 0.25));
        diffuseColor.rgb = mix(diffuseColor.rgb, concrete * 0.76, curb);
        float grass = smoothstep(0.0, 0.045, diffuseColor.g - diffuseColor.r);
        ${grain}
      `);
  };
  lights?.(land.material);
  land.rotation.x = -Math.PI / 2;
  land.position.set(map.width / 2, 0, map.height / 2);
  land.receiveShadow = true;
  const lake = new Water(plane, {
    waterNormals: ripples(), sunDirection: sun, sunColor: night ? 0x455e8d : 0xffe2a0,
    waterColor: night ? 0x11263b : 0x327e78, distortionScale: 0.72, fog: true,
  });
  lake.rotation.x = land.rotation.x;
  lake.position.copy(land.position);
  lake.position.y = -0.16;
  lake.material.uniforms.size.value = 19;
  lake.material.fragmentShader = lake.material.fragmentShader.replace(
    "vec3 outgoingLight = albedo;",
    "vec3 outgoingLight = albedo * 0.64 + waterColor * 0.45;",
  );
  scene.add(land, lake);
  const frustum = new T.Frustum();
  const projection = new T.Matrix4();
  return (camera: T.Camera, time: number) => {
    updateGrass(camera.position);
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    lake.visible = waterBounds.some(box => frustum.intersectsBox(box));
    lake.material.uniforms.time.value = time * 0.23;
  };
}
