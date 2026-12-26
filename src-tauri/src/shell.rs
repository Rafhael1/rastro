use tauri::{
    image::Image,
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    App, AppHandle, Emitter, Manager, State, WebviewWindow, Wry,
};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

const CAPTURE_SHORTCUT: &str = "CommandOrControl+Shift+Space";

pub struct ShortcutStatus(bool);

pub fn show_window(app: &AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// On macOS a template image, which the menu bar tints to match its appearance.
#[cfg(target_os = "macos")]
fn with_tray_icon(tray: TrayIconBuilder<Wry>, _: &App) -> tauri::Result<TrayIconBuilder<Wry>> {
    Ok(tray.icon_templated(Image::from_bytes(include_bytes!("../icons/tray.png"))?))
}

#[cfg(not(target_os = "macos"))]
fn with_tray_icon(tray: TrayIconBuilder<Wry>, app: &App) -> tauri::Result<TrayIconBuilder<Wry>> {
    Ok(tray.icon(app.default_window_icon().expect("tauri.conf.json lists the app icons").clone()))
}

/// Menu bar icon and the global quick capture shortcut.
pub fn setup(app: &App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Abrir Rastro", true, None::<&str>)?;
    let capture = MenuItem::with_id(app, "capture", "Captura rápida", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Sair do Rastro", true, None::<&str>)?;
    with_tray_icon(TrayIconBuilder::with_id("rastro"), app)?
        .menu(&Menu::with_items(app, &[&open, &capture, &quit])?)
        .tooltip("Rastro")
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_window(app, "main"),
            "capture" => show_window(app, "capture"),
            // The main window saves pending changes before calling quit_app.
            "quit" => {
                let _ = app.emit_to("main", "rastro:quit", ());
            }
            _ => {}
        })
        .build(app)?;

    let registered = app
        .global_shortcut()
        .on_shortcut(CAPTURE_SHORTCUT, |app, _, event| {
            if event.state == ShortcutState::Pressed {
                show_window(app, "capture");
            }
        })
        .is_ok();
    app.manage(ShortcutStatus(registered));
    Ok(())
}

#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
pub fn capture_shortcut_available(status: State<'_, ShortcutStatus>) -> bool {
    status.0
}

/// Asks where to save a text file. The interface suggests only the name. `false` when cancelled.
#[tauri::command]
pub async fn save_file(window: WebviewWindow, name: String, text: String) -> Result<bool, String> {
    let Some(file) = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_file_name(name)
        .blocking_save_file()
    else {
        return Ok(false);
    };
    file.into_path()
        .ok()
        .and_then(|path| std::fs::write(path, text).ok())
        .map(|()| true)
        .ok_or_else(|| "Não foi possível salvar o arquivo neste local.".into())
}
