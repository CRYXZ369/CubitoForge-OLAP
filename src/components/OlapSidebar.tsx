import { useEffect, useState } from "react";
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  Filter,
  RefreshCw,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
} from "lucide-react";
import { memberCacheKey, useOlapStore } from "../store/olapStore";
import type { AggregationFn, DimensionConfig, SqlQueryMode } from "../types/olap";

const AGG_OPTIONS: AggregationFn[] = ["SUM", "AVG", "COUNT", "MIN", "MAX"];

const SQL_MODE_OPTIONS: { id: SqlQueryMode; label: string }[] = [
  { id: "standard", label: "GROUP BY" },
  { id: "cube", label: "CUBE" },
  { id: "rollup", label: "ROLLUP" },
  { id: "pivotFilter", label: "PIVOT FILTER" },
];

function DimensionCard({
  dim,
  axisTags,
}: {
  dim: DimensionConfig;
  axisTags: string[];
}) {
  const {
    filters,
    dimensionMembers,
    stepHierarchy,
    setDimensionLevel,
    setFilterValues,
    selectAllMembers,
    deselectAllMembers,
    sliceSingleValue,
    ensureDimensionMembers,
  } = useOlapStore();

  const [expanded, setExpanded] = useState(axisTags.length > 0);
  const [search, setSearch] = useState("");

  const activeFilter = filters[dim.id];
  const membersKey = memberCacheKey(dim.id, dim.activeLevelIndex);
  const members = dimensionMembers[membersKey] ?? [];

  useEffect(() => {
    if (expanded && members.length === 0) {
      void ensureDimensionMembers(dim.id, dim.activeLevelIndex);
    }
  }, [expanded, members.length, dim.id, dim.activeLevelIndex, ensureDimensionMembers]);

  const handleToggleExpand = async () => {
    const next = !expanded;
    setExpanded(next);
    if (next) {
      await ensureDimensionMembers(dim.id, dim.activeLevelIndex);
    }
  };

  const selectedCount =
    activeFilter === undefined ? members.length : activeFilter.length;
  const allSelected =
    activeFilter === undefined ||
    (members.length > 0 && activeFilter.length >= members.length);
  const noneSelected = Array.isArray(activeFilter) && activeFilter.length === 0;

  const toggleMember = async (val: string) => {
    const currentSet =
      activeFilter === undefined ? new Set(members) : new Set(activeFilter);
    if (currentSet.has(val)) {
      currentSet.delete(val);
    } else {
      currentSet.add(val);
    }
    await setFilterValues(dim.id, Array.from(currentSet));
  };

  const filteredMembers = members.filter((m) =>
    m.toLowerCase().includes(search.trim().toLowerCase()),
  );

  const canRollUp = dim.activeLevelIndex > 0;
  const canDrillDown = dim.activeLevelIndex < dim.levels.length - 1;

  return (
    <div className="rounded-xl border border-[#E2DED5] border-t-4 border-t-[#14213D] bg-[#FDFCF9] p-3 shadow-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-xs font-semibold text-[#14213D]">
              {dim.name}
            </span>
            {axisTags.map((tag) => (
              <span
                key={tag}
                className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                  tag === "X"
                    ? "bg-[#1D4ED8]/12 text-[#1D4ED8]"
                    : tag === "Y"
                      ? "bg-[#047857]/12 text-[#047857]"
                      : "bg-[#B85A12]/12 text-[#B85A12]"
                }`}
              >
                {tag}
              </span>
            ))}
          </div>
          <p className="mt-0.5 truncate text-[11px] text-[#4A5568]">
            Nivel:{" "}
            <span className="font-medium text-[#14213D]">
              {dim.levels[dim.activeLevelIndex]?.name ?? "—"}
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={handleToggleExpand}
          className="flex shrink-0 items-center gap-1 rounded-md border border-[#E2DED5] bg-[#F7F6F2] px-1.5 py-1 text-[10px] font-medium text-[#14213D] hover:border-[#2F5D8A]"
          title={expanded ? "Ocultar casillas" : "Mostrar casillas"}
        >
          {expanded ? (
            <ChevronDown className="h-3 w-3" />
          ) : (
            <ChevronRight className="h-3 w-3" />
          )}
          <Filter className="h-2.5 w-2.5 text-[#2F5D8A]" />
          <span>
            {selectedCount}/{members.length}
          </span>
        </button>
      </div>

      {/* Roll-up / Drill-down buttons */}
      {dim.levels.length > 1 && (
        <div className="mt-2 grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={!canRollUp}
            onClick={() => stepHierarchy(dim.id, "up")}
            className="rounded-md border border-[#E2DED5] bg-[#F7F6F2] px-2 py-1 text-[11px] font-medium text-[#14213D] transition hover:border-[#2F5D8A] hover:text-[#2F5D8A] disabled:cursor-default disabled:text-[#B8B4AA] disabled:hover:border-[#E2DED5]"
          >
            ▲ Roll-up
          </button>
          <button
            type="button"
            disabled={!canDrillDown}
            onClick={() => stepHierarchy(dim.id, "down")}
            className="rounded-md border border-[#E2DED5] bg-[#F7F6F2] px-2 py-1 text-[11px] font-medium text-[#14213D] transition hover:border-[#2F5D8A] hover:text-[#2F5D8A] disabled:cursor-default disabled:text-[#B8B4AA] disabled:hover:border-[#E2DED5]"
          >
            ▼ Drill-down
          </button>
        </div>
      )}

      {/* Hierarchy breadcrumbs for 3+ levels */}
      {dim.levels.length > 2 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {dim.levels.map((lvl, idx) => (
            <button
              key={`${lvl.tableName}-${lvl.column}-${idx}`}
              type="button"
              onClick={() => setDimensionLevel(dim.id, idx)}
              className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                idx === dim.activeLevelIndex
                  ? "bg-[#2F5D8A] text-white"
                  : "bg-[#F7F6F2] text-[#4A5568] hover:text-[#14213D]"
              }`}
            >
              {lvl.name}
            </button>
          ))}
        </div>
      )}

      {/* Checkboxes + Todas / Ninguna */}
      {expanded && (
        <div className="mt-2.5 space-y-1.5 border-t border-[#E2DED5] pt-2">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-medium text-[#4A5568]">
              {noneSelected
                ? "0 seleccionadas"
                : allSelected
                  ? "Todas visibles"
                  : selectedCount === 1
                    ? "Slice (1)"
                    : `Dice (${selectedCount}/${members.length})`}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={allSelected}
                onClick={() => selectAllMembers(dim.id)}
                className="rounded border border-[#E2DED5] bg-[#F7F6F2] px-1.5 py-0.5 text-[10px] font-semibold text-[#2F5D8A] hover:border-[#2F5D8A] disabled:opacity-40"
              >
                Todas
              </button>
              <button
                type="button"
                disabled={noneSelected}
                onClick={() => deselectAllMembers(dim.id)}
                className="rounded border border-[#E2DED5] bg-[#F7F6F2] px-1.5 py-0.5 text-[10px] font-semibold text-[#B85A12] hover:border-[#B85A12] disabled:opacity-40"
              >
                Ninguna
              </button>
            </div>
          </div>

          {members.length > 8 && (
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar miembro..."
              className="w-full rounded-md border border-[#E2DED5] bg-white px-2 py-1 text-[11px] text-[#14213D] placeholder:text-[#94A3B8] focus:border-[#2F5D8A] focus:outline-none"
            />
          )}

          <div className="max-h-40 space-y-0.5 overflow-y-auto pr-1">
            {filteredMembers.length === 0 ? (
              <p className="py-1 text-[11px] text-[#4A5568]">Sin miembros</p>
            ) : (
              filteredMembers.map((member) => {
                const checked =
                  activeFilter === undefined ? true : activeFilter.includes(member);
                return (
                  <div
                    key={member}
                    className="group flex items-center justify-between gap-1 rounded px-1 py-0.5 hover:bg-[#F7F6F2]"
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-[12px] text-[#14213D]">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleMember(member)}
                        className="h-3.5 w-3.5 rounded accent-[#2F5D8A]"
                      />
                      <span className="truncate">{member}</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => sliceSingleValue(dim.id, member)}
                      className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold text-[#B85A12] opacity-0 transition group-hover:opacity-100 hover:bg-[#F2A65A]/25"
                      title="Slice solo a este miembro"
                    >
                      Slice
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function OlapSidebar() {
  const {
    cubeConfig,
    sqlMode,
    showSubtotals,
    setShowSubtotals,
    setAxisDimension,
    swapAxes,
    rotateAxes,
    setMeasure,
    setSqlMode,
    resetCube,
    refreshCubeData,
  } = useOlapStore();

  const [showAxisPickers, setShowAxisPickers] = useState(false);

  if (!cubeConfig) {
    return (
      <aside className="flex w-80 shrink-0 flex-col border-r border-[#E2DED5] bg-[#F7F6F2] p-4 text-xs text-[#4A5568]">
        Conecta una base de datos o importa un script .sql para habilitar los controles OLAP.
      </aside>
    );
  }

  return (
    <aside className="flex w-80 shrink-0 flex-col gap-3 overflow-y-auto border-r border-[#E2DED5] bg-[#F7F6F2] p-3.5 text-[#14213D]">
      {/* Medida y Agregación */}
      <section className="rounded-xl border border-[#E2DED5] border-t-4 border-t-[#14213D] bg-[#FDFCF9] p-3 shadow-xs">
        <div className="mb-2 flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-[#4A5568] uppercase">
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#2F5D8A]" />
            Medida y Agregación
          </span>
          <button
            type="button"
            onClick={() => refreshCubeData()}
            className="rounded p-1 text-[#4A5568] hover:bg-[#F7F6F2] hover:text-[#14213D]"
            title="Recargar cubo"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <select
            value={cubeConfig.activeMeasureId ?? ""}
            onChange={(e) => setMeasure(e.target.value)}
            className="col-span-2 rounded-lg border border-[#E2DED5] bg-[#F7F6F2] px-2.5 py-1.5 text-xs font-medium text-[#14213D] focus:border-[#2F5D8A] focus:outline-none"
          >
            {cubeConfig.measures.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.column})
              </option>
            ))}
          </select>

          <select
            value={cubeConfig.activeAgg}
            onChange={(e) =>
              setMeasure(
                cubeConfig.activeMeasureId ?? cubeConfig.measures[0]?.id ?? "",
                e.target.value as AggregationFn,
              )
            }
            className="rounded-lg border border-[#E2DED5] bg-[#F7F6F2] px-2 py-1.5 text-xs font-bold text-[#2F5D8A] focus:border-[#2F5D8A] focus:outline-none"
          >
            {AGG_OPTIONS.map((agg) => (
              <option key={agg} value={agg}>
                {agg}
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* Dimensiones: Roll-up, Drill-down, Slice & Dice */}
      <section className="space-y-2.5">
        <div className="px-0.5 text-[11px] font-semibold tracking-wider text-[#4A5568] uppercase">
          Dimensiones y Jerarquías ({cubeConfig.dimensions.length})
        </div>

        {cubeConfig.dimensions.map((dim) => {
          const tags: string[] = [];
          if (cubeConfig.xAxis?.dimensionId === dim.id) tags.push("X");
          if (cubeConfig.yAxis?.dimensionId === dim.id) tags.push("Y");
          if (cubeConfig.zAxis?.dimensionId === dim.id) tags.push("Z");
          return <DimensionCard key={dim.id} dim={dim} axisTags={tags} />;
        })}
      </section>

      {/* Pivot y Ejes */}
      <section className="space-y-2 rounded-xl border border-[#E2DED5] border-t-4 border-t-[#14213D] bg-[#FDFCF9] p-3 shadow-xs">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[#14213D]">Pivot y Ejes 3D</span>
          <button
            type="button"
            onClick={() => setShowAxisPickers((v) => !v)}
            className="text-[11px] font-medium text-[#2F5D8A] hover:underline"
          >
            {showAxisPickers ? "Ocultar selectores" : "Configurar ejes"}
          </button>
        </div>

        <button
          type="button"
          onClick={() => rotateAxes()}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#E2DED5] bg-[#F7F6F2] py-1.5 text-xs font-semibold text-[#14213D] transition hover:border-[#2F5D8A] hover:text-[#2F5D8A]"
        >
          <RotateCw className="h-3.5 w-3.5" />
          ↻ Rotar ejes (X → Y → Z)
        </button>

        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => swapAxes("x", "y")}
            className="flex items-center justify-center gap-1 rounded-md border border-[#E2DED5] bg-[#F7F6F2] py-1 text-[11px] font-medium text-[#14213D] hover:border-[#2F5D8A] hover:text-[#2F5D8A]"
          >
            <ArrowLeftRight className="h-3 w-3" />
            X ↔ Y
          </button>
          <button
            type="button"
            onClick={() => swapAxes("y", "z")}
            className="flex items-center justify-center gap-1 rounded-md border border-[#E2DED5] bg-[#F7F6F2] py-1 text-[11px] font-medium text-[#14213D] hover:border-[#2F5D8A] hover:text-[#2F5D8A]"
          >
            <ArrowLeftRight className="h-3 w-3" />
            Y ↔ Z
          </button>
          <button
            type="button"
            onClick={() => swapAxes("x", "z")}
            className="flex items-center justify-center gap-1 rounded-md border border-[#E2DED5] bg-[#F7F6F2] py-1 text-[11px] font-medium text-[#14213D] hover:border-[#2F5D8A] hover:text-[#2F5D8A]"
          >
            <ArrowLeftRight className="h-3 w-3" />
            X ↔ Z
          </button>
        </div>

        {showAxisPickers && (
          <div className="space-y-1.5 border-t border-[#E2DED5] pt-2">
            {(
              [
                ["x", "Eje X", cubeConfig.xAxis?.dimensionId ?? "", "text-[#1D4ED8]"],
                ["y", "Eje Y", cubeConfig.yAxis?.dimensionId ?? "", "text-[#047857]"],
                ["z", "Eje Z", cubeConfig.zAxis?.dimensionId ?? "", "text-[#B85A12]"],
              ] as const
            ).map(([slot, label, val, colorCls]) => (
              <div key={slot} className="flex items-center gap-2">
                <span className={`w-10 text-[11px] font-bold ${colorCls}`}>{label}</span>
                <select
                  value={val}
                  onChange={(e) => setAxisDimension(slot, e.target.value || null)}
                  className="flex-1 rounded-md border border-[#E2DED5] bg-[#F7F6F2] px-2 py-1 text-xs text-[#14213D] focus:border-[#2F5D8A] focus:outline-none"
                >
                  {slot !== "x" && <option value="">(Ninguno)</option>}
                  {cubeConfig.dimensions.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Modo SQL OLAP */}
      <section className="rounded-xl border border-[#E2DED5] border-t-4 border-t-[#14213D] bg-[#FDFCF9] p-3 shadow-xs">
        <span className="mb-2 block text-[11px] font-semibold tracking-wider text-[#4A5568] uppercase">
          Modo SQL OLAP
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          {SQL_MODE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setSqlMode(opt.id)}
              className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition ${
                sqlMode === opt.id
                  ? "border-[#14213D] bg-[#14213D] text-[#F7F6F2]"
                  : "border-[#E2DED5] bg-[#F7F6F2] text-[#14213D] hover:border-[#2F5D8A]"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
        {(sqlMode === "cube" || sqlMode === "rollup") && (
          <label className="mt-2 flex cursor-pointer items-center gap-2 text-[11px] text-[#14213D]">
            <input
              type="checkbox"
              checked={showSubtotals}
              onChange={(e) => setShowSubtotals(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#2F5D8A]"
            />
            Mostrar esferas de subtotales en 3D
          </label>
        )}
      </section>

      {/* Restablecer cubo completo + guía rápida */}
      <button
        type="button"
        onClick={() => resetCube()}
        className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#14213D] py-2.5 text-xs font-semibold text-[#F7F6F2] transition hover:bg-[#2F5D8A]"
      >
        <RotateCcw className="h-3.5 w-3.5" />
        Restablecer cubo completo
      </button>

      <div className="space-y-1 pb-2 text-[11px] leading-relaxed text-[#4A5568]">
        <p>
          <strong className="text-[#B85A12]">Slice:</strong> deja una sola casilla en una dimensión.
        </p>
        <p>
          <strong className="text-[#B85A12]">Dice:</strong> filtra en dos o más dimensiones.
        </p>
        <p>
          <strong className="text-[#B85A12]">Roll-up / Drill-down:</strong> cambia el nivel con ▲ ▼.
        </p>
        <p>
          <strong className="text-[#B85A12]">Pivot:</strong> rota los ejes o cambia a Pivot 2D.
        </p>
      </div>
    </aside>
  );
}
