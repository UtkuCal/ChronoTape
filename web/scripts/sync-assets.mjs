import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(webRoot, '..');

const wasmSrcDir = path.join(repoRoot, 'engine', 'build', 'wasm');
const wasmDstDir = path.join(webRoot, 'public', 'wasm');
const samplesSrcDir = path.join(repoRoot, 'data', 'samples');
const samplesDstDir = path.join(webRoot, 'public', 'samples');

fs.mkdirSync(wasmDstDir, { recursive: true });
fs.mkdirSync(samplesDstDir, { recursive: true });

for (const file of ['chronotape.mjs', 'chronotape.wasm']) {
  const src = path.join(wasmSrcDir, file);
  const dst = path.join(wasmDstDir, file);
  if (!fs.existsSync(src)) {
    console.error(`[sync-assets] Missing WASM artifact: ${src}`);
    console.error('Run "cmake --preset wasm && cmake --build --preset wasm" inside engine/ first.');
    process.exit(1);
  }
  fs.copyFileSync(src, dst);
}

for (const file of ['btc_usdt_1h.csv', 'golden_fixture.csv']) {
  const src = path.join(samplesSrcDir, file);
  const dst = path.join(samplesDstDir, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dst);
  }
}

console.log('[sync-assets] Synced WASM artifacts and sample datasets into web/public/');
