import { defineConfig } from "vite";
import { prepareAssets } from "./scripts/assets.ts";

export default defineConfig(async ({ mode, isPreview }) => {
  if (mode !== "client" && !isPreview) await prepareAssets();
  return {
    build: { copyPublicDir: mode !== "client" },
    server: {
      fs: {
        deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.local/**",
          "**/.cache/**", "**/references/**", "**/assets/**", "**/*.blend*"],
      },
    },
  };
});
