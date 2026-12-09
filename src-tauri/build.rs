/// Every command the app registers (src/lib.rs, generate_handler!). Listing them makes Tauri check
/// each call against the calling window's capability file (capabilities/default.json for the main
/// window, capabilities/widgets.json for widgets); without this list any window may call any command.
const COMMANDS: &[&str] = &[
    "db_execute",
    "db_select",
    "db_batch",
    "db_backup",
    "db_backups",
    "db_restore",
    "db_info",
    "open_data_folder",
    "tray_update",
    "lock_status",
    "lock_enable",
    "lock_change_pin",
    "lock_disable",
    "lock_set_biometric",
    "lock_now",
    "lock_unlock_pin",
    "lock_unlock_biometric",
    "lock_forgot_pin",
    "widget_save",
    "set_keep_in_tray",
    "show_main_window",
    "quit_app",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("failed to run tauri-build");
}
