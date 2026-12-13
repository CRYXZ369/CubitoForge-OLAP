use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Unified backend error type for CubitoForge OLAP.
#[derive(Debug, Error)]
pub enum OlapError {
    #[error("No hay ninguna base de datos conectada. Carga un archivo .sql o conéctate a PostgreSQL.")]
    NotConnected,

    #[error("No hay configuración de cubo activa.")]
    NoCubeConfig,

    #[error("Error de archivo: {0}")]
    Io(#[from] std::io::Error),

    #[error("Error de PostgreSQL embebido: {0}")]
    EmbeddedPostgres(String),

    #[error("Error de PostgreSQL: {}", format_postgres_error(.0))]
    Postgres(#[from] tokio_postgres::Error),

    #[error("Error de sintaxis o validación SQL: {0}")]
    SqlValidation(String),

    #[error("Configuración de cubo inválida: {0}")]
    InvalidConfig(String),
}

/// Extracts detailed PostgreSQL `DbError` message, detail, hint, and position instead of opaque `"db error"`.
pub fn format_postgres_error(err: &tokio_postgres::Error) -> String {
    if let Some(db) = err.as_db_error() {
        let mut msg = db.message().to_string();
        if let Some(detail) = db.detail() {
            msg.push_str(&format!(" — Detalle: {detail}"));
        }
        if let Some(hint) = db.hint() {
            msg.push_str(&format!(" — Sugerencia: {hint}"));
        }
        if let Some(tokio_postgres::error::ErrorPosition::Original(pos)) = db.position() {
            msg.push_str(&format!(" (posición {pos})"));
        }
        msg
    } else {
        err.to_string()
    }
}

/// Parameters for connecting to an external or local PostgreSQL server.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PostgresConnectionParams {
    pub uri: Option<String>,
    pub host: Option<String>,
    pub port: Option<u16>,
    pub database: Option<String>,
    pub user: Option<String>,
    pub password: Option<String>,
}

/// Metadata for a single column in a PostgreSQL table or view.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnInfo {
    pub name: String,
    pub data_type: String,
    pub udt_name: String,
    pub is_nullable: bool,
    pub is_primary_key: bool,
}

/// Metadata for a foreign key constraint between tables.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ForeignKeyInfo {
    pub constraint_name: String,
    pub from_schema: String,
    pub from_table: String,
    pub from_column: String,
    pub to_schema: String,
    pub to_table: String,
    pub to_column: String,
}

/// Metadata for a database table, view, or materialized view.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableInfo {
    pub schema: String,
    pub name: String,
    pub rel_kind: String,
    pub row_estimate: i64,
    pub columns: Vec<ColumnInfo>,
    pub foreign_keys: Vec<ForeignKeyInfo>,
    pub is_fact_candidate: bool,
    pub fact_score: i32,
}

/// Complete introspected database schema.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SchemaInfo {
    pub source_label: String,
    pub database_name: String,
    pub is_embedded: bool,
    pub schemas: Vec<String>,
    pub tables: Vec<TableInfo>,
}

/// Single join step along a foreign key path from the fact table to a dimension level.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub struct JoinStep {
    pub from_schema: String,
    pub from_table: String,
    pub from_column: String,
    pub to_schema: String,
    pub to_table: String,
    pub to_column: String,
}

/// Granularity extraction for DATE/TIMESTAMP columns.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub enum TimePart {
    Year,
    Quarter,
    Month,
    Day,
}

/// One level inside a dimension hierarchy (ordered coarsest -> finest).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HierarchyLevel {
    pub name: String,
    pub column: String,
    pub table_schema: String,
    pub table_name: String,
    pub join_path: Vec<JoinStep>,
    pub time_part: Option<TimePart>,
    pub data_type: String,
}

/// A cube dimension containing one or more navigable hierarchy levels.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DimensionConfig {
    pub id: String,
    pub name: String,
    pub levels: Vec<HierarchyLevel>,
    pub active_level_index: usize,
}

