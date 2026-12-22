use std::ffi::OsStr;
use std::path::{Component, Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use tauri_plugin_fs::FsExt;

use crate::{command_for, spawn_detached, strip_windows_verbatim_prefix};

/// Validate a path that is about to be opened with the OS default handler.
/// The path is used as a process argument only (never interpolated into a
/// shell string), so this is defense in depth.
pub(crate) fn validated_existing_path(path: &str) -> Result<PathBuf, String> {
    let candidate = PathBuf::from(path);
    if !candidate.exists() {
        return Err("Path not found.".to_string());
    }
    // Canonicalize before handing the path to OS commands so a symlink/junction
    // swapped in between validation and launch cannot redirect the command.
    // On Windows the verbatim `\\?\` prefix returned by canonicalize is
    // stripped because Start-Process/Explorer do not reliably accept it.
    std::fs::canonicalize(&candidate)
        .map(strip_windows_verbatim_prefix)
        .map_err(|error| format!("Cannot resolve path: {error}"))
}

/// Canonicalized vault root registered by the frontend (`register_vault_root`).
/// Paths the webview asks to open, reveal or print are verified to stay inside
/// this root (or the OS temp directory, for print spool files) — lesson
/// documents can carry material paths of unknown origin, so containment is
/// enforced on the Rust side rather than trusting frontend-supplied paths.
static VAULT_ROOT: LazyLock<Mutex<Option<PathBuf>>> = LazyLock::new(|| Mutex::new(None));

#[tauri::command]
pub(crate) fn register_vault_root(path: String) -> Result<(), String> {
    let candidate = PathBuf::from(path.trim());
    if !candidate.is_dir() {
        return Err("Vault path is not a directory.".to_string());
    }
    if contains_parent_dir(&candidate) {
        return Err("Vault path must not contain `..` components.".to_string());
    }
    // A drive/filesystem root is never a meaningful vault and would turn the
    // entire filesystem into an allowed scope.
    if candidate.parent().is_none() {
        return Err("The filesystem root cannot be used as a vault.".to_string());
    }
    let canonical = std::fs::canonicalize(&candidate)
        .map_err(|e| format!("Cannot resolve vault root: {e}"))?;
    if canonical.parent().is_none() {
        return Err("The filesystem root cannot be used as a vault.".into());
    }
    *VAULT_ROOT.lock().map_err(|_| "Vault registry is not accessible.")? = Some(canonical);
    Ok(())
}

/// Check that `path` (which must exist) resolves inside the registered vault
/// root or the OS temp directory. Canonicalization happens before the
/// comparison, so `..` segments, symlinks and Windows case differences are
/// judged against the real on-disk location.
fn is_in_temp_dir(resolved: &Path) -> bool {
    let temp_dir = std::env::temp_dir();
    if resolved.starts_with(&temp_dir) {
        return true;
    }
    if let Ok(canonical_temp) = std::fs::canonicalize(&temp_dir) {
        if resolved.starts_with(canonical_temp) {
            return true;
        }
    }
    false
}

fn is_in_vault_resolved(resolved: &Path) -> bool {
    if let Ok(guard) = VAULT_ROOT.lock() {
        if let Some(root) = guard.as_ref() {
            return resolved.starts_with(root);
        }
    }
    false
}

/// Vault-only containment (open/reveal must never accept `$TEMP` paths).
fn is_in_vault(path: &Path) -> bool {
    match std::fs::canonicalize(path) {
        Ok(resolved) => is_in_vault_resolved(&resolved),
        Err(_) => false,
    }
}

/// Vault or temp containment (print spool files may live in `$TEMP`).
pub(crate) fn is_in_vault_or_temp(path: &Path) -> bool {
    let resolved = match std::fs::canonicalize(path) {
        Ok(canonical) => canonical,
        Err(_) => return false,
    };
    is_in_temp_dir(&resolved) || is_in_vault_resolved(&resolved)
}

/// File types that may be handed to the OS default application from a
/// material link. Executables, scripts, shortcuts and HTML are deliberately
/// excluded: a shared vault must not be able to turn one click into code
/// execution. Unknown types can still be revealed in the file manager.
const OPENABLE_EXTENSIONS: &[&str] = &[
    "pdf", "txt", "md", "markdown", "json", "csv", "tsv", "log", "rtf",
    "odt", "ods", "odp", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "epub",
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif", "tif",
    "tiff", "mp3", "wav", "ogg", "m4a", "flac", "aac", "mp4", "webm", "mov",
    "m4v",
];

fn is_openable_material(path: &Path) -> bool {
    let Ok(metadata) = std::fs::symlink_metadata(path) else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    let Some(extension) = path.extension().and_then(OsStr::to_str) else {
        return false;
    };
    OPENABLE_EXTENSIONS
        .iter()
        .any(|allowed| allowed.eq_ignore_ascii_case(extension))
}

/// Normalized string form of a path for tolerant prefix checks when
/// canonicalization is not available (exotic mounts, subst drives, network
/// paths): separators unified, case-folded, trailing separators trimmed.
#[cfg(windows)]
fn normalized_path_string(path: &Path) -> String {
    path.to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}

#[cfg(not(windows))]
fn normalized_path_string(path: &Path) -> String {
    path.to_string_lossy()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_string()
}

/// Whether `child` (any form) denotes a path at or below `parent` (any form).
/// Used as the fallback when `fs::canonicalize` fails for either side.
fn path_string_below(child: &Path, parent: &Path) -> bool {
    let child_str = normalized_path_string(child);
    let parent_str = normalized_path_string(parent);
    if parent_str.is_empty() {
        return false;
    }
    child_str == parent_str
        || child_str.starts_with(&format!("{parent_str}\\"))
        || child_str.starts_with(&format!("{parent_str}/"))
}

/// Verify that a frontend-supplied vault directory points at the vault that
/// was registered via `register_vault_root`. Used by the subject_db commands,
/// whose target root comes straight from the webview — without this check a
/// commanded `subject_db_delete` could run `remove_dir_all` under any path
/// the webview can name.
pub(crate) fn validated_vault_path(vault_path: &str) -> Result<PathBuf, String> {
    let candidate = PathBuf::from(vault_path.trim());
    if !candidate.is_dir() {
        return Err("Vault path is not a directory.".to_string());
    }
    if contains_parent_dir(&candidate) {
        return Err("Vault path must not contain `..` components.".to_string());
    }

    // `register_vault_root` already stores the canonicalized root. Re-canonicalizing
    // it here would follow a later symlink swap of the vault path itself.
    let root: PathBuf = match VAULT_ROOT.lock() {
        Ok(guard) => match guard.as_ref() {
            Some(root) => root.clone(),
            None => return Err("No vault is registered yet.".to_string()),
        },
        Err(_) => return Err("Vault registry is not accessible.".to_string()),
    };

    // Preferred: judge against the canonicalized on-disk location (defeats
    // `..` segments and symlinks). Fallback: normalized string prefixes, so
    // setups where canonicalize fails keep working.
    let resolved = std::fs::canonicalize(&candidate).ok();
    let contained = match &resolved {
        Some(resolved) => resolved == &root,
        None => normalized_path_string(&candidate) == normalized_path_string(&root),
    };
    if !contained {
        return Err("Vault path is outside the registered vault.".to_string());
    }
    Ok(resolved.unwrap_or(candidate))
}

/// Whether a path about to be granted to the webview fs scope stays inside
/// the registered vault root or the OS temp directory. Handles paths that do
/// not exist yet (about to be created): canonicalizes the deepest existing
/// ancestor and requires every remaining component to be a plain name —
/// never `..`, never one containing a path separator.
fn contains_parent_dir(path: &Path) -> bool {
    path.components()
        .any(|component| matches!(component, Component::ParentDir))
}

fn grant_path_contained(path: &Path) -> bool {
    // Never accept a path whose normalization depends on `..`: a string
    // prefix check would otherwise treat `vault\..\..\Windows` as inside the
    // vault even though canonicalization resolves it outside.
    if contains_parent_dir(path) {
        return false;
    }

    let mut base = path.to_path_buf();
    loop {
        if std::fs::symlink_metadata(&base).is_ok() {
            break;
        }
        match (base.parent(), base.file_name()) {
            (Some(parent), Some(name)) => {
                let name_lossy = name.to_string_lossy();
                if name_lossy == ".." || name_lossy.contains('/') || name_lossy.contains('\\') {
                    return false;
                }
                base = parent.to_path_buf();
            }
            _ => return false,
        }
    }

    let temp_dir = std::env::temp_dir();
    if path_below_root(&base, &temp_dir) {
        return true;
    }

    if let Ok(guard) = VAULT_ROOT.lock() {
        if let Some(root) = guard.as_ref() {
            if path_below_root(&base, root) {
                return true;
            }
        }
    }
    false
}

fn is_link_or_reparse_point(path: &Path) -> bool {
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return false;
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return true;
        }
    }
    meta.file_type().is_symlink()
}

