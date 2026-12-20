'use strict';
/* Git hosting adapters. Every adapter returns the same normalized shapes:
   PR    = { id, title, author, head, base, url, created, state: open|merged|closed, body, mergeable }
   File  = { name, status, add, del, patch }
   Note  = { author, body, created }
   Repo  = { read, write, admin, defaultBranch, protected } */

const ForgeKinds = {
  github: { label: 'GitHub', api: (url, host) => (host === 'github.com' ? 'https://api.github.com' : url.replace(/\/$/, '') + '/api/v3') },
  gitea: { label: 'Gitea / Forgejo', api: (url) => url.replace(/\/$/, '') + '/api/v1' },
  gitlab: { label: 'GitLab', api: (url) => url.replace(/\/$/, '') + '/api/v4' },
};

class ForgeError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

function makeForge({ kind, base, path, host }) {
  const call = async (method, p, body = null, accept = null) => {
    const r = await window.__TAURI__.core.invoke('forge_api', { kind, base, method, path: p, body, accept });
    if (r.status >= 400) {
      const msg = r.json?.errors?.[0]?.message || r.json?.message || r.json?.error || r.text || `HTTP ${r.status}`;
      const nice = r.status === 401 ? 'Nicht angemeldet oder Anmeldung abgelaufen.'
        : r.status === 403 ? 'Dafür fehlen dir auf dem Server die Rechte.'
        : r.status === 404 ? 'Nicht gefunden (oder keine Leserechte).'
        : r.status === 405 || r.status === 409 ? `Nicht möglich: ${msg}` : msg;
      throw new ForgeError(r.status, typeof nice === 'string' ? nice : JSON.stringify(nice));
    }
    return r.json ?? r.text;
  };
  const enc = encodeURIComponent;
  const repo = `/repos/${path}`;
  const proj = `/projects/${enc(path)}`;

  const gh = {
    async repo() {
      const r = await call('GET', repo);
      const p = r.permissions || {};
      let prot = false;
      try { prot = !!(await call('GET', `${repo}/branches/${enc(r.default_branch)}`)).protected; } catch { /* ignore */ }
      return { read: !!p.pull || !r.private, write: !!p.push, admin: !!(p.admin || p.maintain), defaultBranch: r.default_branch, protected: prot };
    },
    async user() { return (await call('GET', '/user')).login; },
    norm(x) {
      return {
        id: x.number, title: x.title, author: x.user?.login, head: x.head?.ref, base: x.base?.ref, url: x.html_url,
        created: x.created_at, state: x.merged_at || x.merged ? 'merged' : x.state === 'open' ? 'open' : 'closed',
        body: x.body || '', mergeable: x.mergeable,
      };
    },
    async list() { return (await call('GET', `${repo}/pulls?state=open&per_page=50`)).map((x) => this.norm(x)); },
    async forBranch(b) {
      const owner = path.split('/')[0];
      const l = await call('GET', `${repo}/pulls?state=all&per_page=5&head=${enc(owner + ':' + b)}`);
      return l.length ? this.norm(l[0]) : null;
    },
    async get(id) { return this.norm(await call('GET', `${repo}/pulls/${id}`)); },
    async files(id) {
      return (await call('GET', `${repo}/pulls/${id}/files?per_page=100`)).map((f) => ({ name: f.filename, status: f.status, add: f.additions, del: f.deletions, patch: f.patch || '' }));
    },
    async notes(id) {
      const [c, rv] = await Promise.all([call('GET', `${repo}/issues/${id}/comments?per_page=100`), call('GET', `${repo}/pulls/${id}/reviews?per_page=100`)]);
      const notes = c.map((x) => ({ author: x.user?.login, body: x.body, created: x.created_at }));
      for (const r of rv) if (r.body) notes.push({ author: r.user?.login, body: r.body, created: r.submitted_at });
      notes.sort((a, b) => String(a.created).localeCompare(String(b.created)));
      const approvedBy = [...new Set(rv.filter((r) => r.state === 'APPROVED').map((r) => r.user?.login))];
      return { notes, approvedBy };
    },
    comment: (id, body) => call('POST', `${repo}/issues/${id}/comments`, { body }),
    approve: (id) => call('POST', `${repo}/pulls/${id}/reviews`, { event: 'APPROVE' }),
    merge: (id) => call('PUT', `${repo}/pulls/${id}/merge`, { merge_method: 'merge' }),
    close: (id) => call('PATCH', `${repo}/pulls/${id}`, { state: 'closed' }),
    async create({ title, head, base, body }) { return this.norm(await call('POST', `${repo}/pulls`, { title, head, base, body })); },
  };

  const gitea = {
    ...gh,
    async repo() {
      const r = await call('GET', repo);
      const p = r.permissions || {};
      let prot = false;
      try { prot = !!(await call('GET', `${repo}/branches/${enc(r.default_branch)}`)).protected; } catch { /* ignore */ }
      return { read: !!p.pull, write: !!p.push, admin: !!p.admin, defaultBranch: r.default_branch, protected: prot };
    },
    async list() { return (await call('GET', `${repo}/pulls?state=open&limit=50`)).map((x) => this.norm(x)); },
    async forBranch(b) {
      const l = await call('GET', `${repo}/pulls?state=all&limit=50`);
      const hit = l.find((x) => x.head?.ref === b);
      return hit ? this.norm(hit) : null;
    },
    async files(id) { return parseUnifiedDiff(await call('GET', `${repo}/pulls/${id}.diff`, null, 'text/plain')); },
    async notes(id) {
      const [c, rv] = await Promise.all([call('GET', `${repo}/issues/${id}/comments`), call('GET', `${repo}/pulls/${id}/reviews`).catch(() => [])]);
      const notes = c.map((x) => ({ author: x.user?.login, body: x.body, created: x.created_at }));
      const approvedBy = [...new Set(rv.filter((r) => r.state === 'APPROVED').map((r) => r.user?.login))];
      return { notes, approvedBy };
    },
    approve: (id) => call('POST', `${repo}/pulls/${id}/reviews`, { event: 'APPROVED', body: '' }),
    merge: (id) => call('POST', `${repo}/pulls/${id}/merge`, { Do: 'merge' }),
  };

  const gl = {
    async repo() {
      const r = await call('GET', proj);
      const lvl = Math.max(r.permissions?.project_access?.access_level || 0, r.permissions?.group_access?.access_level || 0);
      let prot = false;
      try { await call('GET', `${proj}/protected_branches/${enc(r.default_branch)}`); prot = true; } catch { /* not protected */ }
      return { read: lvl >= 10 || r.visibility === 'public', write: lvl >= 30, admin: lvl >= 40, defaultBranch: r.default_branch, protected: prot };
    },
    async user() { return (await call('GET', '/user')).username; },
    norm(x) {
      return {
        id: x.iid, title: x.title, author: x.author?.username, head: x.source_branch, base: x.target_branch, url: x.web_url,
        created: x.created_at, state: x.state === 'opened' ? 'open' : x.state === 'merged' ? 'merged' : 'closed',
        body: x.description || '', mergeable: x.merge_status ? x.merge_status === 'can_be_merged' : null,
      };
    },
    async list() { return (await call('GET', `${proj}/merge_requests?state=opened&per_page=50`)).map((x) => this.norm(x)); },
    async forBranch(b) {
      const l = await call('GET', `${proj}/merge_requests?state=all&per_page=5&source_branch=${enc(b)}`);
      return l.length ? this.norm(l[0]) : null;
    },
    async get(id) { return this.norm(await call('GET', `${proj}/merge_requests/${id}`)); },
    async files(id) {
      let list;
      try { list = await call('GET', `${proj}/merge_requests/${id}/diffs?per_page=100`); }
      catch { list = (await call('GET', `${proj}/merge_requests/${id}/changes`)).changes; }
      return list.map((f) => {
        const lines = (f.diff || '').split('\n');
        return {
          name: f.new_path, status: f.new_file ? 'added' : f.deleted_file ? 'removed' : f.renamed_file ? 'renamed' : 'modified',
          add: lines.filter((l) => l.startsWith('+')).length, del: lines.filter((l) => l.startsWith('-')).length, patch: f.diff || '',
        };
      });
    },
    async notes(id) {
      const [n, a] = await Promise.all([
        call('GET', `${proj}/merge_requests/${id}/notes?sort=asc&per_page=100`),
        call('GET', `${proj}/merge_requests/${id}/approvals`).catch(() => ({ approved_by: [] })),
      ]);
      return {
        notes: n.filter((x) => !x.system).map((x) => ({ author: x.author?.username, body: x.body, created: x.created_at })),
        approvedBy: (a.approved_by || []).map((x) => x.user?.username),
      };
    },
    comment: (id, body) => call('POST', `${proj}/merge_requests/${id}/notes`, { body }),
    approve: (id) => call('POST', `${proj}/merge_requests/${id}/approve`),
    merge: (id) => call('PUT', `${proj}/merge_requests/${id}/merge`),
    close: (id) => call('PUT', `${proj}/merge_requests/${id}`, { state_event: 'close' }),
    async create({ title, head, base, body }) {
      return this.norm(await call('POST', `${proj}/merge_requests`, { source_branch: head, target_branch: base, title, description: body }));
    },
  };

  const impl = kind === 'github' ? gh : kind === 'gitea' ? gitea : gl;
  return { kind, base, path, host, call, ...impl, norm: impl.norm.bind(impl) };
}

