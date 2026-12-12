import { useState, type FormEvent } from "react";
import {
  AlertCircle,
  Database,
  FileCode2,
  FolderOpen,
  Loader2,
  Server,
  Sparkles,
  X,
} from "lucide-react";
import { pickSqlFileDialog } from "../lib/tauriApi";
import { useOlapStore } from "../store/olapStore";

export function ConnectionModal() {
  const {
    isConnectionModalOpen,
    setConnectionModalOpen,
    isConnecting,
    error,
    clearError,
    loadDemoCube,
    loadSqlFile,
    connectPostgres,
    schema,
  } = useOlapStore();

  const [tab, setTab] = useState<"sql" | "pg">("sql");
  const [sqlPath, setSqlPath] = useState("");
  const [useUri, setUseUri] = useState(false);
  const [uri, setUri] = useState("postgresql://postgres:postgres@localhost:5432/librerias_atenea");
  const [host, setHost] = useState("localhost");
  const [port, setPort] = useState("5432");
  const [database, setDatabase] = useState("librerias_atenea");
  const [user, setUser] = useState("postgres");
  const [password, setPassword] = useState("");

  if (!isConnectionModalOpen) return null;

  const handleBrowseSql = async () => {
    clearError();
    try {
      const picked = await pickSqlFileDialog();
      if (picked) {
        setSqlPath(picked);
        await loadSqlFile(picked);
      }
    } catch (err) {
      useOlapStore.setState({ error: String(err) });
    }
  };

  const handleSubmitSql = async (e: FormEvent) => {
    e.preventDefault();
    if (!sqlPath.trim()) return;
    await loadSqlFile(sqlPath.trim());
  };

  const handleSubmitPg = async (e: FormEvent) => {
    e.preventDefault();
    if (useUri) {
      await connectPostgres({ uri: uri.trim() });
    } else {
      await connectPostgres({
        host: host.trim() || "localhost",
        port: Number(port) || 5432,
        database: database.trim() || "postgres",
        user: user.trim() || "postgres",
        password,
      });
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14213D]/45 p-4 backdrop-blur-sm">
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-[#E2DED5] bg-[#FDFCF9] text-[#14213D] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#E2DED5] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#14213D] text-[#F7F6F2]">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#14213D]">
                Conectar Fuente de Datos OLAP
              </h2>
              <p className="text-xs text-[#4A5568]">
                Importa un script .sql en PostgreSQL embebido o conéctate a un servidor
              </p>
            </div>
          </div>
          {schema && (
            <button
              type="button"
              onClick={() => setConnectionModalOpen(false)}
              className="rounded-lg p-1.5 text-[#4A5568] hover:bg-[#F7F6F2] hover:text-[#14213D]"
              aria-label="Cerrar"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 border-b border-[#E2DED5] bg-[#F7F6F2] p-1.5">
          <button
            type="button"
            onClick={() => {
              clearError();
              setTab("sql");
            }}
            className={`flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold transition ${
              tab === "sql"
                ? "bg-[#14213D] text-[#F7F6F2] shadow-xs"
                : "text-[#4A5568] hover:text-[#14213D]"
            }`}
          >
            <FileCode2 className="h-4 w-4" />
            Archivo .SQL (Embebido)
          </button>
          <button
            type="button"
            onClick={() => {
              clearError();
              setTab("pg");
            }}
            className={`flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold transition ${
              tab === "pg"
                ? "bg-[#14213D] text-[#F7F6F2] shadow-xs"
                : "text-[#4A5568] hover:text-[#14213D]"
            }`}
          >
            <Server className="h-4 w-4" />
            Servidor PostgreSQL
          </button>
        </div>

        <div className="p-6">
          {error && (
            <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-rose-300 bg-rose-50 p-3 text-xs text-rose-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <span className="break-words">{error}</span>
            </div>
          )}

          {tab === "sql" ? (
            <form onSubmit={handleSubmitSql} className="space-y-4">
              <p className="text-xs leading-relaxed text-[#4A5568]">
                CubitoForge iniciará una instancia real temporal de{" "}
                <span className="font-semibold text-[#14213D]">PostgreSQL</span>, limpiará comandos
                de consola (<code className="font-semibold text-[#2F5D8A]">\c</code>,{" "}
                <code className="font-semibold text-[#2F5D8A]">\dt</code>) y analizará automáticamente hechos,
                dimensiones, jerarquías y métricas.
              </p>

              <button
                type="button"
                disabled={isConnecting}
                onClick={handleBrowseSql}
                className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[#2F5D8A]/50 bg-[#8EC5FF]/15 px-4 py-6 text-sm font-semibold text-[#2F5D8A] transition hover:border-[#2F5D8A] hover:bg-[#8EC5FF]/25 disabled:opacity-50"
              >
                {isConnecting ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <FolderOpen className="h-5 w-5" />
                )}
                {isConnecting
                  ? "Iniciando PostgreSQL y cargando script..."
                  : "Seleccionar archivo .sql..."}
              </button>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#4A5568]">
                  O ingresa la ruta del script .sql
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={sqlPath}
                    onChange={(e) => setSqlPath(e.target.value)}
                    placeholder="/ruta/a/tu/esquema.sql"
                    className="flex-1 rounded-lg border border-[#E2DED5] bg-white px-3 py-2 text-xs text-[#14213D] placeholder:text-[#94A3B8] focus:border-[#2F5D8A] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isConnecting || !sqlPath.trim()}
                    className="rounded-lg bg-[#14213D] px-4 py-2 text-xs font-semibold text-[#F7F6F2] hover:bg-[#2F5D8A] disabled:opacity-50"
                  >
                    Cargar
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <form onSubmit={handleSubmitPg} className="space-y-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#14213D]">Modo de conexión</span>
                <button
                  type="button"
                  onClick={() => setUseUri((v) => !v)}
                  className="text-xs font-semibold text-[#2F5D8A] hover:underline"
                >
                  {useUri ? "Usar campos individuales" : "Usar URI de conexión"}
                </button>
              </div>

              {useUri ? (
                <div>
                  <label className="mb-1 block text-xs text-[#4A5568]">PostgreSQL URI</label>
                  <input
                    type="text"
                    value={uri}
                    onChange={(e) => setUri(e.target.value)}
                    placeholder="postgresql://usuario:clave@localhost:5432/base"
                    className="w-full rounded-lg border border-[#E2DED5] bg-white px-3 py-2 font-mono text-xs text-[#14213D] focus:border-[#2F5D8A] focus:outline-none"
                  />
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs text-[#4A5568]">Host</label>
                    <input
                      type="text"
                      value={host}
                      onChange={(e) => setHost(e.target.value)}
                      className="w-full rounded-lg border border-[#E2DED5] bg-white px-3 py-2 text-xs text-[#14213D] focus:border-[#2F5D8A] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-[#4A5568]">Puerto</label>
                    <input
                      type="number"
                      value={port}
                      onChange={(e) => setPort(e.target.value)}
                      className="w-full rounded-lg border border-[#E2DED5] bg-white px-3 py-2 text-xs text-[#14213D] focus:border-[#2F5D8A] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-[#4A5568]">Base de datos</label>
                    <input
                      type="text"
                      value={database}
                      onChange={(e) => setDatabase(e.target.value)}
                      className="w-full rounded-lg border border-[#E2DED5] bg-white px-3 py-2 text-xs text-[#14213D] focus:border-[#2F5D8A] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-[#4A5568]">Usuario</label>
                    <input
                      type="text"
                      value={user}
                      onChange={(e) => setUser(e.target.value)}
                      className="w-full rounded-lg border border-[#E2DED5] bg-white px-3 py-2 text-xs text-[#14213D] focus:border-[#2F5D8A] focus:outline-none"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="mb-1 block text-xs text-[#4A5568]">Contraseña</label>
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="(opcional)"
                      className="w-full rounded-lg border border-[#E2DED5] bg-white px-3 py-2 text-xs text-[#14213D] focus:border-[#2F5D8A] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={isConnecting}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#14213D] px-4 py-2.5 text-xs font-semibold text-[#F7F6F2] hover:bg-[#2F5D8A] disabled:opacity-50"
              >
                {isConnecting && <Loader2 className="h-4 w-4 animate-spin" />}
                {isConnecting ? "Conectando e introspectando esquema..." : "Conectar y Analizar Cubo"}
              </button>
            </form>
          )}

          {/* 1-click Built-in Demo */}
          <div className="mt-5 border-t border-[#E2DED5] pt-4">
            <button
              type="button"
              disabled={isConnecting}
              onClick={() => void loadDemoCube()}
              className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#F2A65A]/70 bg-[#F2A65A]/15 px-4 py-3 text-left transition hover:border-[#B85A12] hover:bg-[#F2A65A]/25 disabled:opacity-50"
            >
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#B85A12] text-white">
                  {isConnecting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                </div>
                <div>
                  <div className="text-xs font-bold text-[#14213D]">
                    Probar Demo Integrada (Librerías Atenea · 720 ventas)
                  </div>
                  <div className="text-[11px] text-[#4A5568]">
                    Esquema estrella/copo de nieve real en PostgreSQL embebido con 1 clic
                  </div>
                </div>
              </div>
              <span className="shrink-0 rounded-md bg-[#14213D] px-2.5 py-1 text-[11px] font-semibold text-[#F7F6F2]">
                Abrir Demo
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
