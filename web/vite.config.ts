import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { fakeApi } from "./dev/fake-api.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

// The fake API only exists in `vite dev` (apply: "serve"); a production
// build talks to lanfold-web for real and ships no fixture data.
export default defineConfig({
  plugins: [react(), tailwindcss(), fakeApi()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: {
    fs: { allow: [repoRoot] },
  },
  build: {
    sourcemap: false,
    target: "es2023",
    rolldownOptions: {
      output: {
        // Vendor groups change rarely, so browsers keep them cached across Lanfold upgrades.
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: "tanstack", test: /node_modules[\\/]@tanstack[\\/]/ },
            { name: "ui", test: /node_modules[\\/](radix-ui|@radix-ui|cmdk|lucide-react|@floating-ui)[\\/]/ },
          ],
        },
      },
    },
  },
});