/// Containment check for an existing base path against a root: prefer the
/// canonicalized comparison, fall back to normalized string prefixes.
fn path_below_root(base: &Path, root: &Path) -> bool {
    let Ok(resolved) = std::fs::canonicalize(base) else {
        // Never allow string-prefix fallback for a dangling symlink/junction.
        if is_link_or_reparse_point(base) {
            return false;
        }
        // The path does not exist yet. Keep the tolerant fallback, but the
        // caller has already rejected `..` components.
        return path_string_below(base, root);
    };

    let root_canonical = std::fs::canonicalize(root);
    if let Ok(root_canonical) = &root_canonical {
        if resolved.starts_with(root_canonical) {
            return true;
        }
    }
    if resolved.starts_with(root) {
        return true;
    }

    // Only use the string fallback when canonicalization of the root itself
    // failed (exotic mounts). If canonicalization succeeded and showed the
    // path outside the root, do not second-guess it with a string prefix.
    match root_canonical {
        Ok(_) => false,
        Err(_) => path_string_below(&resolved, root),
    }
}

#[tauri::command]
pub(crate) fn allow_fs_scopes(
    window: tauri::Window,
    paths: Vec<String>,
    directory: Option<bool>,
) -> Result<(), String> {
    let scope = window.fs_scope();

    // Validate the entire batch before mutating the scope so a bad entry later
    // in the list can never leave earlier entries partially granted.
    let mut grants: Vec<(PathBuf, Option<PathBuf>)> = Vec::new();
    for raw_path in paths {
        let trimmed = raw_path.trim();
        if trimmed.is_empty() {
            continue;
        }

        let raw = PathBuf::from(trimmed);

        // Containment: the webview may only grant itself paths inside the
        // registered vault (or temp). Arbitrary locations the user picked in
        // a native dialog (PDF export destination, material import source)
        // are recorded in the fs scope automatically by the dialog plugin,
        // so this command no longer needs to grant outside the vault — and
        // therefore no longer can.
        let canonical = std::fs::canonicalize(&raw).unwrap_or_else(|_| raw.clone());
        if !grant_path_contained(&canonical) && !grant_path_contained(&raw) {
            return Err("Path is outside the registered vault.".to_string());
        }
        grants.push((
            raw.clone(),
            if canonical != raw { Some(canonical) } else { None },
        ));
    }

    // Always grant the OS temp directory (used to spool print PDFs). Both the
    // raw and canonical forms are needed because Tauri canonicalizes existing
    // paths but not ones about to be created (macOS: /var -> /private/var).
    let temp_dir = std::env::temp_dir();
    let _ = scope.allow_directory(&temp_dir, true);
    if let Ok(canonical_temp) = std::fs::canonicalize(&temp_dir) {
        let _ = scope.allow_directory(canonical_temp, true);
    }

    // Tauri canonicalizes checked paths when they exist but not when they
    // are about to be created, and scope patterns are never canonicalized.
    // Grant both forms so existing and new files work, including paths that
    // contain symlinked components. An explicit `directory` flag avoids
    // granting not-yet-created directories as files.
    let grant = |path: &Path, is_directory: bool| -> Result<(), String> {
        let result = if is_directory {
            scope.allow_directory(path, true)
        } else {
            scope.allow_file(path)
        };
        result.map_err(|error| format!("Failed to grant file access: {error}"))
    };
    for (raw, canonical) in grants {
        let is_directory = directory.unwrap_or_else(|| raw.is_dir());
        grant(&raw, is_directory)?;
        if let Some(canonical) = canonical {
            grant(&canonical, is_directory)?;
        }
    }

    Ok(())
}

