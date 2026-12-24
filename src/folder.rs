//! Plain folders are read only. The immutable baseline and editable copies
//! live beside the existing worktrees, each with a private, uncommitted index.
use super::{
    FILE_LIMIT, allowed, checked_input_path, git, head, link, path_str, protected, read_text,
    valid_sha,
};
use std::{
    fs,
    io::{ErrorKind, Read, Write},
    path::{Component, Path, PathBuf},
};

const MAX_FILES: usize = 2048;
const MAX_BYTES: usize = 8 * 1024 * 1024;
const MAX_ENTRIES: usize = 16384;
const MARKER: &str = ".git/stratacode-tree";
pub(super) const BUILD_ICON: &str = "icons/icon.ico";
const ICON_LIMIT: usize = 1024 * 1024;

fn error(e: std::io::Error) -> String {
    e.to_string()
}

fn real_directory(path: &Path) -> Result<(), String> {
    if !path.is_absolute() || path.components().any(|c| c == Component::ParentDir) {
        return Err("Choose an absolute folder without parent traversal.".into());
    }
    #[cfg(windows)]
    if !matches!(path.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), std::path::Prefix::Disk(_) | std::path::Prefix::VerbatimDisk(_)))
    {
        return Err("Choose a folder on a local drive.".into());
    }
    for ancestor in path.ancestors().collect::<Vec<_>>().into_iter().rev() {
        if ancestor.file_name().is_some_and(|part| {
            let name = part.to_string_lossy().to_ascii_lowercase();
            protected(&name)
                || matches!(
                    name.as_str(),
                    ".codex" | ".claude" | ".git" | ".aws" | ".gnupg" | "credentials"
                )
        }) {
            return Err("Choose a folder outside private data and repository metadata.".into());
        }
        let meta = ancestor.symlink_metadata().map_err(error)?;
        if link(&meta) || !meta.is_dir() {
            return Err("Choose an existing local folder without links or junctions.".into());
        }
    }
    Ok(())
}

