// Bundles CodeMirror + YAML parser into one offline file: node build-cm.mjs
import { build } from 'esbuild';

await build({
  entryPoints: ['cm-entry.js'],
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'es2020',
  outfile: 'src/lib/cm.js',
  legalComments: 'none',
});
console.log('src/lib/cm.js gebaut');