/// Supported OLAP aggregation functions.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum AggregationFn {
    Sum,
    Avg,
    Count,
    Min,
    Max,
}

impl AggregationFn {
    /// Returns the SQL function keyword for this aggregation.
    pub fn as_sql(self) -> &'static str {
        match self {
            Self::Sum => "SUM",
            Self::Avg => "AVG",
            Self::Count => "COUNT",
            Self::Min => "MIN",
            Self::Max => "MAX",
        }
    }
}

/// Numeric measure available on the fact table.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeasureConfig {
    pub id: String,
    pub name: String,
    pub column: String,
    pub data_type: String,
    pub default_agg: AggregationFn,
    pub supported_aggs: Vec<AggregationFn>,
}

/// Axis binding pointing to a dimension and hierarchy level.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AxisAssignment {
    pub dimension_id: String,
    pub level_index: usize,
}

/// Active OLAP cube configuration derived from schema introspection or customized by the user.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CubeConfig {
    pub fact_schema: String,
    pub fact_table: String,
    pub dimensions: Vec<DimensionConfig>,
    pub measures: Vec<MeasureConfig>,
    pub x_axis: Option<AxisAssignment>,
    pub y_axis: Option<AxisAssignment>,
    pub z_axis: Option<AxisAssignment>,
    pub active_measure_id: Option<String>,
    pub active_agg: AggregationFn,
}

/// Slice (1 value) or Dice (>1 values) filter on a dimension level.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SliceDiceFilter {
    pub dimension_id: String,
    pub level_index: Option<usize>,
    pub values: Vec<String>,
}

/// SQL generation mode for the OLAP workbench and query builder.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum SqlQueryMode {
    #[default]
    Standard,
    Cube,
    Rollup,
    PivotFilter,
}

/// Request payload to fetch 3D cube cells and generated SQL.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CubeQueryRequest {
    pub x_axis: Option<AxisAssignment>,
    pub y_axis: Option<AxisAssignment>,
    pub z_axis: Option<AxisAssignment>,
    pub measure_id: Option<String>,
    pub agg: Option<AggregationFn>,
    #[serde(default)]
    pub filters: Vec<SliceDiceFilter>,
    #[serde(default)]
    pub sql_mode: SqlQueryMode,
    pub pivot_column_values: Option<Vec<String>>,
    pub limit: Option<usize>,
}

/// A single aggregated voxel/cell in the 3D OLAP cube.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CubeCell {
    pub x: Option<String>,
    pub y: Option<String>,
    pub z: Option<String>,
    pub value: f64,
    pub count: Option<i64>,
    pub grouping_mask: Option<i64>,
    pub is_subtotal: bool,
}

/// Response returned by `fetch_cube_data`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CubeQueryResponse {
    pub cells: Vec<CubeCell>,
    pub x_labels: Vec<String>,
    pub y_labels: Vec<String>,
    pub z_labels: Vec<String>,
    pub x_title: Option<String>,
    pub y_title: Option<String>,
    pub z_title: Option<String>,
    pub measure_label: String,
    pub generated_sql: String,
    pub mode_sql: String,
    pub min_value: f64,
    pub max_value: f64,
    pub execution_ms: u64,
}

/// Result returned by `execute_custom_sql`, including optional 3D cube projection.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlExecutionResult {
    pub columns: Vec<String>,
    pub column_types: Vec<String>,
    pub rows: Vec<Vec<serde_json::Value>>,
    pub row_count: usize,
    pub statement_kind: String,
    pub mapped_cells: Option<Vec<CubeCell>>,
    pub mapped_x_title: Option<String>,
    pub mapped_y_title: Option<String>,
    pub mapped_z_title: Option<String>,
    pub mapped_measure_title: Option<String>,
    pub execution_ms: u64,
    pub warning: Option<String>,
}

/// Initial payload returned when loading a `.sql` file or connecting to PostgreSQL.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadSourceResponse {
    pub schema: SchemaInfo,
    pub cube_config: CubeConfig,
    pub warnings: Vec<String>,
}
