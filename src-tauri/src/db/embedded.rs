use std::path::{Path, PathBuf};
use std::time::Duration;

use postgresql_embedded::{PostgreSQL, Settings, SettingsBuilder, Status};
use tokio_postgres::NoTls;

use crate::db::postgres::{connect_url, DbConnection};
use crate::olap::models::{format_postgres_error, OlapError};
use crate::olap::query_builder::quote_ident;

const EMBEDDED_PASSWORD: &str = "cubitoforge";

/// Result of cleaning `psql` meta-commands and database bootstrap DDL from a raw `.sql` script.
#[derive(Debug, Clone)]
pub struct SanitizedSqlScript {
    pub sql: String,
    pub warnings: Vec<String>,
}

/// Manages a local PostgreSQL instance (system binaries if available, otherwise `postgresql_embedded`)
/// with a persistent cached data directory so restarts skip `initdb` and load scripts in milliseconds.
pub struct EmbeddedPostgresManager {
    instance: Option<PostgreSQL>,
    db_counter: u64,
    active_db: Option<String>,
    uses_system_pg: bool,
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
            uses_system_pg: false,
        }
    }

    fn build_settings(system_dir: Option<&Path>) -> Settings {
        let mode_tag = if system_dir.is_some() { "sys" } else { "emb" };
        let pg_root = std::env::temp_dir()
            .join("cubitoforge_olap_pg")
            .join(mode_tag);
        let data_dir = pg_root.join("data");
        let password_file = pg_root.join(".pgpass");
        let _ = std::fs::create_dir_all(&pg_root);

        let mut builder = SettingsBuilder::new()
            .data_dir(&data_dir)
            .password_file(&password_file)
            .host("127.0.0.1")
            .port(0)
            .password(EMBEDDED_PASSWORD)
            .temporary(false)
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
            .config("max_parallel_workers_per_gather", "1");

        #[cfg(unix)]
        {
            let sock_dir = pg_root.join("sock");
            let _ = std::fs::create_dir_all(&sock_dir);
            builder = builder.socket_dir(sock_dir);
        }

        if let Some(dir) = system_dir {
            builder = builder
                .installation_dir(dir)
                .trust_installation_dir(true);
        }

        builder.build()
    }

    /// Starts the local PostgreSQL server if not already running, reporting progress stages.
    pub async fn ensure_started_with_progress<F>(
        &mut self,
        mut on_progress: F,
    ) -> Result<&PostgreSQL, OlapError>
    where
        F: FnMut(&str, u8),
    {
        if self.instance.is_none() {
            on_progress("Detectando motor PostgreSQL local...", 12);
            let sys_dir = detect_system_pg_installation_dir();
            self.uses_system_pg = sys_dir.is_some();
            let settings = Self::build_settings(sys_dir.as_deref());
            self.instance = Some(PostgreSQL::new(settings));
        }

        let mut needs_reset = false;
        {
            let pg = self.instance.as_mut().ok_or_else(|| {
                OlapError::EmbeddedPostgres("Instancia no inicializada".to_string())
            })?;

            if pg.status() != Status::Started {
                let status = pg.status();
                if matches!(status, Status::NotInstalled | Status::Installed) {
                    if self.uses_system_pg {
                        on_progress("Inicializando instancia local de PostgreSQL...", 25);
                    } else if status == Status::NotInstalled {
                        on_progress(
                            "Descargando PostgreSQL embebido (solo la primera vez)...",
                            22,
                        );
                    } else {
                        on_progress("Inicializando instancia PostgreSQL embebida...", 32);
                    }
                    pg.setup()
                        .await
                        .map_err(|e| OlapError::EmbeddedPostgres(e.to_string()))?;
                }

                // Clean stale postmaster.pid if left over from an unexpected termination.
                let pid_file = pg.settings().data_dir.join("postmaster.pid");
                if pid_file.exists() {
                    let _ = std::fs::remove_file(&pid_file);
                }

                on_progress("Iniciando servidor PostgreSQL...", 45);
                if let Err(start_err) = pg.start().await {
                    // Cached data_dir may be incompatible after a PostgreSQL version upgrade; wipe & retry once.
                    let data_dir = pg.settings().data_dir.clone();
                    let pw_file = pg.settings().password_file.clone();
                    if data_dir.exists() {
                        let _ = std::fs::remove_dir_all(&data_dir);
                        let _ = std::fs::remove_file(&pw_file);
                        needs_reset = true;
                    } else {
                        return Err(OlapError::EmbeddedPostgres(start_err.to_string()));
                    }
                }
            }
        }

        if needs_reset {
            on_progress("Re-inicializando directorio de datos PostgreSQL...", 35);
            let sys_dir = if self.uses_system_pg {
                detect_system_pg_installation_dir()
            } else {
                None
            };
            let mut fresh = PostgreSQL::new(Self::build_settings(sys_dir.as_deref()));
            fresh
                .setup()
                .await
                .map_err(|e| OlapError::EmbeddedPostgres(e.to_string()))?;
            fresh
                .start()
                .await
                .map_err(|e| OlapError::EmbeddedPostgres(e.to_string()))?;
            self.instance = Some(fresh);
        }

        self.instance
            .as_ref()
            .ok_or_else(|| OlapError::EmbeddedPostgres("Servidor embebido no disponible".to_string()))
    }

    /// Starts the local PostgreSQL server silently (used for background pre-warming).
    pub async fn ensure_started(&mut self) -> Result<&PostgreSQL, OlapError> {
        self.ensure_started_with_progress(|_, _| {}).await
    }

    /// Creates a clean database for `sql_path`, executes the sanitized script, and returns a live connection.
    pub async fn load_sql_file_with_progress<F>(
        &mut self,
        sql_path: &Path,
        mut on_progress: F,
    ) -> Result<(DbConnection, Vec<String>), OlapError>
    where
        F: FnMut(&str, u8),
    {
        on_progress("Leyendo archivo .sql...", 8);
        let raw_sql = tokio::fs::read_to_string(sql_path).await?;
        let file_name = sql_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("script.sql");
        self.load_sql_content_with_progress(&raw_sql, file_name, on_progress)
            .await
    }

    /// Creates a clean database from an in-memory SQL script, executes it, and returns a live connection.
    pub async fn load_sql_content_with_progress<F>(
        &mut self,
        raw_sql: &str,
        source_name: &str,
        mut on_progress: F,
    ) -> Result<(DbConnection, Vec<String>), OlapError>
    where
        F: FnMut(&str, u8),
    {
        let sanitized = sanitize_psql_script(raw_sql);
        let prev_db = self.active_db.take();

        self.db_counter += 1;
        let db_name = format!("cubo_forge_{}", self.db_counter);
        let port = {
            let pg = self
                .ensure_started_with_progress(|stage, pct| on_progress(stage, pct))
                .await?;
            pg.settings().port
        };

        on_progress("Preparando base de datos limpia...", 55);
        let bootstrap_url = format!(
            "postgresql://postgres:{EMBEDDED_PASSWORD}@127.0.0.1:{port}/postgres"
        );
        let (admin_client, admin_conn) = tokio_postgres::connect(&bootstrap_url, NoTls).await?;
        let admin_task = tokio::spawn(async move {
            let _ = admin_conn.await;
        });

        if let Some(old_db) = prev_db {
            let _ = admin_client
                .batch_execute(&format!(
                    "DROP DATABASE IF EXISTS {} WITH (FORCE);",
                    quote_ident(&old_db)
                ))
                .await;
        }
        let _ = admin_client
            .batch_execute(&format!(
                "DROP DATABASE IF EXISTS {} WITH (FORCE);",
                quote_ident(&db_name)
            ))
            .await;
        admin_client
            .batch_execute(&format!("CREATE DATABASE {};", quote_ident(&db_name)))
            .await?;

        drop(admin_client);
        let _ = admin_task.await;

        let target_url = format!(
            "postgresql://postgres:{EMBEDDED_PASSWORD}@127.0.0.1:{port}/{db_name}"
        );
        let label = format!("Embedded PostgreSQL ({source_name})");
        let conn = connect_url(&target_url, label, db_name.clone(), true).await?;
        self.active_db = Some(db_name);

        if !sanitized.sql.trim().is_empty() {
            on_progress("Ejecutando script SQL y poblando tablas...", 68);
            let _ = conn.client.batch_execute("SET synchronous_commit = off;").await;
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

    /// Convenience wrapper without progress callback.
    pub async fn load_sql_content(
        &mut self,
        raw_sql: &str,
        source_name: &str,
    ) -> Result<(DbConnection, Vec<String>), OlapError> {
        self.load_sql_content_with_progress(raw_sql, source_name, |_, _| {})
            .await
    }

    /// Stops the local PostgreSQL instance cleanly if running.
    pub async fn shutdown(&mut self) {
        if let Some(pg) = self.instance.take() {
            let _ = pg.stop().await;
        }
    }
}

/// Searches standard OS installation paths for pre-installed PostgreSQL binaries (`initdb`, `pg_ctl`, `postgres`)
/// so the app avoids downloading 150+ MB when PostgreSQL is already installed locally.
pub fn detect_system_pg_installation_dir() -> Option<PathBuf> {
    #[cfg(unix)]
    {
        let has_bins = |base: &Path| -> bool {
            let bin = base.join("bin");
            bin.join("initdb").is_file()
                && bin.join("pg_ctl").is_file()
                && bin.join("postgres").is_file()
        };

        let usr = Path::new("/usr");
        if has_bins(usr) {
            return Some(usr.to_path_buf());
        }

        // Ubuntu / Debian: /usr/lib/postgresql/<ver>/bin/*
        if let Ok(entries) = std::fs::read_dir("/usr/lib/postgresql") {
            let mut candidates: Vec<(u32, PathBuf)> = entries
                .flatten()
                .filter_map(|e| {
                    let path = e.path();
                    if has_bins(&path) {
                        let ver = e
                            .file_name()
                            .to_string_lossy()
                            .parse::<u32>()
                            .unwrap_or(0);
                        Some((ver, path))
                    } else {
                        None
                    }
                })
                .collect();
            candidates.sort_by(|a, b| b.0.cmp(&a.0));
            if let Some((_, best)) = candidates.into_iter().next() {
                return Some(best);
            }
        }

        // RHEL / Fedora PGDG: /usr/pgsql-<ver>/bin/*
        if let Ok(entries) = std::fs::read_dir("/usr") {
            let mut candidates: Vec<(u32, PathBuf)> = entries
                .flatten()
                .filter_map(|e| {
                    let name = e.file_name().to_string_lossy().to_string();
                    if let Some(ver_str) = name.strip_prefix("pgsql-") {
                        let path = e.path();
                        if has_bins(&path) {
                            let ver = ver_str.parse::<u32>().unwrap_or(0);
                            return Some((ver, path));
                        }
                    }
                    None
                })
                .collect();
            candidates.sort_by(|a, b| b.0.cmp(&a.0));
            if let Some((_, best)) = candidates.into_iter().next() {
                return Some(best);
            }
        }

        None
    }

    #[cfg(windows)]
    {
        let has_bins = |base: &Path| -> bool {
            let bin = base.join("bin");
            bin.join("initdb.exe").is_file()
                && bin.join("pg_ctl.exe").is_file()
                && bin.join("postgres.exe").is_file()
        };

        for root in [
            r"C:\Program Files\PostgreSQL",
            r"C:\Program Files (x86)\PostgreSQL",
        ] {
            if let Ok(entries) = std::fs::read_dir(root) {
                let mut candidates: Vec<(u32, PathBuf)> = entries
                    .flatten()
                    .filter_map(|e| {
                        let path = e.path();
                        if has_bins(&path) {
                            let ver = e
                                .file_name()
                                .to_string_lossy()
                                .parse::<u32>()
                                .unwrap_or(0);
                            Some((ver, path))
                        } else {
                            None
                        }
                    })
                    .collect();
                candidates.sort_by(|a, b| b.0.cmp(&a.0));
                if let Some((_, best)) = candidates.into_iter().next() {
                    return Some(best);
                }
            }
        }

        None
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
    let kw = rest.get(..8)?;
    if !kw.eq_ignore_ascii_case("IDENTITY") {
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
            if rest
                .get(..14)
                .is_some_and(|s| s.eq_ignore_ascii_case("AUTO_INCREMENT"))
            {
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
    use super::{detect_system_pg_installation_dir, sanitize_psql_script, EmbeddedPostgresManager};
    use crate::olap::introspector::{build_default_cube_config, introspect_schema};
    use crate::olap::models::{CubeQueryRequest, SqlQueryMode};
    use crate::olap::query_builder::execute_cube_query;
    use std::time::Instant;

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

    #[tokio::test]
    async fn end_to_end_demo_dw_loads_fast_when_system_pg_present() {
        if detect_system_pg_installation_dir().is_none() {
            return;
        }
        let demo_sql = include_str!("../../../examples/librerias_atenea_olap.sql");
        let t0 = Instant::now();
        let mut mgr = EmbeddedPostgresManager::new();
        let (conn, _warnings) = mgr
            .load_sql_content(demo_sql, "Test Demo")
            .await
            .expect("load demo sql");
        let load_ms = t0.elapsed().as_millis();

        let schema = introspect_schema(
            &conn.client,
            conn.source_label.clone(),
            conn.database_name.clone(),
            true,
        )
        .await
        .expect("introspect");
        let cfg = build_default_cube_config(&schema, None).expect("default cfg");
        assert_eq!(cfg.fact_schema, "dw");
        assert_eq!(cfg.fact_table, "fact_ventas");

        let resp = execute_cube_query(
            &conn.client,
            &cfg,
            &CubeQueryRequest {
                x_axis: cfg.x_axis.clone(),
                y_axis: cfg.y_axis.clone(),
                z_axis: cfg.z_axis.clone(),
                measure_id: cfg.active_measure_id.clone(),
                agg: Some(cfg.active_agg),
                filters: vec![],
                sql_mode: SqlQueryMode::Standard,
                pivot_column_values: None,
                limit: Some(5000),
            },
        )
        .await
        .expect("cube query");
        assert!(!resp.cells.is_empty());

        drop(conn);
        mgr.shutdown().await;
        println!(
            "Demo DW end-to-end load={load_ms}ms, cube_query={}ms, cells={}",
            resp.execution_ms,
            resp.cells.len()
        );
    }
}
