import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { componentTagger } from "lovable-tagger";

// Static config with an explicit plugins array so Cloudflare wrangler
// can parse and modify it during deploy. lovable-tagger only runs in
// development; production builds skip it.
export default defineConfig({
  server: { host: "::", port: 8081 },
  plugins: [
    react(),
    process.env.NODE_ENV === "development" && componentTagger(),
  ].filter(Boolean),
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "./src") } },
});
