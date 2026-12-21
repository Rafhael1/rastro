//! App icon that follows the palette chosen in the settings.

use tauri::AppHandle;

/// Same names as the options of `#color-palette` in `index.html`.
fn palette_icon(palette: &str) -> Result<&'static [u8], String> {
    Ok(match palette {
        "nanquim" => include_bytes!("../icons/palettes/nanquim.png"),
        "terracota" => include_bytes!("../icons/palettes/terracota.png"),
        "oceano" => include_bytes!("../icons/palettes/oceano.png"),
        "floresta" => include_bytes!("../icons/palettes/floresta.png"),
        "lavanda" => include_bytes!("../icons/palettes/lavanda.png"),
        "ambar" => include_bytes!("../icons/palettes/ambar.png"),
        "cereja" => include_bytes!("../icons/palettes/cereja.png"),
        "petroleo" => include_bytes!("../icons/palettes/petroleo.png"),
        "grafite" => include_bytes!("../icons/palettes/grafite.png"),
        _ => return Err(format!("Paleta desconhecida: {palette}.")),
    })
}

/// Shows the icon of the palette in the Dock while the app runs.
#[cfg(target_os = "macos")]
#[tauri::command]
pub fn set_app_icon(app: AppHandle, palette: String) -> Result<(), String> {
    use objc2::{AllocAnyThread, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::NSData;

    let bytes = palette_icon(&palette)?;
    app.run_on_main_thread(move || {
        let mtm = MainThreadMarker::new().expect("run_on_main_thread runs on the main thread");
        let image = NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(bytes))
            .expect("palette icons are valid PNG files");
        // SAFETY: called on the main thread with a valid image.
        unsafe { NSApplication::sharedApplication(mtm).setApplicationIconImage(Some(&image)) };
    })
    .map_err(|error| format!("Não foi possível trocar o ícone: {error}"))
}

/// Shows the icon of the palette in the taskbar of the main window.
#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn set_app_icon(app: AppHandle, palette: String) -> Result<(), String> {
    use tauri::{image::Image, Manager};

    let icon = Image::from_bytes(palette_icon(&palette)?).map_err(|error| error.to_string())?;
    app.get_webview_window("main")
        .ok_or("A janela principal não está aberta.")?
        .set_icon(icon)
        .map_err(|error| format!("Não foi possível trocar o ícone: {error}"))
}

#[cfg(test)]
mod tests {
    use super::palette_icon;

    #[test]
    fn every_palette_option_has_an_icon() {
        let html = include_str!("../../index.html");
        let select = &html[html.find(r#"<select id="color-palette">"#).unwrap()..];
        let select = &select[..select.find("</select>").unwrap()];
        let options: Vec<&str> = select
            .split(r#"<option value=""#)
            .skip(1)
            .map(|option| &option[..option.find('"').unwrap()])
            .collect();
        assert_eq!(options.len(), 9);
        for palette in options {
            assert!(palette_icon(palette).is_ok(), "{palette}");
        }
        assert!(palette_icon("inexistente").is_err());
    }
}
