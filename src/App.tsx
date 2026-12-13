import { Suspense, lazy, useMemo } from "react";
import {
  AlertCircle,
  Box,
  Columns2,
  Database,
  Layers,
  Loader2,
  Network,
  Table,
  Terminal,
} from "lucide-react";
import { ConnectionModal } from "./components/ConnectionModal";
import { OlapSidebar } from "./components/OlapSidebar";
import { PivotTable2D } from "./components/PivotTable2D";
import { SchemaDrawer } from "./components/SchemaDrawer";
import { memberCacheKey, useOlapStore } from "./store/olapStore";

const CubeViewport3D = lazy(() =>
  import("./components/CubeViewport3D").then((m) => ({ default: m.CubeViewport3D })),
);
const SqlWorkbench = lazy(() =>
  import("./components/SqlWorkbench").then((m) => ({ default: m.SqlWorkbench })),
);

interface OperationBadge {
  kind: string;
  detail: string;
}

export function App() {
  const {
    schema,
    cubeConfig,
    initialCubeConfig,
    dimensionMembers,
    filters,
    warnings,
    mainView,
    isWorkbenchOpen,
    sqlMode,
    error,
    viewSource,
    setMainView,
    setConnectionModalOpen,
    setSchemaDrawerOpen,
    setWorkbenchOpen,
    clearError,
  } = useOlapStore();

  const operations = useMemo<OperationBadge[]>(() => {
    if (!cubeConfig) return [];
    const ops: OperationBadge[] = [];

    const filteredEntries = cubeConfig.dimensions
      .map((dim) => {
        const active = filters[dim.id];
        if (active === undefined) return null;
        const all = dimensionMembers[memberCacheKey(dim.id, dim.activeLevelIndex)] ?? [];
        if (all.length > 0 && active.length >= all.length) return null;
        return { dim, active };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (filteredEntries.length === 1 && filteredEntries[0].active.length === 1) {
      ops.push({
        kind: "SLICE",
        detail: `${filteredEntries[0].dim.name} = ${filteredEntries[0].active[0]}`,
      });
    } else if (filteredEntries.length >= 1) {
      ops.push({
        kind: "DICE",
        detail: filteredEntries
          .map((e) =>
            e.active.length === 0
              ? `${e.dim.name} = ∅`
              : `${e.dim.name} ∈ {${e.active.slice(0, 4).join(", ")}${e.active.length > 4 ? ", …" : ""}}`,
          )
          .join(" × "),
      });
    }

    if (initialCubeConfig) {
      for (const dim of cubeConfig.dimensions) {
        const initDim = initialCubeConfig.dimensions.find((d) => d.id === dim.id);
        if (!initDim) continue;
        const lvlName = dim.levels[dim.activeLevelIndex]?.name ?? "";
        if (dim.activeLevelIndex < initDim.activeLevelIndex) {
          ops.push({ kind: "ROLL-UP", detail: `${dim.name} al nivel ${lvlName}` });
        } else if (dim.activeLevelIndex > initDim.activeLevelIndex) {
          ops.push({ kind: "DRILL-DOWN", detail: `${dim.name} al nivel ${lvlName}` });
        }
      }

      const axisSig = (cfg: typeof cubeConfig) =>
        `${cfg.xAxis?.dimensionId ?? ""}|${cfg.yAxis?.dimensionId ?? ""}|${cfg.zAxis?.dimensionId ?? ""}`;
      if (mainView === "pivot") {
        const xDim = cubeConfig.dimensions.find((d) => d.id === cubeConfig.xAxis?.dimensionId)?.name ?? "X";
        const yDim = cubeConfig.dimensions.find((d) => d.id === cubeConfig.yAxis?.dimensionId)?.name ?? "Y";
        ops.push({ kind: "PIVOT", detail: `filas = ${xDim}, columnas = ${yDim}` });
      } else if (axisSig(cubeConfig) !== axisSig(initialCubeConfig)) {
        const xDim = cubeConfig.dimensions.find((d) => d.id === cubeConfig.xAxis?.dimensionId)?.name ?? "—";
        const yDim = cubeConfig.dimensions.find((d) => d.id === cubeConfig.yAxis?.dimensionId)?.name ?? "—";
        const zDim = cubeConfig.dimensions.find((d) => d.id === cubeConfig.zAxis?.dimensionId)?.name ?? "—";
        ops.push({ kind: "PIVOT", detail: `X = ${xDim}, Y = ${yDim}, Z = ${zDim}` });
      }
    }

    if (viewSource === "sqlProjection") {
      ops.push({ kind: "SQL 3D", detail: "Proyección directa desde consulta personalizada" });
    }

    return ops;
  }, [cubeConfig, initialCubeConfig, dimensionMembers, filters, mainView, viewSource]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#F7F6F2] text-[#14213D]">
      {/* Top Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-[#E2DED5] bg-[#FDFCF9] px-4">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#14213D] text-[#F7F6F2] shadow-xs">
              <Box className="h-4 w-4" />
            </div>
            <span className="text-sm font-bold tracking-tight text-[#14213D]">
              CubitoForge OLAP
            </span>
          </div>

          <button
            type="button"
            onClick={() => setConnectionModalOpen(true)}
            className="flex items-center gap-1.5 rounded-lg border border-[#E2DED5] bg-[#F7F6F2] px-2.5 py-1 text-xs font-medium text-[#14213D] hover:border-[#2F5D8A]"
          >
            <Database className="h-3.5 w-3.5 text-[#2F5D8A]" />
            <span className="max-w-60 truncate">
              {schema ? schema.sourceLabel : "Conectar .SQL / PostgreSQL"}
            </span>
          </button>

          {cubeConfig && (
            <button
              type="button"
              onClick={() => setSchemaDrawerOpen(true)}
              className="flex items-center gap-1.5 rounded-lg border border-[#E2DED5] bg-[#F7F6F2] px-2.5 py-1 text-xs text-[#4A5568] hover:border-[#2F5D8A]"
              title="Explorar esquema y cambiar tabla de hechos"
            >
              <Network className="h-3.5 w-3.5 text-[#B85A12]" />
              <span>
                Hecho:{" "}
                <strong className="font-mono text-[#14213D]">
                  {cubeConfig.factSchema}.{cubeConfig.factTable}
                </strong>
              </span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {/* View Mode */}
          <div className="flex items-center rounded-lg border border-[#E2DED5] bg-[#F7F6F2] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setMainView("3d")}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                mainView === "3d"
                  ? "bg-[#14213D] text-[#F7F6F2]"
                  : "text-[#4A5568] hover:text-[#14213D]"
              }`}
            >
              <Box className="h-3.5 w-3.5" />
              Cubo 3D
            </button>
            <button
              type="button"
              onClick={() => setMainView("split")}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                mainView === "split"
                  ? "bg-[#14213D] text-[#F7F6F2]"
                  : "text-[#4A5568] hover:text-[#14213D]"
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" />
              3D + Pivot
            </button>
            <button
              type="button"
              onClick={() => setMainView("pivot")}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                mainView === "pivot"
                  ? "bg-[#14213D] text-[#F7F6F2]"
                  : "text-[#4A5568] hover:text-[#14213D]"
              }`}
            >
              <Table className="h-3.5 w-3.5" />
              Pivot 2D
            </button>
          </div>

          <button
            type="button"
            onClick={() => setSchemaDrawerOpen(true)}
            disabled={!schema}
            className="flex items-center gap-1 rounded-lg border border-[#E2DED5] bg-[#FDFCF9] px-2.5 py-1 text-xs font-medium text-[#14213D] hover:border-[#2F5D8A] disabled:opacity-40"
          >
            <Layers className="h-3.5 w-3.5 text-[#2F5D8A]" />
            Esquema
          </button>

          <button
            type="button"
            onClick={() => setWorkbenchOpen(!isWorkbenchOpen)}
            className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
              isWorkbenchOpen
                ? "border-[#B85A12]/50 bg-[#F2A65A]/20 text-[#B85A12]"
                : "border-[#E2DED5] bg-[#FDFCF9] text-[#4A5568] hover:text-[#14213D]"
            }`}
          >
            <Terminal className="h-3.5 w-3.5" />
            SQL
          </button>
        </div>
      </header>

      {/* Non-blocking error or script sanitization notices */}
      {(error || warnings.length > 0) && (
        <div className="flex flex-col gap-1 border-b border-[#E2DED5] bg-[#FDFCF9] px-4 py-1.5 text-xs">
          {error && (
            <div className="flex items-center justify-between text-rose-700">
              <span className="flex items-center gap-1.5 font-medium">
                <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                {error}
              </span>
              <button
                type="button"
                onClick={clearError}
                className="text-[11px] font-semibold underline hover:text-rose-900"
              >
                Ocultar
              </button>
            </div>
          )}
          {warnings.map((w, i) => (
            <div key={i} className="text-[11px] text-[#B85A12]">
              • {w}
            </div>
          ))}
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex min-h-0 flex-1">
        <OlapSidebar />

        <div className="flex min-w-0 flex-1 flex-col bg-white">
          {/* Live OLAP Operation Banner */}
          {cubeConfig && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-[#E2DED5] border-l-4 border-l-[#B85A12] bg-[#FDFCF9] px-4 py-2 text-xs text-[#14213D]">
              {operations.length === 0 ? (
                <>
                  <strong className="text-[#B85A12]">Cubo completo</strong>
                  <span className="text-[#4A5568]">(sin filtros)</span>
                </>
              ) : (
                operations.map((op, idx) => (
                  <span key={`${op.kind}-${idx}`} className="inline-flex items-center gap-1">
                    {idx > 0 && <span className="mx-1 text-[#CBD5E1]">|</span>}
                    <strong className="text-[#B85A12]">{op.kind}:</strong>
                    <span>{op.detail}</span>
                  </span>
                ))
              )}
            </div>
          )}

          <div className="flex min-h-0 flex-1">
            {mainView === "3d" && (
              <div className="h-full w-full">
                <Suspense
                  fallback={
                    <div className="flex h-full items-center justify-center bg-[#F5F7FB] text-xs text-[#4A5568]">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#2F5D8A]" />
                      Cargando motor 3D...
                    </div>
                  }
                >
                  <CubeViewport3D />
                </Suspense>
              </div>
            )}
            {mainView === "pivot" && (
              <div className="h-full w-full">
                <PivotTable2D />
              </div>
            )}
            {mainView === "split" && (
              <div className="grid h-full w-full grid-cols-1 divide-y divide-[#E2DED5] xl:grid-cols-5 xl:divide-x xl:divide-y-0">
                <div className="min-h-0 xl:col-span-3">
                  <Suspense
                    fallback={
                      <div className="flex h-full items-center justify-center bg-[#F5F7FB] text-xs text-[#4A5568]">
                        <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#2F5D8A]" />
                        Cargando motor 3D...
                      </div>
                    }
                  >
                    <CubeViewport3D />
                  </Suspense>
                </div>
                <div className="min-h-0 xl:col-span-2">
                  <PivotTable2D />
                </div>
              </div>
            )}
          </div>

          {isWorkbenchOpen ? (
            <Suspense
              fallback={
                <div className="flex h-56 shrink-0 items-center justify-center border-t border-[#E2DED5] bg-[#FDFCF9] text-xs text-[#4A5568]">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#2F5D8A]" />
                  Cargando consola SQL...
                </div>
              }
            >
              <SqlWorkbench />
            </Suspense>
          ) : (
            cubeConfig && (
              <div className="flex h-8 shrink-0 items-center justify-between border-t border-[#E2DED5] bg-[#F7F6F2] px-4 text-[11px] text-[#4A5568]">
                <span className="flex items-center gap-2">
                  <Terminal className="h-3.5 w-3.5 text-[#B85A12]" />
                  <span>
                    SQL OLAP listo (<strong className="text-[#14213D]">{sqlMode}</strong>)
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setWorkbenchOpen(true)}
                  className="rounded border border-[#E2DED5] bg-white px-2.5 py-0.5 font-semibold text-[#14213D] hover:border-[#2F5D8A] hover:text-[#2F5D8A]"
                >
                  Abrir Consola SQL
                </button>
              </div>
            )
          )}
        </div>
      </div>

      <ConnectionModal />
      <SchemaDrawer />
    </div>
  );
}

export default App;
