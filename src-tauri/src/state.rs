use std::sync::Arc;
use tokio::sync::Mutex;

use crate::db::embedded::EmbeddedPostgresManager;
use crate::db::postgres::DbConnection;
use crate::olap::models::{CubeConfig, SchemaInfo};

/// Shared query/schema/cube state managed by Tauri across all IPC commands.
#[derive(Default)]
pub struct AppState {
    pub connection: Option<DbConnection>,
    pub schema: Option<SchemaInfo>,
    pub cube_config: Option<CubeConfig>,
}

pub type SharedState = Arc<Mutex<AppState>>;
pub type SharedEmbeddedPg = Arc<Mutex<EmbeddedPostgresManager>>;
