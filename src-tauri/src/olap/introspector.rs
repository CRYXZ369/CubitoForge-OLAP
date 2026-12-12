use std::collections::{HashMap, HashSet};

use tokio_postgres::Client;

use crate::olap::models::{
    AggregationFn, AxisAssignment, ColumnInfo, CubeConfig, DimensionConfig, ForeignKeyInfo,
    HierarchyLevel, JoinStep, MeasureConfig, OlapError, SchemaInfo, TableInfo, TimePart,
};

/// Introspects `pg_catalog` to extract schemas, tables, columns, primary keys, and foreign keys.
pub async fn introspect_schema(
    client: &Client,
    source_label: String,
    database_name: String,
    is_embedded: bool,
) -> Result<SchemaInfo, OlapError> {
    let table_rows = client
        .query(
            "SELECT n.nspname AS schema_name,
                    c.relname AS table_name,
                    c.relkind::text AS rel_kind,
                    GREATEST(c.reltuples::bigint, 0) AS row_estimate
             FROM pg_catalog.pg_class c
             JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
             WHERE c.relkind IN ('r', 'p', 'v', 'm')
               AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
               AND n.nspname NOT LIKE 'pg_temp_%'
               AND n.nspname NOT LIKE 'pg_toast_temp_%'
             ORDER BY n.nspname, c.relname",
            &[],
        )
        .await?;

    let mut tables_map: HashMap<(String, String), TableInfo> = HashMap::new();
    let mut table_order: Vec<(String, String)> = Vec::new();
    let mut schemas_set: HashSet<String> = HashSet::new();

    for row in table_rows {
        let schema: String = row.get("schema_name");
        let name: String = row.get("table_name");
        let rel_kind: String = row.get("rel_kind");
        let row_estimate: i64 = row.get("row_estimate");

        schemas_set.insert(schema.clone());
        let key = (schema.clone(), name.clone());
        table_order.push(key.clone());
        tables_map.insert(
            key,
            TableInfo {
                schema,
                name,
                rel_kind,
                row_estimate,
                columns: Vec::new(),
                foreign_keys: Vec::new(),
                is_fact_candidate: false,
                fact_score: 0,
            },
        );
    }

    let col_rows = client
        .query(
            "SELECT n.nspname AS schema_name,
                    c.relname AS table_name,
                    a.attname AS column_name,
                    pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
                    t.typname AS udt_name,
                    NOT a.attnotnull AS is_nullable,
                    EXISTS (
                        SELECT 1
                        FROM pg_catalog.pg_index i
                        WHERE i.indrelid = c.oid
                          AND i.indisprimary
                          AND a.attnum = ANY(i.indkey)
                    ) AS is_primary_key
             FROM pg_catalog.pg_attribute a
             JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
             JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
             JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
             WHERE a.attnum > 0
               AND NOT a.attisdropped
               AND c.relkind IN ('r', 'p', 'v', 'm')
               AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
               AND n.nspname NOT LIKE 'pg_temp_%'
               AND n.nspname NOT LIKE 'pg_toast_temp_%'
             ORDER BY n.nspname, c.relname, a.attnum",
            &[],
        )
        .await?;

    for row in col_rows {
        let schema: String = row.get("schema_name");
        let table: String = row.get("table_name");
        if let Some(tbl) = tables_map.get_mut(&(schema, table)) {
            tbl.columns.push(ColumnInfo {
                name: row.get("column_name"),
                data_type: row.get("data_type"),
                udt_name: row.get("udt_name"),
                is_nullable: row.get("is_nullable"),
                is_primary_key: row.get("is_primary_key"),
            });
        }
    }

    let fk_rows = client
        .query(
            "SELECT con.conname AS constraint_name,
                    fn.nspname AS from_schema,
                    fc.relname AS from_table,
                    fa.attname AS from_column,
                    tn.nspname AS to_schema,
                    tc.relname AS to_table,
                    ta.attname AS to_column
             FROM pg_catalog.pg_constraint con
             JOIN pg_catalog.pg_class fc ON fc.oid = con.conrelid
             JOIN pg_catalog.pg_namespace fn ON fn.oid = fc.relnamespace
             JOIN pg_catalog.pg_class tc ON tc.oid = con.confrelid
             JOIN pg_catalog.pg_namespace tn ON tn.oid = tc.relnamespace
             JOIN LATERAL unnest(con.conkey, con.confkey) AS cols(from_attnum, to_attnum) ON TRUE
             JOIN pg_catalog.pg_attribute fa
               ON fa.attrelid = con.conrelid AND fa.attnum = cols.from_attnum
             JOIN pg_catalog.pg_attribute ta
               ON ta.attrelid = con.confrelid AND ta.attnum = cols.to_attnum
             WHERE con.contype = 'f'
               AND fn.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
             ORDER BY fn.nspname, fc.relname, con.conname",
            &[],
        )
        .await?;

    for row in fk_rows {
        let from_schema: String = row.get("from_schema");
        let from_table: String = row.get("from_table");
        if let Some(tbl) = tables_map.get_mut(&(from_schema.clone(), from_table.clone())) {
            tbl.foreign_keys.push(ForeignKeyInfo {
                constraint_name: row.get("constraint_name"),
                from_schema,
                from_table,
                from_column: row.get("from_column"),
                to_schema: row.get("to_schema"),
                to_table: row.get("to_table"),
                to_column: row.get("to_column"),
            });
        }
    }

    let mut tables = Vec::with_capacity(table_order.len());
    for key in table_order {
        if let Some(mut tbl) = tables_map.remove(&key) {
            tbl.fact_score = score_fact_candidate(&tbl);
            tbl.is_fact_candidate = tbl.fact_score >= 20;
            tables.push(tbl);
        }
    }

    let mut schemas: Vec<String> = schemas_set.into_iter().collect();
    schemas.sort();

    Ok(SchemaInfo {
        source_label,
        database_name,
        is_embedded,
        schemas,
        tables,
    })
}

