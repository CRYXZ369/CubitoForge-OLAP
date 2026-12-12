use std::path::Path;
use std::time::Duration;

use postgresql_embedded::{PostgreSQL, SettingsBuilder, Status};

use crate::db::postgres::{connect_url, DbConnection};
use crate::olap::models::OlapError;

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
        }
    }

    /// Starts the embedded PostgreSQL server if not already running.
    pub async fn ensure_started(&mut self) -> Result<&PostgreSQL, OlapError> {
        if self.instance.is_none() {
            let settings = SettingsBuilder::new()
                .temporary(true)
                .timeout(Some(Duration::from_secs(120)))
                .build();
            self.instance = Some(PostgreSQL::new(settings));
        }

        let pg = self
            .instance
            .as_mut()
            .expect("embedded postgres instance initialized");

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

        Ok(self.instance.as_ref().expect("embedded postgres started"))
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

        self.db_counter += 1;
        let db_name = format!("cubo_forge_{}", self.db_counter);
        let pg = self.ensure_started().await?;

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

        let conn = connect_url(&url, label, db_name, true).await?;

        if !sanitized.sql.trim().is_empty() {
            conn.client.batch_execute(&sanitized.sql).await?;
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

/// Strips `psql` meta-commands (`\c`, `\dt`, `\echo`, etc.) and top-level `CREATE/DROP DATABASE`
/// statements outside string literals, comments, and dollar-quoted blocks (`$$ ... $$`).
pub fn sanitize_psql_script(raw_sql: &str) -> SanitizedSqlScript {
    let cleaned_bom = raw_sql.strip_prefix('\u{feff}').unwrap_or(raw_sql);
    let mut out = String::with_capacity(cleaned_bom.len());
    let mut warnings = Vec::new();
    let mut stripped_psql_cmds = 0usize;
    let mut stripped_db_ddl = 0usize;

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

        update_lexer_state(
            line,
            &mut in_single_quote,
            &mut in_block_comment,
            &mut dollar_tag,
        );
        out.push_str(line);
    }

    if stripped_psql_cmds > 0 {
        warnings.push(format!(
            "Se omitieron {stripped_psql_cmds} comando(s) de consola psql (\\c, \\dt, etc.) para ejecutar el script en el servidor embebido."
        ));
    }
    if stripped_db_ddl > 0 {
        warnings.push(format!(
            "Se omitieron {stripped_db_ddl} sentencia(s) CREATE/DROP DATABASE; el script se ejecutó dentro de una base limpia dedicada."
        ));
    }

    SanitizedSqlScript { sql: out, warnings }
}

fn is_database_bootstrap_line(trimmed_line: &str) -> bool {
    let upper = trimmed_line.to_ascii_uppercase();
    let is_db_stmt = upper.starts_with("CREATE DATABASE ")
        || upper.starts_with("DROP DATABASE ")
        || upper.starts_with("ALTER DATABASE ");
    // Only strip single-line CREATE/DROP/ALTER DATABASE statements to avoid breaking multi-line syntax.
    is_db_stmt && trimmed_line.trim_end().ends_with(';')
}

fn update_lexer_state(
    line: &str,
    in_single_quote: &mut bool,
    in_block_comment: &mut bool,
    dollar_tag: &mut Option<String>,
) {
    let bytes = line.as_bytes();
    let mut i = 0usize;

    while i < bytes.len() {
        if *in_block_comment {
            if i + 1 < bytes.len() && bytes[i] == b'*' && bytes[i + 1] == b'/' {
                *in_block_comment = false;
                i += 2;
                continue;
            }
            i += 1;
            continue;
        }

        if let Some(ref tag) = *dollar_tag {
            if line[i..].starts_with(tag.as_str()) {
                i += tag.len();
                *dollar_tag = None;
                continue;
            }
            i += 1;
            continue;
        }

        if *in_single_quote {
            if bytes[i] == b'\'' {
                if i + 1 < bytes.len() && bytes[i + 1] == b'\'' {
                    i += 2;
                    continue;
                }
                *in_single_quote = false;
            }
            i += 1;
            continue;
        }

        // Top-level checks: line comment, block comment, single quote, or dollar-quote start.
        if i + 1 < bytes.len() && bytes[i] == b'-' && bytes[i + 1] == b'-' {
            break;
        }
        if i + 1 < bytes.len() && bytes[i] == b'/' && bytes[i + 1] == b'*' {
            *in_block_comment = true;
            i += 2;
            continue;
        }
        if bytes[i] == b'\'' {
            *in_single_quote = true;
            i += 1;
            continue;
        }
        if bytes[i] == b'$' {
            if let Some(tag) = parse_dollar_tag(&line[i..]) {
                i += tag.len();
                *dollar_tag = Some(tag);
                continue;
            }
        }
        i += 1;
    }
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
}
