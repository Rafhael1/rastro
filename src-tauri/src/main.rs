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
            app.manage(diary::Database::open(&directory.join("rastro.sqlite3"))?);
            app.manage(intelligence::Intelligence::new()?);
            app.manage(openai_profile::ProfileStore::new(
                app.config().identifier.clone(),
            ));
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
