import { defineConfig } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

export default defineConfig({
  base: "./",
  plugins: [nodePolyfills({ include: ["buffer", "process", "stream", "util", "crypto", "events"], globals: { Buffer: true, process: true } })],
  build: { target: "es2022", chunkSizeWarningLimit: 4000 },
});
