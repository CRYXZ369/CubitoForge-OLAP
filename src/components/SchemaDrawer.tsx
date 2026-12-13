import { useEffect } from "react";
import { ArrowRight, KeyRound, Layers, Table2, X } from "lucide-react";
import { useOlapStore } from "../store/olapStore";

export function SchemaDrawer() {
  const {
    schema,
    cubeConfig,
    isSchemaDrawerOpen,
    setSchemaDrawerOpen,
    switchFactTable,
  } = useOlapStore();

  useEffect(() => {
    if (!isSchemaDrawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSchemaDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isSchemaDrawerOpen, setSchemaDrawerOpen]);

  if (!isSchemaDrawerOpen || !schema) return null;

  const sortedTables = [...schema.tables].sort((a, b) => b.factScore - a.factScore);

  const handleSelectFact = async (factSchema: string, factTable: string) => {
    await switchFactTable(factSchema, factTable);
    setSchemaDrawerOpen(false);
  };

  return (
    <div
      onClick={() => setSchemaDrawerOpen(false)}
      className="fixed inset-0 z-40 flex justify-end bg-[#14213D]/35 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col border-l border-[#E2DED5] bg-[#F7F6F2] text-[#14213D] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[#E2DED5] bg-[#FDFCF9] px-5 py-4">
          <div>
            <h3 className="text-sm font-semibold text-[#14213D]">Explorador de Esquema</h3>
            <p className="text-xs text-[#4A5568]">
              {schema.sourceLabel} · {schema.tables.length} tabla(s)
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSchemaDrawerOpen(false)}
            className="rounded-lg p-1.5 text-[#4A5568] hover:bg-[#F7F6F2] hover:text-[#14213D]"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {sortedTables.map((table) => {
            const isActiveFact =
              cubeConfig?.factSchema === table.schema &&
              cubeConfig?.factTable === table.name;

            return (
              <div
                key={`${table.schema}.${table.name}`}
                className={`rounded-xl border p-3.5 transition ${
                  isActiveFact
                    ? "border-[#2F5D8A] bg-white shadow-sm"
                    : "border-[#E2DED5] bg-[#FDFCF9]"
                }`}
              >
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#14213D]">
                      <Table2 className="h-3.5 w-3.5 text-[#2F5D8A]" />
                      <span>
                        {table.schema}.{table.name}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[#4A5568]">
                      <span>~{table.rowEstimate.toLocaleString()} filas</span>
                      <span>·</span>
                      <span>Score hecho: {table.factScore}</span>
                      {table.isFactCandidate && (
                        <span className="rounded bg-[#F2A65A]/30 px-1.5 py-0.5 text-[10px] font-semibold text-[#B85A12]">
                          Candidato Hechos
                        </span>
                      )}
                    </div>
                  </div>

                  {isActiveFact ? (
                    <span className="flex items-center gap-1 rounded-md bg-[#14213D] px-2 py-1 text-[11px] font-semibold text-[#F7F6F2]">
                      <Layers className="h-3 w-3" />
                      Hecho Activo
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleSelectFact(table.schema, table.name)}
                      className="rounded-md border border-[#E2DED5] bg-[#F7F6F2] px-2 py-1 text-[11px] font-medium text-[#14213D] hover:border-[#2F5D8A] hover:text-[#2F5D8A]"
                    >
                      Usar como Hecho
                    </button>
                  )}
                </div>

                <div className="space-y-1 border-t border-[#E2DED5] pt-2">
                  {table.columns.map((col) => {
                    const fk = table.foreignKeys.find((f) => f.fromColumn === col.name);
                    return (
                      <div
                        key={col.name}
                        className="flex items-center justify-between text-[11px] text-[#14213D]"
                      >
                        <div className="flex items-center gap-1.5">
                          {col.isPrimaryKey && (
                            <span title="Primary Key" className="inline-flex">
                              <KeyRound className="h-3 w-3 text-[#B85A12]" />
                            </span>
                          )}
                          <span className="font-mono">{col.name}</span>
                          {fk && (
                            <span className="flex items-center gap-0.5 text-[10px] font-medium text-[#047857]">
                              <ArrowRight className="h-2.5 w-2.5" />
                              {fk.toSchema}.{fk.toTable}
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-[10px] text-[#4A5568]">
                          {col.udtName}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
