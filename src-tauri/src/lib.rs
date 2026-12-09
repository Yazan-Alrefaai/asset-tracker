mod db;
mod lock;
mod tray;
mod widgets;

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Manager, WindowEvent};

/// When true, closing the main window hides it and the app keeps running in the
/// menu bar / tray, so price alerts and widgets keep working.
pub struct UiState {
    keep_in_tray: AtomicBool,
}

#[tauri::command]
fn set_keep_in_tray(state: tauri::State<'_, UiState>, value: bool) {
    state.keep_in_tray.store(value, Ordering::Relaxed);
}

#[tauri::command]
fn show_main_window(app: tauri::AppHandle) {
    tray::show_main(&app);
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        // Must be first: a second launch just brings the running app to the front.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray::show_main(app);
        }))
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .manage(UiState {
            keep_in_tray: AtomicBool::new(true),
        })
        .setup(|app| {
            let state = db::open(app.handle())?;
            // Respect the saved choice from the very first second (before the screens have loaded).
            let keep = state.setting("keepInTray").is_none_or(|v| v.trim() != "false");
            app.state::<UiState>().keep_in_tray.store(keep, Ordering::Relaxed);
            // The app lock lives next to the database; with a PIN set, the app starts locked.
            app.manage(lock::LockState::load(&state.dir()));
            app.manage(state);
            tray::create(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    if window.state::<UiState>().keep_in_tray.load(Ordering::Relaxed) {
                        api.prevent_close();
                        // Closed to the menu bar: lock first, so reopening asks for the PIN.
                        if lock::lock_and_announce(window.app_handle(), &window.state::<lock::LockState>()) {
                            // Hide a moment later, once the lock screen is drawn: a hidden window keeps
                            // its last picture (shown again on reopen and in Mission Control), and that
                            // picture must be the lock screen, never the amounts.
                            let w = window.clone();
                            std::thread::spawn(move || {
                                std::thread::sleep(std::time::Duration::from_millis(300));
                                let _ = w.hide();
                            });
                        } else {
                            let _ = window.hide();
                        }
                    } else {
                        window.app_handle().exit(0);
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            db::db_execute,
            db::db_select,
            db::db_batch,
            db::db_backup,
            db::db_backups,
            db::db_restore,
            db::db_info,
            db::open_data_folder,
            tray::tray_update,
            lock::lock_status,
            lock::lock_enable,
            lock::lock_change_pin,
            lock::lock_disable,
            lock::lock_set_biometric,
            lock::lock_now,
            lock::lock_unlock_pin,
            lock::lock_unlock_biometric,
            lock::lock_forgot_pin,
            widgets::widget_save,
            set_keep_in_tray,
            show_main_window,
            quit_app,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Asset Tracker");

    app.run(|_app, _event| {
        // macOS: clicking the Dock icon brings the hidden main window back.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = _event {
            tray::show_main(_app);
        }
    });
}

#[cfg(test)]
mod tests {
    /// The HTTP plugin reads its options from tauri.conf.json only when the app starts, and it
    /// refuses one it does not know (the app then does not open at all). Without `scopeRedirects`
    /// it checks only the first address of a price request against the allow-list, so a price
    /// host could redirect the request anywhere, such as a router on the home network.
    #[test]
    fn price_requests_are_checked_against_the_allow_list_on_every_redirect() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        // Fails when the block is missing or has an option the plugin does not know.
        let http: tauri_plugin_http::Config =
            serde_json::from_value(conf["plugins"]["http"].clone()).unwrap();
        assert!(http.scope_redirects);
    }
}
