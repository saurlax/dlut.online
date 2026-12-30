import { puddleLight } from "./puddles";
import * as T from "three/webgpu";
import { WaterMesh } from "three/addons/objects/WaterMesh.js";
import { winterLake } from "./ice";
import { lakeFreeze, snowCover, breeze, dampSoil, noise, rainfall, wetness } from "./atmosphere";
import { closeDetail, mineral } from "./surfaces";
import { bumpMap, materialColor, materialMetalness, materialRoughness, normalWorldGeometry, positionView, time, vec2, color, float, mix, positionWorld, smoothstep, texture as sample, vec4 } from "three/tsl";
import type { Streetlights } from "./lighting";
import { meadow } from "./meadow";
import type { Catalog } from "./catalog";

export const waterLevel = -0.16;

const colors: Record<string, number> = {
  outside: 0x89905f, grass: 0x94a858, woodland: 0x586935, water: 0x698963,
  bridge: 0xb1a58d, track: 0x9f5140, court: 0x508275, field: 0x618848,
};

function groundMap(map: Catalog) {
  const { width, height, materials, materialRuns } = map;
  const pixels = new Uint8Array(width * height * 4);
  const lawn = new Uint8Array(width * height);
  const waterCells = new Set<number>();
  const columns = Math.ceil(width / 64);
  const modeled = new Set(["asphalt", "path", "paving", "red-walk"]);
  const pathCells: number[] = [];
  let offset = 0;
  for (let i = 0; i < materialRuns.length; i += 2) {
    const name = materials[materialRuns[i + 1]];
    // A modeled path supplies its own precise edges. Keep its grid cells for the map.
    const path = modeled.has(name);
    const color = path ? colors.grass : colors[name];
    const end = offset / 4 + materialRuns[i];
    if (name === "grass" || name === "woodland") lawn.fill(1, offset / 4, end);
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
  return { texture, waterBounds, lawn };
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
function grain(grass: T.Node<"float">) {
  const p = positionWorld.xz;
  const flecks = sample(tile, p.div(4)).r.sub(0.61);
  const patches = sample(tile, p.div(39)).r.sub(0.61);
  const damp = dampSoil.mul(0.15).add(wetness.mul(0.24)).mul(snowCover.oneMinus());
  return flecks.add(patches.mul(0.66)).mul(mix(0.48, 1.25, grass)).add(1).mul(damp.oneMinus());
}

export function terraceGrass(material: T.MeshStandardNodeMaterial) {
  material.roughness = 0.94;
  material.colorNode = mix(color(colors.grass), color(0xe4edf4), snowCover).mul(grain(float(1)));
}

// Ripples expand from a different point and phase in each world-space cell.
function ripplesAt(scale: number) {
  const uv = positionWorld.xz.mul(scale);
  const cell = uv.floor().add(0.5).div(256);
  const phase = sample(noise, cell).level(float(0)).a;
  const point = sample(noise, cell.add(0.36)).level(float(0)).a;
  const age = time.mul(1.38).add(phase.mul(4)).fract();
  const r = uv.fract().sub(vec2(phase, point).mul(0.5).add(0.25)).length();
  return smoothstep(0, 0.026, r.sub(age.mul(0.25)).abs()).oneMinus().mul(age.oneMinus()).mul(rainfall);
}

export function pavement(material: T.MeshStandardNodeMaterial) {
  const pattern = sample(noise, positionWorld.xz.div(vec2(13, 9))).r.mul(0.76)
    .add(sample(noise, positionWorld.xz.div(2)).g.mul(0.24));
  const top = smoothstep(0.65, 0.95, normalWorldGeometry.y);
  const cover = smoothstep(0.63, 1.08, snowCover.mul(0.85).add(pattern.mul(0.62))).mul(top);
  const film = wetness.mul(top).mul(cover.oneMinus());
  const pool = smoothstep(0.4, 0.61, pattern.sub(wetness.oneMinus().mul(0.32))).mul(film);
  const rings = ripplesAt(1.8).mul(pool).mul(smoothstep(4, 16, positionView.length()).oneMinus());
  const micro = sample(tile, positionWorld.xz.div(1.6)).r;
  const relief = closeDetail.mul(pool.oneMinus()).mul(cover.oneMinus());
  material.normalNode = bumpMap(micro, relief.mul(0.11));
  const base = /stone|granite/i.test(material.name) ? materialColor.rgb.mul(mineral(false)) : materialColor.rgb;
  const road = base.mul(micro.sub(0.61).mul(0.28).mul(relief).add(1)).mul(film.mul(-0.34).add(1)).add(rings.mul(0.28));
  material.colorNode = mix(road, color(0xe0edf7).mul(grain(float(0))), cover);
  material.roughnessNode = mix(mix(materialRoughness, 0.38, film), 0.095, pool).add(rings.mul(0.25)).min(1);
  material.metalnessNode = mix(materialMetalness, 0.26, pool);
  return puddleLight(pool, rings);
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

export function landscape(scene: T.Scene, map: Catalog, sun: T.Vector3, lights: Streetlights, gpu: boolean) {
  const { texture, waterBounds, lawn } = groundMap(map);
  const updateGrass = meadow(scene, map, lawn, gpu, snowCover);
  const plane = new T.PlaneGeometry(map.width, map.height);
  const land = new T.Mesh(plane, new T.MeshStandardNodeMaterial({
    map: texture, alphaTest: 0.5, roughness: 0.94,
  }));
  const base = sample(texture);
  const grass = smoothstep(0, 0.045, base.g.sub(base.r));
  const surface = mix(base.rgb, color(0xe4edf4), snowCover.mul(grass));
  land.material.colorNode = vec4(surface.mul(grain(grass)), base.a);
  land.material.normalNode = bumpMap(sample(tile, positionWorld.xz.div(2.5)).r, closeDetail.mul(0.12));
  lights?.(land.material);
  land.rotation.x = -Math.PI / 2;
  land.position.set(map.width / 2, 0, map.height / 2);
  land.receiveShadow = true;
  const lake = new WaterMesh(plane, {
    size: 19,
    waterNormals: ripples(), sunDirection: sun, sunColor: 0xffe2a0,
    waterColor: 0x327e78, distortionScale: 0.72,
  });
  lake.rotation.x = land.rotation.x;
  lake.position.copy(land.position);
  lake.position.y = waterLevel;
  const rings = ripplesAt(1.3).mul(smoothstep(6, 28, positionView.length()).oneMinus());
  const water = (lake.material.colorNode as T.Node<"vec3">).mul(0.64).add(lake.waterColor.mul(0.45));
  lake.material.colorNode = winterLake(texture, water, rings);
  scene.add(land, lake);
  const frustum = new T.Frustum();
  const projection = new T.Matrix4();
  return (camera: T.Camera, renderer: T.WebGPURenderer, grass: boolean, night: boolean, ultra: boolean) => {
    lake.distortionScale.value = (0.24 + Math.min(1.6, breeze.value.length() * 0.1) + rainfall.value * 0.75)
      * (1 - lakeFreeze.value ** 3);
    lake.sunColor.value.set(night ? 0x455e8d : 0xffe2a0);
    lake.waterColor.value.set(night ? 0x11263b : 0x327e78);
    updateGrass(camera.position, renderer, grass, night, ultra);
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
    lake.visible = waterBounds.some(box => frustum.intersectsBox(box));
  };
}
