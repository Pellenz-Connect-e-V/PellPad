// Bundles Excalidraw + React into offline files under src/vendor/excalidraw: node build-board.mjs
import { build } from 'esbuild';
import fs from 'node:fs';

const out = 'src/vendor/excalidraw';
const pkg = 'node_modules/@excalidraw/excalidraw';
fs.rmSync(out, { recursive: true, force: true });

const trim = {
  name: 'trim',
  setup(b) {
    // Only German and English; Excalidraw falls back to English for missing strings.
    b.onResolve({ filter: /\/locales\// }, (a) => (/\/(de-DE|en)-/.test(a.path) ? null : { path: 'none', namespace: 'locale' }));
    b.onLoad({ filter: /.*/, namespace: 'locale' }, () => ({ contents: 'export default {}' }));
    // Never load fonts from the internet: missing characters use a system font.
    // Excalidraw's own Firebase config (with its public API key) is unused here: leave it out.
    b.onLoad({ filter: /excalidraw[\\/]dist[\\/]prod[\\/][^\\/]+\.js$/ }, (a) => ({
      contents: fs.readFileSync(a.path, 'utf8').replaceAll('https://esm.sh/', 'http://localhost/none/')
        .replace(/VITE_APP_FIREBASE_CONFIG:\s*'[^']*'/g, "VITE_APP_FIREBASE_CONFIG:'{}'"), loader: 'js',
    }));
  },
};

const r = await build({
  entryPoints: { board: 'board-entry.jsx' },
  bundle: true, minify: true, splitting: true, format: 'esm', target: 'es2022', jsx: 'automatic',
  outdir: out, chunkNames: 'chunks/[name]-[hash]', assetNames: 'assets/[name]-[hash]',
  loader: { '.woff2': 'file' }, define: { 'process.env.NODE_ENV': '"production"', 'process.env.IS_PREACT': '"false"' },
  conditions: ['production'], legalComments: 'none', plugins: [trim], metafile: true,
});
// Xiaolai (Chinese handwriting) is 13 MB. This Liberation Sans is an old one whose license is unclear; Arial replaces it.
const skip = ['Xiaolai', 'Liberation'];
for (const f of fs.readdirSync(`${pkg}/dist/prod/fonts`)) if (!skip.includes(f)) fs.cpSync(`${pkg}/dist/prod/fonts/${f}`, `${out}/fonts/${f}`, { recursive: true });

// License texts of everything in the bundle. The build stops if one is missing.
const mit = (c) => `MIT License\n\n${c}\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;
// MIT packages that ship no license file; holders as named in their repositories.
const holders = [[/^@excalidraw\//, 'Copyright (c) 2020 Excalidraw'], [/^@radix-ui\//, 'Copyright (c) 2022 WorkOS'], [/^fastdom$/, 'Copyright (c) 2016 Wilson Page <wilsonpage@me.com>']];
const byText = new Map();
for (const dir of new Set(Object.keys(r.metafile.inputs).map((f) => f.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/)?.[0]).filter(Boolean))) {
  const p = JSON.parse(fs.readFileSync(`${dir}/package.json`, 'utf8'));
  const files = fs.readdirSync(dir).filter((f) => /^(licen[sc]e|copying|notice)/i.test(f));
  const holder = p.license === 'MIT' && holders.find(([re]) => re.test(p.name))?.[1];
  if (!files.length && !holder) throw new Error(`Lizenztext fehlt: ${p.name}`);
  const text = files.length ? files.map((f) => fs.readFileSync(`${dir}/${f}`, 'utf8').replace(/\r/g, '').trim()).join('\n\n') : mit(holder);
  byText.set(text, [...(byText.get(text) || []), `${p.name} ${p.version}`]);
}
const line = '='.repeat(78);
const blocks = [...byText].map(([text, names]) => [[...new Set(names)].sort(), text]).sort((a, b) => (a[0][0] < b[0][0] ? -1 : 1));
fs.writeFileSync(`${out}/LICENSES.txt`, `Dieser Ordner enthält Excalidraw (MIT, https://github.com/excalidraw/excalidraw) und die Bibliotheken\nund Schriften, die es braucht. PellPad hat daran nur Sprachen, Schriften und Adressen angepasst.\n\n`
  + blocks.map(([names, text]) => `${line}\n${names.join('\n')}\n${line}\n\n${text}\n\n`).join('') + `${line}\n${fs.readFileSync('licenses/fonts.txt', 'utf8').replace(/\r/g, '')}`);

for (const f of Object.keys(r.metafile.outputs)) if (/AIza[\w-]{35}/.test(fs.readFileSync(f, 'latin1'))) throw new Error(`API-Schlüssel im Bundle: ${f}`);
const sizes = Object.entries(r.metafile.outputs).map(([f, o]) => [f, o.bytes]).sort((a, b) => b[1] - a[1]);
console.log(sizes.length, 'Dateien,', Math.round(sizes.reduce((s, x) => s + x[1], 0) / 1024), 'KB');
for (const [f, n] of sizes.slice(0, 12)) console.log(' ', Math.round(n / 1024), 'KB', f);
