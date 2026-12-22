use std::ffi::OsStr;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;
use tauri::Emitter;
use tauri::Manager;
use tauri_plugin_fs::FsExt;


mod ai;
mod subject_db;
mod vault_paths;


pub(crate) fn command_for<S: AsRef<OsStr>>(program: S) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(program);

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;

        const CREATE_NO_WINDOW: u32 = 0x08000000;
        command.creation_flags(CREATE_NO_WINDOW);
    }

    command
}

/// Spawn a process without waiting for it, but reap it on a background thread
/// so it does not stay around as a zombie.
fn spawn_detached(command: &mut Command) -> Result<(), String> {
    let mut child = command
        .spawn()
        .map_err(|error| format!("Failed to launch process: {error}"))?;

    std::thread::spawn(move || {
        let _ = child.wait();
    });

    Ok(())
}

/// Strip the `\\?\` verbatim prefix returned by Windows canonicalization where
/// shell-adjacent APIs (Start-Process, Explorer) do not reliably accept it.
fn strip_windows_verbatim_prefix(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let text = path.to_string_lossy();
        if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{rest}"));
        }
        if let Some(rest) = text.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    path
}

/// Validate a path that is about to be opened with the OS default handler.
/// The path is used as a process argument only (never interpolated into a
/// shell string), so this is defense in depth.
fn validated_existing_path(path: &str) -> Result<PathBuf, String> {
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
fn register_vault_root(path: String) -> Result<(), String> {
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
fn is_in_vault_or_temp(path: &Path) -> bool {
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

/// Validate a path that is about to be sent to the OS print pipeline.
/// Must exist and have a `.pdf` extension.
fn validated_pdf_path(path: &str) -> Result<PathBuf, String> {
    let candidate = validated_existing_path(path)?;
    if !candidate.is_file() {
        return Err("Path is not a file.".to_string());
    }

    let is_pdf = candidate
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("pdf"))
        .unwrap_or(false);

    if !is_pdf {
        return Err("Only PDF files can be printed.".to_string());
    }

    Ok(candidate)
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
fn allow_fs_scopes(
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
fn open_file_in_default_app(path: String) -> Result<(), String> {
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

/// Print a PDF through the OS pipeline. Runs on the blocking pool: the
/// PowerShell/`open`/`lpr` invocations and the macOS spool copy all block,
/// and sync Tauri commands would otherwise freeze the main thread.
#[tauri::command]
async fn print_pdf_file(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || print_pdf_file_blocking(&path))
        .await
        .map_err(|error| format!("Print task failed: {error}"))?
}

fn print_pdf_file_blocking(path: &str) -> Result<(), String> {
    let target = validated_pdf_path(path)?;
    if !is_in_vault_or_temp(&target) {
        return Err("Path is outside the vault and the temporary directory.".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        // Preview is sandboxed and cannot read print spool files handed to
        // it through a raw print AppleEvent: the handler fails with error
        // -10000 and Preview reports "couldn't be opened because you don't
        // have permission to view it". Opening the file through
        // LaunchServices (`open -a`) instead hands Preview a sandbox
        // extension for it, after which printing the document works.
        // Spool a copy into /private/tmp first so the path given to Preview
        // is always a stable file. The copy is created 0600 and left in place
        // because Preview reads it while the print dialog is open; stale
        // spool files are pruned on startup and before each print.
        prune_stale_print_spools_in(
            Path::new("/private/tmp"),
            Duration::from_secs(24 * 60 * 60),
        );
        let spool_path = PathBuf::from("/private/tmp").join(format!(
            "teacherpro-print-{}.pdf",
            uuid::Uuid::new_v4()
        ));
        create_private_spool_copy(&target, &spool_path)?;

        let open_status = command_for("open")
            .args(["-a", "Preview"])
            .arg(&spool_path)
            .status()
            .map_err(|error| format!("Failed to open print preview: {error}"))?;
        if !open_status.success() {
            return Err("Failed to open the PDF in Preview.".to_string());
        }

        // Match this exact spool document, never a previous TeacherPro print.
        // The filename is a script argument, not interpolated source code.
        let script = include_str!("../scripts/print-preview.applescript");

        let spool_name = spool_path.file_name().ok_or("Missing print spool filename.")?;
        spawn_detached(command_for("osascript").arg("-e").arg(script).arg(spool_name))?;
    }

    #[cfg(target_os = "windows")]
    {
        // Some Windows PDF handlers do not expose a "Print" shell verb.
        // When that happens, open the file so the user can print manually.
        // The path travels through an environment variable, so PowerShell
        // never parses it as code.
        let print_script = "$ErrorActionPreference='Stop'; Start-Process -FilePath $env:TP_PRINT_PATH -Verb Print -ErrorAction Stop";

        let print_attempt = command_for("powershell")
            .env("TP_PRINT_PATH", &target)
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                print_script,
            ])
            .output()
            .map_err(|error| format!("Failed to run print command: {error}"))?;

        if !print_attempt.status.success() {
            let open_attempt = command_for("powershell")
                .env("TP_PRINT_PATH", &target)
                .args([
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    "Start-Process -FilePath $env:TP_PRINT_PATH",
                ])
                .status()
                .map_err(|error| format!("Failed to print or open file: {error}"))?;

            if !open_attempt.success() {
                let stderr = String::from_utf8_lossy(&print_attempt.stderr);
                let detail = stderr.trim();
                if detail.is_empty() {
                    return Err("Failed to print PDF on Windows.".to_string());
                }
                return Err(format!("Failed to print PDF on Windows: {detail}"));
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        let submitted = command_for("lpr")
            .arg("--")
            .arg(&target)
            .status()
            .map(|status| status.success())
            .unwrap_or(false);
        if !submitted {
            // Match the Windows fallback: when lpr/CUPS is missing or rejected
            // the job, open the PDF so the user can print it manually.
            spawn_detached(command_for("xdg-open").arg(&target))?;
        }
    }

    Ok(())
}

/// Copy the PDF into a freshly created 0600 spool file. `std::fs::copy` would
/// inherit the source file's permissions (often 0644) in world-readable /private/tmp.
#[cfg(target_os = "macos")]
fn create_private_spool_copy(source: &Path, spool_path: &Path) -> Result<(), String> {
    use std::os::unix::fs::OpenOptionsExt;

    let mut input = std::fs::File::open(source)
        .map_err(|error| format!("Failed to spool print file: {error}"))?;
    let mut output = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(spool_path)
        .map_err(|error| format!("Failed to spool print file: {error}"))?;
    std::io::copy(&mut input, &mut output)
        .map_err(|error| format!("Failed to spool print file: {error}"))?;
    Ok(())
}

/// Remove stale TeacherPro print spool files from a temp directory. Only
/// regular files matching `teacherpro-print-<uuid>.pdf` older than `max_age`
/// are removed; failures are ignored (e.g. another user's sticky-bit file).
#[cfg(any(target_os = "macos", test))]
fn prune_stale_print_spools_in(dir: &Path, max_age: Duration) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let now = std::time::SystemTime::now();
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        let Some(id) = name
            .strip_prefix("teacherpro-print-")
            .and_then(|rest| rest.strip_suffix(".pdf"))
        else {
            continue;
        };
        if uuid::Uuid::parse_str(id).is_err() {
            continue;
        }
        let Ok(meta) = std::fs::symlink_metadata(entry.path()) else {
            continue;
        };
        if !meta.file_type().is_file() {
            continue;
        }
        let is_stale = meta
            .modified()
            .ok()
            .and_then(|modified| now.duration_since(modified).ok())
            .is_some_and(|age| age > max_age);
        if is_stale {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

#[tauri::command]
fn reveal_item_in_file_manager(path: String) -> Result<(), String> {
    let target = validated_existing_path(&path)?;
    if !is_in_vault(&target) {
        return Err("Path is outside the vault.".to_string());
    }
    tauri_plugin_opener::reveal_item_in_dir(&target).map_err(|error| error.to_string())
}

/// One-time migration for the app identifier change (`com.pano.temp-app` ->
/// `com.pano.teacherpro`). Earlier releases stored the settings file in a
/// sibling app-data directory, so copy it into the new location on the first
/// launch after the rename. Never overwrites an existing file, which makes it
/// safe to run on every start.
fn migrate_legacy_app_data(app: &tauri::App) {
    const LEGACY_IDENTIFIER: &str = "com.pano.temp-app";
    const SETTINGS_FILE: &str = "teacherpro-settings.json";

    let Ok(new_dir) = app.path().app_data_dir() else {
        return;
    };
    let Some(parent) = new_dir.parent() else {
        return;
    };
    let legacy_dir = parent.join(LEGACY_IDENTIFIER);
    if legacy_dir == new_dir {
        return;
    }

    let legacy_settings = legacy_dir.join(SETTINGS_FILE);
    let new_settings = new_dir.join(SETTINGS_FILE);

    if !legacy_settings.is_file() || new_settings.exists() {
        return;
    }

    if std::fs::create_dir_all(&new_dir).is_ok() {
        let _ = std::fs::copy(&legacy_settings, &new_settings);
    }
}

/// Set by `confirm_close_window` once the webview finished its close flush.
static CLOSE_CONFIRMED: AtomicBool = AtomicBool::new(false);
/// Incremented for every close request / cancellation. A grace timer only
/// acts if it still owns the latest generation, so an old timer cannot close
/// the window after the user cancelled and started another attempt.
static CLOSE_GENERATION: AtomicU64 = AtomicU64::new(0);
/// Wait for renderer acknowledgement, not disk writes or a user's dialog
/// decision. The frontend cancels this watchdog before beginning its flush.
const CLOSE_FLUSH_GRACE: Duration = Duration::from_secs(30);

/// Called by the webview after it flushed pending document saves in response
/// to `app-close-requested`. Destroys the window (destroy does not emit
/// another CloseRequested, so the flush cannot loop).
#[tauri::command]
fn confirm_close_window(app: tauri::AppHandle) -> Result<(), String> {
    CLOSE_GENERATION.fetch_add(1, Ordering::AcqRel);
    CLOSE_CONFIRMED.store(true, Ordering::Release);
    ai::engine::kill_on_exit(&app);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.destroy();
    }
    Ok(())
}

/// Called when the webview decided not to close (for example after a failed
/// save flush). Suppresses the current grace timer without destroying the
/// window; the user can retry the close later.
#[tauri::command]
fn cancel_close_window() {
    CLOSE_GENERATION.fetch_add(1, Ordering::AcqRel);
    CLOSE_CONFIRMED.store(true, Ordering::Release);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            // A second launch should focus the existing window rather than
            // opening another instance against the same vault/SQLite index.
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .on_window_event(|window, event| {
            // Close coordination: the webview first gets a chance to flush
            // pending autosaves, then asks back via `confirm_close_window`
            // (which destroys the window). The grace timer force-closes a
            // hung webview so the window can always be closed.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let generation = CLOSE_GENERATION.fetch_add(1, Ordering::AcqRel) + 1;
                CLOSE_CONFIRMED.store(false, Ordering::Release);
                let _ = window.emit("app-close-requested", ());
                let handle = window.app_handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(CLOSE_FLUSH_GRACE);
                    let still_current = CLOSE_GENERATION.load(Ordering::Acquire) == generation;
                    if still_current && !CLOSE_CONFIRMED.load(Ordering::Acquire) {
                        ai::engine::kill_on_exit(&handle);
                        if let Some(window) = handle.get_webview_window("main") {
                            let _ = window.destroy();
                        }
                    }
                });
            }
        })
        .invoke_handler(tauri::generate_handler![
            open_file_in_default_app,
            reveal_item_in_file_manager,
            register_vault_root,
            allow_fs_scopes,
            print_pdf_file,
            confirm_close_window,
            cancel_close_window,
            subject_db::subject_db_list,
            subject_db::subject_db_scan_import,
            subject_db::subject_db_add_pdfs,
            subject_db::subject_db_delete_file,
            subject_db::subject_db_lore_preview,
            subject_db::subject_db_import_lore,
            subject_db::subject_db_query,
            subject_db::subject_db_delete,
            subject_db::subject_db_cancel_scan,
            ai::embeddings::ai_set_embedder_model,
            ai::embeddings::ai_embedder_models_status,
            ai::embeddings::ai_embedder_download_start,
            ai::embeddings::ai_embedder_download_cancel,
            ai::embeddings::ai_embedder_remove,
            ai::catalog::ai_catalog_info,
            ai::catalog::ai_effective_model,
            ai::engine::ai_engine_status,
            ai::engine::ai_engine_start,
            ai::engine::ai_engine_stop,
            ai::downloader::ai_download_model_start,
            ai::downloader::ai_download_model_progress,
            ai::downloader::ai_download_model_cancel,
            ai::downloader::ai_delete_model,
            ai::downloader::ai_delete_legacy_model,
            ai::client::ai_chat,
            ai::client::ai_chat_cancel,
            ai::client::ai_generate_text_v2,
            ai::client::ai_generate_ready,
            ai::client::ai_count_tokens,
            ai::client::ai_benchmark,
            ai::client::ai_structured,
            ai::engine::ai_select_model,
            ai::engine::ai_selected_model,
            ai::engine::ai_set_selected_model,
            ai::hardware::ai_hardware_info,
            ai::downloader::ai_engine_pack_status,
            ai::downloader::ai_engine_pack_start,
            ai::downloader::ai_engine_pack_cancel,
            ai::downloader::ai_engine_pack_remove,
            ai::reranker::ai_reranker_status,
            ai::reranker::ai_reranker_download_start,
            ai::reranker::ai_reranker_download_cancel,
            ai::reranker::ai_reranker_remove
        ])
        .manage(ai::AiState::new())
        .setup(|app| {
            migrate_legacy_app_data(app);
            #[cfg(target_os = "macos")]
            prune_stale_print_spools_in(
                Path::new("/private/tmp"),
                Duration::from_secs(24 * 60 * 60),
            );

            // AI v3: register the app handle for subject_db (fastembed embeddings).
            subject_db::init_subject_db(app.handle());
            // Pre-warm the cached hardware probe on a background thread so
            // catalog/model commands don't run OS probe tools on the UI thread.
            std::thread::spawn(|| {
                let _ = ai::hardware::cached();
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                ai::engine::kill_on_exit(app);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::{
        contains_parent_dir, is_in_vault, is_in_vault_or_temp, is_openable_material,
        path_below_root, prune_stale_print_spools_in, validated_existing_path,
        validated_pdf_path,
    };
    use std::io::Write;
    use std::path::Path;

    #[test]
    fn missing_paths_are_rejected() {
        assert!(validated_existing_path("/definitely/not/here").is_err());
        assert!(validated_pdf_path("/definitely/not/here.pdf").is_err());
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
    fn pdf_validation_accepts_pdf_files_only() {
        let dir = tempfile::tempdir().expect("temp dir");
        let pdf_path = dir.path().join("lesson.pdf");
        let upper_path = dir.path().join("lesson.PDF");
        let txt_path = dir.path().join("lesson.txt");

        std::fs::File::create(&pdf_path)
            .expect("create pdf")
            .write_all(b"%PDF-1.4")
            .expect("write pdf");
        std::fs::File::create(&upper_path)
            .expect("create upper")
            .write_all(b"%PDF-1.4")
            .expect("write upper");
        std::fs::File::create(&txt_path)
            .expect("create txt")
            .write_all(b"not a pdf")
            .expect("write txt");

        assert!(validated_pdf_path(pdf_path.to_str().unwrap()).is_ok());
        assert!(validated_pdf_path(upper_path.to_str().unwrap()).is_ok());
        assert!(validated_pdf_path(txt_path.to_str().unwrap()).is_err());
        assert!(validated_pdf_path(dir.path().to_str().unwrap()).is_err());
    }

    #[test]
    fn stale_print_spools_are_pruned_without_touching_fresh_files() {
        use std::time::{Duration, SystemTime};

        let dir = tempfile::tempdir().expect("temp dir");
        let stale = dir
            .path()
            .join(format!("teacherpro-print-{}.pdf", uuid::Uuid::new_v4()));
        let fresh = dir
            .path()
            .join(format!("teacherpro-print-{}.pdf", uuid::Uuid::new_v4()));
        let other = dir.path().join("teacherpro-print-not-a-uuid.pdf");
        std::fs::write(&stale, b"old").expect("write stale");
        std::fs::write(&fresh, b"new").expect("write fresh");
        std::fs::write(&other, b"other").expect("write other");

        let old_time = SystemTime::now() - Duration::from_secs(48 * 60 * 60);
        let handle = std::fs::OpenOptions::new()
            .write(true)
            .open(&stale)
            .expect("open stale");
        handle.set_modified(old_time).expect("set old mtime");
        drop(handle);

        prune_stale_print_spools_in(dir.path(), Duration::from_secs(24 * 60 * 60));

        assert!(!stale.exists());
        assert!(fresh.exists());
        assert!(other.exists());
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
