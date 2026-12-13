use std::path::Path;
use std::time::Duration;

use postgresql_embedded::{PostgreSQL, SettingsBuilder, Status};

use crate::db::postgres::{connect_url, DbConnection};
use crate::olap::models::{format_postgres_error, OlapError};

/// Result of cleaning `psql` meta-commands and database bootstrap DDL from a raw `.sql` script.
#[derive(Debug, Clone)]
pub struct SanitizedSqlScript {
    pub sql: String,
    pub warnings: Vec<String>,
}

/// Manages a temporary local `postgresql_embedded` server for running raw `.sql` files.
pub struct EmbeddedPostgresManager {
    instance: Option<PostgreSQL>,
    db_counter: u64,
    active_db: Option<String>,
}

impl Default for EmbeddedPostgresManager {
    fn default() -> Self {
        Self::new()
    }
}

impl EmbeddedPostgresManager {
    pub fn new() -> Self {
        Self {
            instance: None,
            db_counter: 0,
            active_db: None,
        }
    }

    /// Starts the embedded PostgreSQL server with a low-memory configuration if not already running.
    pub async fn ensure_started(&mut self) -> Result<&PostgreSQL, OlapError> {
        if self.instance.is_none() {
            let settings = SettingsBuilder::new()
                .temporary(true)
                .timeout(Some(Duration::from_secs(120)))
                .config("shared_buffers", "16MB")
                .config("max_connections", "16")
                .config("work_mem", "2MB")
                .config("maintenance_work_mem", "16MB")
                .config("fsync", "off")
                .config("synchronous_commit", "off")
                .config("full_page_writes", "off")
                .config("autovacuum", "off")
                .config("max_parallel_workers", "2")
                .config("max_parallel_workers_per_gather", "1")
                .build();
            self.instance = Some(PostgreSQL::new(settings));
        }

        let pg = self
            .instance
            .as_mut()
            .ok_or_else(|| OlapError::EmbeddedPostgres("Instancia no inicializada".to_string()))?;

        if pg.status() != Status::Started {
            if matches!(pg.status(), Status::NotInstalled | Status::Installed) {
                pg.setup()
                    .await
                    .map_err(|e| OlapError::EmbeddedPostgres(e.to_string()))?;
            }
            pg.start()
                .await
                .map_err(|e| OlapError::EmbeddedPostgres(e.to_string()))?;
        }

        self.instance
            .as_ref()
            .ok_or_else(|| OlapError::EmbeddedPostgres("Servidor embebido no disponible".to_string()))
    }

    /// Creates a clean database for `sql_path`, executes the sanitized script, and returns a live connection.
    pub async fn load_sql_file(
        &mut self,
        sql_path: &Path,
    ) -> Result<(DbConnection, Vec<String>), OlapError> {
        let raw_sql = tokio::fs::read_to_string(sql_path).await?;
        let file_name = sql_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("script.sql");
        self.load_sql_content(&raw_sql, file_name).await
    }

    /// Creates a clean database from an in-memory SQL script, executes it, and returns a live connection.
    pub async fn load_sql_content(
        &mut self,
        raw_sql: &str,
        source_name: &str,
    ) -> Result<(DbConnection, Vec<String>), OlapError> {
        let sanitized = sanitize_psql_script(raw_sql);
        let prev_db = self.active_db.take();

        self.db_counter += 1;
        let db_name = format!("cubo_forge_{}", self.db_counter);
        let pg = self.ensure_started().await?;

        if let Some(old_db) = prev_db {
            let _ = pg.drop_database(&old_db).await;
        }

        if pg
            .database_exists(&db_name)
            .await
            .map_err(|e| OlapError::EmbeddedPostgres(e.to_string()))?
        {
            pg.drop_database(&db_name)
                .await
                .map_err(|e| OlapError::EmbeddedPostgres(e.to_string()))?;
        }

        pg.create_database(&db_name)
            .await
            .map_err(|e| OlapError::EmbeddedPostgres(e.to_string()))?;

        let url = pg.settings().url(&db_name);
        let label = format!("Embedded PostgreSQL ({source_name})");

        let conn = connect_url(&url, label, db_name.clone(), true).await?;
        self.active_db = Some(db_name);

        if !sanitized.sql.trim().is_empty() {
            if let Err(pg_err) = conn.client.batch_execute(&sanitized.sql).await {
                if let Some(tokio_postgres::error::ErrorPosition::Original(pos)) =
                    pg_err.as_db_error().and_then(|d| d.position())
                {
                    let (line_no, snippet) = locate_sql_line(&sanitized.sql, *pos);
                    return Err(OlapError::SqlValidation(format!(
                        "{} (línea {line_no}: `{snippet}`)",
                        format_postgres_error(&pg_err)
                    )));
                }
                return Err(OlapError::Postgres(pg_err));
            }
        }

        Ok((conn, sanitized.warnings))
    }

