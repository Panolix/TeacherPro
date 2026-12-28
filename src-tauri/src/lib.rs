use std::ffi::OsStr;
#[cfg(target_os = "macos")]
use std::path::Path;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;
use tauri::Emitter;
use tauri::Manager;

mod ai;
mod fs_scopes;
mod print;
mod subject_db;
mod vault_paths;

pub(crate) use fs_scopes::validated_vault_path;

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
pub(crate) fn spawn_detached(command: &mut Command) -> Result<(), String> {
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
pub(crate) fn strip_windows_verbatim_prefix(path: PathBuf) -> PathBuf {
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
            fs_scopes::open_file_in_default_app,
            fs_scopes::reveal_item_in_file_manager,
            fs_scopes::register_vault_root,
            fs_scopes::allow_fs_scopes,
            print::print_pdf_file,
            confirm_close_window,
            cancel_close_window,
            subject_db::subject_db_list,
            subject_db::subject_db_ocr_status,
            subject_db::review::subject_db_ocr_preview,
            subject_db::review::subject_db_apply_ocr,
            subject_db::subject_db_scan_import,
            subject_db::subject_db_reset_preview,
            subject_db::subject_db_add_pdfs,
            subject_db::subject_db_delete_file,
            subject_db::subject_db_lore_preview,
            subject_db::subject_db_import_lore,
            subject_db::lore_bridge::lore_bridge_status,
            subject_db::lore_bridge::lore_bridge_list_books,
            subject_db::lore_bridge::lore_bridge_search,
            subject_db::lore_bridge::open_citation_source,
            subject_db::lore_bridge::resolve_citation_preview_meta,
            subject_db::lore_bridge::read_citation_preview_bytes,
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
            print::prune_stale_print_spools_in(
                Path::new("/private/tmp"),
                Duration::from_secs(24 * 60 * 60),
            );
            #[cfg(target_os = "linux")]
            print::prune_stale_print_spools_in(
                &std::env::temp_dir(),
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
