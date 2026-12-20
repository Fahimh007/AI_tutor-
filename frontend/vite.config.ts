import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// The frontend talks to the backend through same-origin `/api` calls by default.
// In development Vite proxies `/api` (including SSE) to the backend on port 5000.
// Set VITE_DEV_BACKEND_URL to target a different backend during development.
const backendTarget = process.env.VITE_DEV_BACKEND_URL ?? "http://localhost:5000";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      "/api": {
        target: backendTarget,
        changeOrigin: false,
      },
    },
  },
  preview: {
    port: 4173,
    proxy: {
      "/api": {
        target: backendTarget,
        changeOrigin: false,
      },
    },
  },
  build: {
    target: "es2022",
    sourcemap: false,
    chunkSizeWarningLimit: 1100,
  },
});
