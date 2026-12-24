//! Write only in app-owned, single-writer checkouts of trusted projects.
//! A linked worktree isolates file changes. Git configuration and filters are
//! still shared with the original repository.
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{ErrorKind, Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

const INDEX_LIMIT: usize = 4 * 1024 * 1024;
const FILE_LIMIT: usize = 256 * 1024;
const CONTEXT_LIMIT: usize = 12 * 1024;
const DIFF_LIMIT: usize = 64 * 1024;

#[path = "folder.rs"]
mod folder;
pub use folder::{pin, root};

fn git(dir: &Path, args: &[&str], limit: usize) -> Result<String, String> {
    let mut command = Command::new("git");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000 | 0x00004000); // hidden, below normal priority
    }
    for var in [
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_COMMON_DIR",
        "GIT_INDEX_FILE",
        "GIT_OBJECT_DIRECTORY",
        "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    ] {
        command.env_remove(var);
    }
    let mut child = command
        .current_dir(dir)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_LFS_SKIP_SMUDGE", "1")
        .args([
            "--literal-pathspecs",
            "-c",
            "core.fsmonitor=false",
            "-c",
            "checkout.workers=1",
            "-c",
            "index.threads=1",
        ])
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Cannot start Git in the project directory: {e}"))?;
    let mut bytes = Vec::new();
    let result = child
        .stdout
        .take()
        .unwrap()
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes);
    if result.is_err() || bytes.len() > limit {
        let _ = child.kill();
        let _ = child.wait();
        return Err(format!(
            "git {} output unreadable or over {limit} bytes",
            args[0]
        ));
    }
    if !child.wait().map_err(|e| e.to_string())?.success() {
        return Err(format!("git {} failed", args[0]));
    }
    String::from_utf8(bytes).map_err(|_| format!("Non-UTF-8 git {} output", args[0]))
}

fn path_str(path: &Path) -> Result<&str, String> {
    path.to_str()
        .ok_or_else(|| "Use a UTF-8 project path".into())
}

fn valid_sha(sha: &str) -> bool {
    matches!(sha.len(), 40 | 64) && sha.bytes().all(|b| b.is_ascii_hexdigit())
}

pub fn head(root: &str) -> Result<String, String> {
    let sha = git(
        Path::new(root),
        &["rev-parse", "--verify", "HEAD^{commit}"],
        128,
    )
    .map_err(|_| "The project must have at least one commit")?;
    if !valid_sha(sha.trim()) {
        return Err("Invalid Git commit ID".into());
    }
    Ok(sha.trim().to_owned())
}
/// Only consult local Git metadata. A cached tracking ref cannot establish who pushed.
pub fn worktree_branches(project: &str) -> Result<BTreeMap<String, serde_json::Value>, String> {
    let path = root(project)?;
    let dir = Path::new(&path);
    let trees = git(dir, &["worktree", "list", "--porcelain", "-z"], INDEX_LIMIT)?;
    let refs = git(
        dir,
        &[
            "for-each-ref",
            "--format=%(refname)%00%(upstream:short)%00%(upstream:track)",
            "refs/heads",
        ],
        INDEX_LIMIT,
    )?;
    let mut names = BTreeMap::new();
    for row in refs.lines() {
        let mut fields = row.split('\0');
        if let (Some(name), Some(upstream), Some(track)) =
            (fields.next(), fields.next(), fields.next())
        {
            names.insert(name, (upstream, track));
        }
    }
    let mut map = BTreeMap::new();
    for record in trees.split("\0\0") {
        let mut fields = record.split('\0');
        let Some(path) = fields.next().and_then(|s| s.strip_prefix("worktree ")) else {
            continue;
        };
        let branch = fields.find_map(|s| s.strip_prefix("branch "));
        let (upstream, tracking) = branch
            .and_then(|b| names.get(b).copied())
            .unwrap_or_default();
        map.insert(path.replace('\\',"/").to_lowercase(),serde_json::json!({
            "name":branch.map(|s|s.trim_start_matches("refs/heads/")),"upstream":upstream,"tracking":tracking
        }));
    }
    Ok(map)
}

pub fn checkout(root: &str, dest: &Path, sha: &str) -> Result<(), String> {
    if sha.starts_with("folder-") {
        return folder::checkout(dest, sha);
    }
    if !valid_sha(sha) || !dest.is_absolute() || dest.try_exists().map_err(|e| e.to_string())? {
        return Err("Expected a pinned commit and a new absolute worktree path".into());
    }
    let source = Path::new(root);
    let names = git(source, &["ls-tree", "-rz", "--name-only", sha], INDEX_LIMIT)?;
    if names
        .split_terminator('\0')
        .any(|name| name.split('/').any(protected))
    {
        return Err("Choose a revision without tracked private files.".into());
    }
    fs::create_dir_all(dest.parent().ok_or("Missing worktree parent")?)
        .map_err(|e| e.to_string())?;
    git(
        source,
        &[
            "worktree",
            "add",
            "--detach",
            "--quiet",
            "--",
            path_str(dest)?,
            sha,
        ],
        4096,
    )
    .map_err(
        |_| "Unable to create a detached worktree. Check the revision, path and disk space.",
    )?;
    if !head(path_str(dest)?)?.eq_ignore_ascii_case(sha) {
        return Err("Checkout did not match the pinned revision".into());
    }
    Ok(())
}

pub fn remove(root: &str, dir: &Path) -> Result<(), String> {
    if !dir.is_absolute()
        || !dir.join(".git").is_file()
        || !git(dir, &["status", "--porcelain", "--ignored", "-z"], 4096)?.is_empty()
    {
        return Err("Retaining worktree with local changes or unknown ownership".into());
    }
    git(
        Path::new(root),
        &["worktree", "remove", "--", path_str(dir)?],
        4096,
    )?;
    Ok(())
}

