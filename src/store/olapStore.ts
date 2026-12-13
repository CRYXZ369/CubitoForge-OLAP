import { create } from "zustand";
import {
  connectPostgres as apiConnectPostgres,
  executeCustomSql as apiExecuteCustomSql,
  fetchCubeData as apiFetchCubeData,
  fetchDimensionValues as apiFetchDimensionValues,
  loadDemoCube as apiLoadDemoCube,
  loadSqlFile as apiLoadSqlFile,
  updateCubeConfig as apiUpdateCubeConfig,
} from "../lib/tauriApi";
import type {
  AggregationFn,
  AxisAssignment,
  CubeCell,
  CubeConfig,
  CubeQueryResponse,
  LoadSourceResponse,
  PostgresConnectionParams,
  SchemaInfo,
  SliceDiceFilter,
  SqlExecutionResult,
  SqlQueryMode,
} from "../types/olap";

export type MainViewMode = "3d" | "pivot" | "split";
export type ViewDataSource = "cube" | "sqlProjection";

interface OlapStoreState {
  schema: SchemaInfo | null;
  cubeConfig: CubeConfig | null;
  initialCubeConfig: CubeConfig | null;
  warnings: string[];
  dimensionMembers: Record<string, string[]>;
  filters: Record<string, string[] | undefined>;
  sqlMode: SqlQueryMode;
  showSubtotals: boolean;
  cubeData: CubeQueryResponse | null;

  sqlEditorText: string;
  sqlSyncLocked: boolean;
  sqlResult: SqlExecutionResult | null;
  sqlHistory: string[];
  viewSource: ViewDataSource;

  mainView: MainViewMode;
  selectedCell: CubeCell | null;
  hoveredCell: CubeCell | null;

  isConnecting: boolean;
  loadingStage: string | null;
  loadingPercent: number;
  isQuerying: boolean;
  isRunningSql: boolean;
  error: string | null;
  sqlError: string | null;

  isConnectionModalOpen: boolean;
  isSchemaDrawerOpen: boolean;
  isWorkbenchOpen: boolean;

  setConnectionModalOpen: (open: boolean) => void;
  setLoadingProgress: (stage: string | null, percent: number) => void;
  setSchemaDrawerOpen: (open: boolean) => void;
  setWorkbenchOpen: (open: boolean) => void;
  setMainView: (mode: MainViewMode) => void;
  setShowSubtotals: (show: boolean) => void;
  setSelectedCell: (cell: CubeCell | null) => void;
  setHoveredCell: (cell: CubeCell | null) => void;
  setSqlEditorText: (sql: string, detachSync?: boolean) => void;
  setViewSource: (source: ViewDataSource) => void;
  syncSqlFromCube: () => void;
  clearError: () => void;

  loadDemoCube: () => Promise<void>;
  loadSqlFile: (path: string) => Promise<void>;
  connectPostgres: (params: PostgresConnectionParams) => Promise<void>;
  switchFactTable: (factSchema: string, factTable: string) => Promise<void>;
  setAxisDimension: (slot: "x" | "y" | "z", dimensionId: string | null) => Promise<void>;
  setDimensionLevel: (dimensionId: string, levelIndex: number) => Promise<void>;
  stepHierarchy: (dimensionId: string, direction: "up" | "down") => Promise<void>;
  swapAxes: (a: "x" | "y" | "z", b: "x" | "y" | "z") => Promise<void>;
  rotateAxes: () => Promise<void>;
  setMeasure: (measureId: string, agg?: AggregationFn) => Promise<void>;
  setFilterValues: (dimensionId: string, values: string[]) => Promise<void>;
  selectAllMembers: (dimensionId: string) => Promise<void>;
  deselectAllMembers: (dimensionId: string) => Promise<void>;
  sliceSingleValue: (dimensionId: string, value: string) => Promise<void>;
  clearFilter: (dimensionId: string) => Promise<void>;
  clearAllFilters: () => Promise<void>;
  resetCube: () => Promise<void>;
  setSqlMode: (mode: SqlQueryMode) => Promise<void>;
  ensureDimensionMembers: (dimensionId: string, levelIndex: number) => Promise<string[]>;
  refreshCubeData: () => Promise<void>;
  runCustomSql: (overrideSql?: string) => Promise<void>;
}