/// Scores how likely a table is to be the central OLAP fact table.
pub fn score_fact_candidate(table: &TableInfo) -> i32 {
    let schema_lower = table.schema.to_ascii_lowercase();
    let name_lower = table.name.to_ascii_lowercase();

    let mut score: i32 = 0;

    if matches!(
        schema_lower.as_str(),
        "olap" | "dw" | "dwh" | "cube" | "cubo" | "mart" | "bi"
    ) {
        score += 40;
    }

    if name_lower.starts_with("fact_")
        || name_lower.starts_with("hechos_")
        || name_lower.starts_with("cubo_")
        || name_lower.starts_with("cube_")
        || name_lower.starts_with("f_")
    {
        score += 35;
    } else if name_lower.contains("venta")
        || name_lower.contains("sale")
        || name_lower.contains("order")
        || name_lower.contains("detalle")
        || name_lower.contains("factura")
        || name_lower.contains("transac")
    {
        score += 15;
    }

    if name_lower.starts_with("dim_")
        || name_lower.starts_with("d_")
        || name_lower.starts_with("cat_")
        || name_lower.starts_with("catalogo_")
    {
        score -= 30;
    }

    if table.rel_kind == "v" && !matches!(schema_lower.as_str(), "olap" | "dw" | "dwh" | "cube" | "cubo") {
        score -= 5;
    }

    let fk_cols: HashSet<&str> = table
        .foreign_keys
        .iter()
        .map(|fk| fk.from_column.as_str())
        .collect();
    score += (table.foreign_keys.len() as i32) * 12;

    let metric_count = table
        .columns
        .iter()
        .filter(|col| is_candidate_measure_column(col, &fk_cols))
        .count();
    score += (metric_count as i32) * 6;

    if table.row_estimate > 0 {
        score += ((table.row_estimate as f64 + 1.0).log10() as i32) * 2;
    }

    score
}

