import { createHash } from "node:crypto";
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, cpSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { exportScenes } from "./campus.ts";
import { assetPackage, extractScenes } from "./download.ts";

const ids = ["eda", "lingshui", "panjin"];
const output = "public/campuses";

function fingerprint(paths: string[]) {
  const hash = createHash("sha256");
  for (const path of paths) hash.update(readFileSync(path));
  return hash.digest("hex");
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
  const keys = new Map<string, string>();
  const exportIds: string[] = [], extractIds: string[] = [];
  for (const id of ids) {
    const local = existsSync(source(id));
    const key = local ? tools + fingerprint([source(id)]) : "zip-" + archive!.hash;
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
