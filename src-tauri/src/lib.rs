pub mod commands;
pub mod db;
pub mod olap;
pub mod state;

use std::sync::Arc;
use tokio::sync::Mutex;

use state::{AppState, SharedState};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let shared_state: SharedState = Arc::new(Mutex::new(AppState::default()));

    tauri::Builder::default()
        .manage(shared_state)
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            commands::load_sql_file,
            commands::connect_postgres,
            commands::get_cube_config,
            commands::update_cube_config,
            commands::fetch_cube_data,
            commands::fetch_dimension_values,
            commands::execute_custom_sql,
        ])
        .run(tauri::generate_context!())
        .expect("error while running CubitoForge OLAP");
}