/// Builds a default `CubeConfig` for the highest-scoring fact table (or `preferred_fact` if given).
pub fn build_default_cube_config(
    schema: &SchemaInfo,
    preferred_fact: Option<(&str, &str)>,
) -> Result<CubeConfig, OlapError> {
    let table_map: HashMap<(&str, &str), &TableInfo> = schema
        .tables
        .iter()
        .map(|t| ((t.schema.as_str(), t.name.as_str()), t))
        .collect();

    let fact_table = if let Some((fs, ft)) = preferred_fact {
        table_map
            .get(&(fs, ft))
            .copied()
            .ok_or_else(|| OlapError::InvalidConfig(format!("Tabla no encontrada: {fs}.{ft}")))?
    } else {
        schema
            .tables
            .iter()
            .max_by_key(|t| (t.fact_score, t.foreign_keys.len(), t.row_estimate))
            .ok_or_else(|| {
                OlapError::InvalidConfig(
                    "El esquema no contiene tablas o vistas analizables.".to_string(),
                )
            })?
    };

    let dimensions = extract_dimensions(fact_table, &table_map);
    let measures = extract_measures(fact_table);

    let x_axis = dimensions.first().map(|d| AxisAssignment {
        dimension_id: d.id.clone(),
        level_index: d.active_level_index,
    });
    let y_axis = dimensions.get(1).map(|d| AxisAssignment {
        dimension_id: d.id.clone(),
        level_index: d.active_level_index,
    });
    let z_axis = dimensions.get(2).map(|d| AxisAssignment {
        dimension_id: d.id.clone(),
        level_index: d.active_level_index,
    });

    let active_measure_id = measures.first().map(|m| m.id.clone());
    let active_agg = measures
        .first()
        .map(|m| m.default_agg)
        .unwrap_or(AggregationFn::Count);

    Ok(CubeConfig {
        fact_schema: fact_table.schema.clone(),
        fact_table: fact_table.name.clone(),
        dimensions,
        measures,
        x_axis,
        y_axis,
        z_axis,
        active_measure_id,
        active_agg,
    })
}

fn extract_dimensions(
    fact: &TableInfo,
    table_map: &HashMap<(&str, &str), &TableInfo>,
) -> Vec<DimensionConfig> {
    let mut dimensions = Vec::new();
    let mut used_ids: HashSet<String> = HashSet::new();

    // 1. Outgoing FK dimensions (supports multi-hop 3FN / snowflake chains and star dim tables).
    for fk in &fact.foreign_keys {
        if let Some(dim) = build_fk_dimension(fact, fk, table_map, &mut used_ids) {
            dimensions.push(dim);
        }
    }

    // 2. Date / Timestamp columns directly on the fact table -> automatic 4-level calendar hierarchy.
    let fk_cols: HashSet<&str> = fact
        .foreign_keys
        .iter()
        .map(|fk| fk.from_column.as_str())
        .collect();

    for col in &fact.columns {
        if fk_cols.contains(col.name.as_str()) {
            continue;
        }
        if is_temporal_type(&col.udt_name, &col.data_type) {
            let id = make_unique_id(&format!("time_{}", col.name), &mut used_ids);
            dimensions.push(DimensionConfig {
                id,
                name: format!("Tiempo ({})", humanize_identifier(&col.name)),
                levels: vec![
                    TimePart::Year,
                    TimePart::Quarter,
                    TimePart::Month,
                    TimePart::Day,
                ]
                .into_iter()
                .map(|part| HierarchyLevel {
                    name: time_part_label(part).to_string(),
                    column: col.name.clone(),
                    table_schema: fact.schema.clone(),
                    table_name: fact.name.clone(),
                    join_path: Vec::new(),
                    time_part: Some(part),
                    data_type: col.data_type.clone(),
                })
                .collect(),
                active_level_index: 0,
            });
        }
    }

    // 3. Flat / denormalized attributes directly on the fact table (e.g. `olap.cubo_ventas`).
    let mut flat_attrs: Vec<&ColumnInfo> = fact
        .columns
        .iter()
        .filter(|col| {
            !col.is_primary_key
                && !fk_cols.contains(col.name.as_str())
                && !is_temporal_type(&col.udt_name, &col.data_type)
                && is_categorical_fact_column(col)
        })
        .collect();

    // Group recognized flat hierarchies (calendar ints, geography, product) if present on fact table.
    let flat_groups: [(&str, &[&str]); 3] = [
        ("Tiempo", &["anio", "year", "trimestre", "quarter", "mes", "month", "dia", "day"]),
        ("Ubicación", &["pais", "country", "region", "zona", "estado", "ciudad", "city", "sucursal", "tienda", "store"]),
        ("Producto", &["linea", "line", "departamento", "categoria", "category", "subcategoria", "marca", "brand", "producto", "product"]),
    ];

    let mut consumed_flat: HashSet<String> = HashSet::new();
    for (group_name, ordered_keywords) in flat_groups {
        let mut levels = Vec::new();
        for kw in ordered_keywords {
            if let Some(col) = flat_attrs.iter().find(|c| {
                !consumed_flat.contains(&c.name) && c.name.to_ascii_lowercase() == *kw
            }) {
                consumed_flat.insert(col.name.clone());
                levels.push(HierarchyLevel {
                    name: humanize_identifier(&col.name),
                    column: col.name.clone(),
                    table_schema: fact.schema.clone(),
                    table_name: fact.name.clone(),
                    join_path: Vec::new(),
                    time_part: None,
                    data_type: col.data_type.clone(),
                });
            }
        }
        if !levels.is_empty() {
            let id = make_unique_id(&format!("dim_{}", group_name.to_ascii_lowercase()), &mut used_ids);
            dimensions.push(DimensionConfig {
                id,
                name: group_name.to_string(),
                levels,
                active_level_index: 0,
            });
        }
    }

    flat_attrs.retain(|c| !consumed_flat.contains(&c.name));
    for col in flat_attrs {
        let id = make_unique_id(&format!("attr_{}", col.name), &mut used_ids);
        dimensions.push(DimensionConfig {
            id,
            name: humanize_identifier(&col.name),
            levels: vec![HierarchyLevel {
                name: humanize_identifier(&col.name),
                column: col.name.clone(),
                table_schema: fact.schema.clone(),
                table_name: fact.name.clone(),
                join_path: Vec::new(),
                time_part: None,
                data_type: col.data_type.clone(),
            }],
            active_level_index: 0,
        });
    }

    dimensions
}

