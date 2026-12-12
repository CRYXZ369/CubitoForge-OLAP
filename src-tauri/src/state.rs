use std::sync::Arc;
use tokio::sync::Mutex;

use crate::db::embedded::EmbeddedPostgresManager;
use crate::db::postgres::DbConnection;
use crate::olap::models::{CubeConfig, SchemaInfo};

/// Shared application state managed by Tauri across all IPC commands.
pub struct AppState {
    pub embedded_pg: EmbeddedPostgresManager,
    pub connection: Option<DbConnection>,
    pub schema: Option<SchemaInfo>,
    pub cube_config: Option<CubeConfig>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            embedded_pg: EmbeddedPostgresManager::new(),
            connection: None,
            schema: None,
            cube_config: None,
        }
    }
}

pub type SharedState = Arc<Mutex<AppState>>;