function parseUnifiedDiff(text) {
  const files = [];
  let cur = null;
  for (const line of String(text).split('\n')) {
    if (line.startsWith('diff --git ')) {
      const m = line.match(/ b\/(.+)$/);
      cur = { name: m ? m[1] : line, status: 'modified', add: 0, del: 0, patch: '' };
      files.push(cur);
    } else if (!cur) continue;
    else if (line.startsWith('new file')) cur.status = 'added';
    else if (line.startsWith('deleted file')) cur.status = 'removed';
    else if (line.startsWith('rename to ')) { cur.status = 'renamed'; cur.name = line.slice(10); }
    else if (line.startsWith('@@') || cur.patch) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      cur.patch += line + '\n';
      if (line.startsWith('+')) cur.add++;
      else if (line.startsWith('-')) cur.del++;
    }
  }
  return files;
}

/* Render a unified diff as rows. Markdown is prose, so long lines wrap. */
function renderPatch(patch) {
  if (!patch) return '<div class="diff-empty">Keine Textänderungen (z. B. Bild oder umbenannt).</div>';
  return patch.replace(/\n$/, '').split('\n').map((l) => {
    const cls = l.startsWith('@@') ? 'hunk' : l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : '';
    const txt = cls === 'hunk' ? l.replace(/^@@ -(\d+)(?:,\d+)? \+(\d+).*$/, 'Ab Zeile $2') : l.slice(1);
    return `<div class="dl ${cls}"><span class="dm">${cls === 'add' ? '+' : cls === 'del' ? '-' : ''}</span><span class="dt">${esc(txt) || '&nbsp;'}</span></div>`;
  }).join('');
}

