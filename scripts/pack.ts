import { createHash } from "node:crypto";
import { globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { zipSync } from "fflate";
import { prepareAssets } from "./assets.ts";

await prepareAssets();
const root = "public";
const files: Record<string, Uint8Array> = {};
for (const name of globSync("campuses/**/*.*", { cwd: root }).sort()) {
  files[name.replaceAll("\\", "/")] = readFileSync(join(root, name));
}
const archive = zipSync(files, { level: 1, mtime: new Date(2000, 0, 1) });
mkdirSync("assets", { recursive: true });
writeFileSync("assets/campuses.zip", archive);
console.log("assets/campuses.zip SHA-256", createHash("sha256").update(archive).digest("hex"));
