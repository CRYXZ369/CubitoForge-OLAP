use std::path::PathBuf;
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::db::postgres::{connect_with_params, DbConnection};
use crate::olap::introspector::{build_default_cube_config, introspect_schema};
use crate::olap::models::{
    CubeConfig, CubeQueryRequest, CubeQueryResponse, LoadSourceResponse, OlapError,
    PostgresConnectionParams, SqlExecutionResult,
};
use crate::olap::query_builder::{
    execute_cube_query, execute_custom_sql as run_custom_sql,
    fetch_dimension_values as query_dimension_values,
};
use crate::state::{SharedEmbeddedPg, SharedState};

const DEMO_SQL: &str = include_str!("../../examples/librerias_atenea_olap.sql");

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LoadingProgress {
    stage: String,
    percent: u8,
}

fn emit_progress(app: &AppHandle, stage: &str, percent: u8) {
    let _ = app.emit(
        "loading-progress",
        LoadingProgress {
            stage: stage.to_string(),
            percent,
        },
    );
}

async fn finalize_connection(
    app: &AppHandle,
    conn: DbConnection,
    warnings: Vec<String>,
    state: &State<'_, SharedState>,
) -> Result<LoadSourceResponse, String> {
    emit_progress(
        app,
        "Analizando esquema OLAP (hechos, dimensiones y jerarquías)...",
        85,
    );

    let schema = introspect_schema(
        &conn.client,
        conn.source_label.clone(),
        conn.database_name.clone(),
        conn.is_embedded,
    )
    .await
    .map_err(|e| e.to_string())?;

    let cube_config = build_default_cube_config(&schema, None).map_err(|e| e.to_string())?;

    {
        let mut guard = state.lock().await;
        guard.connection = Some(conn);
        guard.schema = Some(schema.clone());
        guard.cube_config = Some(cube_config.clone());
    }

    emit_progress(app, "Cubo listo", 100);

    Ok(LoadSourceResponse {
        schema,
        cube_config,
        warnings,
    })
}

/// Loads the built-in Atenea Enterprise DW demo into local PostgreSQL in one click.
#[tauri::command]
pub async fn load_demo_cube(
    app: AppHandle,
    state: State<'_, SharedState>,
    embedded_pg: State<'_, SharedEmbeddedPg>,
) -> Result<LoadSourceResponse, String> {
    // Drop previous connection first so DROP DATABASE WITH (FORCE) never waits on client sockets.
    {
        let mut guard = state.lock().await;
        guard.connection = None;
    }

    emit_progress(&app, "Preparando Data Warehouse Demo...", 5);

    let (conn, warnings) = {
        let mut pg_guard = embedded_pg.lock().await;
        pg_guard
            .load_sql_content_with_progress(
                DEMO_SQL,
                "Demo DW · Atenea Enterprise",
                |stage, pct| emit_progress(&app, stage, pct),
            )
            .await
            .map_err(|e| e.to_string())?
    };

    finalize_connection(&app, conn, warnings, &state).await
}

/// Loads a raw `.sql` file into an isolated local PostgreSQL database and introspects its OLAP schema.
#[tauri::command]
pub async fn load_sql_file(
    app: AppHandle,
    path: String,
    state: State<'_, SharedState>,
    embedded_pg: State<'_, SharedEmbeddedPg>,
) -> Result<LoadSourceResponse, String> {
    let sql_path = PathBuf::from(&path);
    if !sql_path.exists() {
        return Err(format!("El archivo no existe: {path}"));
    }

    {
        let mut guard = state.lock().await;
        guard.connection = None;
    }

    emit_progress(&app, "Preparando script SQL...", 5);

    let (conn, warnings) = {
        let mut pg_guard = embedded_pg.lock().await;
        pg_guard
            .load_sql_file_with_progress(&sql_path, |stage, pct| emit_progress(&app, stage, pct))
            .await
            .map_err(|e| e.to_string())?
    };

    finalize_connection(&app, conn, warnings, &state).await
}