    /// Stops the embedded PostgreSQL instance cleanly if running.
    pub async fn shutdown(&mut self) {
        if let Some(pg) = self.instance.take() {
            let _ = pg.stop().await;
        }
    }
}

/// Strips `psql` meta-commands (`\c`, `\dt`, `\echo`, etc.), top-level database bootstrap DDL
/// (`CREATE/DROP/ALTER DATABASE`, `USE <db>;`), and adapts common MySQL/SQL-Server syntax
/// (`AUTO_INCREMENT`, `IDENTITY(1,1)`, backticks) outside string literals, comments, and `$$ ... $$` blocks.
pub fn sanitize_psql_script(raw_sql: &str) -> SanitizedSqlScript {
    let cleaned_bom = raw_sql.strip_prefix('\u{feff}').unwrap_or(raw_sql);
    let mut out = String::with_capacity(cleaned_bom.len());
    let mut warnings = Vec::new();
    let mut stripped_psql_cmds = 0usize;
    let mut stripped_db_ddl = 0usize;
    let mut adapted_dialect_tokens = 0usize;

    let mut in_single_quote = false;
    let mut in_block_comment = false;
    let mut dollar_tag: Option<String> = None;

    for line in cleaned_bom.split_inclusive('\n') {
        let at_top_level = !in_single_quote && !in_block_comment && dollar_tag.is_none();
        let trimmed = line.trim_start();

        if at_top_level && trimmed.starts_with('\\') {
            stripped_psql_cmds += 1;
            continue;
        }

        if at_top_level && is_database_bootstrap_line(trimmed) {
            stripped_db_ddl += 1;
            continue;
        }

        let normalized = normalize_sql_dialect_line(
            line,
            &mut in_single_quote,
            &mut in_block_comment,
            &mut dollar_tag,
            &mut adapted_dialect_tokens,
        );
        out.push_str(&normalized);
    }

    if stripped_psql_cmds > 0 {
        warnings.push(format!(
            "Se omitieron {stripped_psql_cmds} comando(s) de consola psql (\\c, \\dt, etc.) para ejecutar el script en el servidor embebido."
        ));
    }
    if stripped_db_ddl > 0 {
        warnings.push(format!(
            "Se omitieron {stripped_db_ddl} sentencia(s) de selección/creación de base de datos (CREATE/DROP/ALTER DATABASE, USE); el script se ejecutó dentro de una base limpia dedicada."
        ));
    }
    if adapted_dialect_tokens > 0 {
        warnings.push(format!(
            "Se adaptaron {adapted_dialect_tokens} token(s) de sintaxis MySQL/SQL Server (AUTO_INCREMENT, IDENTITY, comillas invertidas) a PostgreSQL."
        ));
    }

    SanitizedSqlScript { sql: out, warnings }
}

fn locate_sql_line(sql: &str, char_pos_1_based: u32) -> (usize, String) {
    let target = char_pos_1_based.saturating_sub(1) as usize;
    let mut byte_idx = sql.len();
    for (ci, (bi, _)) in sql.char_indices().enumerate() {
        if ci >= target {
            byte_idx = bi;
            break;
        }
    }
    let prefix = &sql[..byte_idx];
    let line_no = prefix.bytes().filter(|&b| b == b'\n').count() + 1;
    let line_start = prefix.rfind('\n').map(|i| i + 1).unwrap_or(0);
    let line_end = sql[line_start..]
        .find('\n')
        .map(|i| line_start + i)
        .unwrap_or(sql.len());
    let snippet = sql[line_start..line_end].trim();
    let truncated: String = snippet.chars().take(90).collect();
    (line_no, truncated)
}

