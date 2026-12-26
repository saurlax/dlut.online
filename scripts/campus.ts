import { execFileSync } from "node:child_process";
import { existsSync, globSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { normalizePath, type Plugin } from "vite";
import type { Building, Catalog, Plant } from "../src/world/catalog.ts";
import { blockedCells } from "./walkable.ts";

type Scene = Omit<Catalog, "groves" | "blocked"> & {
  plants: Plant[];
  extra: Pick<Building, "footprint">[];
};

function buildCampus(directory: string, id: string, emit: (path: string, source: string | Buffer) => void) {
  const base = "campuses/" + id + "/";
  const { plants, extra, ...map }: Scene = JSON.parse(readFileSync(join(directory, "scene.json"), "utf8"));
  const catalog: Catalog = {
    ...map, groves: [],
    blocked: blockedCells({ ...map, buildings: [...map.buildings, ...extra] }),
  };
  for (const building of catalog.buildings) {
    building.file = "/" + base + "models/" + building.file;
    if (building.detail) building.detail = "/" + base + "models/" + building.detail;
  }
  const groups = new Map<string, Plant[]>();
  for (const plant of plants) {
    const x = Math.floor(plant.x / 128) * 128 + 64;
    const z = Math.floor(plant.depth / 128) * 128 + 64;
    const file = base + "stream/trees-" + x + "-" + z + ".json";
    if (!groups.has(file)) {
      groups.set(file, []);
      catalog.groves.push({ x, z, file: "/" + file });
    }
    groups.get(file)!.push(plant);
  }
  for (const [file, trees] of groups) emit(file, JSON.stringify(trees));
  emit(base + "stream/index.json", JSON.stringify(catalog));
  for (const path of globSync("models/**/*.*", { cwd: directory })) {
    emit(base + normalizePath(path), readFileSync(join(directory, path)));
  }
}

export function campusAssets(): Plugin {
  const ids = ["eda", "lingshui", "panjin"];
  let root: string;
  return {
    name: "campus-assets",
    apply: (_, env) => env.command === "build" && env.mode !== "client",
    configResolved(config) {
      root = config.root;
    },
    generateBundle() {
      const missing = ids.map(id => "campuses/" + id + ".blend").filter(path => !existsSync(resolve(root, path)));
      if (missing.length) this.error("Missing local scenes: " + missing.join(", ") + ". See spec/campus.md or run pnpm build:web.");
      const windows = "C:/Program Files/Blender Foundation/Blender 5.1/blender.exe";
      const blender = process.env.DO_BLENDER || (existsSync(windows) ? windows : "blender");
      const temp = mkdtempSync(join(tmpdir(), "dlut-"));
      try {
        execFileSync(blender, ["-b", "--factory-startup", "-Y", "--python-exit-code", "1",
          "-P", resolve(root, "scripts/blender.py"), "--", temp, ...ids], { stdio: "inherit" });
        for (const id of ids) {
          buildCampus(join(temp, id), id, (fileName, source) => this.emitFile({ type: "asset", fileName, source }));
        }
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    },
  };
}
