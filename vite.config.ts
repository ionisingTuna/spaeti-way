import { defineConfig, type Plugin } from "vite";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import path from "path";
import { componentTagger } from "lovable-tagger";

const publicShellFiles = ["favicon.svg", "manifest.webmanifest", "icon.svg", "icon-maskable.svg"];

function offlineShell(): Plugin {
  return {
    name: "spaeti-offline-shell",
    apply: "build",
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const worker = readFileSync(new URL("./public/sw.js", import.meta.url), "utf8");
        const hash = createHash("sha256").update(worker);
        const builtFiles = Object.keys(bundle).filter((file) => /\.(?:html|css|js)$/.test(file)).sort();
        for (const file of builtFiles) {
          const asset = bundle[file];
          hash.update(file).update(asset.type === "chunk" ? asset.code : asset.source);
        }
        for (const file of publicShellFiles) {
          hash.update(file).update(readFileSync(new URL(`./public/${file}`, import.meta.url)));
        }
        const files = [...builtFiles, ...publicShellFiles];
        this.emitFile({
          type: "asset",
          fileName: "sw.js",
          source: `const revision=${JSON.stringify(hash.digest("hex").slice(0, 16))};\nconst files=${JSON.stringify(files)};\n${worker}`,
        });
      },
    },
  };
}

// Static config with an explicit plugins array so Cloudflare wrangler
// can parse and modify it during deploy. lovable-tagger only runs in
// development; production builds skip it.
export default defineConfig({
  server: { host: "::", port: 8081 },
  plugins: [
    react(),
    offlineShell(),
    process.env.NODE_ENV === "development" && componentTagger(),
  ].filter(Boolean),
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "./src") } },
});

