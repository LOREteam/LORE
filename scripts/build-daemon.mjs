import { mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

const outArg = process.argv.find((arg) => arg.startsWith("--out="))?.slice("--out=".length).trim();
const outFile = path.resolve(
  projectRoot,
  outArg || path.join(".tmp", "unified-daemon.mjs"),
);

mkdirSync(path.dirname(outFile), { recursive: true });

await esbuild.build({
  entryPoints: [path.join(projectRoot, "scripts", "run-unified-daemon.ts")],
  outfile: outFile,
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  sourcemap: false,
  minify: false,
  external: ["node:*"],
  banner: {
    js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
  },
});

const sizeBytes = statSync(outFile).size;
console.log(
  `[build-daemon] Built ${path.relative(projectRoot, outFile)} (${(sizeBytes / 1024).toFixed(1)} KiB)`,
);
