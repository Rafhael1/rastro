#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod diary;
mod intelligence;
mod openai_profile;

use tauri::{webview::DownloadEvent, Manager, WebviewWindowBuilder};

fn main() {
    tauri::Builder::default()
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
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            diary::load_diary,
            diary::save_diary,
            diary::import_diary,
            intelligence::run_intelligence,
            intelligence::test_openai_connection,
            openai_profile::get_openai_profile,
            openai_profile::save_openai_profile,
            openai_profile::remove_openai_key,
        ])
        .run(tauri::generate_context!())
        .expect("Não foi possível iniciar o Rastro");
}
