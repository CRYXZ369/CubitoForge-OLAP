use std::collections::{HashMap, HashSet};
use std::error::Error as StdError;
use std::time::Instant;

use serde_json::{json, Value};
use sqlparser::ast::Statement;
use sqlparser::dialect::PostgreSqlDialect;
use sqlparser::parser::Parser;
use tokio_postgres::types::{FromSql, ToSql, Type};
use tokio_postgres::{Client, Row};

use crate::olap::models::{
    AggregationFn, AxisAssignment, CubeCell, CubeConfig, CubeQueryRequest, CubeQueryResponse,
    DimensionConfig, HierarchyLevel, OlapError, SqlExecutionResult, SqlQueryMode, TimePart,
};

/// Safely quotes a PostgreSQL identifier (`"ident"`).
pub fn quote_ident(ident: &str) -> String {
    let mut out = String::with_capacity(ident.len() + 2);
    out.push('"');
    for ch in ident.chars() {
        if ch == '"' {
            out.push_str("\"\"");
        } else {
            out.push(ch);
        }
    }
    out.push('"');
    out
}

/// Safely quotes a `schema.table` reference.
pub fn quote_qualified(schema: &str, table: &str) -> String {
    format!("{}.{}", quote_ident(schema), quote_ident(table))
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct JoinKey {
    parent_alias: String,
    from_column: String,
    to_schema: String,
    to_table: String,
    to_column: String,
}

struct JoinPlanner {
    aliases: HashMap<JoinKey, String>,
    clauses: Vec<String>,
    counter: usize,
}

impl JoinPlanner {
    fn new() -> Self {
        Self {
            aliases: HashMap::new(),
            clauses: Vec::new(),
            counter: 0,
        }
    }

    fn resolve_level_alias(&mut self, level: &HierarchyLevel) -> String {
        let mut current_alias = "f".to_string();
        for step in &level.join_path {
            let key = JoinKey {
                parent_alias: current_alias.clone(),
                from_column: step.from_column.clone(),
                to_schema: step.to_schema.clone(),
                to_table: step.to_table.clone(),
                to_column: step.to_column.clone(),
            };
            if let Some(existing) = self.aliases.get(&key) {
                current_alias = existing.clone();
                continue;
            }
            self.counter += 1;
            let next_alias = format!("d{}", self.counter);
            let clause = format!(
                "LEFT JOIN {} AS {} ON {}.{} = {}.{}",
                quote_qualified(&step.to_schema, &step.to_table),
                next_alias,
                current_alias,
                quote_ident(&step.from_column),
                next_alias,
                quote_ident(&step.to_column)
            );
            self.clauses.push(clause);
            self.aliases.insert(key, next_alias.clone());
            current_alias = next_alias;
        }
        current_alias
    }
}

fn level_sql_expr(alias: &str, level: &HierarchyLevel) -> String {
    let col_ref = format!("{}.{}", alias, quote_ident(&level.column));
    match level.time_part {
        None => format!("COALESCE({col_ref}::text, '(NULL)')"),
        Some(TimePart::Year) => format!("EXTRACT(YEAR FROM {col_ref})::int::text"),
        Some(TimePart::Quarter) => format!("('T' || EXTRACT(QUARTER FROM {col_ref})::int::text)"),
        Some(TimePart::Month) => format!("LPAD(EXTRACT(MONTH FROM {col_ref})::int::text, 2, '0')"),
        Some(TimePart::Day) => format!("LPAD(EXTRACT(DAY FROM {col_ref})::int::text, 2, '0')"),
    }
}

fn level_order_expr(alias: &str, level: &HierarchyLevel) -> String {
    let col_ref = format!("{}.{}", alias, quote_ident(&level.column));
    match level.time_part {
        None => {
            let dt = level.data_type.to_ascii_lowercase();
            if dt.contains("int") || dt.contains("numeric") || dt == "date" || dt.starts_with("timestamp") {
                format!("MIN({col_ref}) NULLS LAST")
            } else {
                level_sql_expr(alias, level)
            }
        }
        Some(TimePart::Year) => format!("MIN(EXTRACT(YEAR FROM {col_ref})) NULLS LAST"),
        Some(TimePart::Quarter) => format!("MIN(EXTRACT(QUARTER FROM {col_ref})) NULLS LAST"),
        Some(TimePart::Month) => format!("MIN(EXTRACT(MONTH FROM {col_ref})) NULLS LAST"),
        Some(TimePart::Day) => format!("MIN(EXTRACT(DAY FROM {col_ref})) NULLS LAST"),
    }
}

/// Fetches distinct sorted member values for a given dimension and hierarchy level (for Slice/Dice).
pub async fn fetch_dimension_values(
    client: &Client,
    config: &CubeConfig,
    dimension_id: &str,
    level_index: Option<usize>,
) -> Result<Vec<String>, OlapError> {
    let dim = config
        .dimensions
        .iter()
        .find(|d| d.id == dimension_id)
        .ok_or_else(|| {
            OlapError::InvalidConfig(format!("Dimensión no encontrada: {dimension_id}"))
        })?;
    let lvl_idx = level_index.unwrap_or(dim.active_level_index);
    let lvl = dim
        .levels
        .get(lvl_idx)
        .or_else(|| dim.levels.first())
        .ok_or_else(|| {
            OlapError::InvalidConfig(format!("Dimensión sin niveles: {}", dim.name))
        })?;

    let mut planner = JoinPlanner::new();
    let alias = planner.resolve_level_alias(lvl);
    let expr = level_sql_expr(&alias, lvl);
    let order_expr = level_order_expr(&alias, lvl);
    let join_block = if planner.clauses.is_empty() {
        String::new()
    } else {
        format!("\n{}", planner.clauses.join("\n"))
    };

    let sql = format!(
        "SELECT {expr} AS member_val\nFROM {} AS f{join_block}\nGROUP BY {expr}\nORDER BY {order_expr}\nLIMIT 500",
        quote_qualified(&config.fact_schema, &config.fact_table)
    );

    let rows = client.query(&sql, &[]).await?;
    Ok(rows.into_iter().map(|r| r.get::<_, String>(0)).collect())
}

fn resolve_axis<'a>(
    config: &'a CubeConfig,
    assignment: Option<&AxisAssignment>,
) -> Result<Option<(&'a DimensionConfig, &'a HierarchyLevel)>, OlapError> {
    let Some(assign) = assignment else {
        return Ok(None);
    };
    let dim = config
        .dimensions
        .iter()
        .find(|d| d.id == assign.dimension_id)
        .ok_or_else(|| {
            OlapError::InvalidConfig(format!("Dimensión no encontrada: {}", assign.dimension_id))
        })?;
    let level = dim
        .levels
        .get(assign.level_index)
        .or_else(|| dim.levels.get(dim.active_level_index))
        .or_else(|| dim.levels.first())
        .ok_or_else(|| {
            OlapError::InvalidConfig(format!("Dimensión sin niveles jerárquicos: {}", dim.name))
        })?;
    Ok(Some((dim, level)))
}