fn build_fk_dimension(
    fact: &TableInfo,
    root_fk: &ForeignKeyInfo,
    table_map: &HashMap<(&str, &str), &TableInfo>,
    used_ids: &mut HashSet<String>,
) -> Option<DimensionConfig> {
    let mut visited: HashSet<(String, String)> = HashSet::new();
    visited.insert((fact.schema.clone(), fact.name.clone()));

    // Collect nodes along FK chain: (table_ref, join_path_from_fact)
    let mut chain: Vec<(&TableInfo, Vec<JoinStep>)> = Vec::new();
    let mut current_step = JoinStep {
        from_schema: fact.schema.clone(),
        from_table: fact.name.clone(),
        from_column: root_fk.from_column.clone(),
        to_schema: root_fk.to_schema.clone(),
        to_table: root_fk.to_table.clone(),
        to_column: root_fk.to_column.clone(),
    };
    let mut current_path = vec![current_step.clone()];
    let mut current_key = (root_fk.to_schema.clone(), root_fk.to_table.clone());

    for _depth in 0..5 {
        if visited.contains(&current_key) {
            break;
        }
        let Some(tbl) = table_map
            .get(&(current_key.0.as_str(), current_key.1.as_str()))
            .copied()
        else {
            break;
        };
        visited.insert(current_key.clone());
        chain.push((tbl, current_path.clone()));

        // Follow parent FK if this dimension table links upward (e.g. sucursal -> ciudad -> region).
        let next_fk = tbl
            .foreign_keys
            .iter()
            .find(|fk| !visited.contains(&(fk.to_schema.clone(), fk.to_table.clone())));
        let Some(next) = next_fk else {
            break;
        };

        current_step = JoinStep {
            from_schema: tbl.schema.clone(),
            from_table: tbl.name.clone(),
            from_column: next.from_column.clone(),
            to_schema: next.to_schema.clone(),
            to_table: next.to_table.clone(),
            to_column: next.to_column.clone(),
        };
        current_path.push(current_step);
        current_key = (next.to_schema.clone(), next.to_table.clone());
    }

    if chain.is_empty() {
        return None;
    }

    // Reverse chain so coarsest ancestor (e.g. region) comes before finest (e.g. sucursal).
    let mut levels = Vec::new();
    for (tbl, join_path) in chain.iter().rev() {
        let fk_cols: HashSet<&str> = tbl
            .foreign_keys
            .iter()
            .map(|fk| fk.from_column.as_str())
            .collect();

        // Check if this single dimension table contains a temporal column.
        if chain.len() == 1 {
            if let Some(date_col) = tbl
                .columns
                .iter()
                .find(|c| is_temporal_type(&c.udt_name, &c.data_type))
            {
                for part in [
                    TimePart::Year,
                    TimePart::Quarter,
                    TimePart::Month,
                    TimePart::Day,
                ] {
                    levels.push(HierarchyLevel {
                        name: time_part_label(part).to_string(),
                        column: date_col.name.clone(),
                        table_schema: tbl.schema.clone(),
                        table_name: tbl.name.clone(),
                        join_path: join_path.clone(),
                        time_part: Some(part),
                        data_type: date_col.data_type.clone(),
                    });
                }
                break;
            }
        }

        // In star schemas a single dim table may have multiple descriptive attributes (e.g. region, ciudad, sucursal).
        let descriptive_cols = pick_dimension_columns(tbl, &fk_cols);
        for col in descriptive_cols {
            let level_name = if tbl.columns.len() <= 3 {
                humanize_identifier(&tbl.name)
            } else {
                humanize_identifier(&col.name)
            };
            levels.push(HierarchyLevel {
                name: level_name,
                column: col.name.clone(),
                table_schema: tbl.schema.clone(),
                table_name: tbl.name.clone(),
                join_path: join_path.clone(),
                time_part: None,
                data_type: col.data_type.clone(),
            });
        }
    }

    if levels.is_empty() {
        return None;
    }

    let base_name = clean_dimension_name(&root_fk.to_table, &root_fk.from_column);
    let id = make_unique_id(&format!("fk_{}", root_fk.from_column), used_ids);

    Some(DimensionConfig {
        id,
        name: base_name,
        levels,
        active_level_index: 0,
    })
}

