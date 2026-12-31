import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

type Image = { bufferView?: number; mimeType: string; uri?: string };
type View = {
  byteOffset?: number; byteLength: number;
  extensions: { EXT_meshopt_compression: { byteOffset: number } };
};

// gltfpack 1.3 places embedded images before the compressed mesh streams.
function shareImages(path: string) {
  const raw = readFileSync(path);
  const end = 20 + raw.readUInt32LE(12);
  const doc: {
    images?: Image[]; bufferViews: View[]; accessors: { bufferView: number }[];
    buffers: { byteLength: number }[];
  } = JSON.parse(raw.toString("utf8", 20, end));
  if (!doc.images?.length) return;
  const bin = raw.subarray(end + 8);
  const directory = join(dirname(path), "textures");
  mkdirSync(directory, { recursive: true });
  for (const [i, image] of doc.images.entries()) {
    if (image.bufferView !== i) throw new Error("Unexpected image layout in " + path);
    const { byteOffset = 0, byteLength } = doc.bufferViews[i];
    const data = bin.subarray(byteOffset, byteOffset + byteLength);
    const name = createHash("sha256").update(data).digest("hex") + "." + image.mimeType.split("/")[1];
    const texture = join(directory, name);
    if (!existsSync(texture)) writeFileSync(texture, data);
    delete image.bufferView;
    image.uri = "textures/" + name;
  }
  doc.bufferViews.splice(0, doc.images.length);
  const streams = doc.bufferViews.map(view => view.extensions.EXT_meshopt_compression);
  const cut = Math.min(...streams.map(stream => stream.byteOffset));
  for (const stream of streams) stream.byteOffset -= cut;
  for (const accessor of doc.accessors) accessor.bufferView -= doc.images.length;
  doc.buffers[0].byteLength -= cut;

  const json = Buffer.from(JSON.stringify(doc));
  const size = Math.ceil(json.length / 4) * 4;
  const payload = bin.subarray(cut);
  const header = Buffer.alloc(28 + size, 0x20);
  raw.copy(header, 0, 0, 20);
  header.writeUInt32LE(header.length + payload.length, 8);
  header.writeUInt32LE(size, 12);
  json.copy(header, 20);
  header.writeUInt32LE(payload.length, 20 + size);
  header.write("BIN\0", 24 + size);
  writeFileSync(path, Buffer.concat([header, payload]));
}

function compress(input: string, output: string, options: string[]) {
  execFileSync(process.execPath, [resolve("node_modules/gltfpack/cli.js"), "-i", input, "-o", output,
    "-c", "-vp", "16", ...options], { stdio: "inherit" });
}

export function packBuilding(directory: string, near: string, medium: string) {
  const raw = join(directory, "raw", near);
  for (const file of [near, medium]) {
    const path = join(directory, "models", file);
    compress(raw, path, file === near ? ["-km"] : ["-km", "-si", "0.2", "-se", "0.00035", "-sp"]);
    shareImages(path);
  }
  unlinkSync(raw);
}

export function packHorizon(directory: string) {
  const raw = join(directory, "background.glb");
  // A single integer grid across several kilometres collapses curb and road heights.
  // Keep the shared terrain/road edges and the UVs of tiled street materials intact.
  compress(raw, join(directory, "models", "horizon.glb"), ["-vpf", "-vtf", "-vt", "16", "-km"]);
  unlinkSync(raw);
}
