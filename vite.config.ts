import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [react(), tailwindcss()],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    // 3. tell Vite to ignore watching `src-tauri`
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  build: {
    rolldownOptions: {
      output: {
        // Keep the heavy, independently-versioned vendors out of the entry
        // chunk. The editor/mindmap chunks also pull these in, but a named
        // vendor chunk lets the browser cache them across app releases.
        codeSplitting: {
          groups: [
            {
              name: "vendor-flow",
              test: /node_modules[\\/]@xyflow[\\/](react|system)/,
              priority: 20,
            },
            {
              name: "vendor-pdf",
              test: /node_modules[\\/](jspdf|html-to-image)/,
              priority: 20,
            },
            {
              name: "vendor-icons",
              test: /node_modules[\\/]lucide-react/,
              priority: 20,
            },
          ],
        },
      },
    },
  },
}));
