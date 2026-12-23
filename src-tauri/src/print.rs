#[cfg(any(target_os = "macos", target_os = "linux", test))]
use std::path::Path;
use std::path::PathBuf;
#[cfg(any(target_os = "macos", target_os = "linux", test))]
use std::time::Duration;

#[cfg(any(target_os = "macos", target_os = "linux"))]
use crate::spawn_detached;
use crate::command_for;
use crate::fs_scopes::{is_in_vault_or_temp, validated_existing_path};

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

/// Print a PDF through the OS pipeline. Runs on the blocking pool: the
/// PowerShell/`open`/`lpr` invocations and the macOS spool copy all block,
/// and sync Tauri commands would otherwise freeze the main thread.
#[tauri::command]
pub(crate) async fn print_pdf_file(path: String) -> Result<(), String> {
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
            // the job, open the PDF so the user can print it manually. The
            // frontend deletes its own temp copy immediately after this command
            // returns, so hand xdg-open an independently owned spool copy and
            // prune stale copies on startup and before later prints.
            let spool_dir = std::env::temp_dir();
            prune_stale_print_spools_in(&spool_dir, Duration::from_secs(24 * 60 * 60));
            let spool_path = spool_dir.join(format!(
                "teacherpro-print-{}.pdf",
                uuid::Uuid::new_v4()
            ));
            create_private_spool_copy(&target, &spool_path)?;
            if let Err(error) = spawn_detached(command_for("xdg-open").arg(&spool_path)) {
                let _ = std::fs::remove_file(&spool_path);
                return Err(error);
            }
        }
    }

    Ok(())
}

/// Copy the PDF into a freshly created 0600 spool file. `std::fs::copy` would
/// inherit the source file's permissions (often 0644) in world-readable /private/tmp.
#[cfg(any(target_os = "macos", target_os = "linux"))]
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
#[cfg(any(target_os = "macos", target_os = "linux", test))]
pub(crate) fn prune_stale_print_spools_in(dir: &Path, max_age: Duration) {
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

#[cfg(test)]
mod tests {
    use super::{prune_stale_print_spools_in, validated_pdf_path};
    use std::io::Write;

    #[test]
    fn missing_pdf_paths_are_rejected() {
        assert!(validated_pdf_path("/definitely/not/here.pdf").is_err());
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
}
