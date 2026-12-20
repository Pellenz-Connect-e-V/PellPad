// Lists the files of src/sample (the first-run sample repo) into src/sample/manifest.json.
import fs from 'node:fs'; import path from 'node:path';
const root = 'src/sample'; const out = [];
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name !== 'manifest.json') out.push(path.relative(root, p).split(path.sep).join('/')); } };
walk(root); out.sort();
fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify(out, null, 1) + '\n');
console.log(out.length, 'files');
