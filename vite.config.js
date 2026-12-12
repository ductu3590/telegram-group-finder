import { defineConfig } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import { fileURLToPath } from "node:url";

// GramJS cần vài module Node khi chạy trên trình duyệt.
// "crypto" được trỏ sang bản WebCrypto do chính GramJS cung cấp (nhẹ hơn polyfill đầy đủ).
export default defineConfig({
  resolve: {
    alias: { crypto: fileURLToPath(new URL("./node_modules/telegram/crypto/crypto.js", import.meta.url)) },
  },
  plugins: [nodePolyfills({ include: ["buffer", "os", "util", "events", "process"], globals: { Buffer: true, process: true, global: true } })],
  build: {
    rollupOptions: { input: { main: fileURLToPath(new URL("./index.html", import.meta.url)), guide: fileURLToPath(new URL("./guide.html", import.meta.url)) } },
    target: "es2020", chunkSizeWarningLimit: 4000, sourcemap: false },
});
