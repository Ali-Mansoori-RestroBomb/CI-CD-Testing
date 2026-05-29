#!/usr/bin/env node
import { build } from 'esbuild';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

await build({
  entryPoints: [path.join(root, 'src/main.js')],
  outfile: path.join(root, 'dist/bundled.cjs'),
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  logLevel: 'info',
  external: ['@abandonware/noble', 'systray2'],
  banner: {
    js: 'var __IMPORT_META_URL__ = require("url").pathToFileURL(__filename).href;',
  },
  define: {
    'import.meta.url': '__IMPORT_META_URL__',
  },
});

console.log('Bundled → dist/bundled.cjs');