pub fn root(path: &str) -> Result<String, String> {
    let dir = Path::new(path);
    real_directory(dir)?;
    let canonical = fs::canonicalize(dir).map_err(error)?;
    real_directory(&canonical)?; // Also validate expanded Windows short names.
    let name = path_str(&canonical)?;
    #[cfg(windows)]
    let name = name.strip_prefix(r"\\?\").unwrap_or(name);
    let path = Path::new(name);
    let other_profile = path.parent().and_then(Path::file_name).is_some_and(|p| {
        let p = p.to_string_lossy();
        p.eq_ignore_ascii_case("users") || p.eq_ignore_ascii_case("home")
    });
    if !path.is_absolute()
        || path.parent().is_none()
        || other_profile
        || [
            "USERPROFILE",
            "HOME",
            "APPDATA",
            "LOCALAPPDATA",
            "SystemRoot",
            "ProgramFiles",
            "ProgramData",
        ]
        .iter()
        .filter_map(std::env::var_os)
        .any(|home| {
            Path::new(&home)
                .ancestors()
                .any(|p| path_str(p).is_ok_and(|s| name.eq_ignore_ascii_case(s)))
        })
    {
        return Err("Choose a specific project folder, outside system and profile roots.".into());
    }
    has_git(path)?;
    Ok(name.to_owned())
}

pub(super) fn has_git(dir: &Path) -> Result<bool, String> {
    match dir.join(".git").symlink_metadata() {
        Ok(m) if link(&m) => Err("Linked Git metadata is unsupported.".into()),
        Ok(_) => Ok(true),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        Err(e) => Err(error(e)),
    }
}

fn source_file(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("");
    if matches!(
        stem,
        "secret"
            | "token"
            | "password"
            | "auth"
            | "apikey"
            | "api-key"
            | "service-account"
            | "keychain"
    ) {
        return false;
    }
    matches!(
        name,
        "makefile"
            | "dockerfile"
            | "readme"
            | "license"
            | "gradlew"
            | "gemfile"
            | "rakefile"
            | "go.mod"
            | "go.sum"
            | "cargo.lock"
            | "yarn.lock"
            | "poetry.lock"
    ) || name.rsplit_once('.').is_some_and(|(_, ext)| {
        matches!(
            ext,
            "rs" | "toml"
                | "json"
                | "jsonc"
                | "yaml"
                | "yml"
                | "xml"
                | "md"
                | "mdx"
                | "txt"
                | "rst"
                | "py"
                | "pyi"
                | "js"
                | "jsx"
                | "mjs"
                | "cjs"
                | "ts"
                | "tsx"
                | "vue"
                | "svelte"
                | "astro"
                | "html"
                | "css"
                | "scss"
                | "less"
                | "svg"
                | "c"
                | "cpp"
                | "h"
                | "hpp"
                | "cc"
                | "cmake"
                | "cs"
                | "csproj"
                | "props"
                | "sln"
                | "targets"
                | "xaml"
                | "razor"
                | "java"
                | "kt"
                | "kts"
                | "scala"
                | "gradle"
                | "go"
                | "rb"
                | "swift"
                | "dart"
                | "hs"
                | "lua"
                | "luau"
                | "php"
                | "sh"
                | "ps1"
                | "psm1"
                | "cmd"
                | "bat"
                | "sql"
                | "graphql"
                | "proto"
                | "zig"
                | "hlsl"
                | "glsl"
        )
    })
}

pub(super) fn sources(dir: &Path) -> Result<Vec<String>, String> {
    real_directory(dir)?;
    let mut pending = vec![PathBuf::new()];
    let mut files = vec![];
    let mut count = 0;
    while let Some(relative) = pending.pop() {
        for entry in fs::read_dir(dir.join(&relative)).map_err(error)? {
            count += 1;
            if count > MAX_ENTRIES {
                return Err(
                    "More than 16,384 folder entries. Choose a smaller project folder.".into(),
                );
            }
            let entry = entry.map_err(error)?;
            let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
            if name.starts_with('.')
                || !allowed(&name)
                || matches!(
                    name.as_str(),
                    "claude.md"
                        | "agents.md"
                        | "agents.override.md"
                        | "node_modules"
                        | "gen"
                        | "target"
                        | "build"
                        | "dist"
                        | "out"
                        | "bin"
                        | "obj"
                        | "venv"
                        | "__pycache__"
                        | "vendor"
                        | "packages"
                        | "coverage"
                        | "appdata"
                        | "chats"
                        | "logs"
                        | "cache"
                        | "temp"
                        | "tmp"
                        | "backup"
                        | "backups"
                        | "private"
                        | "keys"
                        | "tokens"
                )
            {
                continue;
            }
            let path = relative.join(entry.file_name());
            let Some(key) = path
                .to_str()
                .map(|p| p.replace(std::path::MAIN_SEPARATOR, "/"))
            else {
                continue;
            };
            if !allowed(&key) {
                continue;
            }
            let m = entry.path().symlink_metadata().map_err(error)?;
            if link(&m) {
                continue;
            }
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if m.file_attributes() & 0x6 != 0 {
                    // hidden or system
                    continue;
                }
            }
            if m.is_dir() {
                if path.components().count() < 24 && !has_git(&entry.path())? {
                    pending.push(path);
                }
            } else if m.is_file()
                && ((source_file(&name) && m.len() <= FILE_LIMIT as u64) || key == BUILD_ICON)
            {
                if files.len() == MAX_FILES {
                    return Err(
                        "More than 2,048 source files. Choose a smaller project folder.".into(),
                    );
                }
                files.push(key);
            }
        }
    }
    if has_git(dir)? {
        // A repository without a first commit may still have private, ignored
        // files. Give Git only the already screened candidates, in batches
        // small enough for Windows command lines. Never stage in the source.
        let mut visible = std::collections::BTreeSet::new();
        for group in files.chunks(48) {
            let mut args = vec![
                "ls-files",
                "-z",
                "--cached",
                "--others",
                "--exclude-standard",
                "--",
            ];
            args.extend(group.iter().map(String::as_str));
            let names = git(dir, &args, super::INDEX_LIMIT)?;
            visible.extend(names.split_terminator('\0').map(str::to_owned));
        }
        files.retain(|key| visible.contains(key));
    }
    // Tauri requires the Windows resource at build time. No other binary
    // assets are copied, and this exception does not permit text edits.
    if !files.iter().any(|key| key == "tauri.conf.json") {
        files.retain(|key| key != BUILD_ICON);
    }
    Ok(files)
}

