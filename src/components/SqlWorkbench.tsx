import { PostgreSQL, sql } from "@codemirror/lang-sql";
import CodeMirror from "@uiw/react-codemirror";
import {
  AlertTriangle,
  Box,
  Check,
  Copy,
  Download,
  Link2,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  RefreshCw,
  Terminal,
  Unlink,
} from "lucide-react";
import { useMemo, useState } from "react";
import { downloadCsv } from "../lib/csvExport";
import { useOlapStore } from "../store/olapStore";

export function SqlWorkbench() {
  const {
    cubeConfig,
    sqlEditorText,
    sqlSyncLocked,
    sqlResult,
    sqlError,
    isRunningSql,
    viewSource,
    setSqlEditorText,
    syncSqlFromCube,
    runCustomSql,
    setSqlMode,
    setViewSource,
  } = useOlapStore();

  const [copied, setCopied] = useState(false);
  const [expandedHeight, setExpandedHeight] = useState(false);
  const extensions = useMemo(() => [sql({ dialect: PostgreSQL })], []);

  const handleLoadFactPreview = () => {
    if (!cubeConfig) return;
    const preview = `SELECT *\nFROM "${cubeConfig.factSchema}"."${cubeConfig.factTable}"\nLIMIT 50;`;
    setSqlEditorText(preview, true);
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(sqlEditorText);
    } catch {
      const t = document.createElement("textarea");
      t.value = sqlEditorText;
      document.body.appendChild(t);
      t.select();
      document.execCommand("copy");
      t.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <section
      className={`flex shrink-0 flex-col border-t border-[#E2DED5] bg-[#FDFCF9] transition-all ${
        expandedHeight ? "h-80" : "h-56"
      }`}
    >
      {/* Workbench Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2DED5] bg-[#F7F6F2] px-3 py-1.5">
        <div className="flex items-center gap-2 text-xs">
          <Terminal className="h-3.5 w-3.5 text-[#B85A12]" />
          <span className="font-semibold text-[#14213D]">Consola SQL PostgreSQL</span>
          <span
            className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
              sqlSyncLocked
                ? "bg-[#2F5D8A]/12 text-[#2F5D8A]"
                : "bg-[#F2A65A]/25 text-[#B85A12]"
            }`}
          >
            {sqlSyncLocked ? <Link2 className="h-2.5 w-2.5" /> : <Unlink className="h-2.5 w-2.5" />}
            {sqlSyncLocked ? "Sincronizado con el cubo" : "SQL editado manualmente"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              syncSqlFromCube();
              void setSqlMode("cube");
            }}
            disabled={!cubeConfig}
            className="rounded border border-[#E2DED5] bg-white px-2 py-1 text-[11px] font-medium text-[#14213D] hover:border-[#2F5D8A] disabled:opacity-40"
          >
            CUBE
          </button>
          <button
            type="button"
            onClick={() => {
              syncSqlFromCube();
              void setSqlMode("rollup");
            }}
            disabled={!cubeConfig}
            className="rounded border border-[#E2DED5] bg-white px-2 py-1 text-[11px] font-medium text-[#14213D] hover:border-[#2F5D8A] disabled:opacity-40"
          >
            ROLLUP
          </button>
          <button
            type="button"
            onClick={() => {
              syncSqlFromCube();
              void setSqlMode("pivotFilter");
            }}
            disabled={!cubeConfig}
            className="rounded border border-[#E2DED5] bg-white px-2 py-1 text-[11px] font-medium text-[#14213D] hover:border-[#2F5D8A] disabled:opacity-40"
          >
            PIVOT FILTER
          </button>
          <button
            type="button"
            onClick={handleLoadFactPreview}
            disabled={!cubeConfig}
            className="rounded border border-[#E2DED5] bg-white px-2 py-1 text-[11px] font-medium text-[#14213D] hover:border-[#2F5D8A] disabled:opacity-40"
          >
            SELECT * Hechos
          </button>

          {!sqlSyncLocked && (
            <button
              type="button"
              onClick={syncSqlFromCube}
              className="flex items-center gap-1 rounded border border-[#E2DED5] bg-white px-2 py-1 text-[11px] font-medium text-[#2F5D8A] hover:border-[#2F5D8A]"
              title="Restaurar SQL generado por el cubo"
            >
              <RefreshCw className="h-3 w-3" />
              Sincronizar
            </button>
          )}

          <button
            type="button"
            onClick={handleCopySql}
            className={`flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium transition ${
              copied
                ? "border-[#B85A12] bg-[#F2A65A]/30 text-[#14213D]"
                : "border-[#E2DED5] bg-white text-[#14213D] hover:border-[#B85A12] hover:text-[#B85A12]"
            }`}
          >
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            {copied ? "Copiada" : "Copiar SQL"}
          </button>

          {sqlResult?.mappedCells && sqlResult.mappedCells.length > 0 && (
            <button
              type="button"
              onClick={() =>
                setViewSource(viewSource === "sqlProjection" ? "cube" : "sqlProjection")
              }
              className={`flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold transition ${
                viewSource === "sqlProjection"
                  ? "bg-[#B85A12] text-white"
                  : "bg-[#F2A65A]/25 text-[#B85A12] hover:bg-[#F2A65A]/40"
              }`}
            >
              <Box className="h-3 w-3" />
              {viewSource === "sqlProjection" ? "Viendo Proyección 3D" : "Proyectar en 3D"}
            </button>
          )}

          <button
            type="button"
            onClick={() => runCustomSql()}
            disabled={isRunningSql || !cubeConfig}
            className="flex items-center gap-1 rounded-md bg-[#14213D] px-3 py-1 text-[11px] font-semibold text-[#F7F6F2] hover:bg-[#2F5D8A] disabled:opacity-40"
          >
            {isRunningSql ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Play className="h-3 w-3" />
            )}
            Ejecutar SQL
          </button>

          <button
            type="button"
            onClick={() => setExpandedHeight((v) => !v)}
            className="rounded p-1 text-[#4A5568] hover:bg-white hover:text-[#14213D]"
            title={expandedHeight ? "Contraer consola" : "Expandir consola"}
          >
            {expandedHeight ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Split: Deep Navy CodeMirror Editor | Light Results Table */}
      <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-[#E2DED5] lg:grid-cols-2 lg:divide-x lg:divide-y-0">
        <div
          className="min-h-0 overflow-auto bg-[#14213D]"
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
              e.preventDefault();
              void runCustomSql();
            }
          }}
        >
          <CodeMirror
            value={sqlEditorText}
            onChange={(val) => setSqlEditorText(val, true)}
            extensions={extensions}
            theme="dark"
            height="100%"
            className="h-full text-xs"
            basicSetup={{
              lineNumbers: true,
              highlightActiveLine: true,
              autocompletion: true,
            }}
          />
        </div>

        <div className="flex min-h-0 flex-col bg-white text-[#14213D]">
          {sqlError ? (
            <div className="m-3 flex items-start gap-2 rounded-lg border border-rose-300 bg-rose-50 p-3 text-xs text-rose-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <pre className="whitespace-pre-wrap font-mono text-[11px]">{sqlError}</pre>
            </div>
          ) : sqlResult ? (
            <>
              <div className="flex items-center justify-between border-b border-[#E2DED5] bg-[#FDFCF9] px-3 py-1.5 text-[11px] text-[#4A5568]">
                <div className="flex items-center gap-2">
                  <span>
                    <strong className="text-[#14213D]">{sqlResult.rowCount}</strong> fila(s) ·{" "}
                    <span className="font-mono font-semibold text-[#2F5D8A]">
                      {sqlResult.executionMs} ms
                    </span>
                  </span>
                  {sqlResult.rows.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        downloadCsv(
                          "cubitoforge_sql_result.csv",
                          sqlResult.columns,
                          sqlResult.rows.map((r) =>
                            r.map((cell) =>
                              cell === null || cell === undefined
                                ? ""
                                : typeof cell === "object"
                                  ? JSON.stringify(cell)
                                  : (cell as string | number | boolean),
                            ),
                          ),
                        )
                      }
                      className="flex items-center gap-1 rounded border border-[#E2DED5] bg-white px-1.5 py-0.5 text-[10px] font-medium text-[#14213D] hover:border-[#2F5D8A] hover:text-[#2F5D8A]"
                    >
                      <Download className="h-2.5 w-2.5" />
                      CSV
                    </button>
                  )}
                </div>
                {sqlResult.mappedCells && sqlResult.mappedCells.length > 0 ? (
                  <span className="font-medium text-[#B85A12]">
                    Mapeado a Cubo 3D ({sqlResult.mappedCells.length} celdas)
                  </span>
                ) : (
                  sqlResult.warning && (
                    <span className="truncate text-[#4A5568]">{sqlResult.warning}</span>
                  )
                )}
              </div>

              <div className="flex-1 overflow-auto">
                <table className="w-full border-collapse text-[11px]">
                  <thead>
                    <tr className="border-b border-[#E2DED5] bg-[#F7F6F2]">
                      {sqlResult.columns.map((col, idx) => (
                        <th
                          key={`${col}-${idx}`}
                          className="sticky top-0 bg-[#F7F6F2] px-2.5 py-1.5 text-left font-semibold text-[#14213D]"
                        >
                          <span>{col}</span>
                          <span className="ml-1 font-mono text-[9px] text-[#4A5568]">
                            {sqlResult.columnTypes[idx]}
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sqlResult.rows.slice(0, 200).map((row, rIdx) => (
                      <tr
                        key={rIdx}
                        className="border-b border-[#E2DED5]/60 hover:bg-[#F7F6F2]/60"
                      >
                        {row.map((val, cIdx) => (
                          <td
                            key={cIdx}
                            className="max-w-xs truncate px-2.5 py-1 font-mono text-[#14213D]"
                          >
                            {val === null ? (
                              <span className="text-[#94A3B8] italic">NULL</span>
                            ) : typeof val === "object" ? (
                              JSON.stringify(val)
                            ) : (
                              String(val)
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="flex h-full items-center justify-center p-4 text-xs text-[#4A5568]">
              Presiona{" "}
              <kbd className="mx-1 rounded border border-[#E2DED5] bg-[#F7F6F2] px-1.5 py-0.5 text-[#14213D]">
                Ctrl+Enter
              </kbd>{" "}
              o <strong className="mx-1 text-[#14213D]">Ejecutar SQL</strong> para consultar PostgreSQL y proyectar resultados al cubo 3D.
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