export function memberCacheKey(dimensionId: string, levelIndex: number): string {
  return `${dimensionId}:${levelIndex}`;
}

function updateAxisLevelInConfig(
  config: CubeConfig,
  dimensionId: string,
  levelIndex: number,
): CubeConfig {
  const patchAxis = (axis?: AxisAssignment | null): AxisAssignment | null | undefined => {
    if (!axis || axis.dimensionId !== dimensionId) return axis;
    return { ...axis, levelIndex };
  };

  return {
    ...config,
    dimensions: config.dimensions.map((d) =>
      d.id === dimensionId ? { ...d, activeLevelIndex: levelIndex } : d,
    ),
    xAxis: patchAxis(config.xAxis),
    yAxis: patchAxis(config.yAxis),
    zAxis: patchAxis(config.zAxis),
  };
}

export const useOlapStore = create<OlapStoreState>((set, get) => {
  const prefetchActiveAxisMembers = async (config: CubeConfig) => {
    const activeAxes = [config.xAxis, config.yAxis, config.zAxis].filter(
      (a): a is AxisAssignment => Boolean(a),
    );
    await Promise.all(
      activeAxes.map((axis) =>
        get().ensureDimensionMembers(axis.dimensionId, axis.levelIndex),
      ),
    );
  };

  const applySourceLoaded = async (res: LoadSourceResponse) => {
    set({
      schema: res.schema,
      cubeConfig: res.cubeConfig,
      initialCubeConfig: structuredClone(res.cubeConfig),
      warnings: res.warnings,
      dimensionMembers: {},
      filters: {},
      selectedCell: null,
      hoveredCell: null,
      sqlResult: null,
      sqlError: null,
      viewSource: "cube",
      sqlSyncLocked: true,
      isConnectionModalOpen: false,
      error: null,
    });
    await prefetchActiveAxisMembers(res.cubeConfig);
    await get().refreshCubeData();
  };

  return {
    schema: null,
    cubeConfig: null,
    initialCubeConfig: null,
    warnings: [],
    dimensionMembers: {},
    filters: {},
    sqlMode: "standard",
    showSubtotals: false,
    cubeData: null,

    sqlEditorText: "-- Carga un archivo .sql o conéctate a PostgreSQL para comenzar.",
    sqlSyncLocked: true,
    sqlResult: null,
    sqlHistory: [],
    viewSource: "cube",

    mainView: "3d",
    selectedCell: null,
    hoveredCell: null,

    isConnecting: false,
    loadingStage: null,
    loadingPercent: 0,
    isQuerying: false,
    isRunningSql: false,
    error: null,
    sqlError: null,

    isConnectionModalOpen: true,
    isSchemaDrawerOpen: false,
    isWorkbenchOpen: false,

    setConnectionModalOpen: (open) => set({ isConnectionModalOpen: open }),
    setLoadingProgress: (stage, percent) =>
      set({ loadingStage: stage, loadingPercent: percent }),
    setSchemaDrawerOpen: (open) => set({ isSchemaDrawerOpen: open }),
    setWorkbenchOpen: (open) => set({ isWorkbenchOpen: open }),
    setMainView: (mode) => set({ mainView: mode }),
    setShowSubtotals: (show) => set({ showSubtotals: show }),
    setSelectedCell: (cell) => set({ selectedCell: cell }),
    setHoveredCell: (cell) => set({ hoveredCell: cell }),
    setViewSource: (source) => set({ viewSource: source, selectedCell: null }),
    clearError: () => set({ error: null }),

    setSqlEditorText: (sql, detachSync = true) =>
      set((state) => ({
        sqlEditorText: sql,
        sqlSyncLocked: detachSync ? false : state.sqlSyncLocked,
      })),

    syncSqlFromCube: () => {
      const { cubeData } = get();
      if (cubeData) {
        set({
          sqlEditorText: cubeData.modeSql,
          sqlSyncLocked: true,
          viewSource: "cube",
        });
      }
    },

    loadDemoCube: async () => {
      set({
        isConnecting: true,
        loadingStage: "Iniciando carga de Data Warehouse...",
        loadingPercent: 3,
        error: null,
      });
      try {
        const res = await apiLoadDemoCube();
        await applySourceLoaded(res);
      } catch (err) {
        set({ error: String(err) });
      } finally {
        set({ isConnecting: false, loadingStage: null, loadingPercent: 0 });
      }
    },

    loadSqlFile: async (path) => {
      set({
        isConnecting: true,
        loadingStage: "Iniciando carga de archivo .sql...",
        loadingPercent: 3,
        error: null,
      });
      try {
        const res = await apiLoadSqlFile(path);
        await applySourceLoaded(res);
      } catch (err) {
        set({ error: String(err) });
      } finally {
        set({ isConnecting: false, loadingStage: null, loadingPercent: 0 });
      }
    },

    connectPostgres: async (params) => {
      set({
        isConnecting: true,
        loadingStage: "Conectando con PostgreSQL...",
        loadingPercent: 10,
        error: null,
      });
      try {
        const res = await apiConnectPostgres(params);
        await applySourceLoaded(res);
      } catch (err) {
        set({ error: String(err) });
      } finally {
        set({ isConnecting: false, loadingStage: null, loadingPercent: 0 });
      }
    },

    switchFactTable: async (factSchema, factTable) => {
      const { cubeConfig } = get();
      if (!cubeConfig) return;
      set({ isQuerying: true, error: null });
      try {
        const next = await apiUpdateCubeConfig({
          ...cubeConfig,
          factSchema,
          factTable,
        });
        set({
          cubeConfig: next,
          initialCubeConfig: structuredClone(next),
          dimensionMembers: {},
          filters: {},
          selectedCell: null,
          viewSource: "cube",
        });
        await prefetchActiveAxisMembers(next);
        await get().refreshCubeData();
      } catch (err) {
        set({ error: String(err) });
      } finally {
        set({ isQuerying: false });
      }
    },

    setAxisDimension: async (slot, dimensionId) => {
      const { cubeConfig } = get();
      if (!cubeConfig) return;
      const dim = dimensionId
        ? cubeConfig.dimensions.find((d) => d.id === dimensionId)
        : undefined;
      const assignment: AxisAssignment | null = dim
        ? { dimensionId: dim.id, levelIndex: dim.activeLevelIndex }
        : null;

      const updated: CubeConfig = {
        ...cubeConfig,
        xAxis: slot === "x" ? assignment : cubeConfig.xAxis,
        yAxis: slot === "y" ? assignment : cubeConfig.yAxis,
        zAxis: slot === "z" ? assignment : cubeConfig.zAxis,
      };
      set({ cubeConfig: updated, viewSource: "cube", selectedCell: null });
      await apiUpdateCubeConfig(updated).catch(() => {});
      await get().refreshCubeData();
    },

    setDimensionLevel: async (dimensionId, levelIndex) => {
      const { cubeConfig, filters } = get();
      if (!cubeConfig) return;
      const dim = cubeConfig.dimensions.find((d) => d.id === dimensionId);
      if (!dim) return;
      const clamped = Math.max(0, Math.min(levelIndex, dim.levels.length - 1));
      const updated = updateAxisLevelInConfig(cubeConfig, dimensionId, clamped);
      const nextFilters = { ...filters };
      delete nextFilters[dimensionId];

      set({
        cubeConfig: updated,
        filters: nextFilters,
        viewSource: "cube",
        selectedCell: null,
      });
      await apiUpdateCubeConfig(updated).catch(() => {});
      await get().ensureDimensionMembers(dimensionId, clamped);
      await get().refreshCubeData();
    },

    stepHierarchy: async (dimensionId, direction) => {
      const { cubeConfig } = get();
      if (!cubeConfig) return;
      const dim = cubeConfig.dimensions.find((d) => d.id === dimensionId);
      if (!dim) return;
      const delta = direction === "down" ? 1 : -1;
      await get().setDimensionLevel(dimensionId, dim.activeLevelIndex + delta);
    },

    swapAxes: async (a, b) => {
      const { cubeConfig } = get();
      if (!cubeConfig || a === b) return;
      const getSlot = (s: "x" | "y" | "z") =>
        s === "x" ? cubeConfig.xAxis : s === "y" ? cubeConfig.yAxis : cubeConfig.zAxis;
      const valA = getSlot(a) ?? null;
      const valB = getSlot(b) ?? null;
      const updated: CubeConfig = {
        ...cubeConfig,
        xAxis: a === "x" ? valB : b === "x" ? valA : cubeConfig.xAxis,
        yAxis: a === "y" ? valB : b === "y" ? valA : cubeConfig.yAxis,
        zAxis: a === "z" ? valB : b === "z" ? valA : cubeConfig.zAxis,
      };
      set({ cubeConfig: updated, viewSource: "cube", selectedCell: null });
      await apiUpdateCubeConfig(updated).catch(() => {});
      await get().refreshCubeData();
    },

    rotateAxes: async () => {
      const { cubeConfig } = get();
      if (!cubeConfig) return;
      const updated: CubeConfig = {
        ...cubeConfig,
        xAxis: cubeConfig.zAxis ?? null,
        yAxis: cubeConfig.xAxis ?? null,
        zAxis: cubeConfig.yAxis ?? null,
      };
      set({ cubeConfig: updated, viewSource: "cube", selectedCell: null });
      await apiUpdateCubeConfig(updated).catch(() => {});
      await get().refreshCubeData();
    },

    setMeasure: async (measureId, agg) => {
      const { cubeConfig } = get();
      if (!cubeConfig) return;
      const updated: CubeConfig = {
        ...cubeConfig,
        activeMeasureId: measureId,
        activeAgg: agg ?? cubeConfig.activeAgg,
      };
      set({ cubeConfig: updated, viewSource: "cube" });
      await apiUpdateCubeConfig(updated).catch(() => {});
      await get().refreshCubeData();
    },

    setFilterValues: async (dimensionId, values) => {
      const { cubeConfig, dimensionMembers } = get();
      const dim = cubeConfig?.dimensions.find((d) => d.id === dimensionId);
      const allMembers = dim
        ? dimensionMembers[memberCacheKey(dimensionId, dim.activeLevelIndex)] ?? []
        : [];

      set((state) => {
        const next = { ...state.filters };
        if (allMembers.length > 0 && values.length >= allMembers.length) {
          delete next[dimensionId];
        } else {
          next[dimensionId] = values;
        }
        return { filters: next, viewSource: "cube", selectedCell: null };
      });
      await get().refreshCubeData();
    },

    selectAllMembers: async (dimensionId) => {
      set((state) => {
        const next = { ...state.filters };
        delete next[dimensionId];
        return { filters: next, viewSource: "cube", selectedCell: null };
      });
      await get().refreshCubeData();
    },

    deselectAllMembers: async (dimensionId) => {
      set((state) => ({
        filters: { ...state.filters, [dimensionId]: [] },
        viewSource: "cube",
        selectedCell: null,
      }));
      await get().refreshCubeData();
    },

    sliceSingleValue: async (dimensionId, value) => {
      await get().setFilterValues(dimensionId, [value]);
    },

    clearFilter: async (dimensionId) => {
      await get().selectAllMembers(dimensionId);
    },

    clearAllFilters: async () => {
      set({ filters: {}, viewSource: "cube", selectedCell: null });
      await get().refreshCubeData();
    },

    resetCube: async () => {
      const { initialCubeConfig } = get();
      if (!initialCubeConfig) return;
      const restored = structuredClone(initialCubeConfig);
      set({
        cubeConfig: restored,
        filters: {},
        sqlMode: "standard",
        showSubtotals: false,
        viewSource: "cube",
        selectedCell: null,
        hoveredCell: null,
      });
      await apiUpdateCubeConfig(restored).catch(() => {});
      await prefetchActiveAxisMembers(restored);
      await get().refreshCubeData();
    },

    setSqlMode: async (mode) => {
      set({
        sqlMode: mode,
        showSubtotals: mode === "cube" || mode === "rollup",
        viewSource: "cube",
      });
      await get().refreshCubeData();
    },

    ensureDimensionMembers: async (dimensionId, levelIndex) => {
      const key = memberCacheKey(dimensionId, levelIndex);
      const cached = get().dimensionMembers[key];
      if (cached) return cached;
      try {
        const vals = await apiFetchDimensionValues(dimensionId, levelIndex);
        set((state) => ({
          dimensionMembers: {
            ...state.dimensionMembers,
            [key]: vals,
          },
        }));
        return vals;
      } catch {
        return [];
      }
    },

    refreshCubeData: async () => {
      const { cubeConfig, filters, sqlMode, sqlSyncLocked, cubeData } = get();
      if (!cubeConfig) return;

      const emptyDimEntry = Object.entries(filters).find(
        ([, vals]) => Array.isArray(vals) && vals.length === 0,
      );
      if (emptyDimEntry) {
        const emptyDim = cubeConfig.dimensions.find((d) => d.id === emptyDimEntry[0]);
        const emptyDimName = emptyDim?.name ?? emptyDimEntry[0];
        const emptyComment = `-- Sin casillas seleccionadas en "${emptyDimName}".\n-- Marca al menos una casilla o pulsa "Todas" para consultar datos.`;
        set((state) => ({
          cubeData: cubeData
            ? {
                ...cubeData,
                cells: [],
                minValue: 0,
                maxValue: 0,
                modeSql: emptyComment,
                generatedSql: emptyComment,
              }
            : null,
          sqlEditorText: state.sqlSyncLocked || sqlSyncLocked ? emptyComment : state.sqlEditorText,
          isQuerying: false,
        }));
        return;
      }

      const filterList: SliceDiceFilter[] = Object.entries(filters)
        .filter((entry): entry is [string, string[]] =>
          Array.isArray(entry[1]) && entry[1].length > 0,
        )
        .map(([dimensionId, vals]) => {
          const dim = cubeConfig.dimensions.find((d) => d.id === dimensionId);
          return {
            dimensionId,
            levelIndex: dim?.activeLevelIndex ?? 0,
            values: vals,
          };
        });

      set({ isQuerying: true, error: null });
      try {
        const response = await apiFetchCubeData({
          xAxis: cubeConfig.xAxis ?? null,
          yAxis: cubeConfig.yAxis ?? null,
          zAxis: cubeConfig.zAxis ?? null,
          measureId: cubeConfig.activeMeasureId ?? null,
          agg: cubeConfig.activeAgg,
          filters: filterList,
          sqlMode,
          limit: 5000,
        });

        set((state) => ({
          cubeData: response,
          sqlEditorText: state.sqlSyncLocked || sqlSyncLocked ? response.modeSql : state.sqlEditorText,
        }));

        const activeAxes = [cubeConfig.xAxis, cubeConfig.yAxis, cubeConfig.zAxis].filter(
          (a): a is AxisAssignment => Boolean(a),
        );
        for (const axis of activeAxes) {
          void get().ensureDimensionMembers(axis.dimensionId, axis.levelIndex);
        }
      } catch (err) {
        set({ error: String(err) });
      } finally {
        set({ isQuerying: false });
      }
    },

    runCustomSql: async (overrideSql) => {
      const sql = (overrideSql ?? get().sqlEditorText).trim();
      if (!sql) return;
      set({ isRunningSql: true, sqlError: null });
      try {
        const res = await apiExecuteCustomSql(sql);
        set((state) => ({
          sqlResult: res,
          sqlHistory: [sql, ...state.sqlHistory.filter((h) => h !== sql)].slice(0, 15),
          viewSource: res.mappedCells && res.mappedCells.length > 0 ? "sqlProjection" : state.viewSource,
        }));
      } catch (err) {
        set({ sqlError: String(err) });
      } finally {
        set({ isRunningSql: false });
      }
    },
  };
});
