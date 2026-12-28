//! Shared resumable `.part` HTTP downloader with Range/416 handling and SHA-256 verification.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

const CHUNK_SIZE: usize = 256 * 1024;
const MAX_ATTEMPTS: u32 = 8;

pub(crate) enum PartDownloadOutcome {
    Downloaded,
    AlreadyVerifiedOn416,
}

pub(crate) fn part_path(dest: &Path) -> PathBuf {
    let mut part_name = dest.as_os_str().to_os_string();
    part_name.push(".part");
    PathBuf::from(part_name)
}

pub(crate) fn parse_total_from_range(header: &str) -> Option<u64> {
    // "bytes 100-999/1000" or "bytes */1000"
    let total = header.rsplit('/').next()?.trim();
    total.parse::<u64>().ok()
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &byte in bytes {
        out.push(HEX[(byte >> 4) as usize] as char);
        out.push(HEX[(byte & 0x0f) as usize] as char);
    }
    out
}

pub(crate) fn verify_sha256(
    file: &Path,
    expected: &str,
    cancel: Option<&AtomicBool>,
) -> Result<(), String> {
    use sha2::{Digest, Sha256};

    let expected = expected.trim().to_ascii_lowercase();
    if expected.len() != 64 || !expected.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(format!(
            "pinned SHA-256 is malformed ({} hex chars, expected 64)",
            expected.len()
        ));
    }

    let mut file_handle = std::fs::File::open(file).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 1024 * 1024];
    loop {
        if cancel.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
            return Err("cancelled".into());
        }
        let read = file_handle
            .read(&mut buffer)
            .map_err(|e| format!("Hash read failed: {e}"))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    let actual = hex_encode(&hasher.finalize());
    if actual != expected {
        return Err(format!("expected {expected}, got {actual}"));
    }
    Ok(())
}

pub(crate) fn download_part_with_resume(
    agent: &ureq::Agent,
    url: &str,
    part: &Path,
    size_hint: u64,
    expected_sha256: Option<&str>,
    cancel: Option<&AtomicBool>,
    mut on_progress: impl FnMut(u64, u64),
) -> Result<PartDownloadOutcome, String> {
    let mut attempt: u32 = 0;
    loop {
        attempt += 1;
        if cancel.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
            return Err("cancelled".into());
        }

        let existing = if part.is_file() {
            std::fs::metadata(part).map_err(|e| e.to_string())?.len()
        } else {
            0
        };

        let request = agent.get(url).header("User-Agent", "teacherpro-fetch");
        let request = if existing > 0 {
            request.header("Range", format!("bytes={existing}-"))
        } else {
            request
        };

        let response = match request.call() {
            Ok(response) => response,
            Err(ureq::Error::StatusCode(416)) if existing > 0 => {
                // Server rejected `bytes={existing}-`; either the part file is already
                // complete or it overshot size_hint / failed verification.
                if size_hint > 0 && existing > size_hint {
                    let _ = std::fs::remove_file(part);
                    if attempt >= MAX_ATTEMPTS {
                        return Err("Download failed with HTTP 416 (oversized partial file)".into());
                    }
                    std::thread::sleep(Duration::from_millis(400 * u64::from(attempt.min(4))));
                    continue;
                }
                if let Some(sha) = expected_sha256 {
                    if verify_sha256(part, sha, cancel).is_ok() {
                        return Ok(PartDownloadOutcome::AlreadyVerifiedOn416);
                    }
                    if cancel.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
                        return Err("cancelled".into());
                    }
                    let _ = std::fs::remove_file(part);
                    if attempt >= MAX_ATTEMPTS {
                        return Err(format!(
                            "Download failed after {attempt} attempts (HTTP 416)"
                        ));
                    }
                    std::thread::sleep(Duration::from_millis(400 * u64::from(attempt.min(4))));
                    continue;
                }
                return Ok(PartDownloadOutcome::Downloaded);
            }
            Err(ureq::Error::StatusCode(code)) => {
                if (code == 408 || code == 429 || code >= 500) && attempt < MAX_ATTEMPTS {
                    std::thread::sleep(Duration::from_millis(400 * u64::from(attempt.min(4))));
                    continue;
                }
                return Err(format!("Unexpected HTTP status: {code}"));
            }
            Err(e) => {
                if attempt < MAX_ATTEMPTS {
                    std::thread::sleep(Duration::from_millis(400 * u64::from(attempt.min(4))));
                    continue;
                }
                return Err(format!(
                    "Download request failed after {attempt} attempts: {e}"
                ));
            }
        };

        let status = response.status().as_u16();
        let resumed = status == 206;
        if status == 200 {
            let _ = std::fs::remove_file(part);
        } else if !resumed {
            return Err(format!("Unexpected HTTP status: {status}"));
        }

        let total = response
            .headers()
            .get("content-range")
            .and_then(|v| v.to_str().ok())
            .and_then(parse_total_from_range)
            .or_else(|| {
                response
                    .headers()
                    .get("content-length")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|l| l.parse::<u64>().ok())
                    .map(|len| {
                        if resumed {
                            len.saturating_add(existing)
                        } else {
                            len
                        }
                    })
            })
            .unwrap_or(size_hint);

        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .append(resumed)
            .write(true)
            .truncate(!resumed)
            .open(part)
            .map_err(|e| format!("Failed to open part file: {e}"))?;

        let mut received = if resumed { existing } else { 0 };
        on_progress(received, total);

        let mut reader = response.into_body().into_reader();
        let mut buffer = vec![0u8; CHUNK_SIZE];
        let mut read_error: Option<std::io::Error> = None;
        loop {
            if cancel.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
                drop(file);
                return Err("cancelled".into());
            }
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(read) => {
                    file.write_all(&buffer[..read])
                        .map_err(|e| format!("Write failed: {e}"))?;
                    received += read as u64;
                    on_progress(received, total);
                }
                Err(e) => {
                    read_error = Some(e);
                    break;
                }
            }
        }
        drop(reader);
        drop(file);

        let current = std::fs::metadata(part).map_err(|e| e.to_string())?.len();
        if read_error.is_none() && (total == 0 || current >= total) {
            return Ok(PartDownloadOutcome::Downloaded);
        }
        if attempt >= MAX_ATTEMPTS {
            return match read_error {
                Some(e) => Err(format!(
                    "Download read failed after {attempt} attempts: {e}"
                )),
                None => Err(format!(
                    "Download incomplete after {attempt} attempts ({current}/{total} bytes)"
                )),
            };
        }
        std::thread::sleep(Duration::from_millis(400 * u64::from(attempt.min(4))));
    }
}