fn protected(part: &str) -> bool {
    let name = part.to_ascii_lowercase();
    matches!(
        name.as_str(),
        "secrets"
            | ".dev.vars"
            | "auth.json"
            | ".credentials.json"
            | ".ssh"
            | ".env"
            | "id_rsa"
            | "id_ed25519"
    )
}

fn allowed(path: &str) -> bool {
    if path.len() > 512
        || path
            .chars()
            .any(|c| c.is_control() || r#"\:"<>|?*~"#.contains(c))
    {
        return false;
    }
    path.split('/').all(|part| {
        if part.is_empty() || part.ends_with([' ', '.']) || protected(part) {
            return false;
        }
        let name = part.to_ascii_lowercase();
        let stem = name.split('.').next().unwrap().trim_end();
        !matches!(stem, "con" | "prn" | "aux" | "nul" | "conin$" | "conout$")
            && !["com", "lpt"].iter().any(|prefix| {
                stem.strip_prefix(prefix)
                    .is_some_and(|s| s.chars().count() == 1 && "0123456789¹²³".contains(s))
            })
            && !matches!(
                name.as_str(),
                ".git"
                    | ".gitmodules"
                    | ".gitattributes"
                    | ".codex"
                    | ".claude"
                    | ".npmrc"
                    | ".netrc"
                    | ".pypirc"
                    | ".aws"
                    | ".gnupg"
                    | "credentials"
            )
            && ![
                ".env",
                ".dev.vars",
                "credentials.",
                "secrets.",
                ".credentials.",
            ]
            .iter()
            .any(|prefix| name.starts_with(prefix))
            && ![
                ".pem", ".key", ".pfx", ".p12", ".jks", ".sqlite", ".sqlite3", ".log", ".db",
            ]
            .iter()
            .any(|suffix| name.ends_with(suffix))
    })
}

fn link(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0 // junctions and other reparse points
    }
    #[cfg(not(windows))]
    meta.file_type().is_symlink()
}

pub(crate) fn checked_path(dir: &Path, name: &str) -> Result<PathBuf, String> {
    if name.eq_ignore_ascii_case(folder::BUILD_ICON) {
        return Err("The Windows build icon is binary. Edit icons/cloud.svg instead.".into());
    }
    checked_input_path(dir, name)
}

fn checked_input_path(dir: &Path, name: &str) -> Result<PathBuf, String> {
    if !allowed(name) {
        return Err("Use a safe relative source path with forward slashes".into());
    }
    let mut path = dir.to_owned();
    for component in name.split('/') {
        path.push(component);
        match path.symlink_metadata() {
            Ok(meta) if link(&meta) => return Err("Links are outside the edit scope".into()),
            Ok(_) => (),
            Err(e) if e.kind() == ErrorKind::NotFound => (),
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(path)
}

fn read_text(path: &Path) -> Result<String, String> {
    let meta = path.symlink_metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() || link(&meta) || meta.len() > FILE_LIMIT as u64 {
        return Err("Expected a text file of at most 256 KiB".into());
    }
    let mut text = String::new();
    fs::File::open(path)
        .map_err(|e| e.to_string())?
        .take(FILE_LIMIT as u64 + 1)
        .read_to_string(&mut text)
        .map_err(|_| "Unreadable UTF-8 source")?;
    if text.len() > FILE_LIMIT || text.contains('\0') {
        return Err("Binary or oversized source".into());
    }
    Ok(text)
}

fn tracked(dir: &Path) -> Result<String, String> {
    git(dir, &["ls-files", "-z", "--cached"], INDEX_LIMIT)
}

fn shortlist<'a>(names: &'a str, terms: &[&str]) -> Vec<(usize, &'a str)> {
    let mut candidates = Vec::new();
    for path in names.split_terminator('\0').filter(|name| allowed(name)) {
        let lower = path.to_ascii_lowercase();
        let base = lower.rsplit('/').next().unwrap();
        let mut score = match base {
            "readme.md" | "cargo.toml" | "package.json" | "pyproject.toml" | "agents.md" => 3,
            "main.rs" | "lib.rs" | "index.ts" | "main.py" => 2,
            _ if lower.starts_with("src/") => 1,
            _ => 0,
        };
        for term in terms {
            if base.contains(term) {
                score += 8;
            } else if lower.contains(term) {
                score += 4;
            }
        }
        candidates.push((score, path));
    }
    // Inspect a bounded set of likely sources. A total order keeps ties deterministic.
    let order = |a: &(usize, &str), b: &(usize, &str)| b.0.cmp(&a.0).then(a.1.cmp(b.1));
    if candidates.len() > 32 {
        candidates.select_nth_unstable_by(32, order);
        candidates.truncate(32);
    }
    candidates.sort_unstable_by(order);
    candidates
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
struct SourcePin<'a> {
    path: &'a str,
    lines: Option<(usize, usize)>,
}

fn looks_like_file(raw: &str) -> bool {
    if raw.starts_with('.') || raw.contains([':', '\\']) {
        return true;
    }
    if raw.contains('@') {
        return false;
    }
    // A bare name like @dev.example or @1.2.3 is commonly prose. For
    // uncommon extensions at the root, use @./filename.ext instead.
    let Some((_, ext)) = raw
        .rsplit('/')
        .next()
        .and_then(|name| name.rsplit_once('.'))
    else {
        return false;
    };
    raw.contains('/')
        || matches!(
            ext.to_ascii_lowercase().as_str(),
            "rs" | "toml"
                | "lock"
                | "md"
                | "txt"
                | "js"
                | "jsx"
                | "ts"
                | "tsx"
                | "mjs"
                | "cjs"
                | "html"
                | "css"
                | "json"
                | "py"
                | "go"
                | "java"
                | "c"
                | "h"
                | "cpp"
                | "cs"
                | "yml"
                | "yaml"
                | "sql"
                | "xml"
        )
}

fn source_pins(user_text: &str) -> Result<Vec<SourcePin<'_>>, String> {
    let mut pins = Vec::new();
    for word in user_text.split_whitespace() {
        let Some(token) = word.strip_prefix('@') else {
            continue;
        };
        let token = token.trim_end_matches(['.', ',', ';', ':', '!', '?']);
        let (raw, range) = token
            .split_once('#')
            .map_or((token, None), |(p, r)| (p, Some(r)));
        // @./ explicitly disambiguates extensionless files and unusual names.
        // Leave ordinary @mentions, package versions and npm scopes alone.
        let path = raw.strip_prefix("./").unwrap_or(raw);
        if range.is_none() && !looks_like_file(raw) && (!raw.contains(['.', '/']) || allowed(path))
        {
            continue;
        }
        if !allowed(path) {
            return Err(
                "A file pin is private or unsafe. Use @src/main.rs with forward slashes.".into(),
            );
        }
        let lines = if let Some(range) = range {
            let invalid = || {
                format!(
                    "Invalid range for @{path}. Use #L5 or #L5-L12 with positive, increasing line numbers."
                )
            };
            let parse = |line: &str| {
                let n = line.strip_prefix('L').ok_or_else(invalid)?;
                n.parse::<usize>()
                    .ok()
                    .filter(|&v| v > 0 && n.bytes().all(|c| c.is_ascii_digit()))
                    .ok_or_else(invalid)
            };
            let (first, last) = range.split_once('-').unwrap_or((range, range));
            let (start, end) = (parse(first)?, parse(last)?);
            if end < start {
                return Err(invalid());
            }
            Some((start, end))
        } else {
            None
        };
        let pin = SourcePin { path, lines };
        if !pins.contains(&pin) {
            if pins.len() >= 12 {
                return Err("Use at most 12 distinct file or line pins.".into());
            }
            pins.push(pin);
        }
    }
    Ok(pins)
}

