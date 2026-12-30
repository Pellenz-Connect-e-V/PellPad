#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::Command;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/// Git executable: PATH first, then the usual install places, then the PortableGit
/// that the PellPad installer unpacks when no Git was found.
fn git_exe() -> &'static PathBuf {
    static EXE: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
    EXE.get_or_init(|| {
        let name = if cfg!(windows) { "git.exe" } else { "git" };
        if let Some(p) = std::env::var_os("PATH") {
            for d in std::env::split_paths(&p) {
                if d.join(name).is_file() { return d.join(name); }
            }
        }
        let env = |k: &str| std::env::var_os(k).map(PathBuf::from);
        let cands = [
            env("ProgramFiles").map(|p| p.join("Git\\cmd\\git.exe")),
            env("ProgramW6432").map(|p| p.join("Git\\cmd\\git.exe")),
            env("LOCALAPPDATA").map(|p| p.join("Programs\\Git\\cmd\\git.exe")),
            env("LOCALAPPDATA").map(|p| p.join("PellPad\\git\\cmd\\git.exe")),
        ];
        cands.into_iter().flatten().find(|p| p.is_file()).unwrap_or_else(|| PathBuf::from("git"))
    })
}

// ---------------------------------------------------------------------------
// Log file: %LOCALAPPDATA%\PellPad\logs\pellpad.log (test app: PellPad-data\logs).
// Errors from Git, sync, updates and the UI. At most 1 MB, then it moves to pellpad.1.log
// (and that to .2.log), so it never grows beyond about 3 MB. No file contents, no secrets.
// ---------------------------------------------------------------------------

fn log_dir() -> Option<PathBuf> {
    let dir = if cfg!(debug_assertions) {
        std::env::current_exe().ok()?.parent()?.join("PellPad-data").join("logs")
    } else {
        PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("PellPad").join("logs")
    };
    fs::create_dir_all(&dir).ok()?;
    Some(dir)
}

/// Hides credentials that Git sometimes prints inside URLs (https://user:token@host).
fn redact(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find("://") {
        out.push_str(&rest[..i + 3]);
        rest = &rest[i + 3..];
        let end = rest.find(|c: char| c == '/' || c.is_whitespace()).unwrap_or(rest.len());
        if let Some(at) = rest[..end].rfind('@') {
            out.push_str("***");
            rest = &rest[at..];
        }
    }
    out.push_str(rest);
    out
}

static LOG_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn log_line(level: &str, msg: &str) {
    use std::io::Write;
    let Some(dir) = log_dir() else { return };
    let _g = LOG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let path = dir.join("pellpad.log");
    if fs::metadata(&path).map(|m| m.len() > 1_000_000).unwrap_or(false) {
        let _ = fs::rename(dir.join("pellpad.1.log"), dir.join("pellpad.2.log"));
        let _ = fs::rename(&path, dir.join("pellpad.1.log"));
    }
    let now = time::OffsetDateTime::now_local().unwrap_or_else(|_| time::OffsetDateTime::now_utc());
    let ts = now
        .format(time::macros::format_description!("[year]-[month]-[day] [hour]:[minute]:[second]"))
        .unwrap_or_default();
    let text = redact(msg.trim()).replace("\r\n", "\n").replace('\n', "\n    ");
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "{ts} {level:<5} {text}");
    }
}

/// Git commands whose failure is worth recording. Read-only probes fail by design.
fn log_git_failure(root: &Path, args: &[&str], o: &GitOut) {
    const WATCH: &[&str] = &[
        "add", "commit", "push", "pull", "fetch", "rebase", "merge", "checkout", "switch", "rm", "mv",
        "stash", "reset", "clone", "init", "remote", "branch", "restore", "revert", "cherry-pick", "tag",
    ];
    if o.ok || !args.first().is_some_and(|a| WATCH.contains(a)) { return; }
    if args[0] == "remote" && !matches!(args.get(1), Some(&("add" | "set-url" | "remove" | "rename"))) { return; }
    // A commit message is user text; keep only the command shape.
    let shown: Vec<&str> = args.iter().scan(false, |skip, a| {
        let v = if *skip { "<…>" } else { a };
        *skip = *a == "-m";
        Some(v)
    }).collect();
    log_line("GIT", &format!(
        "git {} (in {})\n{}\n{}",
        shown.join(" "),
        root.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
        o.stderr.trim(),
        o.stdout.trim()
    ));
}

#[tauri::command]
fn log_message(level: String, message: String) {
    let lvl = match level.as_str() { "error" => "ERROR", "warn" => "WARN", _ => "INFO" };
    log_line(lvl, &message.chars().take(4000).collect::<String>());
}

#[tauri::command]
fn log_file() -> Option<String> {
    let p = log_dir()?.join("pellpad.log");
    if !p.exists() { let _ = fs::write(&p, ""); }
    Some(p.to_string_lossy().to_string())
}

fn git_command() -> Command { Command::new(git_exe()) }

struct GitOut {
    ok: bool,
    stdout: String,
    stderr: String,
}

fn run_git(root: &Path, args: &[&str]) -> Result<GitOut, String> {
    let mut c = git_command();
    c.arg("-c")
        .arg("core.quotepath=off")
        .args(args)
        .current_dir(root)
        .env("GIT_TERMINAL_PROMPT", "0")
        // Reading the status must not take index.lock: that breaks a commit running elsewhere.
        .env("GIT_OPTIONAL_LOCKS", "0");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let out = c
        .output()
        .map_err(|e| format!("Git konnte nicht gestartet werden. Ist Git installiert? ({e})"))?;
    let o = GitOut {
        ok: out.status.success(),
        stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
    };
    log_git_failure(root, args, &o);
    Ok(o)
}

fn git(root: &Path, args: &[&str]) -> Result<String, String> {
    let o = run_git(root, args)?;
    if o.ok {
        Ok(o.stdout)
    } else {
        Err(format!("{}\n{}", o.stderr.trim(), o.stdout.trim()).trim().to_string())
    }
}

/// Resolve a repo-relative path and refuse anything that escapes the repo.
fn safe_path(root: &str, rel: &str) -> Result<PathBuf, String> {
    let rel_path = Path::new(rel);
    if rel.is_empty() || rel_path.is_absolute() {
        return Err("Ungültiger Pfad".into());
    }
    for c in rel_path.components() {
        match c {
            Component::Normal(_) => {}
            _ => return Err("Pfad außerhalb des Repositorys ist nicht erlaubt".into()),
        }
    }
    let first = rel_path.components().next();
    if let Some(Component::Normal(f)) = first {
        if f.to_string_lossy().eq_ignore_ascii_case(".git") {
            return Err("Zugriff auf .git ist nicht erlaubt".into());
        }
    }
    Ok(Path::new(root).join(rel_path))
}

fn is_md(p: &str) -> bool {
    let l = p.to_lowercase();
    l.ends_with(".md") || l.ends_with(".markdown") || l.ends_with(".txt")
}

/// Excalidraw drawings: JSON, or an SVG picture with the drawing inside.
fn is_board(p: &str) -> bool {
    let l = p.to_lowercase();
    l.ends_with(".excalidraw") || l.ends_with(".excalidraw.svg")
}

/// Files of an Ansible repository: YAML, Jinja templates, ansible.cfg / ini inventories,
/// and extensionless inventory files (`hosts`, anything below inventory/ or inventories/).
fn is_ansible(p: &str) -> bool {
    let l = p.to_lowercase();
    if [".yml", ".yaml", ".j2", ".cfg", ".ini"].iter().any(|e| l.ends_with(e)) {
        return true;
    }
    let name = l.rsplit('/').next().unwrap_or(&l);
    !name.contains('.')
        && (name == "hosts" || l.split('/').any(|seg| seg == "inventory" || seg == "inventories"))
}

/// Workflows and other YAML of the server's CI: .github, .gitea and .forgejo.
fn is_ci(p: &str) -> bool {
    let l = p.to_lowercase();
    [".github/", ".gitea/", ".forgejo/"].iter().any(|d| l.starts_with(d)) && (l.ends_with(".yml") || l.ends_with(".yaml"))
}

fn is_editable(p: &str) -> bool {
    is_md(p) || is_board(p) || is_ansible(p)
}

fn require_md(rel: &str) -> Result<(), String> {
    if is_editable(rel) {
        Ok(())
    } else {
        Err("Dieser Dateityp kann in PellPad nicht bearbeitet werden".into())
    }
}

/// Does this look like an Ansible project?
#[tauri::command]
async fn detect_ansible(root: String) -> bool {
    let r = Path::new(&root);
    let marks = ["ansible.cfg", "roles", "playbooks", "inventory", "inventories", "group_vars", "host_vars", "site.yml"];
    if marks.iter().any(|n| r.join(n).exists()) { return true; }
    // Also an Ansible project in a direct subfolder (e.g. "ansible/") of a mixed repo.
    fs::read_dir(r).into_iter().flatten().flatten().any(|e| {
        let p = e.path();
        p.is_dir() && !e.file_name().to_string_lossy().starts_with('.')
            && ["ansible.cfg", "site.yml", "playbooks"].iter().any(|n| p.join(n).exists())
    })
}

