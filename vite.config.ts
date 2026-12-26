import { defineConfig } from "vite";
import { campusAssets } from "./scripts/campus.ts";

export default defineConfig({
  plugins: [campusAssets()],
  publicDir: false,
  server: {
    proxy: {
      "/campuses/": "http://127.0.0.1:8415",
      "/api/game": { target: "http://127.0.0.1:8415", ws: true },
    },
  },
});
