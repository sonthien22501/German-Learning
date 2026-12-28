import { build } from "vite";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const distDir = resolve(rootDir, "dist");

rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });

const entries = [
  { name: "background", input: "src/background/serviceWorker.ts", file: "background.js" },
  { name: "content", input: "src/content/contentScript.ts", file: "content.js" },
  { name: "popup", input: "src/popup/popup.ts", file: "popup.js" },
];

for (const entry of entries) {
  const inputPath = resolve(rootDir, entry.input);
  if (!existsSync(inputPath)) continue;
  await build({
    configFile: false,
    logLevel: "silent",
    publicDir: false,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      minify: "esbuild",
      target: "es2022",
      lib: {
        entry: inputPath,
        name: `DC_${entry.name}`,
        formats: ["iife"],
        fileName: () => entry.file,
      },
      rollupOptions: {
        output: {
          extend: true,
        },
      },
    },
  });
}

cpSync(resolve(rootDir, "manifest.json"), resolve(distDir, "manifest.json"));

const popupHtml = resolve(rootDir, "src/popup/popup.html");
const popupCss = resolve(rootDir, "src/popup/popup.css");
if (existsSync(popupHtml)) cpSync(popupHtml, resolve(distDir, "popup.html"));
if (existsSync(popupCss)) cpSync(popupCss, resolve(distDir, "popup.css"));

const iconsDir = resolve(rootDir, "public/icons");
if (existsSync(iconsDir)) {
  cpSync(iconsDir, resolve(distDir, "icons"), { recursive: true });
}

console.log("Built extension dist/");
