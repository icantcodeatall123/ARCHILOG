/// <reference types="vitest/config" />
import { createReadStream, statSync } from "node:fs";
import { join, normalize, sep } from "node:path";
import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vite";

/**
 * Browser mode only: serve the bundled offline basemap (src-tauri/resources/map) at /__map with
 * byte ranges, as the archilog:// scheme does in the app. Missing glyph ranges answer empty.
 */
function mapResources(): Plugin {
  const root = fileURLToPath(new URL("./src-tauri/resources/map", import.meta.url));
  return {
    name: "archilog-map-resources",
    configureServer(server) {
      server.middlewares.use("/__map", (req, res, next) => {
        const rel = decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/");
        const file = normalize(join(root, rel));
        if (!file.startsWith(root + sep)) return next();
        let size: number;
        try {
          size = statSync(file).size;
        } catch {
          if (!rel.endsWith(".pbf")) return next();
          res.setHeader("Content-Type", "application/x-protobuf");
          return res.end();
        }
        res.setHeader("Accept-Ranges", "bytes");
        const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
        if (m) {
          const start = Number(m[1]);
          const end = Math.min(m[2] ? Number(m[2]) : size - 1, size - 1);
          if (start > end) {
            res.statusCode = 416;
            return res.end();
          }
          res.statusCode = 206;
          res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
          res.setHeader("Content-Length", String(end - start + 1));
          createReadStream(file, { start, end }).pipe(res);
          return;
        }
        res.setHeader("Content-Length", String(size));
        createReadStream(file).pipe(res);
      });
    },
  };
}

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react(), tailwindcss(), mapResources()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  // Tauri expects a fixed port and wants to see its own errors.
  clearScreen: false,
  server: {
    port: 1520,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1521 } : undefined,
    watch: { ignored: ["**/src-tauri/**", "**/crates/**", "**/target/**", "**/docs/**"] },
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  // MapLibre starts its worker as a module worker.
  worker: { format: "es" },
  build: {
    target: "chrome120",
    minify: process.env.TAURI_ENV_DEBUG ? false : "oxc",
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
    chunkSizeWarningLimit: 1500,
  },
  test: {
    globals: false,
    projects: [
      {
        extends: true,
        test: {
          name: "app",
          environment: "jsdom",
          setupFiles: ["./src/test/setup.ts"],
          include: ["src/**/*.test.{ts,tsx}"],
          css: false,
          // Most tests render the whole app in jsdom; run in parallel they take 2 to 5 s each.
          testTimeout: 15_000,
        },
      },
      { test: { name: "server", environment: "node", include: ["server/**/*.test.ts"] } },
    ],
  },
});
