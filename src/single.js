'use strict';
/* Files outside of any repository, opened from the Explorer. They are edited like in any other
   editor: saving writes the file, there is no commit, history or sync. state.root is the folder. */

function setSingle(on) {
  state.single = on;
  document.body.classList.toggle('single', on);
}

async function openSingle(dir, rel) {
  if (!state.single || state.root !== dir) {
    try { await invoke('read_file', { root: dir, rel }); } // keep the open repo if the file cannot be read
    catch (e) { toast(errText(e), 'error'); return; }
    if (!(await guardDirty('wechseln'))) return;
    clearInterval(state.periodicTimer); clearTimeout(state.syncTimer); clearTimeout(state.retryTimer); clearTimeout(state.autoCommitTimer);
    invoke('watch_repo', { root: null }).catch(() => {});
    closePanels(); hideIncoming(); hideConflict();
    Object.assign(state, {
      root: dir, current: null, dirty: false, tabs: [], files: [], prevFile: null, recentFiles: [], ansible: false,
      uncommitted: new Set(), openFolders: new Set(), status: null, branches: null, forge: null, remoteInfo: null, branchPr: null, prs: [],
    });
    setSingle(true);
    document.body.classList.remove('no-repo', 'ansible');
    renderTree();
  }
  await openFile(rel);
}

/** The last file was closed: back to the repo from before, or to the start page. */
async function leaveSingle() {
  state.root = null; setSingle(false);
  if (state.settings.lastRepo) await openRepo(state.settings.lastRepo, { silent: true });
  if (!state.root) { document.body.classList.add('no-repo'); renderRecent(); renderTitle(); }
}

$('#sb-single').onclick = (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  const { root, current } = state;
  const recent = state.settings.recent.slice(0, 6);
  showMenu(r.left, 0, [
    ...recent.map((x) => [x.name, () => openRepo(x.path), '', x.path, 'folder-simple']),
    ...(recent.length ? [null] : []),
    ['Im Explorer zeigen', () => T.opener.revealItemInDir(root + '/' + current), '', '', 'arrow-square-out'],
    ['Ordner als Repository einrichten', async () => {
      await openRepo(root);
      if (!state.single && state.files.includes(current)) openFile(current);
    }, '', '', 'git-branch'],
  ]);
  const m = $('#menu'); m.style.top = Math.max(8, r.top - m.offsetHeight - 6) + 'px';
};
