import { defineConfig, type Plugin } from "vite";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import path from "path";

const publicShellFiles = ["favicon.svg", "manifest.webmanifest"];

function offlineShell(): Plugin {
  return {
    name: "spaeti-offline-shell",
    apply: "build",
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const worker = readFileSync(new URL("./src/lib/offline-worker.js", import.meta.url), "utf8");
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
          fileName: "offline-worker.js",
          source: `const revision=${JSON.stringify(hash.digest("hex").slice(0, 16))};\nconst files=${JSON.stringify(files)};\n${worker}`,
        });
      },
    },
  };
}

// lovable-tagger pulls in esbuild (native postinstall), so only load it in
// development. Production builds must never import it: deploy environments
// that block postinstall scripts (bun) would fail loading this config.
export default defineConfig(async ({ mode }) => {
  const plugins = [...react(), offlineShell()];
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
