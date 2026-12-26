#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app_icon;
mod diary;
mod intelligence;
mod openai_profile;
mod reports;
mod shell;
mod subjects;
mod sync;
mod vault;

use tauri::{webview::DownloadEvent, Manager, RunEvent, WebviewWindowBuilder};

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            let directory = app.path().app_data_dir()?;
            std::fs::create_dir_all(&directory)?;
            let path = directory.join("rastro.sqlite3");
            #[cfg(unix)]
            {
                use std::fs::{OpenOptions, Permissions};
                use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};

                OpenOptions::new()
                    .write(true)
                    .create(true)
                    .truncate(false)
                    .mode(0o600)
                    .open(&path)?
                    .set_permissions(Permissions::from_mode(0o600))?;
            }
            let database = diary::Database::open(&path)?;
            database.migrate_openai_profile(&directory.join("openai-profile.json"))?;
            app.manage(database);
            app.manage(intelligence::Intelligence::new()?);
            app.manage(sync::Sync::new());
            WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                .on_download(|webview, event| match event {
                    DownloadEvent::Requested { url, destination } => {
                        url.scheme() == "blob"
                            && webview.path().download_dir().is_ok_and(|directory| {
                                destination.parent() == Some(directory.as_path())
                            })
                    }
                    _ => true,
                })
                .build()?;
            shell::setup(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            diary::load_diary,
            diary::save_diary,
            diary::import_diary,
            intelligence::run_intelligence,
            intelligence::embed_texts,
            intelligence::test_openai_connection,
            openai_profile::get_openai_profile,
            openai_profile::save_openai_profile,
            openai_profile::remove_openai_key,
            reports::load_reports,
            reports::save_report,
            reports::delete_report,
            subjects::load_subjects,
            subjects::save_subjects,
            app_icon::set_app_icon,
            shell::quit_app,
            shell::save_file,
            sync::get_sync_status,
            sync::enable_sync,
            sync::join_sync,
            sync::sync_now,
            sync::notes::sync_notes,
            sync::notes::sync_subjects,
            sync::rotate_sync_key,
            sync::disconnect_sync,
            sync::delete_cloud_data,
            shell::capture_shortcut_available,
            vault::load_vault,
            vault::choose_vault,
            vault::change_vault,
            vault::read_vault_image,
        ])
        .build(tauri::generate_context!())
        .expect("Não foi possível iniciar o Rastro")
        .run(|app, event| {
            // Clicking the Dock icon brings back a main window hidden in the menu bar.
            #[cfg(target_os = "macos")]
            if let RunEvent::Reopen {
                has_visible_windows: false,
                ..
            } = event
            {
                shell::show_window(app, "main");
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}