fn is_database_bootstrap_line(trimmed_line: &str) -> bool {
    let upper = trimmed_line.to_ascii_uppercase();
    let is_db_stmt = upper.starts_with("CREATE DATABASE ")
        || upper.starts_with("DROP DATABASE ")
        || upper.starts_with("ALTER DATABASE ")
        || upper.starts_with("USE ");
    // Only strip single-line bootstrap statements to avoid breaking multi-line syntax.
    is_db_stmt && trimmed_line.trim_end().ends_with(';')
}

fn is_ident_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn match_identity_paren(rest: &str) -> Option<usize> {
    if rest.len() < 8 || !rest[..8].eq_ignore_ascii_case("IDENTITY") {
        return None;
    }
    let after_kw = &rest[8..];
    let trimmed = after_kw.trim_start_matches([' ', '\t']);
    if !trimmed.starts_with('(') {
        return None;
    }
    let close_rel = trimmed.find(')')?;
    let inside = &trimmed[1..close_rel];
    let mut parts = inside.split(',');
    let p1 = parts.next()?.trim();
    let p2 = parts.next()?.trim();
    if parts.next().is_some()
        || p1.is_empty()
        || p2.is_empty()
        || !p1.bytes().all(|b| b.is_ascii_digit() || b == b'-')
        || !p2.bytes().all(|b| b.is_ascii_digit() || b == b'-')
    {
        return None;
    }
    let offset_to_trimmed = after_kw.len() - trimmed.len();
    Some(8 + offset_to_trimmed + close_rel + 1)
}

fn normalize_sql_dialect_line(
    line: &str,
    in_single_quote: &mut bool,
    in_block_comment: &mut bool,
    dollar_tag: &mut Option<String>,
    adapted_count: &mut usize,
) -> String {
    let bytes = line.as_bytes();
    let mut out = String::with_capacity(line.len());
    let mut i = 0usize;

    while i < bytes.len() {
        if *in_block_comment {
            if i + 1 < bytes.len() && bytes[i] == b'*' && bytes[i + 1] == b'/' {
                *in_block_comment = false;
                out.push_str("*/");
                i += 2;
                continue;
            }
            let ch = line[i..].chars().next().expect("valid utf8");
            out.push(ch);
            i += ch.len_utf8();
            continue;
        }

        if let Some(ref tag) = *dollar_tag {
            if line[i..].starts_with(tag.as_str()) {
                out.push_str(tag);
                i += tag.len();
                *dollar_tag = None;
                continue;
            }
            let ch = line[i..].chars().next().expect("valid utf8");
            out.push(ch);
            i += ch.len_utf8();
            continue;
        }

        if *in_single_quote {
            if bytes[i] == b'\'' {
                if i + 1 < bytes.len() && bytes[i + 1] == b'\'' {
                    out.push_str("''");
                    i += 2;
                    continue;
                }
                *in_single_quote = false;
            }
            let ch = line[i..].chars().next().expect("valid utf8");
            out.push(ch);
            i += ch.len_utf8();
            continue;
        }

        // Top-level checks: line comment, block comment, single quote, dollar-quote, backticks, dialect keywords.
        if i + 1 < bytes.len() && bytes[i] == b'-' && bytes[i + 1] == b'-' {
            out.push_str(&line[i..]);
            break;
        }
        if i + 1 < bytes.len() && bytes[i] == b'/' && bytes[i + 1] == b'*' {
            *in_block_comment = true;
            out.push_str("/*");
            i += 2;
            continue;
        }
        if bytes[i] == b'\'' {
            *in_single_quote = true;
            out.push('\'');
            i += 1;
            continue;
        }
        if bytes[i] == b'$' {
            if let Some(tag) = parse_dollar_tag(&line[i..]) {
                out.push_str(&tag);
                i += tag.len();
                *dollar_tag = Some(tag);
                continue;
            }
        }
        if bytes[i] == b'`' {
            out.push('"');
            *adapted_count += 1;
            i += 1;
            continue;
        }

        let prev_is_ident = i > 0 && is_ident_byte(bytes[i - 1]);
        if !prev_is_ident {
            let rest = &line[i..];
            if rest.len() >= 14 && rest[..14].eq_ignore_ascii_case("AUTO_INCREMENT") {
                let next_is_ident = bytes.get(i + 14).copied().is_some_and(is_ident_byte);
                if !next_is_ident {
                    out.push_str("GENERATED BY DEFAULT AS IDENTITY");
                    *adapted_count += 1;
                    i += 14;
                    continue;
                }
            }
            if let Some(matched_len) = match_identity_paren(rest) {
                out.push_str("GENERATED BY DEFAULT AS IDENTITY");
                *adapted_count += 1;
                i += matched_len;
                continue;
            }
        }

        let ch = line[i..].chars().next().expect("valid utf8");
        out.push(ch);
        i += ch.len_utf8();
    }

    out
}

