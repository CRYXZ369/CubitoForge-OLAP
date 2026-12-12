export type TimePart = "year" | "quarter" | "month" | "day";
export type AggregationFn = "SUM" | "AVG" | "COUNT" | "MIN" | "MAX";
export type SqlQueryMode = "standard" | "cube" | "rollup" | "pivotFilter";

export interface PostgresConnectionParams {
  uri?: string;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
}

export interface ColumnInfo {
  name: string;
  dataType: string;
  udtName: string;
  isNullable: boolean;
  isPrimaryKey: boolean;
}

export interface ForeignKeyInfo {
  constraintName: string;
  fromSchema: string;
  fromTable: string;
  fromColumn: string;
  toSchema: string;
  toTable: string;
  toColumn: string;
}

export interface TableInfo {
  schema: string;
  name: string;
  relKind: string;
  rowEstimate: number;
  columns: ColumnInfo[];
  foreignKeys: ForeignKeyInfo[];
  isFactCandidate: boolean;
  factScore: number;
}

export interface SchemaInfo {
  sourceLabel: string;
  databaseName: string;
  isEmbedded: boolean;
  schemas: string[];
  tables: TableInfo[];
}

export interface JoinStep {
  fromSchema: string;
  fromTable: string;
  fromColumn: string;
  toSchema: string;
  toTable: string;
  toColumn: string;
}

export interface HierarchyLevel {
  name: string;
  column: string;
  tableSchema: string;
  tableName: string;
  joinPath: JoinStep[];
  timePart?: TimePart | null;
  dataType: string;
}

export interface DimensionConfig {
  id: string;
  name: string;
  levels: HierarchyLevel[];
  activeLevelIndex: number;
}

export interface MeasureConfig {
  id: string;
  name: string;
  column: string;
  dataType: string;
  defaultAgg: AggregationFn;
  supportedAggs: AggregationFn[];
}

export interface AxisAssignment {
  dimensionId: string;
  levelIndex: number;
}

export interface CubeConfig {
  factSchema: string;
  factTable: string;
  dimensions: DimensionConfig[];
  measures: MeasureConfig[];
  xAxis?: AxisAssignment | null;
  yAxis?: AxisAssignment | null;
  zAxis?: AxisAssignment | null;
  activeMeasureId?: string | null;
  activeAgg: AggregationFn;
}

export interface SliceDiceFilter {
  dimensionId: string;
  levelIndex?: number | null;
  values: string[];
}

export interface CubeQueryRequest {
  xAxis?: AxisAssignment | null;
  yAxis?: AxisAssignment | null;
  zAxis?: AxisAssignment | null;
  measureId?: string | null;
  agg?: AggregationFn | null;
  filters?: SliceDiceFilter[];
  sqlMode: SqlQueryMode;
  pivotColumnValues?: string[] | null;
  limit?: number | null;
}

export interface CubeCell {
  x?: string | null;
  y?: string | null;
  z?: string | null;
  value: number;
  count?: number | null;
  groupingMask?: number | null;
  isSubtotal: boolean;
}

export interface CubeQueryResponse {
  cells: CubeCell[];
  xLabels: string[];
  yLabels: string[];
  zLabels: string[];
  xTitle?: string | null;
  yTitle?: string | null;
  zTitle?: string | null;
  measureLabel: string;
  generatedSql: string;
  modeSql: string;
  minValue: number;
  maxValue: number;
  executionMs: number;
}

export interface SqlExecutionResult {
  columns: string[];
  columnTypes: string[];
  rows: unknown[][];
  rowCount: number;
  statementKind: string;
  mappedCells?: CubeCell[] | null;
  mappedXTitle?: string | null;
  mappedYTitle?: string | null;
  mappedZTitle?: string | null;
  mappedMeasureTitle?: string | null;
  executionMs: number;
  warning?: string | null;
}

export interface LoadSourceResponse {
  schema: SchemaInfo;
  cubeConfig: CubeConfig;
  warnings: string[];
}