// Preserve original line endings after CRLF normalization, including the
// distinction between the last line and a nonexistent line beyond the EOF.
fn line_slice(text: &str, first: usize, last: usize) -> Option<&str> {
    let mut start = 0;
    let mut end = 0;
    for (index, line) in text.split_inclusive('\n').enumerate() {
        if index + 1 == first {
            start = end
        }
        end += line.len();
        if index + 1 == last {
            return Some(&text[start..end]);
        }
    }
    None
}

fn pinned_text(
    dir: &Path,
    names: &str,
    pins: &[SourcePin<'_>],
    edited: bool,
) -> Result<String, String> {
    let mut text = String::new();
    for &SourcePin { path, lines } in pins {
        if !names.split_terminator('\0').any(|name| name == path) {
            return Err(format!(
                "Cannot pin @{path}. Check spelling and case, tracked files, and the 256 KiB source limit."
            ));
        }
        let source = checked_path(dir, path)
            .and_then(|p| read_text(&p))
            .map_err(|e| format!("Cannot pin @{path}. {e}"))?
            .replace("\r\n", "\n");
        let snippet = if let Some((first, last)) = lines {
            let label = if first == last {
                format!("{path}#L{first}")
            } else {
                format!("{path}#L{first}-L{last}")
            };
            text.push_str(&format!("\n--- {label} ---\n"));
            match line_slice(&source, first, last) {
                Some(part) => part,
                None if edited => {
                    let count = source.split_inclusive('\n').count();
                    text.push_str(&format!("[Current file ends at line {count}, before the requested end. Check the integrated changes.]\n"));
                    if first <= count {
                        line_slice(&source, first, count).unwrap_or_default()
                    } else {
                        ""
                    }
                }
                None => {
                    return Err(format!(
                        "Pin @{label} is outside the current file. Choose a valid line range."
                    ));
                }
            }
        } else {
            text.push_str(&format!("\n--- {path} ---\n"));
            &source
        };
        if text.len() + snippet.len() > CONTEXT_LIMIT {
            return Err(format!(
                "Pin @{path} exceeds the combined 12 KiB context limit. Choose fewer pins or narrower ranges."
            ));
        }
        text.push_str(snippet);
    }
    Ok(text)
}

pub fn context(dir: &Path, query: &str) -> Result<String, String> {
    excerpts_for(dir, query, false, &[], false)
}

// query may include model-generated focus. Only the separate user text
// authorizes explicit file selection, regardless of suggestions in the plan.
pub fn coding_context(
    dir: &Path,
    query: &str,
    user_text: &str,
    edited: bool,
) -> Result<String, String> {
    excerpts_for(dir, query, true, &source_pins(user_text)?, edited)
}

fn excerpts_for(
    dir: &Path,
    query: &str,
    coding: bool,
    pins: &[SourcePin<'_>],
    edited: bool,
) -> Result<String, String> {
    let query = query.to_ascii_lowercase();
    let mut terms = Vec::new();
    for word in query.split(|c: char| !c.is_alphanumeric()) {
        if word.len() >= 3
            && !matches!(word, "the" | "and" | "with" | "for" | "add" | "fix")
            && !terms.contains(&word)
        {
            terms.push(word);
            if terms.len() == 24 {
                break;
            }
        }
    }
    let names = if folder::has_git(dir)? {
        let indexed = tracked(dir)?;
        // New repositories may have neither a commit nor a staged file.
        // Chat can then use the same filtered sources as a folder snapshot.
        // Coding turns must always read the exact index of their checkout.
        if !coding
            && indexed.is_empty()
            && git(dir, &["rev-list", "--all", "-n", "1"], 128)?
                .trim()
                .is_empty()
        {
            folder::sources(dir)?.join("\0")
        } else {
            indexed
        }
    } else {
        folder::sources(dir)?.join("\0")
    };
    let mut result = pinned_text(dir, &names, pins, edited)?;
    let mut remaining = CONTEXT_LIMIT - result.len();
    if remaining == 0 {
        return Ok(result);
    }
    let mut excerpts = Vec::new();
    for (mut score, path) in shortlist(&names, &terms) {
        if pins.iter().any(|p| p.path == path) {
            continue;
        }
        let Ok(text) = checked_path(dir, path).and_then(|p| read_text(&p)) else {
            continue;
        };
        let lower = text.to_ascii_lowercase();
        let mut first = text.len();
        for term in &terms {
            if let Some(index) = lower.find(term) {
                score += 2;
                first = first.min(index);
            }
        }
        let start = if first == text.len() {
            0
        } else {
            text.floor_char_boundary(first.saturating_sub(640))
        };
        let end = text.floor_char_boundary((start + 2400).min(text.len()));
        excerpts.push((score, path, text[start..end].replace("\r\n", "\n")));
    }
    excerpts.sort_by_key(|(score, _, _)| std::cmp::Reverse(*score));
    // Select and truncate by relevance first. Render the exact same excerpts
    // in a stable order so unchanged files can form a shared prompt prefix.
    let mut selected = Vec::new();
    for (_, path, snippet) in excerpts {
        let header = format!("\n--- {path} ---\n");
        if header.len() >= remaining {
            break;
        }
        let n = snippet.floor_char_boundary((remaining - header.len()).min(snippet.len()));
        remaining -= header.len() + n;
        selected.push((path, header, snippet, n));
    }
    if coding {
        selected.sort_unstable_by_key(|(path, ..)| {
            let name = path.rsplit('/').next().unwrap_or(path);
            let contract =
                name.ends_with(".md") || name.contains(".test.") || name.contains(".spec.");
            (!contract, *path)
        });
    }
    result.reserve(CONTEXT_LIMIT - remaining - result.len());
    for (_, header, snippet, n) in selected {
        result.push_str(&header);
        result.push_str(&snippet[..n]);
    }
    Ok(result)
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Edit {
    pub path: String,
    pub before: String,
    pub after: String,
}

fn replace(text: &mut String, edit: &Edit) -> Result<(), String> {
    let normalized = |s: &str| {
        let lf = s.replace("\r\n", "\n");
        if text.contains("\r\n") {
            lf.replace('\n', "\r\n")
        } else {
            lf
        }
    };
    let before = normalized(&edit.before);
    let after = normalized(&edit.after);
    let start = text
        .find(&before)
        .ok_or_else(|| format!("No matching text in {}", edit.path))?;
    if before.is_empty() || text.rfind(&before) != Some(start) || before == after {
        return Err(format!(
            "Expected a unique nonempty replacement in {}",
            edit.path
        ));
    }
    text.replace_range(start..start + before.len(), &after);
    Ok(())
}

pub fn apply(dir: &Path, edits: &[Edit]) -> Result<(), String> {
    if edits.is_empty() || edits.len() > 64 {
        return Err("Expected 1 to 64 edits".into());
    }
    let names = tracked(dir)?;
    let tracked: BTreeSet<_> = names.split_terminator('\0').collect();
    let mut files = BTreeMap::<String, (&str, String, bool)>::new();
    // Reject conflicts across the full batch before changing any file.
    for edit in edits {
        if edit.before.len() + edit.after.len() > FILE_LIMIT
            || edit.before.contains('\0')
            || edit.after.contains('\0')
        {
            return Err("Binary or oversized edit".into());
        }
        let path = checked_path(dir, &edit.path)?;
        let key = edit.path.to_lowercase();
        if let Some((previous, text, _)) = files.get_mut(&key) {
            if *previous != edit.path {
                return Err("Inconsistent path casing".into());
            }
            replace(text, edit)?;
        } else if tracked.contains(edit.path.as_str()) {
            let mut text = read_text(&path)?;
            replace(&mut text, edit)?;
            files.insert(key, (&edit.path, text, false));
        } else {
            if path.try_exists().map_err(|e| e.to_string())?
                || !edit.before.is_empty()
                || edit.after.is_empty()
            {
                return Err(format!(
                    "New files need a vacant path and empty before: {}",
                    edit.path
                ));
            }
            files.insert(key, (&edit.path, edit.after.clone(), true));
        }
    }
    if files.values().any(|(_, text, _)| text.len() > FILE_LIMIT) {
        return Err("Edited source exceeds 256 KiB".into());
    }
    for key in files.keys() {
        if key
            .match_indices('/')
            .any(|(i, _)| files.contains_key(&key[..i]))
        {
            return Err("A file cannot also be a parent directory".into());
        }
    }
    let mut new_files = Vec::new();
    for (name, text, new) in files.values() {
        let path = checked_path(dir, name)?;
        let parent = path.parent().unwrap();
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        let mut tmp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
        tmp.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
        if *new {
            tmp.persist_noclobber(path)
                .map_err(|e| e.error.to_string())?;
            new_files.push(*name);
        } else {
            // Replace the directory entry instead of mutating any hardlink target.
            let permissions = path.metadata().map_err(|e| e.to_string())?.permissions();
            tmp.as_file()
                .set_permissions(permissions)
                .map_err(|e| e.to_string())?;
            tmp.persist(path).map_err(|e| e.error.to_string())?;
        }
    }
    if !new_files.is_empty() {
        let mut args = vec!["add", "--intent-to-add", "--"];
        args.extend(new_files);
        git(dir, &args, 4096)
            .map_err(|_| "New files must be visible to Git. Check ignore rules.")?;
    }
    Ok(())
}

pub fn diff(dir: &Path) -> Result<String, String> {
    let base = folder::baseline(dir)?;
    let paths = git(
        dir,
        &[
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--name-only",
            "-z",
            &base,
            "--",
        ],
        INDEX_LIMIT,
    )?;
    for path in paths.split_terminator('\0') {
        checked_path(dir, path)?;
    }
    git(
        dir,
        &[
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--no-color",
            &base,
            "--",
        ],
        DIFF_LIMIT,
    )
}

pub fn check(dir: &Path) -> Result<String, String> {
    let base = folder::baseline(dir)?;
    git(
        dir,
        &[
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--check",
            &base,
            "--",
        ],
        4096,
    )
    .map_err(|_| "git diff --check failed. Inspect whitespace and conflict markers.".to_owned())?;
    Ok("git diff --check passed".into())
}

/// Exercise the actual checkout path without registering worktrees in the
/// user's repository. A fresh project instead uses its normal folder pin.
#[cfg(test)]
pub(crate) fn with_self_checkout(
    check: impl FnOnce(&Path) -> anyhow::Result<()>,
) -> anyhow::Result<()> {
    use crate::store::external;
    let data = tempfile::tempdir()?;
    let trees = data.path().join("trees");
    fs::create_dir(&trees)?;
    let source = env!("CARGO_MANIFEST_DIR");
    let id = external(pin(source, data.path()))?;
    let dest = trees.join("integrated");
    if id.starts_with("folder-") {
        external(checkout(source, &dest, &id))?;
        return check(&dest);
    }
    // Copy only HEAD, via the local transport. No shared object files,
    // alternates, source index writes, or source worktree registrations.
    let clone = data.path().join("repository");
    let project = external(path_str(&clone))?;
    external(git(
        Path::new(source),
        &[
            "clone",
            "--quiet",
            "--no-local",
            "--depth=1",
            "--single-branch",
            "--no-tags",
            "--no-checkout",
            "--template=",
            "--",
            ".",
            project,
        ],
        4096,
    ))?;
    anyhow::ensure!(
        external(head(project))? == id,
        "The project revision changed during setup."
    );
    external(checkout(project, &dest, &id))?;
    let result = check(&dest);
    external(remove(project, &dest))?;
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn edit(path: &str, before: &str, after: &str) -> Edit {
        Edit {
            path: path.into(),
            before: before.into(),
            after: after.into(),
        }
    }

    #[test]
    fn rejects_unsafe_paths_on_every_platform() {
        for name in [
            "",
            "/absolute",
            "a//new",
            "a/../x",
            "./a",
            r"..\a",
            "C:/drive",
            "readme:ads",
            "foo./bar",
            "foo /bar",
            ".Git/index",
            "GIT~1/index",
            "nested/SeCrets/file",
            "project/.dev.vars",
            "project/.env.local",
            ".claude/.credentials.json",
            ".codex/auth.json",
            "id_ed25519",
            "a/private.PEM",
            "aux.txt",
            "a/COM².rs",
            "a/conin$.txt",
            "a/NUL .txt",
            "a\nheading",
            "*.txt",
            "a/?",
        ] {
            assert!(!allowed(name), "unexpected path {name:?}");
        }
        for name in [
            "src/common.rs",
            "sub dir/café.py",
            "README.md",
            ".gitignore",
        ] {
            assert!(allowed(name));
        }
    }

    #[test]
    fn replacement_matches_overlap_aware_reference() {
        // Exhaust all binary texts up to length 6 and needles up to length 3.
        // A non-overlapping count must fail the same contract on e.g. aaa/aa.
        let mut control_failed = false;
        for bits in 1..128 {
            let source = format!("{bits:b}")[1..].to_owned();
            for key in 2..16 {
                let needle = format!("{key:b}")[1..].to_owned();
                let count = source
                    .as_bytes()
                    .windows(needle.len())
                    .filter(|s| *s == needle.as_bytes())
                    .count();
                let mut actual = source.clone();
                let ok = replace(&mut actual, &edit("x", &needle, "z")).is_ok();
                assert_eq!(ok, count == 1);
                assert_eq!(
                    actual,
                    if ok {
                        source.replacen(&needle, "z", 1)
                    } else {
                        source.clone()
                    }
                );
                control_failed |= (source.matches(&needle).count() == 1) != (count == 1);
            }
        }
        assert!(control_failed);
    }

    #[test]
    fn shortlist_matches_full_sort_across_cutoff() {
        let mut control_failed = false;
        for n in 0..=72 {
            for best in 0..=n {
                let names: Vec<_> = (0..n)
                    .rev()
                    .map(|i| {
                        if i == best {
                            format!("pick{i}.rs")
                        } else {
                            format!("x{i}.rs")
                        }
                    })
                    .collect();
                let index = names.join("\0");
                let mut expected: Vec<_> = names
                    .iter()
                    .map(|name| (if name.starts_with("pick") { 8 } else { 0 }, name.as_str()))
                    .collect();
                let order =
                    |&(score, name): &(usize, &str)| (std::cmp::Reverse(score), name.to_owned());
                let mut control = expected.iter().take(32).copied().collect::<Vec<_>>();
                control.sort_by_key(order);
                expected.sort_by_key(order);
                expected.truncate(32);
                assert_eq!(shortlist(&index, &["pick"]), expected);
                control_failed |= control != expected;
            }
        }
        assert!(control_failed);
    }

    #[test]
    fn file_pins_are_explicit_and_never_expand_from_ranked_text() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        fs::write(dir.join("guide.md"), "@missing.rs").unwrap();
        let prose = "Ask @alex or user@example.org about @example.com @v1.2.3 @1.2.3 @types/node @scope/pkg@1.2.3";
        assert!(source_pins(prose).unwrap().is_empty());
        assert!(
            coding_context(dir, "@agent.rs @guide.md#L99", prose, false)
                .unwrap()
                .contains("@missing.rs")
        );
        assert!(coding_context(dir, "", "@missing.rs", false).is_err());
        assert_eq!(source_pins("@./Makefile @README.md").unwrap().len(), 2);
        assert!(
            source_pins(&(0..13).map(|i| format!("@file{i}.js ")).collect::<String>()).is_err()
        );
        for bad in [
            "@.env",
            "@../src/lib.rs",
            "@C:/app.js",
            "@/abs.txt",
            "@src/../lib.rs",
            "@.git/config",
            "@a.pem",
            "@src/a.rs#L0",
            "@src/a.rs#L1-L0",
            "@src/a.rs#L3-L2",
            "@src/a.rs#L1-",
            "@src/a.rs#L+1",
            "@src/a.rs#L1-2",
            "@src/a.rs#L18446744073709551616",
        ] {
            assert!(source_pins(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn pinned_ranges_take_priority_and_respect_source_scope() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        fs::create_dir(dir.join("src")).unwrap();
        for i in 0..36 {
            fs::write(dir.join(format!("guide{i}.md")), "💡".repeat(800)).unwrap();
        }
        let name = "src/café.rs";
        fs::write(dir.join(name), "excluded1\r\n📦\r\nbeta\r\nexcluded2").unwrap();
        let pins = "@src/café.rs#L2-L3, @./src/café.rs#L2-L3.";
        let excerpt = coding_context(dir, "guide", pins, false).unwrap();
        assert!(excerpt.starts_with("\n--- src/café.rs#L2-L3 ---\n📦\nbeta\n"));
        assert_eq!(excerpt.matches("📦").count(), 1);
        assert!(!excerpt.contains("excluded"));
        assert!(excerpt.len() <= CONTEXT_LIMIT);
        fs::write(dir.join(name), "shorter\n").unwrap();
        assert!(
            coding_context(dir, "guide", pins, false)
                .unwrap_err()
                .contains("outside the current file")
        );
        assert!(
            coding_context(dir, "guide", pins, true)
                .unwrap()
                .contains("ends at line 1")
        );
        fs::write(dir.join(name), "discarded\nkept").unwrap();
        let partial = coding_context(dir, "guide", pins, true).unwrap();
        assert!(
            partial.contains("ends at line 2")
                && partial.contains("kept")
                && !partial.contains("discarded")
        );
        fs::write(dir.join(name), "x".repeat(FILE_LIMIT + 1)).unwrap();
        assert!(coding_context(dir, "", pins, false).is_err());
        fs::write(dir.join(name), [0xff]).unwrap();
        assert!(coding_context(dir, "", pins, false).is_err());
    }

    #[test]
    fn full_file_pin_fits_exactly_or_fails_without_truncation() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let header = "\n--- a.rs ---\n";
        let body = "x".repeat(CONTEXT_LIMIT - header.len());
        fs::write(dir.join("a.rs"), &body).unwrap();
        fs::write(dir.join("b.rs"), "other").unwrap();
        assert_eq!(
            coding_context(dir, "b", "@a.rs @a.rs", false).unwrap(),
            format!("{header}{body}")
        );
        assert!(coding_context(dir, "", "@a.rs @b.rs", false).is_err());
        fs::write(dir.join("a.rs"), format!("{body}x")).unwrap();
        assert!(coding_context(dir, "", "@a.rs", false).is_err());
    }

    #[test]
    fn inclusive_line_selection_matches_a_bounded_reference() {
        let mut rejected_exclusive = false;
        for bits in 1..128 {
            let text = format!("{bits:b}")[1..]
                .replace('0', "\n")
                .replace('1', "🟢");
            let lines: Vec<_> = text.split_inclusive('\n').collect();
            for first in 1..=7 {
                for last in first..=7 {
                    let expected = lines.get(first - 1..last).map(|v| v.concat());
                    assert_eq!(line_slice(&text, first, last), expected.as_deref());
                    rejected_exclusive |=
                        lines.get(first - 1..last - 1).map(|v| v.concat()) != expected;
                }
            }
        }
        assert!(rejected_exclusive);
    }

    #[test]
    fn context_order_is_stable_and_preserves_relevance_at_the_limit() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        for name in ["README.md", "entry.test.js", "beta.js", "alpha.js"] {
            fs::write(dir.join(name), format!("file {name} 💡")).unwrap();
        }
        let expected = "\n--- README.md ---\nfile README.md 💡\n--- entry.test.js ---\nfile entry.test.js 💡\n--- alpha.js ---\nfile alpha.js 💡\n--- beta.js ---\nfile beta.js 💡";
        for word in ["alpha", "beta", "entry", "readme"] {
            assert_eq!(coding_context(dir, word, "", false).unwrap(), expected);
        }
        for n in 0..9 {
            fs::write(dir.join(format!("source{n}.js")), "💡".repeat(800)).unwrap();
        }
        for n in 0..9 {
            let data = coding_context(dir, &format!("source{n}"), "", false).unwrap();
            assert!(data.len() <= CONTEXT_LIMIT);
            assert!(data.contains(&format!("--- source{n}.js ---\n{}", "💡".repeat(600))));
            assert!(data.matches("--- source").count() < 9);
        }
    }
    #[test]
    fn tracked_context_replay_and_preflight() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        git(dir, &["init", "--quiet"], 4096).unwrap();
        assert!(root(path_str(dir).unwrap()).is_ok()); // no HEAD needed to add a project
        assert!(checkout(path_str(dir).unwrap(), &dir.join("x"), "HEAD").is_err());
        fs::write(dir.join("app.rs"), "one\r\ntwo\r\n").unwrap();
        fs::write(dir.join("private.pem"), "excluded-private").unwrap();
        for i in 0..7 {
            fs::write(dir.join(format!("doc{i}.md")), "📦".repeat(1000)).unwrap();
        }
        git(dir, &["add", "-f", "--", "."], 4096).unwrap();
        fs::write(dir.join("local.rs"), "excluded-untracked").unwrap();
        assert!(coding_context(dir, "", "@local.rs", false).is_err());
        assert!(coding_context(dir, "", "@App.rs", false).is_err());
        assert!(coding_context(dir, "", "@private.pem", false).is_err());
        assert!(
            coding_context(dir, "", "@app.rs#L2", false)
                .unwrap()
                .starts_with("\n--- app.rs#L2 ---\ntwo\n")
        );
        let change = edit("app.rs", "one\ntwo", "once\ntwice");
        for conflict in [
            edit("app.rs", "missing", "new"),
            edit("local.rs", "", "x"),
            edit("app.rs", "", "x"),
            edit("App.rs", "once", "x"),
            edit("private.pem", "excluded-private", "x"),
            edit("../escape", "", "x"),
        ] {
            assert!(apply(dir, &[change.clone(), conflict]).is_err());
            assert_eq!(
                fs::read_to_string(dir.join("app.rs")).unwrap(),
                "one\r\ntwo\r\n"
            );
        }
        apply(
            dir,
            &[
                change.clone(),
                edit("lib/needle.rs", "", "fn needle() {}\n"),
            ],
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(dir.join("app.rs")).unwrap(),
            "once\r\ntwice\r\n"
        );
        assert!(apply(dir, &[change]).is_err());
        let snippet = context(dir, "find Needle").unwrap();
        assert!(snippet.starts_with("\n--- lib/needle.rs ---\nfn needle()"));
        assert!(!snippet.contains("excluded-"));
        assert!((12000..=CONTEXT_LIMIT).contains(&snippet.len()));
        let patch = git(dir, &["diff", "--no-color", "--"], DIFF_LIMIT).unwrap();
        assert!(patch.contains("+fn needle()"));
    }

    #[test]
    fn plain_folder_is_frozen_replayable_and_never_initialized_in_place() {
        let tmp = tempfile::tempdir().unwrap();
        let project = tmp.path().join("project");
        let data = tmp.path().join("data");
        let trees = data.join("trees");
        fs::create_dir_all(&trees).unwrap();
        fs::create_dir_all(project.join("src")).unwrap();
        fs::write(project.join("src/main.rs"), "fn old() {}\n").unwrap();
        for skip in [
            "node_modules",
            ".config",
            "dist",
            "target",
            "build",
            "vendor",
        ] {
            fs::create_dir_all(project.join(skip)).unwrap();
            fs::write(project.join(skip).join("skip.rs"), "excluded").unwrap();
        }
        for skip in [
            "password.txt",
            "key.pem",
            "binary.exe",
            "credentials.json",
            ".env.local",
        ] {
            fs::write(project.join(skip), "excluded").unwrap();
        }
        let name = root(path_str(&project).unwrap()).unwrap();
        let context = context(&project, "main").unwrap();
        assert!(context.contains("fn old"));
        assert!(!context.contains("excluded"));
        let base = pin(&name, &data).unwrap();
        assert!(base.starts_with("folder-"));
        assert_eq!(pin(&name, &data).unwrap(), base);
        fs::write(project.join("src/main.rs"), "fn user_edit() {}\n").unwrap();
        let first = trees.join("first");
        let second = trees.join("second");
        checkout(&name, &first, &base).unwrap();
        assert!(diff(&first).unwrap().is_empty());
        assert!(!first.join("node_modules").exists());
        assert!(!first.join("credentials.json").exists());
        let changes = [
            edit("src/main.rs", "old", "new"),
            edit("lib/code.rs", "", "fn code() {}\n"),
        ];
        apply(&first, &changes).unwrap();
        let patch = diff(&first).unwrap();
        assert!(
            patch.contains("-fn old") && patch.contains("+fn new") && patch.contains("+fn code")
        );
        check(&first).unwrap();
        checkout(&name, &second, &base).unwrap();
        apply(&second, &changes).unwrap();
        assert_eq!(patch, diff(&second).unwrap());
        assert_eq!(
            read_text(&project.join("src/main.rs")).unwrap(),
            "fn user_edit() {}\n"
        );
        assert!(!project.join(".git").exists());
        assert!(!project.join("lib").exists());
        assert!(checkout(&name, &first, &base).is_err());
        assert!(checkout(&name, &trees.join("third"), "folder-../outside").is_err());
        fs::write(trees.join(&base).join("src/main.rs"), "modified").unwrap();
        assert!(checkout(&name, &trees.join("fourth"), &base).is_err());
    }

    #[test]
    fn unborn_repo_respects_ignores_and_keeps_build_input_out_of_prompts() {
        let tmp = tempfile::tempdir().unwrap();
        let source = tmp.path().join("source");
        let data = tmp.path().join("data");
        let trees = data.join("trees");
        fs::create_dir_all(&trees).unwrap();
        fs::create_dir(&source).unwrap();
        git(&source, &["init", "--quiet", "--template="], 4096).unwrap();
        for dir in ["icons", "gen", "ui", "tools", ".local", "private", "dist"] {
            fs::create_dir(source.join(dir)).unwrap();
        }
        fs::write(source.join(".gitignore"), "ignored.md\n").unwrap();
        fs::write(source.join("ui/main.js"), "const visible = true;\n").unwrap();
        fs::write(source.join("tauri.conf.json"), "{}").unwrap();
        fs::write(source.join("tools/Update-Icon.ps1"), "# source").unwrap();
        fs::write(source.join("icons/cloud.svg"), "<svg/>").unwrap();
        for path in [
            "ignored.md",
            "CLAUDE.md",
            "AGENTS.md",
            ".local/notes.md",
            "gen/api.json",
            "private/local.js",
            "dist/compiled.js",
            "credentials.json",
            "icons/unrelated.ico",
        ] {
            fs::write(source.join(path), "excluded-private").unwrap();
        }
        let mut icon = vec![0u8; FILE_LIMIT + 1];
        icon[..6].copy_from_slice(&[0, 0, 1, 0, 1, 0]);
        fs::write(source.join("icons/icon.ico"), &icon).unwrap();
        let before = context(&source, "visible").unwrap();
        assert!(before.contains("const visible"));
        assert!(!before.contains("excluded-private"));
        let project = path_str(&source).unwrap();
        let id = pin(project, &data).unwrap();
        assert!(id.starts_with("folder-"));
        assert!(tracked(&source).unwrap().is_empty());
        assert!(head(project).is_err());
        let dest = trees.join("build");
        checkout(project, &dest, &id).unwrap();
        assert_eq!(fs::read(dest.join("icons/icon.ico")).unwrap(), icon);
        let mut names: Vec<_> = tracked(&dest)
            .unwrap()
            .split_terminator('\0')
            .map(str::to_owned)
            .collect();
        names.sort();
        assert_eq!(
            names,
            [
                "icons/cloud.svg",
                "icons/icon.ico",
                "tauri.conf.json",
                "tools/Update-Icon.ps1",
                "ui/main.js"
            ]
        );
        assert!(coding_context(&dest, "", "@icons/icon.ico", false).is_err());
        assert!(apply(&dest, &[edit("icons/icon.ico", "", "invalid")]).is_err());
        assert!(diff(&dest).unwrap().is_empty());
        fs::write(source.join("icons/icon.ico"), "not an icon").unwrap();
        assert!(pin(project, &data).is_err());
        fs::write(source.join("icons/icon.ico"), vec![0u8; 1024 * 1024 + 1]).unwrap();
        assert!(pin(project, &data).is_err());
    }

    #[test]
    #[ignore = "checks the current package source in a disposable workspace"]
    fn stratacode_snapshot_contains_desktop_build_inputs() -> anyhow::Result<()> {
        with_self_checkout(|dest| {
            for key in [
                "Cargo.toml",
                "Cargo.lock",
                "build.rs",
                "tauri.conf.json",
                "src/main.rs",
                "src/wake.ps1",
                "ui/index.html",
                "ui/style.css",
                "ui/app.js",
                "icons/cloud.svg",
                "icons/icon.ico",
                "tools/Update-Icon.ps1",
            ] {
                anyhow::ensure!(dest.join(key).is_file(), "missing {key}");
            }
            for key in [
                ".local",
                "CLAUDE.md",
                "AGENTS.md",
                "AGENTS.override.md",
                ".claude",
                ".codex",
                ".agents",
                "gen",
                "dist",
                "target",
            ] {
                anyhow::ensure!(!dest.join(key).exists(), "unexpected {key}");
            }
            let prompt = crate::store::external(coding_context(
                dest,
                "menu",
                "@ui/index.html#L1 @src/main.rs#L1",
                false,
            ))?;
            anyhow::ensure!(
                prompt.contains("ui/index.html#L1") && prompt.contains("src/main.rs#L1")
            );
            anyhow::ensure!(prompt.len() <= CONTEXT_LIMIT);
            anyhow::ensure!(crate::store::external(diff(dest))?.is_empty());
            Ok(())
        })
    }

    #[test]
    fn empty_folder_accepts_new_files_and_rejects_conflict_markers() {
        let tmp = tempfile::tempdir().unwrap();
        let source = tmp.path().join("empty");
        let trees = tmp.path().join("trees");
        fs::create_dir(&source).unwrap();
        fs::create_dir(&trees).unwrap();
        let name = root(path_str(&source).unwrap()).unwrap();
        let base = pin(&name, tmp.path()).unwrap();
        let dir = trees.join("work");
        checkout(&name, &dir, &base).unwrap();
        apply(&dir, &[edit("first.txt", "", "<<<<<<< conflict\n")]).unwrap();
        assert!(check(&dir).is_err());
        assert!(fs::read_dir(&source).unwrap().next().is_none());
        assert!(root(".").is_err());
        assert!(root(path_str(&source.join("../trees")).unwrap()).is_err());
        assert!(root(path_str(source.ancestors().last().unwrap()).unwrap()).is_err());
        assert!(pin(path_str(tmp.path()).unwrap(), tmp.path()).is_err());
    }
}
