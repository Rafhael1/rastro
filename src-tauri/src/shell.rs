use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    App, AppHandle, Emitter, Manager, State, WebviewWindowBuilder, WindowEvent,
};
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

/// Menu bar icon and the global quick capture shortcut.
pub fn setup(app: &App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Abrir Rastro", true, None::<&str>)?;
    let capture = MenuItem::with_id(app, "capture", "Captura rápida", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Sair do Rastro", true, None::<&str>)?;
    let mut tray = TrayIconBuilder::with_id("rastro")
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
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;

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

/// The main window calls this after saving. The notes window saves its own files while closing.
#[tauri::command]
pub fn quit_app(app: AppHandle) {
    let Some(notes) = app.get_webview_window("notes") else {
        app.exit(0);
        return;
    };
    let handle = app.clone();
    notes.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            handle.exit(0);
        }
    });
    show_window(&app, "notes");
    if notes.close().is_err() {
        app.exit(0);
    }
}

/// Async because creating a window inside a synchronous command deadlocks on Windows.
#[tauri::command]
pub async fn open_notes(app: AppHandle) -> Result<(), String> {
    if app.get_webview_window("notes").is_none() {
        let config = app
            .config()
            .app
            .windows
            .iter()
            .find(|window| window.label == "notes")
            .ok_or("A janela de notas não está configurada.")?;
        WebviewWindowBuilder::from_config(&app, config)
            .and_then(|window| window.build())
            .map_err(|_| "Não foi possível abrir as notas.")?;
    }
    show_window(&app, "notes");
    Ok(())
}

#[tauri::command]
pub fn capture_shortcut_available(status: State<'_, ShortcutStatus>) -> bool {
    status.0
}
