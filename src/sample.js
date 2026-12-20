'use strict';
/* First run: create the sample repository "PellPad" (wiki, notes, recipes, Ansible)
   in Documents\PellPad and open it. Files ship with the app under src/sample. */

async function createSampleRepo() {
  const list = await fetch('sample/manifest.json').then((r) => r.json());
  const files = await Promise.all(list.map(async (p) => {
    const r = await fetch('sample/' + p.split('/').map(encodeURIComponent).join('/'));
    return [p, Array.from(new Uint8Array(await r.arrayBuffer()))];
  }));
  const dir = await invoke('create_sample', { files });
  await openRepo(dir);
  if (state.files.includes('README.md')) await openFile('README.md');
  return dir;
}

async function firstRun() {
  const s = state.settings;
  if (s.sampleDone) return;
  s.sampleDone = true; persist();
  if (s.lastRepo) return;
  try {
    const dir = await createSampleRepo();
    toast(`Willkommen! Das Beispiel-Repo liegt in ${dir}`);
  } catch (e) { toast('Beispiel-Repo konnte nicht angelegt werden:\n' + errText(e), 'error'); }
}
