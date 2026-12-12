import { useMemo, useState } from "react";
import { Download, Table } from "lucide-react";
import { downloadCsv } from "../lib/csvExport";
import { useOlapStore } from "../store/olapStore";

export function PivotTable2D() {
  const {
    cubeData,
    cubeConfig,
    sqlResult,
    viewSource,
    sliceSingleValue,
  } = useOlapStore();

  const [selectedZLayer, setSelectedZLayer] = useState<string>("__ALL__");

  const pivotModel = useMemo(() => {
    const rawCells =
      viewSource === "sqlProjection" && sqlResult?.mappedCells?.length
        ? sqlResult.mappedCells
        : cubeData?.cells.filter((c) => !c.isSubtotal) ?? [];

    if (rawCells.length === 0) return null;

    const xLabels = Array.from(new Set(rawCells.map((c) => c.x ?? "(Total)")));
    const yLabels = Array.from(new Set(rawCells.map((c) => c.y ?? "(Total)")));
    const zLabels = Array.from(
      new Set(rawCells.map((c) => c.z).filter((z): z is string => z != null)),
    );

    const activeLayer =
      selectedZLayer !== "__ALL__" && zLabels.includes(selectedZLayer)
        ? selectedZLayer
        : "__ALL__";

    const filteredCells =
      activeLayer === "__ALL__"
        ? rawCells
        : rawCells.filter((c) => c.z === activeLayer);

    const matrix = new Map<string, number>();
    const rowTotals = new Map<string, number>();
    const colTotals = new Map<string, number>();
    let grandTotal = 0;
    let maxCell = 0;

    for (const cell of filteredCells) {
      const rx = cell.x ?? "(Total)";
      const cy = cell.y ?? "(Total)";
      const key = `${rx}|||${cy}`;
      const next = (matrix.get(key) ?? 0) + cell.value;
      matrix.set(key, next);
      maxCell = Math.max(maxCell, next);

      rowTotals.set(rx, (rowTotals.get(rx) ?? 0) + cell.value);
      colTotals.set(cy, (colTotals.get(cy) ?? 0) + cell.value);
      grandTotal += cell.value;
    }

    return {
      xLabels,
      yLabels,
      zLabels,
      activeLayer,
      matrix,
      rowTotals,
      colTotals,
      grandTotal,
      maxCell: Math.max(1e-9, maxCell),
      xTitle:
        viewSource === "sqlProjection"
          ? sqlResult?.mappedXTitle ?? "Filas (X)"
          : cubeData?.xTitle ?? "Filas (X)",
      yTitle:
        viewSource === "sqlProjection"
          ? sqlResult?.mappedYTitle ?? "Columnas (Y)"
          : cubeData?.yTitle ?? "Columnas (Y)",
      zTitle:
        viewSource === "sqlProjection"
          ? sqlResult?.mappedZTitle ?? "Capa (Z)"
          : cubeData?.zTitle ?? "Capa (Z)",
      measureLabel:
        viewSource === "sqlProjection"
          ? sqlResult?.mappedMeasureTitle ?? "Métrica"
          : cubeData?.measureLabel ?? "Métrica",
    };
  }, [cubeData, sqlResult, viewSource, selectedZLayer]);

  if (!pivotModel) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-white p-6 text-[#4A5568]">
        <Table className="mb-2 h-8 w-8 text-[#CBD5E1]" />
        <p className="text-xs font-medium">No hay datos para construir la tabla dinámica 2D.</p>
      </div>
    );
  }

  const handleExportCsv = () => {
    if (!pivotModel) return;
    const headers = [
      `${pivotModel.xTitle} \\ ${pivotModel.yTitle}`,
      ...pivotModel.yLabels,
      "Total",
    ];
    const bodyRows = pivotModel.xLabels.map((xl) => [
      xl,
      ...pivotModel.yLabels.map((yl) => pivotModel.matrix.get(`${xl}|||${yl}`) ?? 0),
      pivotModel.rowTotals.get(xl) ?? 0,
    ]);
    const totalRow = [
      "Total General",
      ...pivotModel.yLabels.map((yl) => pivotModel.colTotals.get(yl) ?? 0),
      pivotModel.grandTotal,
    ];
    downloadCsv("cubitoforge_pivot.csv", headers, [...bodyRows, totalRow]);
  };

  return (
    <div className="flex h-full flex-col bg-white text-[#14213D]">
      {/* Header & Z-layer slice pills */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2DED5] bg-[#FDFCF9] px-4 py-2.5">
        <div className="flex items-center gap-3 text-xs">
          <div>
            <span className="font-semibold text-[#14213D]">Tabla Dinámica 2D</span>
            <span className="ml-2 text-[#4A5568]">
              {pivotModel.xTitle} × {pivotModel.yTitle} ({pivotModel.measureLabel})
            </span>
          </div>
          <button
            type="button"
            onClick={handleExportCsv}
            className="flex items-center gap-1 rounded-md border border-[#E2DED5] bg-white px-2 py-0.5 text-[11px] font-medium text-[#14213D] hover:border-[#2F5D8A] hover:text-[#2F5D8A]"
            title="Exportar tabla dinámica a CSV"
          >
            <Download className="h-3 w-3" />
            Exportar CSV
          </button>
        </div>

        {pivotModel.zLabels.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-[11px] font-semibold text-[#B85A12]">
              {pivotModel.zTitle}:
            </span>
            <button
              type="button"
              onClick={() => setSelectedZLayer("__ALL__")}
              className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                pivotModel.activeLayer === "__ALL__"
                  ? "bg-[#14213D] text-[#F7F6F2]"
                  : "border border-[#E2DED5] bg-[#F7F6F2] text-[#14213D] hover:border-[#2F5D8A]"
              }`}
            >
              Todos
            </button>
            {pivotModel.zLabels.slice(0, 12).map((zl) => (
              <button
                key={zl}
                type="button"
                onClick={() => setSelectedZLayer(zl)}
                className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                  pivotModel.activeLayer === zl
                    ? "bg-[#B85A12] text-white"
                    : "border border-[#E2DED5] bg-[#F7F6F2] text-[#14213D] hover:border-[#2F5D8A]"
                }`}
              >
                {zl}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Cross-tab Table */}
      <div className="flex-1 overflow-auto p-4">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="bg-[#14213D] text-[#F7F6F2]">
              <th className="sticky top-0 left-0 z-20 bg-[#14213D] px-3 py-2 text-left font-semibold whitespace-nowrap">
                {pivotModel.xTitle} \ {pivotModel.yTitle}
              </th>
              {pivotModel.yLabels.map((yl) => (
                <th
                  key={yl}
                  onClick={() => {
                    if (viewSource === "cube" && cubeConfig?.yAxis) {
                      void sliceSingleValue(cubeConfig.yAxis.dimensionId, yl);
                    }
                  }}
                  title="Clic para hacer Slice en esta columna"
                  className="sticky top-0 z-10 cursor-pointer bg-[#14213D] px-3 py-2 text-right font-semibold whitespace-nowrap hover:bg-[#2F5D8A]"
                >
                  {yl}
                </th>
              ))}
              <th className="sticky top-0 z-10 bg-[#14213D] px-3 py-2 text-right font-bold whitespace-nowrap">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {pivotModel.xLabels.map((xl) => (
              <tr key={xl} className="border-b border-[#E2DED5] hover:bg-[#F7F6F2]/70">
                <td
                  onClick={() => {
                    if (viewSource === "cube" && cubeConfig?.xAxis) {
                      void sliceSingleValue(cubeConfig.xAxis.dimensionId, xl);
                    }
                  }}
                  title="Clic para hacer Slice en esta fila"
                  className="sticky left-0 cursor-pointer bg-[#F7F6F2] px-3 py-2 font-semibold whitespace-nowrap text-[#14213D] hover:text-[#2F5D8A]"
                >
                  {xl}
                </td>
                {pivotModel.yLabels.map((yl) => {
                  const val = pivotModel.matrix.get(`${xl}|||${yl}`) ?? 0;
                  const intensity = Math.max(0, Math.min(1, val / pivotModel.maxCell));
                  return (
                    <td
                      key={yl}
                      className="px-3 py-2 text-right font-mono whitespace-nowrap text-[#14213D]"
                      style={{
                        backgroundColor:
                          val > 0
                            ? `rgba(242, 166, 90, ${(0.08 + intensity * 0.45).toFixed(2)})`
                            : undefined,
                      }}
                    >
                      {val.toLocaleString("es-MX", { maximumFractionDigits: 2 })}
                    </td>
                  );
                })}
                <td className="bg-[#F7F6F2] px-3 py-2 text-right font-mono font-semibold whitespace-nowrap text-[#14213D]">
                  {(pivotModel.rowTotals.get(xl) ?? 0).toLocaleString("es-MX", {
                    maximumFractionDigits: 2,
                  })}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-[#14213D] bg-[#F7F6F2] font-bold text-[#14213D]">
              <td className="sticky left-0 bg-[#F7F6F2] px-3 py-2 whitespace-nowrap">
                Total General
              </td>
              {pivotModel.yLabels.map((yl) => (
                <td key={yl} className="px-3 py-2 text-right font-mono whitespace-nowrap">
                  {(pivotModel.colTotals.get(yl) ?? 0).toLocaleString("es-MX", {
                    maximumFractionDigits: 2,
                  })}
                </td>
              ))}
              <td className="px-3 py-2 text-right font-mono whitespace-nowrap text-[#B85A12]">
                {pivotModel.grandTotal.toLocaleString("es-MX", {
                  maximumFractionDigits: 2,
                })}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
