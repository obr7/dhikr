// ذِكر app: the website inside a native window.
// On Windows (desktop) it adds the PC-only parts: tray icon, close-to-tray,
// start with Windows, remembered size and position, and in-app updates.
// On Android it is just the same interface as a phone app.

#[cfg(desktop)]
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, WindowEvent,
};

/// Show the main window, bring it to the front, and optionally open a page (#morning, #evening…).
#[cfg(desktop)]
fn show_window(app: &AppHandle, page: Option<&str>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        if let Some(page) = page {
            let _ = window.eval(&format!("location.hash = '{page}'"));
        }
    }
}

#[cfg(desktop)]
fn toggle_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if window.is_visible().unwrap_or(false) {
            let _ = window.hide();
        } else {
            show_window(app, None);
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().plugin(tauri_plugin_process::init());

    #[cfg(desktop)]
    let builder = builder
        // A second launch just shows the window that is already running.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_window(app, None);
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--hidden"]),
        ))
        // In-app updates from the GitHub Release (signed).
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            // Started with Windows: stay in the tray until clicked.
            if std::env::args().any(|a| a == "--hidden") {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }

            let morning = MenuItem::with_id(app, "morning", "أذكار الصباح", true, None::<&str>)?;
            let evening = MenuItem::with_id(app, "evening", "أذكار المساء", true, None::<&str>)?;
            let calendar = MenuItem::with_id(app, "calendar", "الجدول", true, None::<&str>)?;
            let separator = PredefinedMenuItem::separator(app)?;
            let quit = MenuItem::with_id(app, "quit", "خروج", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&morning, &evening, &calendar, &separator, &quit])?;

            TrayIconBuilder::with_id("tray")
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("ذِكر")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "morning" => show_window(app, Some("morning")),
                    "evening" => show_window(app, Some("evening")),
                    "calendar" => show_window(app, Some("calendar")),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    // Left click on the tray icon shows or hides the window.
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_window(tray.app_handle());
                    }
                })
                .build(app)?;
            Ok(())
        })
        // Closing the window hides it to the tray; "خروج" in the tray menu quits.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        });

    builder
        .run(tauri::generate_context!())
        .expect("error while running ذِكر");
}
