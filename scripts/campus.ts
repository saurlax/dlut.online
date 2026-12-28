import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { Building, Catalog, Plant } from "../src/world/catalog.ts";
import { blockedCells } from "./walkable.ts";

type Scene = Omit<Catalog, "groves" | "blocked"> & {
  plants: Plant[];
  extra: Pick<Building, "footprint">[];
};

function buildCampus(directory: string, id: string) {
  const base = "/campuses/" + id + "/";
  const { plants, extra, ...map }: Scene = JSON.parse(readFileSync(join(directory, "scene.json"), "utf8"));
  const catalog: Catalog = {
    ...map, groves: [],
    blocked: blockedCells({ ...map, buildings: [...map.buildings, ...extra] }),
  };
  for (const building of catalog.buildings) {
    building.file = base + "models/" + building.file;
    if (building.detail) building.detail = base + "models/" + building.detail;
  }
  if (catalog.horizon) catalog.horizon.file = base + "models/" + catalog.horizon.file;
  for (const item of catalog.scenery ?? []) item.file = base + "models/" + item.file;
  const groups = new Map<string, Plant[]>();
  for (const plant of plants) {
    const x = Math.floor(plant.x / 128) * 128 + 64;
    const z = Math.floor(plant.depth / 128) * 128 + 64;
    const file = "trees-" + x + "-" + z + ".json";
    if (!groups.has(file)) {
      groups.set(file, []);
      catalog.groves.push({ x, z, file: base + "stream/" + file });
    }
    groups.get(file)!.push(plant);
  }
  const stream = join(directory, "stream");
  mkdirSync(stream);
  for (const [file, trees] of groups) writeFileSync(join(stream, file), JSON.stringify(trees));
  writeFileSync(join(stream, "index.json"), JSON.stringify(catalog));
  unlinkSync(join(directory, "scene.json"));
}

export function exportScenes(blender: string, temp: string, sources: string[]) {
  execFileSync(blender, ["-b", "--factory-startup", "-Y", "--python-exit-code", "1",
    "-P", resolve("scripts/blender.py"), "--", temp, ...sources.map(file => resolve(file))], { stdio: "inherit" });
  for (const source of sources) {
    const id = basename(source, ".blend");
    buildCampus(join(temp, id), id);
  }
}