/// Connects to an external or local PostgreSQL server and introspects its OLAP schema.
#[tauri::command]
pub async fn connect_postgres(
    app: AppHandle,
    params: PostgresConnectionParams,
    state: State<'_, SharedState>,
) -> Result<LoadSourceResponse, String> {
    emit_progress(&app, "Conectando al servidor PostgreSQL...", 30);

    let conn = connect_with_params(&params)
        .await
        .map_err(|e| e.to_string())?;

    finalize_connection(&app, conn, Vec::new(), &state).await
}

/// Returns the active `CubeConfig` cached in application state.
#[tauri::command]
pub async fn get_cube_config(state: State<'_, SharedState>) -> Result<CubeConfig, String> {
    let guard = state.lock().await;
    guard
        .cube_config
        .clone()
        .ok_or_else(|| OlapError::NoCubeConfig.to_string())
}

/// Updates the active `CubeConfig` (rebuilding dimensions/measures if the fact table changed).
#[tauri::command]
pub async fn update_cube_config(
    config: CubeConfig,
    state: State<'_, SharedState>,
) -> Result<CubeConfig, String> {
    let mut guard = state.lock().await;

    let updated = if let Some(ref schema) = guard.schema {
        let changed = guard
            .cube_config
            .as_ref()
            .map(|prev| {
                prev.fact_schema != config.fact_schema || prev.fact_table != config.fact_table
            })
            .unwrap_or(false);

        if changed {
            build_default_cube_config(schema, Some((&config.fact_schema, &config.fact_table)))
                .map_err(|e| e.to_string())?
        } else {
            config
        }
    } else {
        config
    };

    guard.cube_config = Some(updated.clone());
    Ok(updated)
}

/// Queries 3D OLAP cube cells and generates readable SQL for the requested mode.
#[tauri::command]
pub async fn fetch_cube_data(
    request: CubeQueryRequest,
    state: State<'_, SharedState>,
) -> Result<CubeQueryResponse, String> {
    let (client, config) = {
        let guard = state.lock().await;
        let conn = guard
            .connection
            .as_ref()
            .ok_or_else(|| OlapError::NotConnected.to_string())?;
        let cfg = guard
            .cube_config
            .as_ref()
            .ok_or_else(|| OlapError::NoCubeConfig.to_string())?;
        (conn.client.clone(), cfg.clone())
    };

    execute_cube_query(&client, &config, &request)
        .await
        .map_err(|e| e.to_string())
}

/// Returns distinct sorted member values for a dimension level (used for Slice/Dice filters).
#[tauri::command]
pub async fn fetch_dimension_values(
    dimension_id: String,
    level_index: Option<usize>,
    state: State<'_, SharedState>,
) -> Result<Vec<String>, String> {
    let (client, config) = {
        let guard = state.lock().await;
        let conn = guard
            .connection
            .as_ref()
            .ok_or_else(|| OlapError::NotConnected.to_string())?;
        let cfg = guard
            .cube_config
            .as_ref()
            .ok_or_else(|| OlapError::NoCubeConfig.to_string())?;
        (conn.client.clone(), cfg.clone())
    };

    query_dimension_values(&client, &config, &dimension_id, level_index)
        .await
        .map_err(|e| e.to_string())
}

/// Validates and executes a user-written PostgreSQL query, mapping 2-3 axes + metric to 3D cells.
#[tauri::command]
pub async fn execute_custom_sql(
    sql: String,
    state: State<'_, SharedState>,
) -> Result<SqlExecutionResult, String> {
    let client = {
        let guard = state.lock().await;
        guard
            .connection
            .as_ref()
            .ok_or_else(|| OlapError::NotConnected.to_string())?
            .client
            .clone()
    };

    run_custom_sql(&client, &sql)
        .await
        .map_err(|e| e.to_string())
}