/// Creates the sample repository (Documents\PellPad) from the files the frontend ships.
/// Never overwrites: an existing non-empty folder is returned as is if it is a Git repo.
#[tauri::command]
async fn create_sample(app: tauri::AppHandle, files: Vec<(String, Vec<u8>)>) -> Result<String, String> {
    use tauri::Manager;
    #[allow(unused_mut)]
    let mut docs = app.path().document_dir().map_err(|e| e.to_string())?;
    #[cfg(debug_assertions)]
    if let Ok(d) = std::env::var("PELLPAD_SAMPLE_DIR") { docs = PathBuf::from(d); }
    tauri::async_runtime::spawn_blocking(move || {
        let mut dir = docs.join("PellPad");
        let mut n = 2;
        while dir.exists() && fs::read_dir(&dir).map(|mut d| d.next().is_some()).unwrap_or(true) {
            if dir.join(".git").exists() && dir.join("wiki").exists() { return Ok(dir.to_string_lossy().into_owned()); }
            dir = docs.join(format!("PellPad {n}"));
            n += 1;
        }
        for (rel, data) in &files {
            let p = Path::new(rel);
            if p.is_absolute() || p.components().any(|c| !matches!(c, std::path::Component::Normal(_))) {
                return Err(format!("Ungültiger Pfad im Beispiel: {rel}"));
            }
            let target = dir.join(p);
            if let Some(parent) = target.parent() { fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
            fs::write(&target, data).map_err(|e| e.to_string())?;
        }
        git(&dir, &["init", "-b", "main"])?;
        git(&dir, &["add", "-A"])?;
        let mut c = git_command();
        c.args(["-c", "core.quotepath=off", "commit", "-q", "-m", "PellPad-Beispiel"])
            .current_dir(&dir)
            .env("GIT_AUTHOR_NAME", "PellPad").env("GIT_AUTHOR_EMAIL", "beispiel@pellpad.local")
            .env("GIT_COMMITTER_NAME", "PellPad").env("GIT_COMMITTER_EMAIL", "beispiel@pellpad.local");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            c.creation_flags(0x0800_0000);
        }
        let out = c.output().map_err(|e| e.to_string())?;
        if !out.status.success() { return Err(String::from_utf8_lossy(&out.stderr).into_owned()); }
        Ok(dir.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Held while files are written and committed and while a pull rewrites the working copy, so
/// that saving during a sync never lands in the middle of a rebase.
static REPO_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Held while Git talks to the server. Two fetches at once both write FETCH_HEAD, and the pull
/// then fails with "Cannot rebase onto multiple branches". Always taken before REPO_LOCK.
static NET_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn net_lock() -> std::sync::MutexGuard<'static, ()> {
    NET_LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

fn repo_lock() -> std::sync::MutexGuard<'static, ()> {
    REPO_LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

/// Text of a file: UTF-8, or Windows-1252 for old Windows files. Saving writes UTF-8.
fn decode_text(bytes: Vec<u8>) -> Result<String, String> {
    if bytes.starts_with(&[0xFF, 0xFE]) || bytes.starts_with(&[0xFE, 0xFF]) || bytes.contains(&0) {
        return Err("Diese Datei ist kein UTF-8-Text (zum Beispiel UTF-16) und kann nicht bearbeitet werden.".into());
    }
    const HIGH: [char; 32] = [
        '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}',
        '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ',
    ];
    Ok(String::from_utf8(bytes).unwrap_or_else(|e| {
        e.into_bytes().into_iter()
            .map(|b| if (0x80..0xA0).contains(&b) { HIGH[(b - 0x80) as usize] } else { b as char })
            .collect()
    }))
}

fn has_staged(root: &Path, paths: &[&str]) -> Result<bool, String> {
    let mut args = vec!["diff", "--cached", "--quiet", "--"];
    args.extend_from_slice(paths);
    let o = run_git(root, &args)?;
    Ok(!o.ok)
}

fn commit_paths(root: &Path, message: &str, paths: &[&str]) -> Result<bool, String> {
    let mut add = vec!["add", "-A", "--"];
    add.extend_from_slice(paths);
    git(root, &add)?;
    if !has_staged(root, paths)? {
        return Ok(false);
    }
    let mut args = vec!["commit", "-q", "-m", message, "--"];
    args.extend_from_slice(paths);
    git(root, &args).map_err(|e| {
        if e.contains("Please tell me who you are") || e.contains("user.email") {
            "Git kennt deinen Namen/E-Mail noch nicht. Bitte einmalig ausführen:\n\
             git config --global user.name \"Dein Name\"\n\
             git config --global user.email \"du@example.com\""
                .to_string()
        } else {
            e
        }
    })?;
    Ok(true)
}

fn is_network_error(e: &str) -> bool {
    let l = e.to_lowercase();
    // "unable to access" and "could not read from remote" are not listed: Git also prints them
    // for a refused login, a missing repository or a certificate problem.
    [
        "could not resolve host",
        "failed to connect",
        "couldn't connect to server",
        "could not connect to server",
        "connection timed out",
        "connection refused",
        "connection was reset",
        "network is unreachable",
        "operation timed out",
        "ssh: connect to host",
        "temporary failure in name resolution",
    ]
    .iter()
    .any(|k| l.contains(k))
}

fn is_auth_error(e: &str) -> bool {
    let l = e.to_lowercase();
    l.contains("authentication failed")
        || l.contains("permission denied")
        || l.contains("terminal prompts disabled")
        || l.contains("could not read username")
        || l.contains("returned error: 401")
        || l.contains("returned error: 403")
}

// ---------------------------------------------------------------------------
// Data folder: %APPDATA%\PellPad (installed). Debug builds keep it next to the .exe
// so the test app never touches the real settings.
// ---------------------------------------------------------------------------

fn data_dir() -> Option<PathBuf> {
    let dir = if cfg!(debug_assertions) {
        std::env::current_exe().ok()?.parent()?.join("PellPad-data")
    } else {
        PathBuf::from(std::env::var_os("APPDATA")?).join("PellPad")
    };
    fs::create_dir_all(&dir).ok()?;
    let probe = dir.join(".write-test");
    fs::write(&probe, b"ok").ok()?;
    let _ = fs::remove_file(probe);
    Some(dir)
}

#[tauri::command]
async fn get_settings() -> serde_json::Value {
    data_dir()
        .and_then(|d| fs::read_to_string(d.join("settings.json")).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(serde_json::json!({}))
}

#[tauri::command]
async fn set_settings(settings: serde_json::Value) -> Result<(), String> {
    let d = data_dir().ok_or("Einstellungsordner ist nicht beschreibbar")?;
    let s = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    // Write aside and swap, so a crash or full disk never leaves half a settings file.
    let tmp = d.join("settings.json.tmp");
    fs::write(&tmp, s).map_err(|e| e.to_string())?;
    fs::rename(&tmp, d.join("settings.json")).map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// Repo & files
// ---------------------------------------------------------------------------

#[tauri::command]
async fn open_repo(path: String) -> Result<String, String> {
    let p = Path::new(&path);
    if !p.is_dir() {
        return Err("Ordner existiert nicht".into());
    }
    match git(p, &["rev-parse", "--show-toplevel"]) {
        Ok(top) => Ok(top.trim().replace('\\', "/")),
        Err(_) => Err("Dieser Ordner ist kein Git-Repository.".into()),
    }
}

#[tauri::command]
async fn clone_repo(url: String, parent: String) -> Result<String, String> {
    let url = url.trim().to_string();
    if url.is_empty() || url.starts_with('-') {
        return Err("Ungültige URL".into());
    }
    let name = url
        .trim_end_matches('/')
        .trim_end_matches(".git")
        .rsplit(|c| c == '/' || c == ':')
        .next()
        .filter(|s| !s.is_empty())
        .unwrap_or("repo")
        .to_string();
    let dest = Path::new(&parent).join(&name);
    if dest.exists() {
        return Err(format!("Der Ordner \"{name}\" existiert dort bereits."));
    }
    let dest_s = dest.to_string_lossy().to_string();
    git(Path::new(&parent), &["clone", "--", &url, &dest_s]).map_err(|e| {
        if is_auth_error(&e) {
            format!("Anmeldung fehlgeschlagen. Prüfe deine Git-Zugangsdaten.\n\n{e}")
        } else {
            e
        }
    })?;
    Ok(dest_s.replace('\\', "/"))
}

#[tauri::command]
async fn list_files(root: String, ansible: Option<bool>) -> Result<Vec<String>, String> {
    let ansible = ansible.unwrap_or(false);
    let r = Path::new(&root);
    let out = git(r, &["ls-files", "-z", "--cached", "--others", "--exclude-standard"])?;
    let mut files: Vec<String> = out
        .split('\0')
        .filter(|f| !f.is_empty() && (is_md(f) || is_board(f) || is_ci(f) || (ansible && is_ansible(f))))
        .filter(|f| r.join(f).is_file())
        .map(|s| s.to_string())
        .collect();
    files.sort_by_key(|a| a.to_lowercase());
    files.dedup();
    Ok(files)
}

#[tauri::command]
async fn read_file(root: String, rel: String) -> Result<String, String> {
    require_md(&rel)?;
    let p = safe_path(&root, &rel)?;
    let bytes = fs::read(&p).map_err(|e| e.to_string())?;
    decode_text(bytes)
}

#[derive(Serialize)]
struct SaveResult {
    committed: bool,
}

#[tauri::command]
async fn save_file(
    root: String,
    rel: String,
    content: String,
    message: Option<String>,
    plain: Option<bool>, // a file outside of any repository: write it, no commit
) -> Result<SaveResult, String> {
    require_md(&rel)?;
    let p = safe_path(&root, &rel)?;
    let _lock = repo_lock();
    fs::write(&p, content.as_bytes()).map_err(|e| e.to_string())?;
    if plain.unwrap_or(false) { return Ok(SaveResult { committed: false }); }
    let msg = message
        .filter(|m| !m.trim().is_empty())
        .unwrap_or_else(|| format!("Update {rel}"));
    let committed = commit_paths(Path::new(&root), &msg, &[&rel])?;
    Ok(SaveResult { committed })
}

#[tauri::command]
async fn create_file(root: String, rel: String, content: Option<String>) -> Result<(), String> {
    require_md(&rel)?;
    let p = safe_path(&root, &rel)?;
    let _lock = repo_lock();
    if p.exists() {
        return Err("Die Datei existiert bereits.".into());
    }
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let title = Path::new(&rel)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let initial = match content {
        Some(c) => c,
        None if rel.to_lowercase().ends_with(".yml") || rel.to_lowercase().ends_with(".yaml") => "---\n".into(),
        None if !is_md(&rel) || rel.to_lowercase().ends_with(".txt") => String::new(),
        None => format!("# {title}\n"),
    };
    fs::write(&p, initial).map_err(|e| e.to_string())?;
    commit_paths(Path::new(&root), &format!("Neue Datei {rel}"), &[&rel])?;
    Ok(())
}

#[derive(serde::Deserialize)]
struct NewFile {
    rel: String,
    content: String,
}

/// Which of these paths are already taken? (The tree does not list every file type.)
#[tauri::command]
async fn existing_paths(root: String, rels: Vec<String>) -> Result<Vec<String>, String> {
    let mut out = vec![];
    for rel in rels {
        if safe_path(&root, &rel)?.exists() { out.push(rel); }
    }
    Ok(out)
}

/// Creates the files of a template in one commit. Existing files are left alone.
/// Returns the created paths. If anything fails, nothing stays behind.
#[tauri::command]
async fn create_files(root: String, files: Vec<NewFile>, message: String) -> Result<Vec<String>, String> {
    let mut todo = vec![];
    for f in &files {
        require_md(&f.rel)?;
        todo.push((safe_path(&root, &f.rel)?, f));
    }
    let _lock = repo_lock();
    todo.retain(|(p, _)| !p.exists());
    if todo.is_empty() {
        return Err("Alle Dateien dieser Vorlage gibt es schon.".into());
    }
    let rels: Vec<&str> = todo.iter().map(|(_, f)| f.rel.as_str()).collect();
    let write = || -> Result<(), String> {
        for (p, f) in &todo {
            if let Some(parent) = p.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            fs::write(p, &f.content).map_err(|e| e.to_string())?;
        }
        commit_paths(Path::new(&root), &message, &rels).map(|_| ())
    };
    if let Err(e) = write() {
        let mut undo = vec!["rm", "-q", "--cached", "--ignore-unmatch", "--"];
        undo.extend_from_slice(&rels);
        let _ = run_git(Path::new(&root), &undo);
        for (p, _) in &todo {
            let _ = fs::remove_file(p);
            // Empty folders only: remove_dir refuses anything else.
            let mut dir = p.parent();
            while let Some(d) = dir.filter(|d| *d != Path::new(&root)) {
                if fs::remove_dir(d).is_err() { break; }
                dir = d.parent();
            }
        }
        return Err(e);
    }
    Ok(rels.into_iter().map(String::from).collect())
}

#[tauri::command]
async fn rename_file(root: String, from: String, to: String) -> Result<(), String> {
    require_md(&from)?;
    require_md(&to)?;
    let a = safe_path(&root, &from)?;
    let b = safe_path(&root, &to)?;
    let r = Path::new(&root);
    let _lock = repo_lock();
    // On Windows "readme.md" and "README.md" are the same file: changing only the case is fine.
    let case_only = from != to && from.to_lowercase() == to.to_lowercase();
    if b.exists() && !case_only {
        return Err("Am Ziel existiert bereits eine Datei.".into());
    }
    if let Some(parent) = b.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let msg = format!("Umbenannt {from} -> {to}");
    let tracked = run_git(r, &["ls-files", "--error-unmatch", "--", &from])?.ok;
    fs::rename(&a, &b).map_err(|e| e.to_string())?;
    if !tracked {
        // Git does not know the old name (file added outside PellPad): only the new one counts.
        commit_paths(r, &msg, &[&to])?;
    } else if case_only {
        // The index ignores case on Windows, so replace the entry explicitly.
        git(r, &["rm", "-q", "--cached", "--", &from])?;
        git(r, &["add", "--", &to])?;
        git(r, &["commit", "-q", "-m", &msg])?;
    } else {
        commit_paths(r, &msg, &[&from, &to])?;
    }
    Ok(())
}

#[tauri::command]
async fn delete_file(root: String, rel: String) -> Result<(), String> {
    require_md(&rel)?;
    let p = safe_path(&root, &rel)?;
    let _lock = repo_lock();
    fs::remove_file(&p).map_err(|e| e.to_string())?;
    // Untracked files have nothing to commit; tracked ones stay in history.
    let _ = commit_paths(Path::new(&root), &format!("Gelöscht {rel}"), &[&rel]);
    Ok(())
}

/// True if the folder is, or contains, a Git repository of its own (submodule, nested clone).
fn has_nested_repo(dir: &Path) -> bool {
    if dir.join(".git").exists() {
        return true;
    }
    fs::read_dir(dir).map(|it| {
        it.flatten().any(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false) && has_nested_repo(&e.path()))
    }).unwrap_or(false)
}

fn folder_path(root: &str, rel: &str) -> Result<PathBuf, String> {
    let p = safe_path(root, rel)?;
    if !p.is_dir() {
        return Err("Der Ordner existiert nicht.".into());
    }
    if has_nested_repo(&p) {
        return Err("In diesem Ordner liegt ein eigenes Git-Repository. PellPad verschiebt und löscht ihn deshalb nicht.".into());
    }
    Ok(p)
}

fn is_tracked(root: &Path, rel: &str) -> Result<bool, String> {
    Ok(!git(root, &["ls-files", "-z", "--", rel])?.is_empty())
}

#[tauri::command]
async fn rename_folder(root: String, from: String, to: String) -> Result<(), String> {
    let a = safe_path(&root, &from)?;
    let b = safe_path(&root, &to)?;
    let r = Path::new(&root);
    let _lock = repo_lock();
    folder_path(&root, &from)?;
    if to.to_lowercase().starts_with(&format!("{}/", from.to_lowercase())) {
        return Err("Ein Ordner kann nicht in sich selbst verschoben werden.".into());
    }
    let case_only = from != to && from.to_lowercase() == to.to_lowercase();
    if b.exists() && !case_only {
        return Err("Am Ziel gibt es schon einen Ordner oder eine Datei mit diesem Namen.".into());
    }
    if let Some(parent) = b.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    if !is_tracked(r, &from)? {
        return fs::rename(&a, &b).map_err(|e| e.to_string());
    }
    let msg = format!("Ordner umbenannt {from} -> {to}");
    // "git mv" moves everything on disk, but only files Git already knows end up in the commit.
    if case_only {
        // The commit below takes the whole index, so nothing else may be staged.
        if has_staged(r, &["."])? {
            return Err("In Git sind noch andere Änderungen vorgemerkt. Bitte zuerst committen.".into());
        }
        let tmp = format!("{from}.pellpad-tmp");
        git(r, &["mv", "--", &from, &tmp])?;
        if let Err(e) = git(r, &["mv", "--", &tmp, &to]) {
            let _ = git(r, &["mv", "--", &tmp, &from]);
            return Err(e);
        }
        git(r, &["commit", "-q", "-m", &msg])?;
    } else {
        git(r, &["mv", "--", &from, &to])?;
        git(r, &["commit", "-q", "-m", &msg, "--", &from, &to])?;
    }
    Ok(())
}

#[derive(Serialize)]
struct FolderInfo {
    files: usize,
    /// Files whose current content is not in any commit (new, changed or ignored).
    unsaved: usize,
}

#[tauri::command]
async fn folder_info(root: String, rel: String) -> Result<FolderInfo, String> {
    fn count(d: &Path) -> usize {
        fs::read_dir(d).map(|it| it.flatten().map(|e| {
            if e.file_type().map(|t| t.is_dir()).unwrap_or(false) { count(&e.path()) } else { 1 }
        }).sum()).unwrap_or(0)
    }
    let p = folder_path(&root, &rel)?;
    let st = git(Path::new(&root), &["status", "--porcelain", "-z", "-uall", "--ignored", "--no-renames", "--", &rel])?;
    let unsaved = st.split('\0').filter(|l| !l.is_empty())
        .map(|l| match l.get(3..) {
            Some(d) if d.ends_with('/') => count(&Path::new(&root).join(d)), // ignored folder
            _ => 1,
        }).sum();
    Ok(FolderInfo { files: count(&p), unsaved })
}

#[tauri::command]
async fn delete_folder(root: String, rel: String) -> Result<(), String> {
    let r = Path::new(&root);
    let _lock = repo_lock();
    let p = folder_path(&root, &rel)?;
    let tracked = is_tracked(r, &rel)?;
    fs::remove_dir_all(&p).map_err(|e| format!("Der Ordner konnte nicht ganz gelöscht werden: {e}"))?;
    if tracked {
        commit_paths(r, &format!("Ordner gelöscht {rel}"), &[&rel])?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Files opened from outside: double click in the Explorer passes the path as an argument.
// ---------------------------------------------------------------------------

fn file_arg(args: &[String], cwd: &Path) -> Option<String> {
    args.iter().skip(1).filter(|a| !a.starts_with('-')).map(|a| cwd.join(a))
        .find(|p| p.is_file() && (is_md(&p.to_string_lossy()) || is_board(&p.to_string_lossy())))
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn startup_file() -> Option<String> {
    static TAKEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if TAKEN.swap(true, std::sync::atomic::Ordering::SeqCst) { return None; }
    let args: Vec<String> = std::env::args_os().map(|a| a.to_string_lossy().to_string()).collect();
    file_arg(&args, &std::env::current_dir().ok()?)
}

#[derive(Serialize)]
struct Located { dir: String, root: Option<String>, rel: String }

/// Which repository does a file belong to? `root` is None outside of any repository.
#[tauri::command]
async fn locate_file(path: String) -> Result<Located, String> {
    let p = Path::new(&path);
    let dir = p.parent().ok_or("Ungültiger Pfad")?;
    let name = p.file_name().ok_or("Ungültiger Pfad")?.to_string_lossy().to_string();
    // Without Git the file still opens, as one outside of any repository.
    let ask = |arg: &str| run_git(dir, &["rev-parse", arg]).ok().filter(|o| o.ok).map(|o| o.stdout);
    let root = ask("--show-toplevel").map(|s| s.trim().replace('\\', "/"));
    let prefix = ask("--show-prefix").unwrap_or_default();
    Ok(Located { dir: dir.to_string_lossy().replace('\\', "/"), rel: format!("{}{}", prefix.trim_end_matches(['\r', '\n']), name), root })
}

#[tauri::command]
async fn save_asset(root: String, md_rel: String, name: String, data: Vec<u8>, plain: Option<bool>) -> Result<String, String> {
    let md_dir = Path::new(&md_rel).parent().map(|p| p.to_path_buf()).unwrap_or_default();
    let clean: String = name
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' { c } else { '-' })
        .collect();
    let clean = if clean.trim_matches('.').is_empty() { "bild.png".to_string() } else { clean };
    let stem = Path::new(&clean).file_stem().unwrap().to_string_lossy().to_string();
    let ext = Path::new(&clean).extension().map(|e| e.to_string_lossy().to_string()).unwrap_or("png".into());
    let mut i = 0;
    let rel_in_md = loop {
        let n = if i == 0 { format!("{stem}.{ext}") } else { format!("{stem}-{i}.{ext}") };
        let candidate = md_dir.join("assets").join(&n);
        let cand_s = candidate.to_string_lossy().replace('\\', "/");
        if !safe_path(&root, &cand_s)?.exists() {
            break (format!("assets/{n}"), cand_s);
        }
        i += 1;
    };
    let full = safe_path(&root, &rel_in_md.1)?;
    fs::create_dir_all(full.parent().unwrap()).map_err(|e| e.to_string())?;
    let _lock = repo_lock();
    fs::write(&full, &data).map_err(|e| e.to_string())?;
    if !plain.unwrap_or(false) {
        commit_paths(Path::new(&root), &format!("Bild {}", rel_in_md.1), &[&rel_in_md.1])?;
    }
    Ok(rel_in_md.0)
}

#[derive(Serialize)]
struct SearchHit {
    file: String,
    line: u32,
    text: String,
}

#[tauri::command]
async fn search(root: String, query: String) -> Result<Vec<SearchHit>, String> {
    if query.trim().is_empty() {
        return Ok(vec![]);
    }
    let o = run_git(
        Path::new(&root),
        &["grep", "-n", "-I", "-i", "-F", "--untracked", "-e", &query, "--", "*.md", "*.markdown", "*.txt", "*.yml", "*.yaml", "*.j2", "*.cfg", "*.ini"],
    )?;
    let hits = o
        .stdout
        .lines()
        .filter_map(|l| {
            let mut it = l.splitn(3, ':');
            let file = it.next()?.to_string();
            let line = it.next()?.parse().ok()?;
            let text: String = it.next()?.trim().chars().take(160).collect();
            Some(SearchHit { file, line, text })
        })
        .take(200)
        .collect();
    Ok(hits)
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

#[derive(Serialize)]
struct LogEntry {
    hash: String,
    date: String,
    author: String,
    message: String,
}

#[tauri::command]
async fn file_history(root: String, rel: String) -> Result<Vec<LogEntry>, String> {
    safe_path(&root, &rel)?;
    let out = git(
        Path::new(&root),
        &[
            "log",
            "-n",
            "100",
            "--follow",
            "--date=format:%d.%m.%Y %H:%M",
            "--format=%h%x1f%ad%x1f%an%x1f%s",
            "--",
            &rel,
        ],
    )
    .unwrap_or_default();
    Ok(out
        .lines()
        .filter_map(|l| {
            let p: Vec<&str> = l.split('\x1f').collect();
            (p.len() == 4).then(|| LogEntry {
                hash: p[0].into(),
                date: p[1].into(),
                author: p[2].into(),
                message: p[3].into(),
            })
        })
        .collect())
}

#[derive(Serialize)]
struct LastChange {
    time: i64,
    author: String,
    message: String,
}

/// Newest commit that touched the file, None if it has never been committed.
#[tauri::command]
async fn last_change(root: String, rel: String) -> Result<Option<LastChange>, String> {
    safe_path(&root, &rel)?;
    let args = ["log", "-n", "1", "--format=%ct%x1f%an%x1f%s", "--", &rel];
    let out = git(Path::new(&root), &args).unwrap_or_default();
    let p: Vec<&str> = out.trim_end().splitn(3, '\x1f').collect();
    let [time, author, message] = p[..] else { return Ok(None) };
    Ok(time.parse().ok().map(|time| LastChange { time, author: author.into(), message: message.into() }))
}

#[tauri::command]
async fn file_at(root: String, rel: String, hash: String) -> Result<String, String> {
    safe_path(&root, &rel)?;
    if !hash.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Ungültiger Commit".into());
    }
    // --follow may have crossed renames; find the path as of that commit.
    let r = Path::new(&root);
    let spec = format!("{hash}:{rel}");
    match git(r, &["show", &spec]) {
        Ok(s) => Ok(s),
        Err(_) => {
            let names = git(r, &["show", "--name-only", "--format=", &hash])?;
            let candidate = names.lines().find(|n| is_editable(n)).ok_or("Version nicht gefunden")?;
            git(r, &["show", &format!("{hash}:{candidate}")])
        }
    }
}

// ---------------------------------------------------------------------------
// Status & sync
// ---------------------------------------------------------------------------

#[derive(Serialize, Default)]
struct Status {
    branch: String,
    upstream: Option<String>,
    ahead: u32,
    behind: u32,
    has_remote: bool,
    uncommitted: Vec<String>,
}

fn read_status(root: &Path) -> Result<Status, String> {
    let out = git(root, &["status", "--porcelain=v2", "--branch", "--untracked-files=all"])?;
    let mut s = Status::default();
    for line in out.lines() {
        if let Some(v) = line.strip_prefix("# branch.head ") {
            s.branch = v.to_string();
        } else if let Some(v) = line.strip_prefix("# branch.upstream ") {
            s.upstream = Some(v.to_string());
        } else if let Some(v) = line.strip_prefix("# branch.ab ") {
            for part in v.split_whitespace() {
                if let Some(n) = part.strip_prefix('+') {
                    s.ahead = n.parse().unwrap_or(0);
                } else if let Some(n) = part.strip_prefix('-') {
                    s.behind = n.parse().unwrap_or(0);
                }
            }
        } else if !line.starts_with('#') {
            let path = match line.chars().next() {
                Some('1') => line.splitn(9, ' ').nth(8),
                Some('2') => line.splitn(10, ' ').nth(9).and_then(|p| p.split('\t').next()),
                Some('?') => line.get(2..),
                Some('u') => line.splitn(11, ' ').nth(10),
                _ => None,
            };
            if let Some(p) = path {
                if is_editable(p) {
                    s.uncommitted.push(p.to_string());
                }
            }
        }
    }
    s.has_remote = !git(root, &["remote"])?.trim().is_empty();
    Ok(s)
}

#[tauri::command]
async fn status(root: String) -> Result<Status, String> {
    read_status(Path::new(&root))
}

#[derive(Serialize)]
struct SyncResult {
    /// ok | offline | conflict | noremote | auth | error
    state: String,
    message: String,
    conflicts: Vec<String>,
    pulled: bool,
    status: Status,
}

fn conflicted_files(root: &Path) -> Vec<String> {
    git(root, &["diff", "--name-only", "--diff-filter=U"])
        .unwrap_or_default()
        .lines()
        .map(|s| s.to_string())
        .collect()
}

fn classify(e: &str) -> &'static str {
    if is_network_error(e) {
        "offline"
    } else if is_auth_error(e) {
        "auth"
    } else {
        "error"
    }
}

/// strategy: None = normal, Some("mine") = keep local on conflict, Some("theirs") = keep remote.
/// push = false only fetches and merges; local commits wait.
fn do_sync(root: &Path, strategy: Option<&str>, push: bool) -> Result<SyncResult, String> {
    let _net = net_lock();
    let mk = |state: &str, message: String, conflicts: Vec<String>, pulled: bool| -> Result<SyncResult, String> {
        Ok(SyncResult {
            state: state.into(),
            message,
            conflicts,
            pulled,
            status: read_status(root).unwrap_or_default(),
        })
    };

    let st = read_status(root)?;
    if !st.has_remote {
        return mk("noremote", "Nur lokal: Commits bleiben auf diesem Rechner.".into(), vec![], false);
    }
    if st.branch == "(detached)" {
        return mk("error", "Kein Branch ausgecheckt (detached HEAD).".into(), vec![], false);
    }

    let mut pulled = false;
    if st.upstream.is_some() {
        // The slow network part first, without the lock: saving stays possible meanwhile.
        let f = run_git(root, &["fetch", "--quiet"])?;
        if !f.ok {
            return mk(classify(&f.stderr), f.stderr.trim().to_string(), vec![], false);
        }
        let _lock = repo_lock();
        let before = git(root, &["rev-parse", "HEAD"]).unwrap_or_default();
        let mut args = vec!["pull", "--rebase", "--autostash", "--no-edit"];
        // During a rebase "theirs" is the local commit being replayed.
        match strategy {
            Some("mine") => args.extend_from_slice(&["-X", "theirs"]),
            Some("theirs") => args.extend_from_slice(&["-X", "ours"]),
            _ => {}
        }
        let o = run_git(root, &args)?;
        if !o.ok {
            let err = format!("{}\n{}", o.stderr, o.stdout);
            let conflicts = conflicted_files(root);
            let rebasing = root.join(".git").join("rebase-merge").exists()
                || root.join(".git").join("rebase-apply").exists();
            if rebasing {
                let _ = run_git(root, &["rebase", "--abort"]);
            }
            if !conflicts.is_empty() || rebasing {
                return mk(
                    "conflict",
                    "Konflikt mit Änderungen auf dem Server. Deine Commits sind lokal gesichert.".into(),
                    conflicts,
                    false,
                );
            }
            return mk(classify(&err), err.trim().to_string(), vec![], false);
        }
        let after = git(root, &["rev-parse", "HEAD"]).unwrap_or_default();
        pulled = before != after;
    }

    let st = read_status(root)?;
    let needs_push = push && (st.upstream.is_none() || st.ahead > 0);
    if needs_push {
        let args: Vec<&str> = if st.upstream.is_none() {
            vec!["push", "-u", "origin", "HEAD"]
        } else {
            vec!["push"]
        };
        let o = run_git(root, &args)?;
        if !o.ok {
            let err = format!("{}\n{}", o.stderr, o.stdout);
            // "[remote rejected]" is a refusal by the server (rules, missing rights), not newer commits.
            if !err.contains("remote rejected") && (err.contains("rejected") || err.contains("fetch first")) {
                return mk(
                    "error",
                    "Push abgelehnt: auf dem Server gibt es neuere Änderungen. Bitte erneut synchronisieren.".into(),
                    vec![],
                    pulled,
                );
            }
            return mk(classify(&err), err.trim().to_string(), vec![], pulled);
        }
    }
    mk("ok", "Synchronisiert".into(), vec![], pulled)
}

#[tauri::command]
async fn sync(root: String, strategy: Option<String>, push: Option<bool>) -> Result<SyncResult, String> {
    let r = PathBuf::from(root);
    let name = r.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let res = tauri::async_runtime::spawn_blocking(move || do_sync(&r, strategy.as_deref(), push.unwrap_or(true)))
        .await
        .map_err(|e| e.to_string())?;
    match &res {
        Ok(s) if !matches!(s.state.as_str(), "ok" | "noremote" | "offline") => {
            log_line("SYNC", &format!("{name}: {} {}", s.state, s.message));
            if !s.conflicts.is_empty() { log_line("SYNC", &format!("{name}: Konflikte in {}", s.conflicts.join(", "))); }
        }
        Ok(s) if s.state == "offline" => log_line("INFO", &format!("{name}: offline")),
        Err(e) => log_line("SYNC", &format!("{name}: {e}")),
        _ => {}
    }
    res
}

#[derive(Serialize)]
struct Incoming {
    hash: String,
    author: String,
    time: i64,
    message: String,
    files: Vec<String>,
}

/// Commits on the server that are not pulled yet (after the last fetch).
#[tauri::command]
async fn incoming(root: String) -> Result<Vec<Incoming>, String> {
    let r = Path::new(&root);
    let out = match git(r, &["log", "HEAD..@{u}", "--format=%x1e%h%x1f%an%x1f%at%x1f%s", "--name-only"]) {
        Ok(o) => o,
        Err(_) => return Ok(vec![]), // no upstream
    };
    Ok(out
        .split('\x1e')
        .filter_map(|block| {
            let mut lines = block.lines();
            let head: Vec<&str> = lines.next()?.split('\x1f').collect();
            if head.len() != 4 {
                return None;
            }
            Some(Incoming {
                hash: head[0].into(),
                author: head[1].into(),
                time: head[2].parse().unwrap_or(0),
                message: head[3].into(),
                files: lines.filter(|l| !l.trim().is_empty()).map(|l| l.to_string()).collect(),
            })
        })
        .collect())
}

#[tauri::command]
async fn fetch(root: String) -> Result<Status, String> {
    let _net = net_lock();
    let r = Path::new(&root);
    let o = run_git(r, &["fetch", "--quiet"])?;
    if !o.ok && is_network_error(&o.stderr) {
        return Err("offline".into());
    }
    read_status(r)
}

// ---------------------------------------------------------------------------
// Branches
// ---------------------------------------------------------------------------

#[derive(Serialize)]
struct Branches {
    current: String,
    default: String,
    local: Vec<String>,
    remote: Vec<String>,
    user: String,
}

#[tauri::command]
async fn list_branches(root: String) -> Result<Branches, String> {
    let r = Path::new(&root);
    let current = git(r, &["branch", "--show-current"]).unwrap_or_default().trim().to_string();
    let local: Vec<String> = git(r, &["for-each-ref", "--format=%(refname:short)", "refs/heads"])?
        .lines().map(|s| s.to_string()).collect();
    let remote: Vec<String> = git(r, &["for-each-ref", "--format=%(refname:short)", "refs/remotes/origin"])?
        .lines()
        .filter_map(|s| s.strip_prefix("origin/").map(|x| x.to_string()))
        .filter(|s| s != "HEAD" && !s.is_empty())
        .collect();
    let default = git(r, &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])
        .ok()
        .and_then(|s| s.trim().strip_prefix("origin/").map(|x| x.to_string()))
        .unwrap_or_else(|| {
            if local.iter().any(|b| b == "main") || remote.iter().any(|b| b == "main") { "main".into() } else { "master".into() }
        });
    let user = git(r, &["config", "user.name"]).unwrap_or_default().trim().to_string();
    Ok(Branches { current, default, local, remote, user })
}

fn valid_branch(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('-')
        && !name.contains("..")
        && name.chars().all(|c| c.is_alphanumeric() || "/-_.".contains(c))
}

/// Switch to a branch. create = new branch from the current HEAD (or `from`).
#[tauri::command]
async fn switch_branch(root: String, name: String, create: bool, from: Option<String>) -> Result<Status, String> {
    if !valid_branch(&name) {
        return Err("Ungültiger Branch-Name. Erlaubt sind Buchstaben, Zahlen, / - _ .".into());
    }
    let r = Path::new(&root);
    let _lock = repo_lock();
    if create {
        let mut args = vec!["switch", "-c", name.as_str()];
        if let Some(f) = from.as_deref() {
            args.push(f);
        }
        git(r, &args)?;
    } else {
        git(r, &["switch", &name]).map_err(|e| {
            if e.contains("would be overwritten") {
                "Es gibt Änderungen, die noch nicht committet sind. Bitte erst speichern.".to_string()
            } else {
                e
            }
        })?;
    }
    read_status(r)
}

#[tauri::command]
async fn delete_branch(root: String, name: String) -> Result<(), String> {
    if !valid_branch(&name) {
        return Err("Ungültiger Branch-Name".into());
    }
    git(Path::new(&root), &["branch", "-D", &name]).map(|_| ())
}

// ---------------------------------------------------------------------------
// Git hosting API (GitHub, GitHub Enterprise, Gitea/Forgejo, GitLab)
// ---------------------------------------------------------------------------

#[derive(Serialize)]
struct RemoteInfo {
    url: String,
    host: String,
    path: String,
    web: String,
    guess: String,
}

#[tauri::command]
async fn remote_info(root: String) -> Result<Option<RemoteInfo>, String> {
    let url = match git(Path::new(&root), &["remote", "get-url", "origin"]) {
        Ok(u) => u.trim().to_string(),
        Err(_) => return Ok(None),
    };
    let (host, path) = if let Some(rest) = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://")) {
        let rest = rest.rsplit_once('@').map(|(_, r)| r).unwrap_or(rest);
        match rest.split_once('/') { Some((h, p)) => (h.to_string(), p.to_string()), None => return Ok(None) }
    } else if let Some(rest) = url.strip_prefix("ssh://") {
        let rest = rest.split_once('@').map(|(_, r)| r).unwrap_or(rest);
        match rest.split_once('/') {
            Some((h, p)) => (h.split(':').next().unwrap_or(h).to_string(), p.to_string()),
            None => return Ok(None),
        }
    } else if let Some((left, p)) = url.split_once(':') {
        if left.contains('/') || left.len() == 1 {
            return Ok(None); // local path like C:/... or /srv/...
        }
        (left.rsplit('@').next().unwrap_or(left).to_string(), p.to_string())
    } else {
        return Ok(None);
    };
    let path = path.trim_start_matches('/').trim_end_matches('/').trim_end_matches(".git").to_string();
    let h = host.to_lowercase();
    let guess = if h == "github.com" { "github" } else if h.contains("gitlab") { "gitlab" } else if h.contains("gitea") || h.contains("forgejo") || h.contains("codeberg") { "gitea" } else { "unknown" };
    Ok(Some(RemoteInfo { web: format!("https://{host}/{path}"), url, host, path, guess: guess.into() }))
}

// ---------------------------------------------------------------------------
// Git management: init, remotes, config, connection check
// ---------------------------------------------------------------------------

/// Turn a plain folder into a Git repository. Existing Markdown/text files get a first commit.
#[tauri::command]
async fn init_repo(path: String) -> Result<String, String> {
    let p = Path::new(&path);
    if !p.is_dir() {
        return Err("Ordner existiert nicht".into());
    }
    if git(p, &["rev-parse", "--show-toplevel"]).is_ok() {
        return Err("Dieser Ordner ist schon ein Git-Repository.".into());
    }
    if git(p, &["init", "-b", "main"]).is_err() {
        git(p, &["init"])?;
        let _ = git(p, &["symbolic-ref", "HEAD", "refs/heads/main"]);
    }
    // One pattern at a time: git add fails as a whole if any pattern matches nothing.
    for pat in ["*.md", "*.markdown", "*.txt"] {
        let _ = git(p, &["add", "-A", "--", pat]);
    }
    // First commit only if there is something to commit; a missing user.name/email
    // is not fatal here, the files then stay uncommitted and show up as changed.
    if !git(p, &["diff", "--cached", "--name-only"]).unwrap_or_default().trim().is_empty() {
        let _ = git(p, &["commit", "-q", "-m", "Erster Stand"]);
    }
    Ok(git(p, &["rev-parse", "--show-toplevel"])?.trim().replace('\\', "/"))
}

#[derive(Serialize, Default)]
struct GitIdentity {
    name: String,
    email: String,
    name_local: String,
    email_local: String,
    name_global: String,
    email_global: String,
}

#[derive(Serialize)]
struct Remote {
    name: String,
    url: String,
}

#[derive(Serialize)]
struct GitInfo {
    version: String,
    remotes: Vec<Remote>,
    identity: GitIdentity,
    commits: u32,
    last_commit: Option<String>,
    helper: String,
}

fn cfg_get(root: &Path, args: &[&str]) -> String {
    let mut a = vec!["config"];
    a.extend_from_slice(args);
    git(root, &a).map(|s| s.trim().to_string()).unwrap_or_default()
}

#[tauri::command]
async fn git_info(root: String) -> Result<GitInfo, String> {
    let r = Path::new(&root);
    let remotes = git(r, &["remote", "-v"])?
        .lines()
        .filter(|l| l.ends_with("(push)"))
        .filter_map(|l| {
            let mut it = l.split_whitespace();
            Some(Remote { name: it.next()?.into(), url: it.next()?.into() })
        })
        .collect();
    let identity = GitIdentity {
        name: cfg_get(r, &["user.name"]),
        email: cfg_get(r, &["user.email"]),
        name_local: cfg_get(r, &["--local", "user.name"]),
        email_local: cfg_get(r, &["--local", "user.email"]),
        name_global: cfg_get(r, &["--global", "user.name"]),
        email_global: cfg_get(r, &["--global", "user.email"]),
    };
    let commits = git(r, &["rev-list", "--count", "HEAD"]).ok().and_then(|s| s.trim().parse().ok()).unwrap_or(0);
    let last_commit = git(r, &["log", "-1", "--format=%cI"]).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    Ok(GitInfo {
        version: git(r, &["--version"]).unwrap_or_default().trim().replace("git version ", ""),
        remotes,
        identity,
        commits,
        last_commit,
        helper: cfg_get(r, &["credential.helper"]),
    })
}

/// Is the server reachable and are we allowed in? ok | offline | auth | error | noremote
#[tauri::command]
async fn check_remote(root: String) -> Result<serde_json::Value, String> {
    let r = PathBuf::from(root);
    tauri::async_runtime::spawn_blocking(move || {
        if git(&r, &["remote", "get-url", "origin"]).is_err() {
            return Ok(serde_json::json!({ "state": "noremote", "message": "" }));
        }
        let mut c = git_command();
        c.args(["ls-remote", "--heads", "origin"])
            .current_dir(&r)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GCM_INTERACTIVE", "never");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            c.creation_flags(0x0800_0000);
        }
        let out = c.output().map_err(|e| e.to_string())?;
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let state = if out.status.success() { "ok" } else { classify(&err) };
        Ok(serde_json::json!({ "state": state, "message": err }))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn valid_remote_url(url: &str) -> bool {
    !url.is_empty() && !url.starts_with('-') && !url.contains(char::is_whitespace)
}

#[tauri::command]
async fn set_remote(root: String, url: String) -> Result<(), String> {
    let r = Path::new(&root);
    let url = url.trim();
    if !valid_remote_url(url) {
        return Err("Ungültige Adresse".into());
    }
    if git(r, &["remote", "get-url", "origin"]).is_ok() {
        git(r, &["remote", "set-url", "origin", url])?;
    } else {
        git(r, &["remote", "add", "origin", url])?;
    }
    Ok(())
}

#[tauri::command]
async fn remove_remote(root: String) -> Result<(), String> {
    git(Path::new(&root), &["remote", "remove", "origin"]).map(|_| ())
}

/// scope: "local" (this repo) or "global" (all repos of this Windows user). Empty value unsets.
#[tauri::command]
async fn set_git_config(root: String, scope: String, key: String, value: String) -> Result<(), String> {
    if !matches!(key.as_str(), "user.name" | "user.email") {
        return Err("Diese Einstellung kann hier nicht geändert werden.".into());
    }
    let flag = if scope == "global" { "--global" } else { "--local" };
    let r = Path::new(&root);
    let v = value.trim();
    if v.is_empty() {
        let _ = git(r, &["config", flag, "--unset", &key]);
        Ok(())
    } else {
        git(r, &["config", flag, &key, v]).map(|_| ())
    }
}

#[derive(Clone)]
struct Cred {
    user: String,
    pass: String,
}

static CREDS: std::sync::Mutex<Option<std::collections::HashMap<String, Cred>>> = std::sync::Mutex::new(None);

fn cred_cache_get(host: &str) -> Option<Cred> {
    CREDS.lock().ok()?.as_ref()?.get(host).cloned()
}
fn cred_cache_set(host: &str, c: Option<Cred>) {
    if let Ok(mut g) = CREDS.lock() {
        let m = g.get_or_insert_with(Default::default);
        match c { Some(c) => { m.insert(host.to_string(), c); } None => { m.remove(host); } }
    }
}

fn git_credential(action: &str, input: &str, interactive: bool) -> Result<String, String> {
    use std::io::Write;
    use std::process::Stdio;
    let mut c = git_command();
    c.args(["credential", action])
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if !interactive {
        c.env("GCM_INTERACTIVE", "never");
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000);
    }
    let mut child = c.spawn().map_err(|e| e.to_string())?;
    child.stdin.take().unwrap().write_all(input.as_bytes()).map_err(|e| e.to_string())?;
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

fn credential_for(host: &str, interactive: bool) -> Option<Cred> {
    #[cfg(debug_assertions)]
    if let Ok(t) = std::env::var("PELLPAD_TEST_TOKEN") {
        return Some(Cred { user: "test".into(), pass: t });
    }
    if let Some(c) = cred_cache_get(host) {
        return Some(c);
    }
    let out = git_credential("fill", &format!("protocol=https\nhost={host}\n\n"), interactive).ok()?;
    let mut user = String::new();
    let mut pass = String::new();
    for l in out.lines() {
        if let Some(v) = l.strip_prefix("username=") { user = v.into(); }
        if let Some(v) = l.strip_prefix("password=") { pass = v.into(); }
    }
    if pass.is_empty() {
        return None;
    }
    let c = Cred { user, pass };
    cred_cache_set(host, Some(c.clone()));
    Some(c)
}

/// Host whose Git credentials belong to this server. github.com serves its API from
/// api.github.com, but logins (and the Git Credential Manager's OAuth page) live on github.com.
fn host_of(base: &str) -> String {
    let host = base.split("://").nth(1).unwrap_or(base).split('/').next().unwrap_or("").to_ascii_lowercase();
    if host == "api.github.com" { "github.com".into() } else { host }
}

/// Is a login available for this server? interactive=true may show the Git Credential Manager sign-in.
#[tauri::command]
async fn forge_login(base: String, interactive: bool) -> Result<bool, String> {
    let host = host_of(&base);
    tauri::async_runtime::spawn_blocking(move || Ok(credential_for(&host, interactive).is_some()))
        .await
        .map_err(|e| e.to_string())?
}

/// Store a token the user typed in, in the Windows credential store (via git), not in a file.
#[tauri::command]
async fn forge_set_token(base: String, token: String) -> Result<(), String> {
    let host = host_of(&base);
    let token = token.trim().to_string();
    if token.is_empty() || token.contains('\n') {
        return Err("Ungültiges Token".into());
    }
    cred_cache_set(&host, None);
    git_credential("approve", &format!("protocol=https\nhost={host}\nusername=token\npassword={token}\n\n"), false)?;
    cred_cache_set(&host, Some(Cred { user: "token".into(), pass: token }));
    Ok(())
}

#[tauri::command]
async fn forge_logout(base: String) -> Result<(), String> {
    cred_cache_set(&host_of(&base), None);
    Ok(())
}

#[derive(Serialize)]
struct ApiResponse {
    status: u16,
    json: Option<serde_json::Value>,
    text: String,
}

/// Generic authenticated request against a hosting API. `kind` picks the auth scheme.
#[tauri::command]
async fn forge_api(
    kind: String,
    base: String,
    method: String,
    path: String,
    body: Option<serde_json::Value>,
    accept: Option<String>,
) -> Result<ApiResponse, String> {
    if !(base.starts_with("https://") || (cfg!(debug_assertions) && base.starts_with("http://127.0.0.1"))) {
        return Err("Die Server-Adresse muss mit https:// beginnen.".into());
    }
    if !path.starts_with('/') || path.contains("..") {
        return Err("Ungültiger API-Pfad".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let host = host_of(&base);
        let cred = credential_for(&host, false);
        let client = reqwest::blocking::Client::builder()
            .user_agent("PellPad")
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .map_err(|e| e.to_string())?;
        let m = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
        let mut req = client.request(m, format!("{}{}", base.trim_end_matches('/'), path));
        req = req.header("Accept", accept.unwrap_or_else(|| "application/json".into()));
        if let Some(c) = &cred {
            req = match kind.as_str() {
                "gitea" => req.basic_auth(&c.user, Some(&c.pass)),
                "gitlab" if c.pass.starts_with("glpat-") => req.header("PRIVATE-TOKEN", &c.pass),
                _ => req.bearer_auth(&c.pass),
            };
        }
        if let Some(b) = body {
            req = req.json(&b);
        }
        let resp = req.send().map_err(|e| {
            if e.is_connect() || e.is_timeout() { "offline".to_string() } else { e.to_string() }
        })?;
        let status = resp.status().as_u16();
        if status == 401 {
            cred_cache_set(&host, None);
        }
        let text = resp.text().map_err(|e| e.to_string())?;
        let json = serde_json::from_str(&text).ok();
        Ok(ApiResponse { status, json, text: if json_is_some(&text) { String::new() } else { text } })
    })
    .await
    .map_err(|e| e.to_string())?
}

fn json_is_some(t: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(t).is_ok()
}

// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Updates (GitHub Releases, signed with the PellPad update key; the public key is
// compiled in via tauri.conf.json, so a download with a wrong signature is refused)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Broken links: after files were moved or renamed (in PellPad or outside), find relative
// links that point nowhere and suggest the file with the same name, if there is exactly one.
// ---------------------------------------------------------------------------

#[derive(Serialize, serde::Deserialize, Clone)]
struct LinkFix {
    file: String,
    line: usize,
    old: String,
    new: String,
}

/// Lexically joins a repo-relative dir and a relative link. None if it leaves the repository.
fn join_rel(dir: &str, link: &str) -> Option<String> {
    let mut parts: Vec<&str> = if dir.is_empty() { vec![] } else { dir.split('/').collect() };
    for seg in link.split('/') {
        match seg {
            "" | "." => {}
            ".." => { parts.pop()?; }
            s => parts.push(s),
        }
    }
    Some(parts.join("/"))
}

/// Relative path from a repo-relative dir to a repo-relative file.
fn rel_to(dir: &str, target: &str) -> String {
    let d: Vec<&str> = if dir.is_empty() { vec![] } else { dir.split('/').collect() };
    let t: Vec<&str> = target.split('/').collect();
    let common = d.iter().zip(t.iter()).take_while(|(a, b)| a.eq_ignore_ascii_case(b)).count();
    let mut out: Vec<&str> = vec![".."; d.len() - common];
    out.extend_from_slice(&t[common..]);
    out.join("/")
}

/// Path of a Markdown link without its %XX escapes. Anything that is no valid escape stays.
fn decode_link(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = |k: usize| b.get(k).and_then(|c| (*c as char).to_digit(16));
        if let (b'%', Some(h), Some(l)) = (b[i], hex(i + 1), hex(i + 2)) {
            out.push((h * 16 + l) as u8);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).unwrap_or_else(|_| s.to_string())
}

/// Escapes the characters that would end or break a Markdown link.
fn encode_link(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if " %()<>#?".contains(c) { out.push_str(&format!("%{:02X}", c as u32)); } else { out.push(c); }
    }
    out
}

/// Where a path is now after the given renames of files and folders, oldest first.
fn follow_moves(path: &str, moves: &[(String, String)]) -> String {
    let mut p = path.to_string();
    for (from, to) in moves {
        if p == *from { p = to.clone(); }
        else if let Some(rest) = p.strip_prefix(from.as_str()).filter(|r| r.starts_with('/')) { p = format!("{to}{rest}"); }
    }
    p
}

/// Relative link targets in one line: (target text inside the parentheses).
fn line_links(line: &str) -> Vec<String> {
    let mut out = vec![];
    let mut rest = line;
    while let Some(i) = rest.find("](") {
        let after = &rest[i + 2..];
        let Some(end) = after.find(')') else { break };
        let raw = after[..end].trim();
        let target = raw.split_whitespace().next().unwrap_or("").trim_matches(|c| c == '<' || c == '>');
        let l = target.to_lowercase();
        if !target.is_empty()
            && !target.starts_with('#')
            && !target.starts_with('/')
            && !l.contains("://")
            && !l.starts_with("mailto:")
            && !l.starts_with("tel:")
            && !l.starts_with("data:")
        {
            out.push(target.to_string());
        }
        rest = &after[end..];
    }
    out
}

#[tauri::command]
async fn broken_links(root: String, moves: Option<Vec<(String, String)>>) -> Result<Vec<LinkFix>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let moves = moves.unwrap_or_default(); // renames made in PellPad: only they reveal a new name
        let r = Path::new(&root);
        let all = git(r, &["ls-files", "-z", "--cached", "--others", "--exclude-standard"])?;
        let files: Vec<&str> = all.split('\0').filter(|f| !f.is_empty() && r.join(f).is_file()).collect();
        let mut by_name: std::collections::HashMap<String, Vec<&str>> = Default::default();
        for f in &files {
            let name = f.rsplit('/').next().unwrap_or(f).to_lowercase();
            by_name.entry(name).or_default().push(f);
        }
        let mut fixes = vec![];
        for f in files.iter().filter(|f| is_md(f)) {
            let Ok(text) = fs::read_to_string(r.join(f)) else { continue };
            let dir = f.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
            let mut fence = false;
            for (n, line) in text.lines().enumerate() {
                let t = line.trim_start();
                if t.starts_with("```") || t.starts_with("~~~") { fence = !fence; continue; }
                if fence { continue; }
                for target in line_links(line) {
                    let (path, anchor) = match target.find(['#', '?']) {
                        Some(i) => (&target[..i], &target[i..]),
                        None => (target.as_str(), ""),
                    };
                    if path.is_empty() { continue; }
                    let decoded = decode_link(path);
                    let joined = join_rel(dir, &decoded).filter(|j| !j.is_empty());
                    if joined.as_ref().is_some_and(|j| r.join(j).exists()) { continue; }
                    let moved = joined.map(|j| (follow_moves(&j, &moves), j)).filter(|(to, j)| to != j && r.join(to).exists());
                    let found = if let Some((to, _)) = moved { to } else {
                        let name = decoded.rsplit('/').next().unwrap_or(&decoded).to_lowercase();
                        let Some(c) = by_name.get(&name) else { continue };
                        if c.len() != 1 { continue; }
                        c[0].to_string()
                    };
                    let mut new = encode_link(&rel_to(dir, &found));
                    new.push_str(anchor);
                    if new != target {
                        fixes.push(LinkFix { file: f.to_string(), line: n + 1, old: target.clone(), new });
                    }
                }
            }
        }
        Ok(fixes)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn fix_links(root: String, fixes: Vec<LinkFix>) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _lock = repo_lock();
        let mut by_file: std::collections::BTreeMap<String, Vec<LinkFix>> = Default::default();
        for f in fixes { by_file.entry(f.file.clone()).or_default().push(f); }
        let mut changed = vec![];
        // Old locations of moved files: committing their deletion lets Git record a move.
        let mut gone: Vec<String> = vec![];
        let r = Path::new(&root);
        for (file, list) in &by_file {
            let dir = file.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
            for fx in list {
                let path = decode_link(fx.old.split(['#', '?']).next().unwrap_or(""));
                if let Some(j) = join_rel(dir, &path) {
                    if !j.is_empty() && !r.join(&j).exists() && safe_path(&root, &j).is_ok() && !gone.contains(&j) {
                        let tracked = run_git(r, &["ls-files", "--error-unmatch", "--", &j]).map(|o| o.ok).unwrap_or(false);
                        if tracked { gone.push(j); }
                    }
                }
                // ...and the file at its new place, so old and new land in the same commit.
                let newp = decode_link(fx.new.split(['#', '?']).next().unwrap_or(""));
                if let Some(j) = join_rel(dir, &newp) {
                    if !j.is_empty() && r.join(&j).is_file() && !gone.contains(&j) { gone.push(j); }
                }
            }
        }
        for (file, list) in by_file {
            require_md(&file)?;
            let p = safe_path(&root, &file)?;
            let text = fs::read_to_string(&p).map_err(|e| e.to_string())?;
            let mut lines: Vec<String> = text.split('\n').map(|s| s.to_string()).collect();
            let mut touched = false;
            for fx in list {
                if let Some(l) = lines.get_mut(fx.line.wrapping_sub(1)) {
                    for (a, b) in [(format!("]({})", fx.old), format!("]({})", fx.new)), (format!("]({} ", fx.old), format!("]({} ", fx.new))] {
                        if l.contains(&a) { *l = l.replace(&a, &b); touched = true; }
                    }
                }
            }
            if touched {
                fs::write(&p, lines.join("\n")).map_err(|e| e.to_string())?;
                changed.push(file);
            }
        }
        if !changed.is_empty() {
            let refs: Vec<&str> = changed.iter().chain(gone.iter()).map(|s| s.as_str()).collect();
            commit_paths(Path::new(&root), "Links nach dem Verschieben angepasst", &refs)?;
        }
        Ok(changed)
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------------------------------------------------------------------------
// Watch the open repository, so edits made in the Explorer or another program show up.
// Events are bundled for 400 ms and sent to the frontend as "repo-changed".
// ---------------------------------------------------------------------------

#[derive(Default)]
struct RepoWatcher(std::sync::Mutex<Option<notify::RecommendedWatcher>>);

#[tauri::command]
fn watch_repo(app: tauri::AppHandle, watcher: tauri::State<'_, RepoWatcher>, root: Option<String>) -> Result<(), String> {
    use notify::{RecursiveMode, Watcher};
    use tauri::Emitter;
    let mut slot = watcher.0.lock().map_err(|e| e.to_string())?;
    *slot = None; // drops the old watcher
    let Some(root) = root else { return Ok(()) };
    let (tx, rx) = std::sync::mpsc::channel::<bool>();
    let mut w = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(ev) = res else { return };
        if matches!(ev.kind, notify::EventKind::Access(_)) { return; }
        // Inside .git only HEAD, the index and refs matter (commits, branch switches from outside).
        let relevant = ev.paths.iter().any(|p| {
            let s = p.to_string_lossy().replace('\\', "/");
            match s.find("/.git/") {
                None => !s.ends_with("/.git"),
                Some(i) => {
                    let rest = &s[i + 6..];
                    rest == "HEAD" || rest == "index" || rest.starts_with("refs/")
                }
            }
        });
        if relevant { let _ = tx.send(true); }
    })
    .map_err(|e| e.to_string())?;
    w.watch(Path::new(&root), RecursiveMode::Recursive).map_err(|e| e.to_string())?;
    *slot = Some(w);
    std::thread::spawn(move || {
        // Ends when the watcher (and with it the sender) is dropped.
        while rx.recv().is_ok() {
            std::thread::sleep(std::time::Duration::from_millis(400));
            while rx.try_recv().is_ok() {}
            let _ = app.emit("repo-changed", ());
        }
    });
    Ok(())
}

struct PendingUpdate(std::sync::Mutex<Option<tauri_plugin_updater::Update>>);

#[tauri::command]
fn app_version(app: tauri::AppHandle) -> String { app.package_info().version.to_string() }

/// Versions for the "Über PellPad" page and for bug reports.
#[tauri::command]
async fn app_info(app: tauri::AppHandle) -> serde_json::Value {
    let git = run_git(&std::env::temp_dir(), &["--version"]).ok()
        .map(|o| o.stdout.trim().replace("git version ", ""))
        .unwrap_or_default();
    serde_json::json!({
        "version": app.package_info().version.to_string(),
        "git": git,
        "webview": tauri::webview_version().unwrap_or_default(),
    })
}

/// The changelog compiled into the app, so "Was ist neu" works offline.
#[tauri::command]
fn changelog() -> &'static str { include_str!("../../CHANGELOG.md") }

#[tauri::command]
async fn check_update(app: tauri::AppHandle, pending: tauri::State<'_, PendingUpdate>) -> Result<serde_json::Value, String> {
    use tauri_plugin_updater::UpdaterExt;
    #[allow(unused_mut)]
    let mut b = app.updater_builder();
    #[cfg(debug_assertions)]
    {
        if let Ok(u) = std::env::var("PELLPAD_UPDATE_URL") {
            let url = u.parse().map_err(|e| format!("{e}"))?;
            b = b.endpoints(vec![url]).map_err(|e| e.to_string())?;
        }
        if let Ok(k) = std::env::var("PELLPAD_UPDATE_PUBKEY") { b = b.pubkey(k); }
    }
    let up = b.build().map_err(|e| e.to_string())?.check().await
        .map_err(|e| { let m = format!("Updateprüfung fehlgeschlagen: {e}"); log_line("UPDATE", &m); m })?;
    let Some(u) = up else { return Ok(serde_json::Value::Null) };
    log_line("UPDATE", &format!("Update gefunden: {} (installiert {})", u.version, u.current_version));
    let info = serde_json::json!({
        "version": u.version, "current": u.current_version,
        "notes": u.body, "date": u.date.map(|d| d.to_string()),
    });
    *pending.0.lock().unwrap() = Some(u);
    Ok(info)
}

#[tauri::command]
async fn install_update(app: tauri::AppHandle, pending: tauri::State<'_, PendingUpdate>) -> Result<(), String> {
    use tauri::Emitter;
    let u = pending.0.lock().unwrap().take().ok_or("Kein Update vorgemerkt")?;
    let a = app.clone();
    let mut got = 0usize;
    // download() checks the signature against the compiled-in public key.
    let bytes = u
        .download(move |n, total| { got += n; let _ = a.emit("update-progress", (got, total)); }, || {})
        .await
        .map_err(|e| { let m = format!("Update verworfen: {e}"); log_line("UPDATE", &m); m })?;
    log_line("UPDATE", &format!("Update {} geladen und Signatur geprüft, wird installiert", u.version));
    #[cfg(debug_assertions)]
    if std::env::var("PELLPAD_UPDATE_DRYRUN").is_ok() { return Ok(()); }
    u.install(bytes).map_err(|e| { let m = format!("Installation fehlgeschlagen: {e}"); log_line("UPDATE", &m); m })?;
    app.restart();
}

fn main() {
    std::panic::set_hook(Box::new(|info| log_line("PANIC", &info.to_string())));
    log_line("INFO", &format!(
        "PellPad {} gestartet, {}",
        env!("CARGO_PKG_VERSION"),
        run_git(&std::env::temp_dir(), &["--version"]).ok()
            .map(|o| o.stdout.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Git nicht gefunden".into())
    ));
    let mut builder = tauri::Builder::default();
    // One PellPad at a time: a second start (double click on a file) hands over to the running one.
    // Must be the first plugin. Debug builds skip it, so the test app runs next to the real one.
    if !cfg!(debug_assertions) || std::env::var_os("PELLPAD_SINGLE").is_some() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            use tauri::{Emitter, Manager};
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
            if let Some(f) = file_arg(&args, Path::new(&cwd)) {
                let _ = app.emit("open-file", f);
            }
        }));
    }
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(PendingUpdate(Default::default()))
        .manage(RepoWatcher::default())
        .invoke_handler(tauri::generate_handler![
            get_settings,
            set_settings,
            open_repo,
            clone_repo,
            init_repo,
            detect_ansible,
            git_info,
            check_remote,
            set_remote,
            remove_remote,
            set_git_config,
            list_files,
            read_file,
            save_file,
            create_file,
            create_files,
            existing_paths,
            rename_file,
            delete_file,
            save_asset,
            rename_folder,
            folder_info,
            delete_folder,
            startup_file,
            locate_file,
            search,
            file_history,
            last_change,
            file_at,
            status,
            sync,
            fetch,
            incoming,
            list_branches,
            switch_branch,
            delete_branch,
            remote_info,
            forge_login,
            forge_set_token,
            forge_logout,
            forge_api,
            app_version,
            create_sample,
            check_update,
            install_update,
            watch_repo,
            changelog,
            app_info,
            log_message,
            log_file,
            broken_links,
            fix_links
        ])
        .setup(|app| {
            #[cfg_attr(not(debug_assertions), allow(unused_mut))]
            let mut b = tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App("index.html".into()))
                .title("PellPad")
                .inner_size(1240.0, 820.0)
                .min_inner_size(640.0, 420.0)
                .disable_drag_drop_handler() // the page handles drag and drop itself (file tree, images)
                .on_navigation(|url| {
                    matches!(url.host_str(), Some("tauri.localhost") | Some("localhost"))
                        || url.scheme() == "tauri"
                        || (cfg!(debug_assertions) && url.host_str() == Some("127.0.0.1"))
                });
            #[cfg(debug_assertions)]
            if let Some(d) = data_dir() {
                b = b.data_directory(d.join("webview"));
            }
            b.build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("PellPad konnte nicht gestartet werden");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redact_hides_url_credentials() {
        assert_eq!(redact("fatal: https://user:tok3n@github.com/a/b.git failed"), "fatal: https://***@github.com/a/b.git failed");
        assert_eq!(redact("https://github.com/a/b.git"), "https://github.com/a/b.git");
        assert_eq!(redact("x ssh://git@host:22/r and https://t@h"), "x ssh://***@host:22/r and https://***@h");
    }

    #[test]
    fn changelog_has_current_version() {
        let log = include_str!("../../CHANGELOG.md");
        let head = format!("## [{}]", env!("CARGO_PKG_VERSION"));
        assert!(log.contains(&head), "CHANGELOG.md fehlt der Abschnitt {head}");
    }

    #[test]
    fn decodes_old_windows_text() {
        assert_eq!(decode_text(b"Gr\xfc\xdfe \x84a\x93 \x80".to_vec()).unwrap(), "Grüße „a“ €");
        assert_eq!(decode_text("Grüße".as_bytes().to_vec()).unwrap(), "Grüße");
        assert!(decode_text(vec![0xFF, 0xFE, b'a', 0]).is_err());
    }

    #[test]
    fn classifies_git_errors() {
        assert_eq!(classify("fatal: unable to access 'https://x/': Could not resolve host: x"), "offline");
        assert_eq!(classify("fatal: unable to access 'https://x/': The requested URL returned error: 403"), "auth");
        assert_eq!(classify("git@x: Permission denied (publickey).\nfatal: Could not read from remote repository."), "auth");
        assert_eq!(classify("fatal: unable to access 'https://x/': SSL certificate problem"), "error");
        assert_eq!(classify("remote: Repository not found."), "error");
    }

    #[test]
    fn renames_case_only_and_untracked() {
        let dir = std::env::temp_dir().join(format!("pellpad-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        for a in [vec!["init", "-q"], vec!["config", "user.name", "T"], vec!["config", "user.email", "t@example.com"]] {
            git(&dir, &a).unwrap();
        }
        let root = dir.to_string_lossy().to_string();
        let run = |f: &str, t: &str| tauri::async_runtime::block_on(rename_file(root.clone(), f.into(), t.into()));
        fs::write(dir.join("readme.md"), "a").unwrap();
        commit_paths(&dir, "a", &["readme.md"]).unwrap();
        run("readme.md", "README.md").unwrap();
        assert_eq!(git(&dir, &["ls-tree", "--name-only", "HEAD"]).unwrap().trim(), "README.md");
        let last = |f: &str| tauri::async_runtime::block_on(last_change(root.clone(), f.into())).unwrap();
        let c = last("README.md").unwrap();
        assert!(c.author == "T" && c.time > 0 && !c.message.is_empty());
        fs::write(dir.join("neu.md"), "b").unwrap();
        assert!(last("neu.md").is_none());
        run("neu.md", "alt.md").unwrap();
        assert_eq!(git(&dir, &["ls-tree", "--name-only", "HEAD"]).unwrap().trim(), "README.md\nalt.md");
        assert_eq!(git(&dir, &["status", "--porcelain"]).unwrap(), "");
        fs::remove_dir_all(&dir).unwrap();
    }

    fn test_repo(name: &str) -> (PathBuf, String) {
        let dir = std::env::temp_dir().join(format!("pellpad-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        for a in [vec!["init", "-q"], vec!["config", "user.name", "T"], vec!["config", "user.email", "t@example.com"]] {
            git(&dir, &a).unwrap();
        }
        let root = dir.to_string_lossy().to_string();
        (dir, root)
    }

    #[test]
    fn creates_template_in_one_commit() {
        use tauri::async_runtime::block_on;
        let (dir, root) = test_repo("template");
        fs::write(dir.join("README.md"), "meins").unwrap();
        git(&dir, &["add", "-A"]).unwrap();
        git(&dir, &["commit", "-q", "-m", "x"]).unwrap();
        let f = |rel: &str| NewFile { rel: rel.into(), content: "neu\n".into() };
        let made = block_on(create_files(root.clone(), vec![f("README.md"), f(".github/workflows/a.yml"), f("inventory/hosts.yml")], "Vorlage".into())).unwrap();
        assert_eq!(made, [".github/workflows/a.yml", "inventory/hosts.yml"]);
        assert_eq!(fs::read_to_string(dir.join("README.md")).unwrap(), "meins");
        assert_eq!(git(&dir, &["rev-list", "--count", "HEAD"]).unwrap().trim(), "2");
        assert_eq!(git(&dir, &["status", "--porcelain"]).unwrap(), "");
        // Workflows show up without Ansible, other YAML does not.
        assert_eq!(block_on(list_files(root.clone(), None)).unwrap(), [".github/workflows/a.yml", "README.md"]);
        assert_eq!(block_on(existing_paths(root.clone(), vec!["README.md".into(), "x.md".into()])).unwrap(), ["README.md"]);
        assert!(block_on(create_files(root.clone(), vec![f("README.md")], "x".into())).is_err());
        assert!(block_on(create_files(root.clone(), vec![f("ok.md"), f("../x.md")], "x".into())).is_err());
        assert!(!dir.join("ok.md").exists());
        // A failing commit leaves nothing behind.
        fs::write(dir.join(".git/hooks/pre-commit"), "#!/bin/sh\nexit 1\n").unwrap();
        assert!(block_on(create_files(root.clone(), vec![f("rolle/tasks/main.yml")], "x".into())).is_err());
        assert!(!dir.join("rolle").exists());
        assert_eq!(git(&dir, &["status", "--porcelain"]).unwrap(), "");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn paused_push_still_pulls() {
        let (dir, _) = test_repo("paused");
        let bare = dir.with_extension("bare");
        let other = dir.with_extension("other");
        for d in [&bare, &other] { let _ = fs::remove_dir_all(d); }
        let commit = |d: &Path, n: &str| {
            fs::write(d.join(n), n).unwrap();
            git(d, &["add", "-A"]).unwrap();
            git(d, &["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "-m", n]).unwrap();
        };
        git(&dir, &["init", "-q", "--bare", &bare.to_string_lossy()]).unwrap();
        commit(&dir, "a.md");
        git(&dir, &["remote", "add", "origin", &bare.to_string_lossy()]).unwrap();
        // A new branch is not uploaded either.
        assert_eq!(do_sync(&dir, None, false).unwrap().state, "ok");
        assert_eq!(git(&bare, &["branch", "--list"]).unwrap(), "");
        assert_eq!(do_sync(&dir, None, true).unwrap().state, "ok");
        git(&dir, &["clone", "-q", &bare.to_string_lossy(), &other.to_string_lossy()]).unwrap();
        commit(&other, "b.md");
        git(&other, &["push", "-q"]).unwrap();
        commit(&dir, "c.md");
        let r = do_sync(&dir, None, false).unwrap();
        assert_eq!((r.state.as_str(), r.pulled, r.status.ahead), ("ok", true, 1));
        assert!(dir.join("b.md").exists());
        assert_eq!(git(&bare, &["rev-list", "--count", "--all"]).unwrap().trim(), "2");
        assert_eq!(do_sync(&dir, None, true).unwrap().status.ahead, 0);
        for d in [&dir, &bare, &other] { fs::remove_dir_all(d).unwrap(); }
    }

    #[test]
    fn links_follow_a_rename() {
        let (dir, root) = test_repo("links");
        let run = tauri::async_runtime::block_on::<std::pin::Pin<Box<dyn std::future::Future<Output = Result<Vec<LinkFix>, String>>>>>;
        fs::create_dir_all(dir.join("wiki")).unwrap();
        fs::write(dir.join("wiki/a.md"), "![Plan](plan%20alt.excalidraw.svg) [x](b.md#teil)\n").unwrap();
        fs::write(dir.join("wiki/plan alt.excalidraw.svg"), "<svg/>").unwrap();
        fs::write(dir.join("wiki/b.md"), "b").unwrap();
        commit_paths(&dir, "start", &["wiki"]).unwrap();
        let mv = |a: &str, b: &str| (a.to_string(), b.to_string());
        let moves = vec![mv("wiki/plan alt.excalidraw.svg", "wiki/tmp.excalidraw.svg"), mv("wiki/tmp.excalidraw.svg", "bilder/plan (neu).excalidraw.svg"), mv("wiki/b.md", "wiki/c.md")];
        for (a, b) in &moves { tauri::async_runtime::block_on(rename_file(root.clone(), a.clone(), b.clone())).unwrap(); }
        assert!(run(Box::pin(broken_links(root.clone(), None))).unwrap().is_empty()); // new names are unknown
        let fixes = run(Box::pin(broken_links(root.clone(), Some(moves)))).unwrap();
        assert_eq!(fixes.iter().map(|f| f.new.as_str()).collect::<Vec<_>>(), ["../bilder/plan%20%28neu%29.excalidraw.svg", "c.md#teil"]);
        tauri::async_runtime::block_on(fix_links(root.clone(), fixes)).unwrap();
        assert_eq!(fs::read_to_string(dir.join("wiki/a.md")).unwrap(), "![Plan](../bilder/plan%20%28neu%29.excalidraw.svg) [x](c.md#teil)\n");
        assert!(run(Box::pin(broken_links(root, None))).unwrap().is_empty());
        assert_eq!(follow_moves("alt/x.md", &[mv("alt", "neu")]), "neu/x.md");
        assert_eq!(follow_moves("alter/x.md", &[mv("alt", "neu")]), "alter/x.md");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn lists_and_saves_drawings() {
        let (dir, root) = test_repo("board");
        tauri::async_runtime::block_on(create_file(root.clone(), "plan.excalidraw.svg".into(), Some("<svg/>".into()))).unwrap();
        fs::write(dir.join("a.excalidraw"), "{}").unwrap();
        fs::write(dir.join("logo.svg"), "<svg/>").unwrap();
        assert_eq!(tauri::async_runtime::block_on(list_files(root.clone(), None)).unwrap(), ["a.excalidraw", "plan.excalidraw.svg"]);
        assert!(tauri::async_runtime::block_on(read_file(root, "logo.svg".into())).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn moves_and_deletes_folders() {
        use tauri::async_runtime::block_on;
        let (dir, root) = test_repo("folders");
        let tree = || git(&dir, &["-c", "core.quotepath=off", "ls-tree", "-r", "--name-only", "HEAD"]).unwrap().replace('\n', " ");
        fs::create_dir_all(dir.join("alt/bilder")).unwrap();
        fs::write(dir.join("alt/a.md"), "a").unwrap();
        fs::write(dir.join("alt/bilder/ü.png"), "b").unwrap();
        fs::write(dir.join("rest.md"), "r").unwrap();
        git(&dir, &["add", "-A"]).unwrap();
        git(&dir, &["commit", "-q", "-m", "x"]).unwrap();
        fs::write(dir.join("alt/lose.exe"), "u").unwrap();
        fs::write(dir.join("rest.md"), "vorgemerkt").unwrap();
        git(&dir, &["add", "rest.md"]).unwrap();
        // Moved with everything in it; neither the unknown file nor other staged work is committed.
        block_on(rename_folder(root.clone(), "alt".into(), "neu/ziel".into())).unwrap();
        assert_eq!(tree().trim(), "neu/ziel/a.md neu/ziel/bilder/ü.png rest.md");
        assert!(dir.join("neu/ziel/lose.exe").exists() && !dir.join("alt").exists());
        assert_eq!(git(&dir, &["status", "--porcelain"]).unwrap(), "M  rest.md\n?? neu/ziel/lose.exe\n");
        assert!(block_on(rename_folder(root.clone(), "neu".into(), "neu/ziel/x".into())).is_err());
        assert!(block_on(rename_folder(root.clone(), "neu/ziel".into(), "NEU/Ziel".into())).is_err()); // staged work
        git(&dir, &["commit", "-q", "-m", "r"]).unwrap();
        block_on(rename_folder(root.clone(), "neu/ziel".into(), "neu/Ziel".into())).unwrap();
        assert_eq!(tree().trim(), "neu/Ziel/a.md neu/Ziel/bilder/ü.png rest.md");
        let i = block_on(folder_info(root.clone(), "neu".into())).unwrap();
        assert_eq!((i.files, i.unsaved), (3, 1));
        fs::create_dir_all(dir.join("neu/fremd/.git")).unwrap();
        assert!(block_on(delete_folder(root.clone(), "neu".into())).is_err());
        fs::remove_dir_all(dir.join("neu/fremd")).unwrap();
        assert!(block_on(delete_folder(root.clone(), "../x".into())).is_err());
        block_on(delete_folder(root.clone(), "neu".into())).unwrap();
        assert_eq!(tree().trim(), "rest.md");
        assert_eq!(git(&dir, &["status", "--porcelain"]).unwrap(), "");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn finds_file_from_explorer() {
        use tauri::async_runtime::block_on;
        let (dir, _) = test_repo("open");
        fs::create_dir_all(dir.join("Meine Notizen")).unwrap();
        let f = dir.join("Meine Notizen/über uns.md");
        fs::write(&f, "x").unwrap();
        let args = vec!["pellpad.exe".to_string(), "Meine Notizen/über uns.md".into()];
        let found = file_arg(&args, &dir).unwrap();
        let l = block_on(locate_file(found)).unwrap();
        assert!(l.root.is_some());
        assert_eq!(l.rel, "Meine Notizen/über uns.md");
        assert!(file_arg(&["pellpad.exe".into(), "fehlt.md".into()], &dir).is_none());
        assert!(file_arg(&["pellpad.exe".into(), ".git/config".into()], &dir).is_none());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn edits_file_outside_of_repo() {
        let dir = std::env::temp_dir().join(format!("pellpad-single-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("a.txt"), "alt").unwrap();
        let f = tauri::async_runtime::block_on(locate_file(dir.join("a.txt").to_string_lossy().to_string())).unwrap();
        assert!(f.root.is_none());
        assert_eq!(f.rel, "a.txt");
        let r = tauri::async_runtime::block_on(save_file(f.dir.clone(), f.rel, "neu".into(), None, Some(true))).unwrap();
        assert!(!r.committed);
        assert_eq!(fs::read_to_string(dir.join("a.txt")).unwrap(), "neu");
        let img = tauri::async_runtime::block_on(save_asset(f.dir, "a.md".into(), "b.png".into(), vec![1], Some(true))).unwrap();
        assert!(dir.join(img).is_file());
        assert!(!dir.join(".git").exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn syncs_at_the_same_time() {
        let (dir, _) = test_repo("sync");
        let bare = std::env::temp_dir().join(format!("pellpad-sync-{}.git", std::process::id()));
        let _ = fs::remove_dir_all(&bare);
        let b = bare.to_string_lossy().to_string();
        git(&dir, &["init", "-q", "--bare", &b]).unwrap();
        fs::write(dir.join("a.md"), "0").unwrap();
        commit_paths(&dir, "0", &["a.md"]).unwrap();
        git(&dir, &["remote", "add", "origin", &b]).unwrap();
        git(&dir, &["push", "-q", "-u", "origin", "HEAD"]).unwrap();
        std::thread::scope(|t| {
            for n in 0..4 {
                let dir = &dir;
                t.spawn(move || {
                    let f = format!("n{n}.md");
                    { let _l = repo_lock(); fs::write(dir.join(&f), "x").unwrap(); commit_paths(dir, &f, &[&f]).unwrap(); }
                    let r = do_sync(dir, None, true).unwrap();
                    assert_eq!(r.state, "ok", "{}", r.message);
                    tauri::async_runtime::block_on(fetch(dir.to_string_lossy().to_string())).unwrap();
                });
            }
        });
        let st = read_status(&dir).unwrap();
        assert_eq!(st.ahead, 0);
        fs::remove_dir_all(&dir).unwrap();
        fs::remove_dir_all(&bare).unwrap();
    }
}
