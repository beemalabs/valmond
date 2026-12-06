import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const backend = process.env.VALMOND_BACKEND || "http://127.0.0.1:3000";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "/",
  build: {
    assetsDir: "bundle",
    outDir: "dist",
    emptyOutDir: true,
  },
  server: {
    host: "127.0.0.1",
    proxy: {
      "/api": backend,
      "/assets": backend,
      "/css": backend,
      "/media": backend,
    },
  },
});