fn pick_dimension_columns<'a>(
    table: &'a TableInfo,
    fk_cols: &HashSet<&str>,
) -> Vec<&'a ColumnInfo> {
    let non_key_cols: Vec<&ColumnInfo> = table
        .columns
        .iter()
        .filter(|c| !c.is_primary_key && !fk_cols.contains(c.name.as_str()))
        .collect();

    if non_key_cols.is_empty() {
        return table.columns.iter().take(1).collect();
    }

    // If table has a single clear label column (nombre/name/descripcion), prefer it as the table's level.
    let mut ranked: Vec<&ColumnInfo> = non_key_cols
        .iter()
        .copied()
        .filter(|c| !is_numeric_type(&c.udt_name) || is_calendar_int_name(&c.name))
        .collect();

    if ranked.is_empty() {
        ranked = non_key_cols;
    }

    // Order star-table hierarchy columns semantically (coarsest -> finest) when multiple descriptive columns exist.
    ranked.sort_by_key(|c| hierarchy_column_rank(&c.name));

    // If the table has both a "nombre" and auxiliary metadata (email, telefono), keep the primary label or hierarchy cols.
    let has_hierarchy = ranked.iter().any(|c| hierarchy_column_rank(&c.name) < 50);
    if has_hierarchy {
        ranked.into_iter().take(4).collect()
    } else {
        ranked.into_iter().take(1).collect()
    }
}

fn hierarchy_column_rank(name: &str) -> i32 {
    let lower = name.to_ascii_lowercase();
    match lower.as_str() {
        "anio" | "year" | "pais" | "country" | "linea" | "line" => 1,
        "trimestre" | "quarter" | "region" | "zona" | "departamento" => 2,
        "mes" | "month" | "estado" | "provincia" | "categoria" | "category" => 3,
        "dia" | "day" | "ciudad" | "city" | "subcategoria" | "marca" | "brand" => 4,
        "sucursal" | "tienda" | "store" | "producto" | "product" | "nombre" | "name" => 5,
        "titulo" | "title" | "descripcion" | "description" | "codigo" | "code" => 10,
        _ => 60,
    }
}

