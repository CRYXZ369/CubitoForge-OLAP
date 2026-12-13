pub mod commands;
pub mod db;
pub mod olap;
pub mod state;

use std::io::Write;
use std::sync::Arc;
use tauri::Manager;
use tokio::sync::Mutex;

use state::{AppState, SharedState};

fn install_panic_logger() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let log_path = std::env::temp_dir().join("cubitoforge-crash.log");
        if let Ok(mut file) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log_path)
        {
            let _ = writeln!(file, "PANIC: {info}");
        }
        previous(info);
    }));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    install_panic_logger();
    let shared_state: SharedState = Arc::new(Mutex::new(AppState::default()));

    let app = tauri::Builder::default()
        .manage(shared_state)
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            commands::load_demo_cube,
            commands::load_sql_file,
            commands::connect_postgres,
            commands::get_cube_config,
            commands::update_cube_config,
            commands::fetch_cube_data,
            commands::fetch_dimension_values,
            commands::execute_custom_sql,
        ])
        .build(tauri::generate_context!())
        .expect("error while building CubitoForge OLAP");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            let shared = app_handle.state::<SharedState>().inner().clone();
            tauri::async_runtime::block_on(async move {
                let mut guard = shared.lock().await;
                guard.embedded_pg.shutdown().await;
            });
        }
    });
}