/* ------------------------------------------------- new repositories */

/** Where may the user create a repository? [{ id, label, user }] */
async function forgeOwners(f) {
  if (f.kind === 'gitlab') {
    const ns = await f.call('GET', '/namespaces?per_page=100');
    return ns.map((n) => ({ id: n.id, label: n.full_path, user: n.kind === 'user' }));
  }
  const me = await f.call('GET', '/user');
  const orgs = await f.call('GET', '/user/orgs' + (f.kind === 'github' ? '?per_page=100' : '')).catch(() => []);
  const login = me.login || me.username;
  return [{ id: login, label: login, user: true }, ...orgs.map((o) => ({ id: o.login || o.username, label: o.login || o.username, user: false }))];
}

/** Create an empty repository and return its clone and web address. */
async function forgeCreateRepo(f, { owner, name, priv, description }) {
  if (f.kind === 'gitlab') {
    const r = await f.call('POST', '/projects', { name, path: name, namespace_id: owner.id, visibility: priv ? 'private' : 'public', description, initialize_with_readme: false });
    return { clone: r.http_url_to_repo, web: r.web_url, path: r.path_with_namespace };
  }
  const body = { name, private: priv, description, auto_init: false };
  const r = await f.call('POST', owner.user ? '/user/repos' : `/orgs/${encodeURIComponent(owner.id)}/repos`, body);
  return { clone: r.clone_url, web: r.html_url, path: r.full_name };
}
