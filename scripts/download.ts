import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { dirname, join } from "node:path";

export function assetPackage() {
  const local = existsSync("assets/campuses.zip") ? "assets/campuses.zip" : ".local/campuses.zip";
  if (existsSync(local)) {
    const bytes = readFileSync(local);
    return { hash: createHash("sha256").update(bytes).digest("hex"), load: async () => bytes };
  }
  const { version, sha256 } = JSON.parse(readFileSync("assets.json", "utf8"));
  if (!version && !sha256) {
    throw new Error("No published campus assets. Provide the missing .blend files or assets/campuses.zip. See spec/campus.md.");
  }
  if (typeof version !== "string" || !/^[\w.-]+$/.test(version) ||
      typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error("Invalid release tag or SHA-256 in assets.json");
  }
  return { hash: sha256, load: () => download(version, sha256) };
}

async function download(version: string, sha256: string) {
  const cache = ".cache/releases/" + sha256 + ".zip";
  const cached = existsSync(cache);
  let data: Uint8Array;
  if (cached) {
    data = readFileSync(cache);
  } else {
    const url = "https://github.com/saurlax/dlut.online/releases/download/" + version + "/campuses.zip";
    const response = await fetch(url);
    if (!response.ok) throw new Error(response.status + " " + url);
    data = new Uint8Array(await response.arrayBuffer());
  }
  if (createHash("sha256").update(data).digest("hex") !== sha256) {
    throw new Error("Campus asset checksum mismatch: " + (cached ? cache : version));
  }
  if (!cached) {
    mkdirSync(".cache/releases", { recursive: true });
    writeFileSync(cache, data);
  }
  return data;
}

export function extractScenes(data: Uint8Array, temp: string, ids: string[]) {
  const files = unzipSync(data, { filter: entry => ids.some(id => entry.name.startsWith("campuses/" + id + "/")) });
  for (const [name, bytes] of Object.entries(files)) {
    if (!/^campuses\/[\w-]+\/(?:models|stream)\/(?:textures\/)?[\w.-]+\.(?:json|glb|png|jpeg|webp)$/.test(name)) {
      throw new Error("Unexpected campus asset: " + name);
    }
    const path = join(temp, name.slice("campuses/".length));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
  }
  for (const id of ids) {
    if (!files["campuses/" + id + "/stream/index.json"]) throw new Error("Missing campus index: " + id);
  }
}