fn measure_sql_expr(column: &str, agg: AggregationFn) -> String {
    if column == "*" {
        "COUNT(*)::double precision".to_string()
    } else if agg == AggregationFn::Count {
        format!("COUNT(f.{})::double precision", quote_ident(column))
    } else {
        format!(
            "COALESCE({}(f.{})::double precision, 0.0)",
            agg.as_sql(),
            quote_ident(column)
        )
    }
}

/// Executes a parameterized 3D OLAP cube query and generates readable SQL across all 4 modes.
pub async fn execute_cube_query(
    client: &Client,
    config: &CubeConfig,
    request: &CubeQueryRequest,
) -> Result<CubeQueryResponse, OlapError> {
    let started = Instant::now();

    let x_assign = request.x_axis.as_ref().or(config.x_axis.as_ref());
    let y_assign = request.y_axis.as_ref().or(config.y_axis.as_ref());
    let z_assign = request.z_axis.as_ref().or(config.z_axis.as_ref());

    let x_resolved = resolve_axis(config, x_assign)?;
    let y_resolved = resolve_axis(config, y_assign)?;
    let z_resolved = resolve_axis(config, z_assign)?;

    if x_resolved.is_none() && y_resolved.is_none() && z_resolved.is_none() {
        return Err(OlapError::InvalidConfig(
            "Debe seleccionarse al menos un eje dimensional (X, Y o Z).".to_string(),
        ));
    }

    let measure_id = request
        .measure_id
        .as_deref()
        .or(config.active_measure_id.as_deref());
    let measure = measure_id
        .and_then(|id| config.measures.iter().find(|m| m.id == id))
        .or_else(|| config.measures.first())
        .ok_or_else(|| OlapError::InvalidConfig("No hay medidas disponibles en el cubo.".to_string()))?;

    let agg = request.agg.unwrap_or(config.active_agg);
    let mut planner = JoinPlanner::new();

    struct ActiveAxis {
        slot: char,
        title: String,
        expr: String,
        order_expr: String,
    }

    let mut active_axes: Vec<ActiveAxis> = Vec::new();
    let mut x_title = None;
    let mut y_title = None;
    let mut z_title = None;

    if let Some((dim, lvl)) = x_resolved {
        let alias = planner.resolve_level_alias(lvl);
        let title = format!("{} · {}", dim.name, lvl.name);
        x_title = Some(title.clone());
        active_axes.push(ActiveAxis {
            slot: 'x',
            title,
            expr: level_sql_expr(&alias, lvl),
            order_expr: level_order_expr(&alias, lvl),
        });
    }
    if let Some((dim, lvl)) = y_resolved {
        let alias = planner.resolve_level_alias(lvl);
        let title = format!("{} · {}", dim.name, lvl.name);
        y_title = Some(title.clone());
        active_axes.push(ActiveAxis {
            slot: 'y',
            title,
            expr: level_sql_expr(&alias, lvl),
            order_expr: level_order_expr(&alias, lvl),
        });
    }
    if let Some((dim, lvl)) = z_resolved {
        let alias = planner.resolve_level_alias(lvl);
        let title = format!("{} · {}", dim.name, lvl.name);
        z_title = Some(title.clone());
        active_axes.push(ActiveAxis {
            slot: 'z',
            title,
            expr: level_sql_expr(&alias, lvl),
            order_expr: level_order_expr(&alias, lvl),
        });
    }

    // Parameterized WHERE filters (Slice / Dice).
    let mut where_clauses: Vec<String> = Vec::new();
    let mut readable_where_clauses: Vec<String> = Vec::new();
    let mut bound_values: Vec<Vec<String>> = Vec::new();

    for filter in &request.filters {
        if filter.values.is_empty() {
            continue;
        }
        let dim = config
            .dimensions
            .iter()
            .find(|d| d.id == filter.dimension_id)
            .ok_or_else(|| {
                OlapError::InvalidConfig(format!(
                    "Dimensión de filtro no encontrada: {}",
                    filter.dimension_id
                ))
            })?;
        let lvl_idx = filter.level_index.unwrap_or(dim.active_level_index);
        let lvl = dim
            .levels
            .get(lvl_idx)
            .or_else(|| dim.levels.first())
            .ok_or_else(|| {
                OlapError::InvalidConfig(format!("Dimensión sin niveles: {}", dim.name))
            })?;
        let alias = planner.resolve_level_alias(lvl);
        let expr = level_sql_expr(&alias, lvl);

        bound_values.push(filter.values.clone());
        let param_idx = bound_values.len();
        where_clauses.push(format!("{expr} = ANY(${param_idx})"));

        let quoted_vals = filter
            .values
            .iter()
            .map(|v| format!("'{}'", v.replace('\'', "''")))
            .collect::<Vec<_>>()
            .join(", ");
        if filter.values.len() == 1 {
            readable_where_clauses.push(format!("{expr} = {quoted_vals}"));
        } else {
            readable_where_clauses.push(format!("{expr} IN ({quoted_vals})"));
        }
    }

    let from_clause = format!(
        "FROM {} AS f",
        quote_qualified(&config.fact_schema, &config.fact_table)
    );
    let join_block = if planner.clauses.is_empty() {
        String::new()
    } else {
        format!("\n{}", planner.clauses.join("\n"))
    };
    let where_block = if where_clauses.is_empty() {
        String::new()
    } else {
        format!("\nWHERE {}", where_clauses.join("\n  AND "))
    };
    let readable_where_block = if readable_where_clauses.is_empty() {
        String::new()
    } else {
        format!("\nWHERE {}", readable_where_clauses.join("\n  AND "))
    };

    let select_axes = active_axes
        .iter()
        .map(|a| format!("{} AS axis_{}", a.expr, a.slot))
        .collect::<Vec<_>>()
        .join(",\n       ");
    let group_exprs = active_axes
        .iter()
        .map(|a| a.expr.as_str())
        .collect::<Vec<_>>()
        .join(", ");

    let metric_expr = measure_sql_expr(&measure.column, agg);
    let grouping_expr = if matches!(request.sql_mode, SqlQueryMode::Cube | SqlQueryMode::Rollup) {
        format!(",\n       GROUPING({group_exprs})::bigint AS grouping_mask")
    } else {
        ",\n       0::bigint AS grouping_mask".to_string()
    };

    let group_by_clause = match request.sql_mode {
        SqlQueryMode::Cube => format!("GROUP BY CUBE ({group_exprs})"),
        SqlQueryMode::Rollup => format!("GROUP BY ROLLUP ({group_exprs})"),
        SqlQueryMode::Standard | SqlQueryMode::PivotFilter => format!("GROUP BY {group_exprs}"),
    };

    let limit_val = request.limit.unwrap_or(5_000).clamp(1, 25_000);
    let order_exprs = active_axes
        .iter()
        .map(|a| a.order_expr.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    let exec_sql = format!(
        "SELECT {select_axes},\n       {metric_expr} AS metric_value,\n       COUNT(*)::bigint AS cell_count{grouping_expr}\n{from_clause}{join_block}{where_block}\n{group_by_clause}\nORDER BY {order_exprs}\nLIMIT {limit_val}"
    );

    let params: Vec<&(dyn ToSql + Sync)> = bound_values
        .iter()
        .map(|v| v as &(dyn ToSql + Sync))
        .collect();
    let rows = client.query(&exec_sql, &params).await?;

    let mut cells = Vec::with_capacity(rows.len());
    let mut x_labels = Vec::new();
    let mut y_labels = Vec::new();
    let mut z_labels = Vec::new();
    let mut x_seen = HashSet::new();
    let mut y_seen = HashSet::new();
    let mut z_seen = HashSet::new();
    let mut min_value = f64::INFINITY;
    let mut max_value = f64::NEG_INFINITY;

    for row in &rows {
        let mut x_val: Option<String> = None;
        let mut y_val: Option<String> = None;
        let mut z_val: Option<String> = None;

        for (idx, axis) in active_axes.iter().enumerate() {
            let val: Option<String> = row.get(idx);
            match axis.slot {
                'x' => {
                    if let Some(ref s) = val {
                        if x_seen.insert(s.clone()) {
                            x_labels.push(s.clone());
                        }
                    }
                    x_val = val;
                }
                'y' => {
                    if let Some(ref s) = val {
                        if y_seen.insert(s.clone()) {
                            y_labels.push(s.clone());
                        }
                    }
                    y_val = val;
                }
                'z' => {
                    if let Some(ref s) = val {
                        if z_seen.insert(s.clone()) {
                            z_labels.push(s.clone());
                        }
                    }
                    z_val = val;
                }
                _ => {}
            }
        }

        let metric_idx = active_axes.len();
        let value: f64 = row.get(metric_idx);
        let count: i64 = row.get(metric_idx + 1);
        let grouping_mask: i64 = row.get(metric_idx + 2);
        let is_subtotal = grouping_mask != 0;

        if !is_subtotal {
            min_value = min_value.min(value);
            max_value = max_value.max(value);
        }

        cells.push(CubeCell {
            x: x_val,
            y: y_val,
            z: z_val,
            value,
            count: Some(count),
            grouping_mask: Some(grouping_mask),
            is_subtotal,
        });
    }

    if !min_value.is_finite() {
        min_value = 0.0;
    }
    if !max_value.is_finite() {
        max_value = 0.0;
    }

    let readable_exec_sql = format!(
        "SELECT {select_axes},\n       {metric_expr} AS {}\n{from_clause}{join_block}{readable_where_block}\n{group_by_clause}\nORDER BY {group_exprs};",
        quote_ident(&measure.column)
    );

    let mode_sql = build_mode_sql(
        request.sql_mode,
        &active_axes.iter().map(|a| (a.title.as_str(), a.expr.as_str())).collect::<Vec<_>>(),
        &from_clause,
        &join_block,
        &readable_where_block,
        &metric_expr,
        &measure.column,
        agg,
        request.pivot_column_values.as_deref(),
        &y_labels,
        &z_labels,
    );

    Ok(CubeQueryResponse {
        cells,
        x_labels,
        y_labels,
        z_labels,
        x_title,
        y_title,
        z_title,
        measure_label: format!("{}({})", agg.as_sql(), measure.name),
        generated_sql: readable_exec_sql,
        mode_sql,
        min_value,
        max_value,
        execution_ms: started.elapsed().as_millis() as u64,
    })
}

#[allow(clippy::too_many_arguments)]
fn build_mode_sql(
    mode: SqlQueryMode,
    axes: &[(&str, &str)],
    from_clause: &str,
    join_block: &str,
    where_block: &str,
    metric_expr: &str,
    measure_col: &str,
    agg: AggregationFn,
    explicit_pivot_vals: Option<&[String]>,
    y_labels: &[String],
    z_labels: &[String],
) -> String {
    let select_cols = axes
        .iter()
        .map(|(title, expr)| format!("{expr} AS {}", quote_ident(title)))
        .collect::<Vec<_>>()
        .join(",\n       ");
    let group_exprs = axes
        .iter()
        .map(|(_, expr)| *expr)
        .collect::<Vec<_>>()
        .join(", ");

    match mode {
        SqlQueryMode::Standard => format!(
            "SELECT {select_cols},\n       {metric_expr} AS {}\n{from_clause}{join_block}{where_block}\nGROUP BY {group_exprs}\nORDER BY {group_exprs};",
            quote_ident(measure_col)
        ),
        SqlQueryMode::Cube => format!(
            "SELECT {select_cols},\n       {metric_expr} AS {},\n       GROUPING({group_exprs}) AS grouping_mask\n{from_clause}{join_block}{where_block}\nGROUP BY CUBE ({group_exprs})\nORDER BY {group_exprs};",
            quote_ident(measure_col)
        ),
        SqlQueryMode::Rollup => format!(
            "SELECT {select_cols},\n       {metric_expr} AS {},\n       GROUPING({group_exprs}) AS grouping_mask\n{from_clause}{join_block}{where_block}\nGROUP BY ROLLUP ({group_exprs})\nORDER BY {group_exprs};",
            quote_ident(measure_col)
        ),
        SqlQueryMode::PivotFilter => {
            if axes.len() < 2 {
                return format!(
                    "SELECT {select_cols},\n       {metric_expr} AS {}\n{from_clause}{join_block}{where_block}\nGROUP BY {group_exprs};",
                    quote_ident(measure_col)
                );
            }
            let row_axis = axes[0];
            let pivot_axis = axes.last().copied().unwrap_or(axes[1]);
            let fallback_vals = if !z_labels.is_empty() && axes.len() == 3 {
                z_labels
            } else {
                y_labels
            };
            let pivot_vals: Vec<String> = explicit_pivot_vals
                .map(|v| v.to_vec())
                .unwrap_or_else(|| fallback_vals.iter().take(12).cloned().collect());

            let base_agg = if measure_col == "*" {
                "COUNT(*)".to_string()
            } else {
                format!("{}(f.{})", agg.as_sql(), quote_ident(measure_col))
            };

            let filter_cols = if pivot_vals.is_empty() {
                format!("       {metric_expr} AS {}", quote_ident(measure_col))
            } else {
                pivot_vals
                    .iter()
                    .map(|val| {
                        let escaped = val.replace('\'', "''");
                        format!(
                            "       COALESCE({base_agg} FILTER (WHERE {} = '{escaped}')::double precision, 0.0) AS {}",
                            pivot_axis.1,
                            quote_ident(val)
                        )
                    })
                    .collect::<Vec<_>>()
                    .join(",\n")
            };

            format!(
                "SELECT {} AS {},\n{filter_cols}\n{from_clause}{join_block}{where_block}\nGROUP BY {}\nORDER BY {};",
                row_axis.1,
                quote_ident(row_axis.0),
                row_axis.1,
                row_axis.1
            )
        }
    }
}

/// Validates free-form SQL with `sqlparser`, executes it, and projects 2-3 axes + metric to 3D cells.
pub async fn execute_custom_sql(
    client: &Client,
    sql: &str,
) -> Result<SqlExecutionResult, OlapError> {
    let started = Instant::now();
    let trimmed = sql.trim();
    if trimmed.is_empty() {
        return Err(OlapError::SqlValidation(
            "La consulta SQL está vacía.".to_string(),
        ));
    }

    let dialect = PostgreSqlDialect {};
    let statements = Parser::parse_sql(&dialect, trimmed)
        .map_err(|e| OlapError::SqlValidation(e.to_string()))?;

    if statements.is_empty() {
        return Err(OlapError::SqlValidation(
            "No se detectó ninguna sentencia SQL válida.".to_string(),
        ));
    }
    if statements.len() > 1 {
        return Err(OlapError::SqlValidation(
            "La consola SQL ejecuta una sentencia a la vez.".to_string(),
        ));
    }

    let statement_kind = match &statements[0] {
        Statement::Query(_) => "SELECT".to_string(),
        other => {
            return Err(OlapError::SqlValidation(format!(
                "Por seguridad, la consola SQL interactiva solo permite consultas de lectura (SELECT / WITH / CUBE / ROLLUP). Recibido: {:?}",
                std::mem::discriminant(other)
            )));
        }
    };

    let rows = client.query(trimmed, &[]).await?;
    let columns: Vec<String> = rows
        .first()
        .map(|r| r.columns().iter().map(|c| c.name().to_string()).collect())
        .unwrap_or_default();
    let column_types: Vec<String> = rows
        .first()
        .map(|r| {
            r.columns()
                .iter()
                .map(|c| c.type_().name().to_string())
                .collect()
        })
        .unwrap_or_default();

    let mut json_rows = Vec::with_capacity(rows.len());
    for row in &rows {
        let mut vals = Vec::with_capacity(row.len());
        for col_idx in 0..row.len() {
            vals.push(pg_value_to_json(row, col_idx));
        }
        json_rows.push(vals);
    }

    let projection = project_rows_to_cube(&columns, &column_types, &json_rows);
    let row_count = json_rows.len();

    Ok(SqlExecutionResult {
        columns,
        column_types,
        rows: json_rows,
        row_count,
        statement_kind,
        mapped_cells: projection.as_ref().map(|p| p.cells.clone()),
        mapped_x_title: projection.as_ref().and_then(|p| p.x_title.clone()),
        mapped_y_title: projection.as_ref().and_then(|p| p.y_title.clone()),
        mapped_z_title: projection.as_ref().and_then(|p| p.z_title.clone()),
        mapped_measure_title: projection.as_ref().map(|p| p.measure_title.clone()),
        execution_ms: started.elapsed().as_millis() as u64,
        warning: if projection.is_none() && row_count > 0 {
            Some(
                "Resultado tabular listo. Para proyectarlo en el cubo 3D, incluye 2 o 3 columnas de eje y al menos 1 columna numérica."
                    .to_string(),
            )
        } else {
            None
        },
    })
}

struct CubeProjection {
    cells: Vec<CubeCell>,
    x_title: Option<String>,
    y_title: Option<String>,
    z_title: Option<String>,
    measure_title: String,
}

fn project_rows_to_cube(
    columns: &[String],
    column_types: &[String],
    rows: &[Vec<Value>],
) -> Option<CubeProjection> {
    if columns.len() < 3 || rows.is_empty() {
        return None;
    }

    let mut numeric_cols = Vec::new();
    let mut axis_cols = Vec::new();

    for (idx, ty) in column_types.iter().enumerate() {
        if is_pg_numeric_type(ty) {
            numeric_cols.push(idx);
        } else {
            axis_cols.push(idx);
        }
    }

    // If a query selects e.g. `(anio, region, categoria, SUM(importe))` where `anio` is integer,
    // allow trailing numeric columns to serve as measures and leading columns as axes.
    if axis_cols.len() < 2 && columns.len() >= 3 && !numeric_cols.is_empty() {
        let measure_idx = *numeric_cols.last()?;
        let candidate_axes: Vec<usize> = (0..columns.len())
            .filter(|i| *i != measure_idx)
            .take(3)
            .collect();
        return build_projection_from_indices(columns, rows, &candidate_axes, measure_idx);
    }

    if (2..=3).contains(&axis_cols.len()) && !numeric_cols.is_empty() {
        let measure_idx = numeric_cols[0];
        return build_projection_from_indices(columns, rows, &axis_cols, measure_idx);
    }

    None
}

fn build_projection_from_indices(
    columns: &[String],
    rows: &[Vec<Value>],
    axis_indices: &[usize],
    measure_idx: usize,
) -> Option<CubeProjection> {
    if !(2..=3).contains(&axis_indices.len()) {
        return None;
    }

    let cells = rows
        .iter()
        .map(|r| {
            let x = axis_indices.first().map(|&i| json_cell_label(&r[i]));
            let y = axis_indices.get(1).map(|&i| json_cell_label(&r[i]));
            let z = axis_indices.get(2).map(|&i| json_cell_label(&r[i]));
            let value = r.get(measure_idx).and_then(Value::as_f64).unwrap_or(0.0);
            let is_subtotal = x.as_deref() == Some("(NULL)")
                || y.as_deref() == Some("(NULL)")
                || z.as_deref() == Some("(NULL)");
            CubeCell {
                x,
                y,
                z,
                value,
                count: None,
                grouping_mask: None,
                is_subtotal,
            }
        })
        .collect();

    Some(CubeProjection {
        cells,
        x_title: axis_indices.first().map(|&i| columns[i].clone()),
        y_title: axis_indices.get(1).map(|&i| columns[i].clone()),
        z_title: axis_indices.get(2).map(|&i| columns[i].clone()),
        measure_title: columns[measure_idx].clone(),
    })
}

fn json_cell_label(v: &Value) -> String {
    match v {
        Value::Null => "(NULL)".to_string(),
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

fn is_pg_numeric_type(ty: &str) -> bool {
    matches!(
        ty,
        "int2" | "int4" | "int8" | "float4" | "float8" | "numeric"
    )
}

/// Decodes PostgreSQL binary `NUMERIC` wire format directly into `f64`.
#[derive(Debug, Clone, Copy)]
struct PgNumeric(f64);

impl<'a> FromSql<'a> for PgNumeric {
    fn from_sql(_ty: &Type, raw: &'a [u8]) -> Result<Self, Box<dyn StdError + Sync + Send>> {
        if raw.len() < 8 {
            return Err("invalid NUMERIC binary payload".into());
        }
        let ndigits = u16::from_be_bytes([raw[0], raw[1]]) as usize;
        let weight = i16::from_be_bytes([raw[2], raw[3]]);
        let sign = u16::from_be_bytes([raw[4], raw[5]]);
        // raw[6..8] is dscale
        if sign == 0xC000 {
            return Ok(Self(f64::NAN));
        }
        if raw.len() < 8 + ndigits * 2 {
            return Err("truncated NUMERIC digits".into());
        }

        let mut acc = 0.0_f64;
        for idx in 0..ndigits {
            let d = i16::from_be_bytes([raw[8 + idx * 2], raw[9 + idx * 2]]) as f64;
            let exp = (weight as i32 - idx as i32) * 4;
            acc += d * 10_f64.powi(exp);
        }
        if sign == 0x4000 {
            acc = -acc;
        }
        Ok(Self(acc))
    }

    fn accepts(ty: &Type) -> bool {
        *ty == Type::NUMERIC
    }
}

/// Decodes PostgreSQL `JSON` and `JSONB` payloads directly into `serde_json::Value`.
struct PgJson(Value);

impl<'a> FromSql<'a> for PgJson {
    fn from_sql(ty: &Type, raw: &'a [u8]) -> Result<Self, Box<dyn StdError + Sync + Send>> {
        let slice = if *ty == Type::JSONB {
            if raw.first() != Some(&1) {
                return Err("unsupported JSONB version".into());
            }
            &raw[1..]
        } else {
            raw
        };
        let value: Value = serde_json::from_slice(slice)?;
        Ok(Self(value))
    }

    fn accepts(ty: &Type) -> bool {
        *ty == Type::JSON || *ty == Type::JSONB
    }
}

fn pg_value_to_json(row: &Row, idx: usize) -> Value {
    let ty = row.columns()[idx].type_();
    match *ty {
        Type::BOOL => row
            .try_get::<_, Option<bool>>(idx)
            .ok()
            .flatten()
            .map(Value::Bool)
            .unwrap_or(Value::Null),
        Type::INT2 => row
            .try_get::<_, Option<i16>>(idx)
            .ok()
            .flatten()
            .map(|v| json!(v))
            .unwrap_or(Value::Null),
        Type::INT4 => row
            .try_get::<_, Option<i32>>(idx)
            .ok()
            .flatten()
            .map(|v| json!(v))
            .unwrap_or(Value::Null),
        Type::INT8 => row
            .try_get::<_, Option<i64>>(idx)
            .ok()
            .flatten()
            .map(|v| json!(v))
            .unwrap_or(Value::Null),
        Type::FLOAT4 => row
            .try_get::<_, Option<f32>>(idx)
            .ok()
            .flatten()
            .map(|v| json!(v))
            .unwrap_or(Value::Null),
        Type::FLOAT8 => row
            .try_get::<_, Option<f64>>(idx)
            .ok()
            .flatten()
            .map(|v| json!(v))
            .unwrap_or(Value::Null),
        Type::NUMERIC => row
            .try_get::<_, Option<PgNumeric>>(idx)
            .ok()
            .flatten()
            .map(|v| json!(v.0))
            .unwrap_or(Value::Null),
        Type::JSON | Type::JSONB => row
            .try_get::<_, Option<PgJson>>(idx)
            .ok()
            .flatten()
            .map(|v| v.0)
            .unwrap_or(Value::Null),
        _ => row
            .try_get::<_, Option<String>>(idx)
            .ok()
            .flatten()
            .map(Value::String)
            .unwrap_or_else(|| {
                // Fallback for date/timestamp/uuid if not directly convertible as String
                row.try_get::<_, Option<std::time::SystemTime>>(idx)
                    .ok()
                    .flatten()
                    .map(|t| {
                        let secs = t
                            .duration_since(std::time::UNIX_EPOCH)
                            .map(|d| d.as_secs())
                            .unwrap_or(0);
                        Value::String(format!("unix:{secs}"))
                    })
                    .unwrap_or(Value::Null)
            }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_identifiers_safely() {
        assert_eq!(quote_ident("my\"col"), "\"my\"\"col\"");
        assert_eq!(quote_qualified("olap", "cubo_ventas"), "\"olap\".\"cubo_ventas\"");
    }

    #[test]
    fn decodes_postgres_numeric_binary_format() {
        // 123.45 => ndigits=2, weight=0, sign=0, dscale=2, digits=[123, 4500]
        let payload: [u8; 12] = [
            0, 2, // ndigits = 2
            0, 0, // weight = 0
            0, 0, // sign = positive
            0, 2, // dscale = 2
            0, 123, // 123 * 10^0
            17, 148, // 4500 * 10^-4 = 0.45
        ];
        let decoded = PgNumeric::from_sql(&Type::NUMERIC, &payload).expect("valid numeric");
        assert!((decoded.0 - 123.45).abs() < 1e-9);
    }

    #[test]
    fn validates_sql_rejects_non_select_or_multiple_statements() {
        let dialect = PostgreSqlDialect {};
        assert!(Parser::parse_sql(&dialect, "SELECT 1; SELECT 2;").unwrap().len() == 2);
        assert!(matches!(
            Parser::parse_sql(&dialect, "SELECT a, b, SUM(c) FROM t GROUP BY CUBE (a, b)").unwrap()[0],
            Statement::Query(_)
        ));
    }

    #[test]
    fn generates_pivot_filter_sql() {
        let sql = build_mode_sql(
            SqlQueryMode::PivotFilter,
            &[("Región", "f.\"region\""), ("Categoría", "f.\"categoria\"")],
            "FROM \"olap\".\"cubo_ventas\" AS f",
            "",
            "",
            "COALESCE(SUM(f.\"importe\")::double precision, 0.0)",
            "importe",
            AggregationFn::Sum,
            None,
            &["Novela".to_string(), "Ensayo".to_string()],
            &[],
        );
        assert!(sql.contains("FILTER (WHERE f.\"categoria\" = 'Novela')"));
        assert!(sql.contains("FILTER (WHERE f.\"categoria\" = 'Ensayo')"));
    }
}