#[tauri::command]
pub(crate) fn open_file_in_default_app(path: String) -> Result<(), String> {
    let target = validated_existing_path(&path)?;
    if !is_in_vault(&target) {
        return Err("Path is outside the vault.".to_string());
    }
    if !is_openable_material(&target) {
        return Err(
            "This file type cannot be opened from TeacherPro. Use Reveal in folder instead."
                .to_string(),
        );
    }
    #[cfg(target_os = "macos")]
    {
        spawn_detached(command_for("open").arg(&target))?;
    }

    #[cfg(target_os = "windows")]
    {
        spawn_detached(
            command_for("powershell")
                .env("TP_OPEN_PATH", &target)
                .args([
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    "Start-Process -FilePath $env:TP_OPEN_PATH",
                ]),
        )?;
    }

    #[cfg(target_os = "linux")]
    {
        spawn_detached(command_for("xdg-open").arg(&target))?;
    }

    Ok(())
}

#[tauri::command]
pub(crate) fn reveal_item_in_file_manager(path: String) -> Result<(), String> {
    let target = validated_existing_path(&path)?;
    if !is_in_vault(&target) {
        return Err("Path is outside the vault.".to_string());
    }
    tauri_plugin_opener::reveal_item_in_dir(&target).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::{
        contains_parent_dir, is_in_vault, is_in_vault_or_temp, is_openable_material,
        path_below_root, validated_existing_path,
    };
    use std::path::Path;

    #[test]
    fn missing_paths_are_rejected() {
        assert!(validated_existing_path("/definitely/not/here").is_err());
    }

    #[test]
    fn parent_directory_components_are_rejected() {
        assert!(contains_parent_dir(Path::new("../etc")));
        assert!(contains_parent_dir(Path::new("vault/../Windows")));
        assert!(!contains_parent_dir(Path::new("vault/sub/file.pdf")));
    }

    #[test]
    fn temp_paths_are_allowed_for_printing_but_not_open_or_reveal() {
        let dir = tempfile::tempdir().expect("temp dir");
        let pdf_path = dir.path().join("spool.pdf");
        std::fs::write(&pdf_path, b"%PDF-1.4").expect("write pdf");
        assert!(!is_in_vault(&pdf_path));
        assert!(is_in_vault_or_temp(&pdf_path));
    }

    #[test]
    fn executable_materials_are_not_openable() {
        let dir = tempfile::tempdir().expect("temp dir");
        let pdf_path = dir.path().join("lesson.pdf");
        let exe_path = dir.path().join("lesson.exe");
        let cmd_path = dir.path().join("lesson.cmd");
        let svg_path = dir.path().join("diagram.svg");
        std::fs::File::create(&pdf_path).expect("create pdf");
        std::fs::File::create(&exe_path).expect("create exe");
        std::fs::File::create(&cmd_path).expect("create cmd");
        std::fs::File::create(&svg_path).expect("create svg");

        assert!(is_openable_material(&pdf_path));
        assert!(!is_openable_material(&exe_path));
        assert!(!is_openable_material(&cmd_path));
        // Browsers execute scripts in a top-level SVG, so it must be previewed
        // in-app (<img>) or revealed, never handed to the OS default handler.
        assert!(!is_openable_material(&svg_path));
        assert!(!is_openable_material(dir.path()));
    }

    #[test]
    fn dangling_links_are_not_treated_as_inside_root() {
        let dir = tempfile::tempdir().expect("temp dir");
        let root = dir.path().join("vault");
        let target = dir.path().join("ephemeral-target");
        std::fs::create_dir(&root).expect("create root");
        std::fs::create_dir(&target).expect("create target");

        let link = root.join("dangling");
        #[cfg(unix)]
        std::os::unix::fs::symlink(&target, &link).expect("create symlink");
        #[cfg(windows)]
        {
            let output = std::process::Command::new("cmd")
                .args(["/C", "mklink", "/J"])
                .arg(link.to_string_lossy().replace('/', "\\"))
                .arg(target.to_string_lossy().replace('/', "\\"))
                .output()
                .expect("create junction");
            assert!(output.status.success());
        }

        // Remove the target so the link becomes dangling: canonicalize fails,
        // so path_below_root must reject it rather than using string fallback.
        std::fs::remove_dir(&target).expect("remove target");
        assert!(!path_below_root(&link, &root));
    }
}