fn read_icon(path: &Path) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    fs::File::open(path)
        .map_err(error)?
        .take(ICON_LIMIT as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(error)?;
    if bytes.len() > ICON_LIMIT || bytes.len() < 22 || !bytes.starts_with(&[0, 0, 1, 0]) {
        return Err("Expected a Windows ICO file of at most 1 MiB at icons/icon.ico.".into());
    }
    let count = u16::from_le_bytes([bytes[4], bytes[5]]) as usize;
    if count == 0 || 6 + 16 * count > bytes.len() {
        return Err("Invalid Windows icon directory.".into());
    }
    Ok(bytes)
}

fn indexed_copy(source: &Path, dest: &Path) -> Result<String, String> {
    let mut bytes = 0;
    for key in sources(source)? {
        let path = checked_input_path(source, &key)?;
        let content = if key == BUILD_ICON {
            read_icon(&path)?
        } else {
            read_text(&path)
                .map_err(|_| format!("Cannot snapshot {key}. Expected readable UTF-8 text."))?
                .into_bytes()
        };
        bytes += content.len();
        if bytes > MAX_BYTES {
            return Err("Folder snapshot exceeds 8 MiB. Choose a smaller project folder.".into());
        }
        let output = checked_input_path(dest, &key)?;
        fs::create_dir_all(output.parent().ok_or("Missing destination")?).map_err(error)?;
        fs::File::create_new(output)
            .and_then(|mut f| f.write_all(&content))
            .map_err(error)?;
    }
    git(dest, &["init", "--quiet", "--template="], 4096)?;
    // Preserve the selected files byte-for-byte even on systems that normally
    // convert newlines when adding files. Only the disposable copy is configured.
    git(dest, &["config", "--local", "core.autocrlf", "false"], 4096)?;
    git(
        dest,
        &["config", "--local", "core.whitespace", "cr-at-eol"],
        4096,
    )?;
    git(dest, &["add", "--force", "--", "."], 4096)?;
    let tree = git(dest, &["write-tree"], 128)?;
    let tree = tree.trim();
    if !valid_sha(tree) {
        return Err("Could not pin the folder index.".into());
    }
    fs::write(dest.join(MARKER), tree).map_err(error)?;
    Ok(tree.to_owned())
}

pub fn pin(project: &str, data: &Path) -> Result<String, String> {
    let project = root(project)?;
    let source = Path::new(&project);
    if has_git(source)? {
        match head(&project) {
            Ok(sha) => return Ok(sha),
            Err(e) => {
                // A freshly initialized working folder can lack a first commit.
                if !git(source, &["rev-list", "--all", "-n", "1"], 128)?
                    .trim()
                    .is_empty()
                {
                    return Err(e);
                }
            }
        }
    }
    let trees = data.join("trees");
    real_directory(&trees)?;
    if fs::canonicalize(&trees)
        .map_err(error)?
        .starts_with(fs::canonicalize(source).map_err(error)?)
    {
        return Err("Choose a project outside the app data folder.".into());
    }
    let tmp = tempfile::tempdir_in(&trees).map_err(error)?;
    let sha = indexed_copy(source, tmp.path())?;
    let id = format!("folder-{sha}");
    let saved = trees.join(&id);
    if !saved.try_exists().map_err(error)? {
        fs::rename(tmp.path(), &saved).map_err(error)?;
        let _ = tmp.keep();
    }
    real_directory(&saved)?;
    Ok(id)
}

pub(super) fn checkout(dest: &Path, id: &str) -> Result<(), String> {
    let sha = id
        .strip_prefix("folder-")
        .filter(|s| valid_sha(s))
        .ok_or("Invalid snapshot ID")?;
    let parent = dest.parent().ok_or("Missing folder workspace")?;
    real_directory(parent)?;
    let source = parent.join(id);
    real_directory(&source)?;
    fs::create_dir(dest).map_err(error)?;
    if indexed_copy(&source, dest)? != sha {
        return Err("Folder snapshot has changed. Start a fresh run.".into());
    }
    Ok(())
}

pub(super) fn baseline(dir: &Path) -> Result<String, String> {
    if !has_git(dir)? {
        return Err("Missing workspace index.".into());
    }
    if dir.join(".git").is_file() {
        return Ok("HEAD".into()); // linked worktree
    }
    let marker = dir.join(MARKER);
    let sha = read_text(&marker).map_err(|_| "Missing folder snapshot identity.")?;
    if !valid_sha(&sha) {
        return Err("Invalid folder snapshot identity.".into());
    }
    Ok(sha)
}