fn extract_measures(fact: &TableInfo) -> Vec<MeasureConfig> {
    let fk_cols: HashSet<&str> = fact
        .foreign_keys
        .iter()
        .map(|fk| fk.from_column.as_str())
        .collect();

    let mut measures: Vec<MeasureConfig> = fact
        .columns
        .iter()
        .filter(|col| is_candidate_measure_column(col, &fk_cols))
        .map(|col| MeasureConfig {
            id: format!("m_{}", col.name),
            name: humanize_identifier(&col.name),
            column: col.name.clone(),
            data_type: col.data_type.clone(),
            default_agg: AggregationFn::Sum,
            supported_aggs: vec![
                AggregationFn::Sum,
                AggregationFn::Avg,
                AggregationFn::Count,
                AggregationFn::Min,
                AggregationFn::Max,
            ],
        })
        .collect();

    if measures.is_empty() {
        measures.push(MeasureConfig {
            id: "m_row_count".to_string(),
            name: "Registros".to_string(),
            column: "*".to_string(),
            data_type: "bigint".to_string(),
            default_agg: AggregationFn::Count,
            supported_aggs: vec![AggregationFn::Count],
        });
    }

    measures
}

fn is_candidate_measure_column(col: &ColumnInfo, fk_cols: &HashSet<&str>) -> bool {
    if col.is_primary_key || fk_cols.contains(col.name.as_str()) {
        return false;
    }
    if !is_numeric_type(&col.udt_name) {
        return false;
    }
    let lower = col.name.to_ascii_lowercase();
    if is_calendar_int_name(&lower)
        || lower == "id"
        || lower.starts_with("id_")
        || lower.ends_with("_id")
        || lower.starts_with("cod_")
        || lower.starts_with("codigo")
    {
        return false;
    }
    true
}

fn is_categorical_fact_column(col: &ColumnInfo) -> bool {
    let lower = col.name.to_ascii_lowercase();
    if is_calendar_int_name(&lower) {
        return true;
    }
    matches!(
        col.udt_name.as_str(),
        "text" | "varchar" | "bpchar" | "name" | "citext" | "bool"
    )
}

fn is_numeric_type(udt_name: &str) -> bool {
    matches!(
        udt_name,
        "int2" | "int4" | "int8" | "numeric" | "float4" | "float8"
    )
}

fn is_temporal_type(udt_name: &str, data_type: &str) -> bool {
    matches!(udt_name, "date" | "timestamp" | "timestamptz")
        || data_type.to_ascii_lowercase().starts_with("timestamp")
}

fn is_calendar_int_name(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "anio" | "year" | "trimestre" | "quarter" | "mes" | "month" | "dia" | "day" | "semana" | "week"
    )
}

fn time_part_label(part: TimePart) -> &'static str {
    match part {
        TimePart::Year => "Año",
        TimePart::Quarter => "Trimestre",
        TimePart::Month => "Mes",
        TimePart::Day => "Día",
    }
}

fn clean_dimension_name(table_name: &str, fk_col: &str) -> String {
    let trimmed = table_name
        .strip_prefix("dim_")
        .or_else(|| table_name.strip_prefix("d_"))
        .or_else(|| table_name.strip_prefix("cat_"))
        .unwrap_or(table_name);
    if trimmed.is_empty() {
        humanize_identifier(fk_col)
    } else {
        humanize_identifier(trimmed)
    }
}