fn parse_dollar_tag(slice: &str) -> Option<String> {
    let rest = slice.strip_prefix('$')?;
    let end = rest.find('$')?;
    let inner = &rest[..end];
    if inner.is_empty()
        || (inner
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_')
            && !inner.as_bytes()[0].is_ascii_digit())
    {
        Some(format!("${inner}$"))
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::sanitize_psql_script;

    #[test]
    fn strips_psql_meta_commands_and_keeps_dollar_quoted_body() {
        let input = "\u{feff}\\c librerias_atenea\n  \\dt\nCREATE SCHEMA olap;\nDO $$\nBEGIN\n  RAISE NOTICE '\\not_a_meta_cmd';\nEND\n$$;\n";
        let res = sanitize_psql_script(input);
        assert!(!res.sql.contains("\\c librerias_atenea"));
        assert!(!res.sql.contains("\\dt"));
        assert!(res.sql.contains("CREATE SCHEMA olap;"));
        assert!(res.sql.contains("\\not_a_meta_cmd"));
        assert_eq!(res.warnings.len(), 1);
    }

    #[test]
    fn strips_create_and_drop_database_lines() {
        let input = "DROP DATABASE IF EXISTS demo;\nCREATE DATABASE demo;\nALTER DATABASE demo OWNER TO postgres;\n\\connect demo\nCREATE TABLE t(id int);\n";
        let res = sanitize_psql_script(input);
        assert!(!res.sql.contains("CREATE DATABASE"));
        assert!(!res.sql.contains("DROP DATABASE"));
        assert!(!res.sql.contains("ALTER DATABASE"));
        assert!(!res.sql.contains("\\connect"));
        assert!(res.sql.contains("CREATE TABLE t(id int);"));
        assert_eq!(res.warnings.len(), 2);
    }

    #[test]
    fn adapts_mysql_use_and_auto_increment_for_postgres() {
        let input = "\
CREATE DATABASE IF NOT EXISTS cubitoForge_dw;
USE cubitoForge_dw;
CREATE TABLE `fact_ventas` (
    id_venta INT PRIMARY KEY AUTO_INCREMENT, -- comentario AUTO_INCREMENT
    nota TEXT DEFAULT 'AUTO_INCREMENT',
    otro_id INT IDENTITY(1,1)
);
";
        let res = sanitize_psql_script(input);
        assert!(!res.sql.contains("CREATE DATABASE"));
        assert!(!res.sql.contains("USE cubitoForge_dw"));
        assert!(res.sql.contains("CREATE TABLE \"fact_ventas\""));
        assert!(res.sql.contains("id_venta INT PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY, -- comentario AUTO_INCREMENT"));
        assert!(res.sql.contains("nota TEXT DEFAULT 'AUTO_INCREMENT'"));
        assert!(res.sql.contains("otro_id INT GENERATED BY DEFAULT AS IDENTITY"));
        assert_eq!(res.warnings.len(), 2);
    }
}
