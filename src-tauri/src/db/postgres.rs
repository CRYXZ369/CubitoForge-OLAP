use std::sync::Arc;
use tokio_postgres::{Client, Config, NoTls};

use crate::olap::models::{OlapError, PostgresConnectionParams};

/// Active PostgreSQL client wrapper shared across OLAP commands.
#[derive(Clone)]
pub struct DbConnection {
    pub client: Arc<Client>,
    pub source_label: String,
    pub database_name: String,
    pub is_embedded: bool,
}

/// Connects to an external/local PostgreSQL instance from URI or discrete parameters.
pub async fn connect_with_params(
    params: &PostgresConnectionParams,
) -> Result<DbConnection, OlapError> {
    if let Some(uri) = params
        .uri
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let config: Config = uri.parse()?;
        let db_name = config.get_dbname().unwrap_or("postgres").to_string();
        let label = sanitize_uri_label(uri, &db_name);
        return connect_config(config, label, db_name, false).await;
    }

    let host = params
        .host
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("localhost");
    let port = params.port.unwrap_or(5432);
    let database = params
        .database
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("postgres");
    let user = params
        .user
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("postgres");

    let mut config = Config::new();
    config.host(host).port(port).dbname(database).user(user);
    if let Some(password) = params.password.as_deref() {
        config.password(password);
    }

    let label = format!("postgres://{user}@{host}:{port}/{database}");
    connect_config(config, label, database.to_string(), false).await
}

/// Connects to a PostgreSQL instance using a full connection URL.
pub async fn connect_url(
    url: &str,
    source_label: String,
    database_name: String,
    is_embedded: bool,
) -> Result<DbConnection, OlapError> {
    let config: Config = url.parse()?;
    connect_config(config, source_label, database_name, is_embedded).await
}

async fn connect_config(
    config: Config,
    source_label: String,
    database_name: String,
    is_embedded: bool,
) -> Result<DbConnection, OlapError> {
    let (client, connection) = config.connect(NoTls).await?;

    tokio::spawn(async move {
        if let Err(err) = connection.await {
            eprintln!("PostgreSQL connection task error: {err}");
        }
    });

    // Verify the connection is responsive before caching it in state.
    client.simple_query("SELECT 1").await?;

    Ok(DbConnection {
        client: Arc::new(client),
        source_label,
        database_name,
        is_embedded,
    })
}

fn sanitize_uri_label(uri: &str, db_name: &str) -> String {
    if let Some(at_pos) = uri.find('@') {
        let host_part = &uri[at_pos + 1..];
        format!("postgres://{host_part}")
    } else {
        format!("PostgreSQL ({db_name})")
    }
}