pub(crate) struct VerifiedDownload<'a> {
    pub agent: &'a ureq::Agent,
    pub url: &'a str,
    pub size_hint: u64,
    pub part: &'a Path,
    pub dest: &'a Path,
    pub sha: &'a str,
    pub cancel: Option<&'a AtomicBool>,
}

pub(crate) fn finalize_part_file(part: &Path, dest: &Path) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::{
            MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
        };

        let from: Vec<u16> = part
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let to: Vec<u16> = dest
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        // Atomic replace on NTFS: overwrites an existing destination without
        // first deleting it (a crash/failure cannot leave the model missing).
        let replaced = unsafe {
            MoveFileExW(
                from.as_ptr(),
                to.as_ptr(),
                MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
            )
        };
        if replaced == 0 {
            return Err(format!(
                "Failed to finalize {}: {}",
                dest.display(),
                std::io::Error::last_os_error()
            ));
        }
        Ok(())
    }

    #[cfg(not(windows))]
    std::fs::rename(part, dest).map_err(|e| format!("Failed to finalize {}: {e}", dest.display()))
}

pub(crate) fn download_verified_file(
    req: VerifiedDownload<'_>,
    on_progress: impl FnMut(u64, u64),
    mut on_verifying: impl FnMut(),
) -> Result<(), String> {
    let outcome = download_part_with_resume(
        req.agent,
        req.url,
        req.part,
        req.size_hint,
        Some(req.sha),
        req.cancel,
        on_progress,
    )?;

    if req.cancel.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
        return Err("cancelled".into());
    }

    if matches!(outcome, PartDownloadOutcome::Downloaded) {
        on_verifying();
        match verify_sha256(req.part, req.sha, req.cancel) {
            Ok(()) => {}
            Err(e) if e == "cancelled" => return Err("cancelled".into()),
            Err(e) => {
                let _ = std::fs::remove_file(req.part);
                return Err(format!("SHA-256 mismatch: {e}"));
            }
        }
    }

    if req.cancel.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
        return Err("cancelled".into());
    }
    finalize_part_file(req.part, req.dest)
}

#[cfg(test)]
mod tests {
    use super::finalize_part_file;

    #[test]
    fn finalize_part_file_overwrites_existing_destination() {
        let dir = std::env::temp_dir().join(format!(
            "teacherpro_finalize_test_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        let dest = dir.join("model.gguf");
        let part = dir.join("model.gguf.part");
        std::fs::write(&dest, b"stale-old-model").expect("write existing dest");
        std::fs::write(&part, b"fresh-verified-model").expect("write part");

        finalize_part_file(&part, &dest).expect("finalize should overwrite existing file");

        assert!(!part.exists(), "part file should be moved");
        assert_eq!(
            std::fs::read(&dest).expect("read finalized file"),
            b"fresh-verified-model"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
