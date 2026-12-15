import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

// lovable-tagger pulls in esbuild (native postinstall), so only load it in
// development. Production builds must never import it: deploy environments
// that block postinstall scripts (bun) would fail loading this config.
export default defineConfig(async ({ mode }) => {
  const plugins = [...react()];
  if (mode === "development") {
    const { componentTagger } = await import("lovable-tagger");
    plugins.push(componentTagger());
  }
  return {
    server: { host: "::", port: 8081 },
    plugins,
    resolve: { alias: { "@": path.resolve(import.meta.dirname, "./src") } },
  };
});
