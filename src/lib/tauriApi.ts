import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  CubeConfig,
  CubeQueryRequest,
  CubeQueryResponse,
  LoadSourceResponse,
  PostgresConnectionParams,
  SqlExecutionResult,
} from "../types/olap";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function assertTauri(): void {
  if (!isTauriRuntime()) {
    throw new Error(
      "CubitoForge OLAP requiere ejecutarse dentro de la ventana nativa Tauri (`npm run tauri dev`).",
    );
  }
}

export async function pickSqlFileDialog(): Promise<string | null> {
  assertTauri();
  const selected = await open({
    multiple: false,
    directory: false,
    title: "Seleccionar script SQL de PostgreSQL",
    filters: [{ name: "Scripts SQL", extensions: ["sql"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function loadDemoCube(): Promise<LoadSourceResponse> {
  assertTauri();
  return invoke<LoadSourceResponse>("load_demo_cube");
}

export async function loadSqlFile(path: string): Promise<LoadSourceResponse> {
  assertTauri();
  return invoke<LoadSourceResponse>("load_sql_file", { path });
}

export async function connectPostgres(
  params: PostgresConnectionParams,
): Promise<LoadSourceResponse> {
  assertTauri();
  return invoke<LoadSourceResponse>("connect_postgres", { params });
}

export async function getCubeConfig(): Promise<CubeConfig> {
  assertTauri();
  return invoke<CubeConfig>("get_cube_config");
}

export async function updateCubeConfig(config: CubeConfig): Promise<CubeConfig> {
  assertTauri();
  return invoke<CubeConfig>("update_cube_config", { config });
}

export async function fetchCubeData(
  request: CubeQueryRequest,
): Promise<CubeQueryResponse> {
  assertTauri();
  return invoke<CubeQueryResponse>("fetch_cube_data", { request });
}

export async function fetchDimensionValues(
  dimensionId: string,
  levelIndex?: number,
): Promise<string[]> {
  assertTauri();
  return invoke<string[]>("fetch_dimension_values", {
    dimensionId,
    levelIndex: levelIndex ?? null,
  });
}

export async function executeCustomSql(sql: string): Promise<SqlExecutionResult> {
  assertTauri();
  return invoke<SqlExecutionResult>("execute_custom_sql", { sql });
}
