import { createHash } from "node:crypto";
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, cpSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Catalog } from "../src/world/catalog.ts";
import { exportScenes } from "./campus.ts";
import { assetPackage, extractScenes } from "./download.ts";

const viewpoints = {
  eda: { name: "翔雕像广场", dx: 0, dz: 0 },
  lingshui: { name: "主楼", dx: 0, dz: 64 },
  panjin: { name: "主教学楼", dx: -14, dz: 93 },
};
type Campus = keyof typeof viewpoints;
const ids = Object.keys(viewpoints) as Campus[];
const output = "public/campuses";

function fingerprint(paths: string[]) {
  const hash = createHash("sha256");
  for (const path of paths) hash.update(readFileSync(path));
  return hash.digest("hex");
}

function placeSpawn(directory: string, id: Campus) {
  const path = join(directory, "stream/index.json");
  const map: Catalog = JSON.parse(readFileSync(path, "utf8"));
  const { name, dx, dz } = viewpoints[id];
  const landmark = map.landmarks.find(([label]) => label === name);
  if (!landmark) return; // Older archives may lack the target landmark.
  map.spawn = [landmark[1] + dx, landmark[2] + dz];
  writeFileSync(path, JSON.stringify(map));
}

function current(id: string, key: string) {
  const stamp = ".cache/" + id + ".json";
  if (!existsSync(stamp)) return false;
  const state = JSON.parse(readFileSync(stamp, "utf8"));
  return state.key === key && state.files.every((file: string) => existsSync(join(output, id, file)));
}

export async function prepareAssets() {
  const source = (id: string) => "campuses/" + id + ".blend";
  const archive = ids.some(id => !existsSync(source(id))) ? assetPackage() : undefined;
  const tools = fingerprint(["scripts/blender.py", "scripts/campus.ts", "scripts/walkable.ts", "node_modules/gltfpack/package.json"]);
  const spawnKey = fingerprint(["scripts/assets.ts"]);
  const keys = new Map<Campus, string>();
  const exportIds: string[] = [], extractIds: string[] = [];
  for (const id of ids) {
    const local = existsSync(source(id));
    const inputs = [source(id)];
    if (id === "panjin") inputs.push("scripts/panjin.py");
    const key = (local ? tools + fingerprint(inputs) : "zip-" + archive!.hash) + spawnKey;
    if (current(id, key)) continue;
    keys.set(id, key);
    (local ? exportIds : extractIds).push(id);
  }
  if (!keys.size) return;
  mkdirSync(".cache", { recursive: true });
  const temp = mkdtempSync(resolve(".cache", "export-"));
  try {
    if (extractIds.length) {
      console.log("Extracting campuses:", extractIds.join(", "));
      extractScenes(await archive!.load(), temp, extractIds);
    }
    if (exportIds.length) {
      console.log("Exporting campuses:", exportIds.join(", "));
      const windows = "C:/Program Files/Blender Foundation/Blender 5.1/blender.exe";
      exportScenes(process.env.DO_BLENDER || (existsSync(windows) ? windows : "blender"), temp, exportIds);
    }
    for (const [id, key] of keys) {
      placeSpawn(join(temp, id), id);
      const directory = join(output, id);
      const files = globSync("**/*.*", { cwd: join(temp, id) });
      rmSync(directory, { recursive: true, force: true });
      cpSync(join(temp, id), directory, { recursive: true });
      writeFileSync(".cache/" + id + ".json", JSON.stringify({ key, files }));
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