fn humanize_identifier(raw: &str) -> String {
    raw.split('_')
        .filter(|part| !part.is_empty())
        .map(|part| {
            let mut chars = part.chars();
            match chars.next() {
                Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn make_unique_id(base: &str, used: &mut HashSet<String>) -> String {
    if used.insert(base.to_string()) {
        return base.to_string();
    }
    let mut idx = 2usize;
    loop {
        let candidate = format!("{base}_{idx}");
        if used.insert(candidate.clone()) {
            return candidate;
        }
        idx += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn col(name: &str, udt: &str, pk: bool) -> ColumnInfo {
        ColumnInfo {
            name: name.to_string(),
            data_type: udt.to_string(),
            udt_name: udt.to_string(),
            is_nullable: false,
            is_primary_key: pk,
        }
    }

    #[test]
    fn scores_olap_and_3nf_fact_tables_higher_than_dimensions() {
        let fact = TableInfo {
            schema: "olap".to_string(),
            name: "fact_ventas".to_string(),
            rel_kind: "r".to_string(),
            row_estimate: 10_000,
            columns: vec![
                col("id", "int8", true),
                col("id_sucursal", "int4", false),
                col("id_producto", "int4", false),
                col("fecha", "date", false),
                col("importe", "numeric", false),
                col("unidades", "int4", false),
            ],
            foreign_keys: vec![
                ForeignKeyInfo {
                    constraint_name: "fk1".to_string(),
                    from_schema: "olap".to_string(),
                    from_table: "fact_ventas".to_string(),
                    from_column: "id_sucursal".to_string(),
                    to_schema: "olap".to_string(),
                    to_table: "dim_sucursal".to_string(),
                    to_column: "id".to_string(),
                },
                ForeignKeyInfo {
                    constraint_name: "fk2".to_string(),
                    from_schema: "olap".to_string(),
                    from_table: "fact_ventas".to_string(),
                    from_column: "id_producto".to_string(),
                    to_schema: "olap".to_string(),
                    to_table: "dim_producto".to_string(),
                    to_column: "id".to_string(),
                },
            ],
            is_fact_candidate: false,
            fact_score: 0,
        };

        let dim = TableInfo {
            schema: "olap".to_string(),
            name: "dim_sucursal".to_string(),
            rel_kind: "r".to_string(),
            row_estimate: 10,
            columns: vec![col("id", "int4", true), col("nombre", "varchar", false)],
            foreign_keys: vec![],
            is_fact_candidate: false,
            fact_score: 0,
        };

        assert!(score_fact_candidate(&fact) > score_fact_candidate(&dim));
    }

    #[test]
    fn builds_multilevel_fk_chain_and_date_hierarchy() {
        let schema = SchemaInfo {
            source_label: "test".to_string(),
            database_name: "test".to_string(),
            is_embedded: true,
            schemas: vec!["public".to_string()],
            tables: vec![
                TableInfo {
                    schema: "public".to_string(),
                    name: "ventas".to_string(),
                    rel_kind: "r".to_string(),
                    row_estimate: 500,
                    columns: vec![
                        col("id", "int4", true),
                        col("id_sucursal", "int4", false),
                        col("fecha_venta", "date", false),
                        col("total", "numeric", false),
                    ],
                    foreign_keys: vec![ForeignKeyInfo {
                        constraint_name: "fk_suc".to_string(),
                        from_schema: "public".to_string(),
                        from_table: "ventas".to_string(),
                        from_column: "id_sucursal".to_string(),
                        to_schema: "public".to_string(),
                        to_table: "sucursal".to_string(),
                        to_column: "id".to_string(),
                    }],
                    is_fact_candidate: true,
                    fact_score: 50,
                },
                TableInfo {
                    schema: "public".to_string(),
                    name: "sucursal".to_string(),
                    rel_kind: "r".to_string(),
                    row_estimate: 10,
                    columns: vec![
                        col("id", "int4", true),
                        col("id_ciudad", "int4", false),
                        col("nombre", "varchar", false),
                    ],
                    foreign_keys: vec![ForeignKeyInfo {
                        constraint_name: "fk_ciu".to_string(),
                        from_schema: "public".to_string(),
                        from_table: "sucursal".to_string(),
                        from_column: "id_ciudad".to_string(),
                        to_schema: "public".to_string(),
                        to_table: "ciudad".to_string(),
                        to_column: "id".to_string(),
                    }],
                    is_fact_candidate: false,
                    fact_score: 0,
                },
                TableInfo {
                    schema: "public".to_string(),
                    name: "ciudad".to_string(),
                    rel_kind: "r".to_string(),
                    row_estimate: 5,
                    columns: vec![col("id", "int4", true), col("nombre", "varchar", false)],
                    foreign_keys: vec![],
                    is_fact_candidate: false,
                    fact_score: 0,
                },
            ],
        };

        let cfg = build_default_cube_config(&schema, None).expect("default config");
        assert_eq!(cfg.fact_table, "ventas");
        assert_eq!(cfg.measures.len(), 1);
        assert_eq!(cfg.measures[0].column, "total");
        // Dimension 0 should be Sucursal with levels Ciudad -> Sucursal
        assert_eq!(cfg.dimensions[0].levels.len(), 2);
        assert_eq!(cfg.dimensions[0].levels[0].table_name, "ciudad");
        assert_eq!(cfg.dimensions[0].levels[1].table_name, "sucursal");
        // Dimension 1 should be Tiempo with 4 levels
        assert_eq!(cfg.dimensions[1].levels.len(), 4);
    }
}
