import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, type ThreeEvent } from "@react-three/fiber";
import { Billboard, Line, OrbitControls, Text } from "@react-three/drei";
import * as THREE from "three";
import {
  Box,
  Camera,
  Crosshair,
  Eye,
  EyeOff,
  Filter,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { memberCacheKey, useOlapStore } from "../store/olapStore";
import type { CubeCell } from "../types/olap";

interface NormalizedCubeView {
  cells: CubeCell[];
  xLabels: string[];
  yLabels: string[];
  zLabels: string[];
  xTitle: string;
  yTitle: string;
  zTitle: string;
  measureLabel: string;
  minValue: number;
  maxValue: number;
  executionMs: number;
  isSqlProjection: boolean;
}

const STEP = 1.45;
const SPHERE_GEO = new THREE.SphereGeometry(0.5, 24, 24);
const HALO_GEO = new THREE.SphereGeometry(0.5, 14, 14);
const SLAB_GEO = new THREE.BoxGeometry(STEP * 0.94, STEP * 0.94, STEP * 0.94);

function interpolateProfessorHeatColor(t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const stops = [
    new THREE.Color("#2F5D8A"),
    new THREE.Color("#60A5FA"),
    new THREE.Color("#F2A65A"),
    new THREE.Color("#B85A12"),
  ];
  const scaled = clamped * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const color = stops[idx].clone().lerp(stops[idx + 1], frac);
  return `#${color.getHexString()}`;
}

function formatMetric(value: number): string {
  if (Math.abs(value) >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(2)}M`;
  }
  return value.toLocaleString("es-MX", { maximumFractionDigits: 2 });
}

function formatCompactMetric(value: number): string {
  if (Math.abs(value) >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`;
  }
  if (Math.abs(value) >= 1_000) {
    return `${Math.round(value / 1_000).toLocaleString("es-MX")}k`;
  }
  return Math.round(value).toLocaleString("es-MX");
}

function DataSphere({
  cell,
  position,
  diameter,
  color,
  showValueLabel,
  isSelected,
  isHovered,
  onHover,
  onSelect,
}: {
  cell: CubeCell;
  position: [number, number, number];
  diameter: number;
  color: string;
  showValueLabel: boolean;
  isSelected: boolean;
  isHovered: boolean;
  onHover: (cell: CubeCell | null) => void;
  onSelect: (cell: CubeCell) => void;
}) {
  const activeDiameter = isHovered || isSelected ? diameter * 1.14 : diameter;

  const handleOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    document.body.style.cursor = "pointer";
    onHover(cell);
  };

  const handleOut = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    document.body.style.cursor = "default";
    onHover(null);
  };

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onSelect(cell);
  };

  return (
    <group position={position}>
      <mesh
        geometry={SPHERE_GEO}
        onPointerOver={handleOver}
        onPointerOut={handleOut}
        onClick={handleClick}
        scale={[activeDiameter, activeDiameter, activeDiameter]}
        renderOrder={2}
      >
        <meshPhysicalMaterial
          color={color}
          roughness={0.18}
          metalness={0.08}
          clearcoat={0.9}
          clearcoatRoughness={0.08}
          transparent={cell.isSubtotal}
          opacity={cell.isSubtotal ? 0.45 : 1}
          emissive={isSelected ? "#B85A12" : isHovered ? color : "#000000"}
          emissiveIntensity={isSelected ? 0.25 : isHovered ? 0.18 : 0}
        />
      </mesh>

      {(isSelected || isHovered) && (
        <mesh
          geometry={HALO_GEO}
          raycast={() => null}
          scale={[activeDiameter * 1.16, activeDiameter * 1.16, activeDiameter * 1.16]}
        >
          <meshBasicMaterial
            color={isSelected ? "#B85A12" : "#14213D"}
            wireframe
            transparent
            opacity={0.7}
          />
        </mesh>
      )}

      {showValueLabel && !cell.isSubtotal && (
        <Billboard position={[0, activeDiameter * 0.62 + 0.14, 0]}>
          <Text
            fontSize={0.22}
            color="#14213D"
            outlineWidth={0.028}
            outlineColor="#FFFFFF"
            anchorX="center"
            anchorY="bottom"
          >
            {formatCompactMetric(cell.value)}
          </Text>
        </Billboard>
      )}
    </group>
  );
}

function CubeLatticeScene({
  view,
  showValues,
  selectedCell,
  hoveredCell,
  onHover,
  onSelect,
  controlsRef,
}: {
  view: NormalizedCubeView;
  showValues: boolean;
  selectedCell: CubeCell | null;
  hoveredCell: CubeCell | null;
  onHover: (cell: CubeCell | null) => void;
  onSelect: (cell: CubeCell) => void;
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
}) {
  const xIndex = useMemo(
    () => new Map(view.xLabels.map((l, i) => [l, i])),
    [view.xLabels],
  );
  const yIndex = useMemo(
    () => new Map(view.yLabels.map((l, i) => [l, i])),
    [view.yLabels],
  );
  const zIndex = useMemo(
    () => new Map(view.zLabels.map((l, i) => [l, i])),
    [view.zLabels],
  );

  const nx = Math.max(1, view.xLabels.length);
  const ny = Math.max(1, view.yLabels.length);
  const nz = Math.max(1, view.zLabels.length);

  const width = nx * STEP;
  const height = ny * STEP;
  const depth = nz * STEP;
  const halfX = width / 2;
  const halfY = height / 2;
  const halfZ = depth / 2;

  // Build interior full-cube grid geometry (all cell subdivisions across nx × ny × nz).
  const interiorGridGeo = useMemo(() => {
    const verts: number[] = [];
    const pushSeg = (x1: number, y1: number, z1: number, x2: number, y2: number, z2: number) => {
      verts.push(x1, y1, z1, x2, y2, z2);
    };

    for (let ix = 0; ix <= nx; ix++) {
      const x = -halfX + ix * STEP;
      for (let iy = 0; iy <= ny; iy++) {
        const y = -halfY + iy * STEP;
        const isOuter = (ix === 0 || ix === nx) && (iy === 0 || iy === ny);
        if (!isOuter) pushSeg(x, y, -halfZ, x, y, halfZ);
      }
    }
    for (let ix = 0; ix <= nx; ix++) {
      const x = -halfX + ix * STEP;
      for (let iz = 0; iz <= nz; iz++) {
        const z = -halfZ + iz * STEP;
        const isOuter = (ix === 0 || ix === nx) && (iz === 0 || iz === nz);
        if (!isOuter) pushSeg(x, -halfY, z, x, halfY, z);
      }
    }
    for (let iy = 0; iy <= ny; iy++) {
      const y = -halfY + iy * STEP;
      for (let iz = 0; iz <= nz; iz++) {
        const z = -halfZ + iz * STEP;
        const isOuter = (iy === 0 || iy === ny) && (iz === 0 || iz === nz);
        if (!isOuter) pushSeg(-halfX, y, z, halfX, y, z);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    return geo;
  }, [nx, ny, nz, halfX, halfY, halfZ]);

  const outerEdgesGeo = useMemo(() => {
    const box = new THREE.BoxGeometry(width, height, depth);
    const edges = new THREE.EdgesGeometry(box);
    box.dispose();
    return edges;
  }, [width, height, depth]);

  useEffect(() => {
    return () => {
      interiorGridGeo.dispose();
      outerEdgesGeo.dispose();
    };
  }, [interiorGridGeo, outerEdgesGeo]);

  // Precompute positioned cell data and filtered frosted-glass cell edges when filtered.
  const positionedCells = useMemo(() => {
    return view.cells.map((cell) => {
      const xi = cell.x != null ? (xIndex.get(cell.x) ?? 0) : 0;
      const yi = cell.y != null ? (yIndex.get(cell.y) ?? 0) : 0;
      const zi = cell.z != null ? (zIndex.get(cell.z) ?? 0) : 0;

      const px = (xi - (nx - 1) / 2) * STEP;
      const py = (yi - (ny - 1) / 2) * STEP;
      const pz = (zi - (nz - 1) / 2) * STEP;

      return { cell, px, py, pz };
    });
  }, [view.cells, xIndex, yIndex, zIndex, nx, ny, nz]);

  const isFilteredSubset = view.cells.length > 0 && view.cells.length < nx * ny * nz;

  const filteredSlabEdgesGeo = useMemo(() => {
    if (!isFilteredSubset) return null;
    const h = STEP * 0.47;
    const verts: number[] = [];
    const edgePairs = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7],
    ];
    for (const { cell, px, py, pz } of positionedCells) {
      if (cell.isSubtotal) continue;
      const corners = [
        [px - h, py - h, pz - h],
        [px + h, py - h, pz - h],
        [px + h, py + h, pz - h],
        [px - h, py + h, pz - h],
        [px - h, py - h, pz + h],
        [px + h, py - h, pz + h],
        [px + h, py + h, pz + h],
        [px - h, py + h, pz + h],
      ];
      for (const [a, b] of edgePairs) {
        verts.push(
          corners[a][0], corners[a][1], corners[a][2],
          corners[b][0], corners[b][1], corners[b][2],
        );
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    return geo;
  }, [isFilteredSubset, positionedCells]);

  useEffect(() => {
    return () => {
      filteredSlabEdgesGeo?.dispose();
    };
  }, [filteredSlabEdgesGeo]);

  const span = Math.max(1e-9, view.maxValue - view.minValue);
  const showValueLabels = showValues && view.cells.length <= 48;

  const xStride = Math.max(1, Math.ceil(nx / 12));
  const yStride = Math.max(1, Math.ceil(ny / 12));
  const zStride = Math.max(1, Math.ceil(nz / 12));

  return (
    <>
      <color attach="background" args={["#F5F7FB"]} />
      <ambientLight intensity={0.85} />
      <hemisphereLight args={["#ffffff", "#cbd5e1", 0.7]} />
      <directionalLight position={[14, 22, 16]} intensity={1.1} />
      <directionalLight position={[-12, -10, -14]} intensity={0.45} color="#bfdbfe" />

      <OrbitControls
        ref={controlsRef}
        enableDamping
        dampingFactor={0.08}
        minDistance={3}
        maxDistance={Math.max(45, Math.max(nx, ny, nz) * 4.5)}
      />

      {/* Full-cube interior lattice grid */}
      <lineSegments geometry={interiorGridGeo} raycast={() => null}>
        <lineBasicMaterial color="#CBD5E1" transparent opacity={0.55} />
      </lineSegments>

      {/* Outer Liquid Glass cube shell & crisp contours */}
      <mesh renderOrder={1} raycast={() => null}>
        <boxGeometry args={[width, height, depth]} />
        <meshPhysicalMaterial
          color="#e0f2fe"
          transparent
          opacity={0.14}
          roughness={0.07}
          metalness={0.06}
          clearcoat={1}
          clearcoatRoughness={0.05}
          reflectivity={0.95}
          depthWrite={false}
          side={THREE.FrontSide}
        />
      </mesh>
      <lineSegments geometry={outerEdgesGeo} raycast={() => null}>
        <lineBasicMaterial color="#14213D" transparent opacity={0.85} />
      </lineSegments>
      <lineSegments
        geometry={outerEdgesGeo}
        scale={[1.008, 1.008, 1.008]}
        raycast={() => null}
      >
        <lineBasicMaterial color="#38bdf8" transparent opacity={0.45} />
      </lineSegments>

      {/* Filtered sub-cube frosted slabs so active slice/dice stands out inside full cube */}
      {isFilteredSubset &&
        positionedCells.map(({ cell, px, py, pz }, idx) =>
          cell.isSubtotal ? null : (
            <mesh
              key={`slab-${idx}`}
              geometry={SLAB_GEO}
              position={[px, py, pz]}
              raycast={() => null}
              renderOrder={1}
            >
              <meshPhysicalMaterial
                color="#8EC5FF"
                transparent
                opacity={0.12}
                roughness={0.12}
                clearcoat={0.7}
                depthWrite={false}
              />
            </mesh>
          ),
        )}
      {filteredSlabEdgesGeo && (
        <lineSegments geometry={filteredSlabEdgesGeo} raycast={() => null}>
          <lineBasicMaterial color="#2F5D8A" transparent opacity={0.55} />
        </lineSegments>
      )}

      {/* High-contrast 3 primary axes */}
      <Line
        points={[
          [-halfX, -halfY, halfZ],
          [halfX, -halfY, halfZ],
        ]}
        color="#1D4ED8"
        lineWidth={3.5}
      />
      <Line
        points={[
          [-halfX, -halfY, -halfZ],
          [-halfX, halfY, -halfZ],
        ]}
        color="#047857"
        lineWidth={3.5}
      />
      <Line
        points={[
          [halfX, -halfY, -halfZ],
          [halfX, -halfY, halfZ],
        ]}
        color="#B85A12"
        lineWidth={3.5}
      />

      {/* High-contrast Axis Titles */}
      <Billboard position={[0, -halfY - 1.45, halfZ + 0.6]}>
        <Text
          fontSize={0.46}
          fontWeight="bold"
          color="#1D4ED8"
          outlineWidth={0.04}
          outlineColor="#FFFFFF"
          anchorX="center"
          anchorY="middle"
        >
          {`X: ${view.xTitle}`}
        </Text>
      </Billboard>
      <Billboard position={[-halfX - 1.75, 0, -halfZ]}>
        <Text
          fontSize={0.46}
          fontWeight="bold"
          color="#047857"
          outlineWidth={0.04}
          outlineColor="#FFFFFF"
          anchorX="center"
          anchorY="middle"
        >
          {`Y: ${view.yTitle}`}
        </Text>
      </Billboard>
      <Billboard position={[halfX + 1.6, -halfY - 0.85, 0]}>
        <Text
          fontSize={0.46}
          fontWeight="bold"
          color="#B85A12"
          outlineWidth={0.04}
          outlineColor="#FFFFFF"
          anchorX="center"
          anchorY="middle"
        >
          {`Z: ${view.zTitle}`}
        </Text>
      </Billboard>

      {/* Axis tick labels */}
      {view.xLabels.map((label, i) =>
        i % xStride === 0 ? (
          <Billboard
            key={`xl-${label}`}
            position={[(i - (nx - 1) / 2) * STEP, -halfY - 0.55, halfZ + 0.1]}
          >
            <Text
              fontSize={0.3}
              color="#14213D"
              outlineWidth={0.03}
              outlineColor="#FFFFFF"
              anchorX="center"
              anchorY="middle"
            >
              {label.slice(0, 14)}
            </Text>
          </Billboard>
        ) : null,
      )}

      {view.yLabels.map((label, i) =>
        i % yStride === 0 ? (
          <Billboard
            key={`yl-${label}`}
            position={[-halfX - 0.55, (i - (ny - 1) / 2) * STEP, -halfZ]}
          >
            <Text
              fontSize={0.3}
              color="#14213D"
              outlineWidth={0.03}
              outlineColor="#FFFFFF"
              anchorX="right"
              anchorY="middle"
            >
              {label.slice(0, 14)}
            </Text>
          </Billboard>
        ) : null,
      )}

      {view.zLabels.map((label, i) =>
        i % zStride === 0 ? (
          <Billboard
            key={`zl-${label}`}
            position={[halfX + 0.55, -halfY - 0.2, (i - (nz - 1) / 2) * STEP]}
          >
            <Text
              fontSize={0.3}
              color="#14213D"
              outlineWidth={0.03}
              outlineColor="#FFFFFF"
              anchorX="left"
              anchorY="middle"
            >
              {label.slice(0, 14)}
            </Text>
          </Billboard>
        ) : null,
      )}

      {/* Glossy Data Spheres */}
      {positionedCells.map(({ cell, px, py, pz }, idx) => {
        const norm =
          view.maxValue === view.minValue
            ? 0.55
            : (cell.value - view.minValue) / span;
        const diameter = cell.isSubtotal
          ? STEP * 0.36
          : STEP * (0.32 + norm * 0.4);
        const color = cell.isSubtotal
          ? "#64748B"
          : interpolateProfessorHeatColor(norm);

        const isSelected =
          selectedCell?.x === cell.x &&
          selectedCell?.y === cell.y &&
          selectedCell?.z === cell.z &&
          selectedCell?.isSubtotal === cell.isSubtotal;

        const isHovered =
          hoveredCell?.x === cell.x &&
          hoveredCell?.y === cell.y &&
          hoveredCell?.z === cell.z &&
          hoveredCell?.isSubtotal === cell.isSubtotal;

        return (
          <DataSphere
            key={`${cell.x ?? "_"}-${cell.y ?? "_"}-${cell.z ?? "_"}-${idx}`}
            cell={cell}
            position={[px, py, pz]}
            diameter={diameter}
            color={color}
            showValueLabel={showValueLabels}
            isSelected={isSelected}
            isHovered={isHovered}
            onHover={onHover}
            onSelect={onSelect}
          />
        );
      })}
    </>
  );
}

export function CubeViewport3D() {
  const {
    cubeData,
    cubeConfig,
    dimensionMembers,
    sqlResult,
    viewSource,
    setViewSource,
    showSubtotals,
    selectedCell,
    hoveredCell,
    setSelectedCell,
    setHoveredCell,
    sliceSingleValue,
    isQuerying,
  } = useOlapStore();

  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const [cameraPreset, setCameraPreset] = useState<"iso" | "xy" | "xz" | "yz">("iso");
  const [showValues, setShowValues] = useState(true);

  const view = useMemo<NormalizedCubeView | null>(() => {
    if (viewSource === "sqlProjection" && sqlResult?.mappedCells?.length) {
      const cells = sqlResult.mappedCells;
      const xLabels = Array.from(new Set(cells.map((c) => c.x ?? "(NULL)")));
      const yLabels = Array.from(new Set(cells.map((c) => c.y ?? "(NULL)")));
      const zLabels = Array.from(
        new Set(cells.map((c) => c.z).filter((z): z is string => z != null)),
      );
      const values = cells.map((c) => c.value);
      return {
        cells,
        xLabels,
        yLabels,
        zLabels: zLabels.length > 0 ? zLabels : ["Único"],
        xTitle: sqlResult.mappedXTitle ?? "Eje X",
        yTitle: sqlResult.mappedYTitle ?? "Eje Y",
        zTitle: sqlResult.mappedZTitle ?? "Eje Z",
        measureLabel: sqlResult.mappedMeasureTitle ?? "Métrica",
        minValue: Math.min(...values),
        maxValue: Math.max(...values),
        executionMs: sqlResult.executionMs,
        isSqlProjection: true,
      };
    }

    if (!cubeData) return null;
    const filteredCells = showSubtotals
      ? cubeData.cells
      : cubeData.cells.filter((c) => !c.isSubtotal);

    const fullAxisLabels = (
      axis: { dimensionId: string; levelIndex: number } | null | undefined,
      fallback: string[],
    ): string[] => {
      if (axis) {
        const cached =
          dimensionMembers[memberCacheKey(axis.dimensionId, axis.levelIndex)];
        if (cached && cached.length > 0) return cached;
      }
      return fallback.length > 0 ? fallback : ["(Total)"];
    };

    return {
      cells: filteredCells,
      xLabels: fullAxisLabels(cubeConfig?.xAxis, cubeData.xLabels),
      yLabels: fullAxisLabels(cubeConfig?.yAxis, cubeData.yLabels),
      zLabels: fullAxisLabels(cubeConfig?.zAxis, cubeData.zLabels),
      xTitle: cubeData.xTitle ?? "Sin Eje X",
      yTitle: cubeData.yTitle ?? "Sin Eje Y",
      zTitle: cubeData.zTitle ?? "Sin Eje Z",
      measureLabel: cubeData.measureLabel,
      minValue: cubeData.minValue,
      maxValue: cubeData.maxValue,
      executionMs: cubeData.executionMs,
      isSqlProjection: false,
    };
  }, [cubeData, cubeConfig, dimensionMembers, showSubtotals, sqlResult, viewSource]);

  const applyCameraPreset = (preset: "iso" | "xy" | "xz" | "yz") => {
    setCameraPreset(preset);
    const ctrl = controlsRef.current;
    if (!ctrl || !view) return;
    const dist = Math.max(
      11,
      Math.max(view.xLabels.length, view.yLabels.length, view.zLabels.length) * 1.95,
    );
    const cam = ctrl.object;
    if (preset === "iso") cam.position.set(dist * 0.78, dist * 0.62, dist * 0.85);
    if (preset === "xy") cam.position.set(0, 0, dist * 1.15);
    if (preset === "xz") cam.position.set(0, dist * 1.15, 0.01);
    if (preset === "yz") cam.position.set(dist * 1.15, 0, 0);
    ctrl.target.set(0, 0, 0);
    ctrl.update();
  };

  if (!view) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-[#F5F7FB] text-[#4A5568]">
        <Box className="mb-3 h-10 w-10 text-[#2F5D8A]/50" />
        <p className="text-sm font-semibold text-[#14213D]">Viewport 3D en espera</p>
        <p className="mt-1 text-xs text-[#4A5568]">
          Carga un archivo .sql o conéctate a PostgreSQL para generar el cubo.
        </p>
      </div>
    );
  }

  const activeInspect = selectedCell ?? hoveredCell;

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#F5F7FB]">
      {/* Top-left / Top-right Light Frosted HUD */}
      <div className="pointer-events-none absolute top-3 left-3 right-3 z-10 flex flex-wrap items-center justify-between gap-2">
        <div className="pointer-events-auto flex items-center gap-2 rounded-xl border border-[#E2DED5] bg-white/85 px-3 py-1.5 text-xs text-[#14213D] shadow-sm backdrop-blur-md">
          <span className="font-semibold text-[#14213D]">{view.measureLabel}</span>
          <span className="text-[#CBD5E1]">|</span>
          <span className="text-[#4A5568]">
            {view.cells.length} /{" "}
            {view.xLabels.length * view.yLabels.length * view.zLabels.length} esferas
          </span>
          <span className="text-[#CBD5E1]">|</span>
          <span className="font-mono text-[11px] font-semibold text-[#2F5D8A]">
            {view.executionMs} ms
          </span>
          {view.isSqlProjection && (
            <button
              type="button"
              onClick={() => setViewSource("cube")}
              className="ml-1 flex items-center gap-1 rounded-md bg-[#F2A65A]/25 px-2 py-0.5 text-[11px] font-semibold text-[#B85A12] hover:bg-[#F2A65A]/40"
              title="Volver al cubo visual estándar"
            >
              <Sparkles className="h-3 w-3" />
              Proyección SQL (Volver)
            </button>
          )}
          {isQuerying && (
            <span className="ml-1 rounded bg-[#8EC5FF]/35 px-1.5 py-0.5 text-[10px] font-medium text-[#2F5D8A]">
              Actualizando...
            </span>
          )}
        </div>

        <div className="pointer-events-auto flex items-center gap-1 rounded-xl border border-[#E2DED5] bg-white/85 p-1 text-[11px] text-[#14213D] shadow-sm backdrop-blur-md">
          <button
            type="button"
            onClick={() => setShowValues((v) => !v)}
            className={`flex items-center gap-1 rounded-lg px-2 py-1 font-medium transition ${
              showValues
                ? "bg-[#2F5D8A]/15 text-[#2F5D8A]"
                : "text-[#4A5568] hover:bg-[#F7F6F2]"
            }`}
            title="Mostrar u ocultar etiquetas numéricas en las esferas"
          >
            {showValues ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            Valores
          </button>
          <span className="mx-0.5 h-4 w-px bg-[#E2DED5]" />
          <Camera className="mx-1 h-3.5 w-3.5 text-[#4A5568]" />
          {(
            [
              ["iso", "Iso"],
              ["xy", "XY"],
              ["xz", "XZ"],
              ["yz", "YZ"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => applyCameraPreset(id)}
              className={`rounded-lg px-2 py-1 font-medium transition ${
                cameraPreset === id
                  ? "bg-[#14213D] text-[#F7F6F2]"
                  : "text-[#14213D] hover:bg-[#F7F6F2]"
              }`}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => applyCameraPreset("iso")}
            className="rounded-lg p-1 text-[#4A5568] hover:bg-[#F7F6F2] hover:text-[#14213D]"
            title="Restablecer cámara"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Three.js Canvas */}
      <Canvas
        camera={{ position: [12, 10, 14], fov: 44 }}
        onPointerMissed={() => setSelectedCell(null)}
      >
        <CubeLatticeScene
          view={view}
          showValues={showValues}
          selectedCell={selectedCell}
          hoveredCell={hoveredCell}
          onHover={setHoveredCell}
          onSelect={(c) => setSelectedCell(c)}
          controlsRef={controlsRef}
        />
      </Canvas>

      {/* Empty selection notice while keeping the full Liquid Glass wireframe visible */}
      {view.cells.length === 0 && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4">
          <div className="rounded-xl border border-[#E2DED5] bg-white/90 px-4 py-3 text-center text-xs text-[#14213D] shadow-md backdrop-blur-md">
            <p className="font-semibold">Cubo sin celdas seleccionadas</p>
            <p className="mt-1 text-[#4A5568]">
              Marca al menos una casilla en los filtros o pulsa <strong>Todas</strong> para mostrar los datos.
            </p>
          </div>
        </div>
      )}

      {/* Bottom-left Color Scale Legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-10 rounded-xl border border-[#E2DED5] bg-white/85 px-3 py-2 text-[11px] text-[#14213D] shadow-sm backdrop-blur-md">
        <div className="mb-1 flex items-center justify-between gap-4 text-[#4A5568]">
          <span>{formatMetric(view.minValue)}</span>
          <span className="font-semibold text-[#14213D]">{view.measureLabel}</span>
          <span>{formatMetric(view.maxValue)}</span>
        </div>
        <div
          className="h-2.5 w-48 rounded-full border border-[#E2DED5]"
          style={{
            background:
              "linear-gradient(90deg, #2F5D8A 0%, #60A5FA 35%, #F2A65A 65%, #B85A12 100%)",
          }}
        />
      </div>

      {/* Bottom-right Sphere Inspector HUD */}
      {activeInspect && (
        <div className="absolute right-3 bottom-3 z-10 w-64 rounded-xl border border-[#E2DED5] bg-white/92 p-3 text-xs text-[#14213D] shadow-lg backdrop-blur-md">
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-semibold text-[#14213D]">
              <Crosshair className="h-3.5 w-3.5 text-[#B85A12]" />
              {selectedCell ? "Esfera Seleccionada" : "Inspección Rápida"}
            </span>
            <span className="font-mono text-sm font-bold text-[#B85A12]">
              {formatMetric(activeInspect.value)}
            </span>
          </div>

          <div className="space-y-1 text-[11px] text-[#4A5568]">
            {activeInspect.x != null && (
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium text-[#1D4ED8]">{view.xTitle}:</span>
                <span className="truncate font-semibold text-[#14213D]">{activeInspect.x}</span>
              </div>
            )}
            {activeInspect.y != null && (
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium text-[#047857]">{view.yTitle}:</span>
                <span className="truncate font-semibold text-[#14213D]">{activeInspect.y}</span>
              </div>
            )}
            {activeInspect.z != null && (
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium text-[#B85A12]">{view.zTitle}:</span>
                <span className="truncate font-semibold text-[#14213D]">{activeInspect.z}</span>
              </div>
            )}
            {activeInspect.count != null && (
              <div className="flex items-center justify-between border-t border-[#E2DED5] pt-1 text-[#4A5568]">
                <span>Registros agregados:</span>
                <span className="font-mono font-semibold text-[#14213D]">
                  {activeInspect.count.toLocaleString()}
                </span>
              </div>
            )}
          </div>

          {selectedCell && !view.isSqlProjection && cubeConfig && (
            <div className="mt-2.5 flex flex-wrap gap-1 border-t border-[#E2DED5] pt-2">
              {selectedCell.x && cubeConfig.xAxis && (
                <button
                  type="button"
                  onClick={() => sliceSingleValue(cubeConfig.xAxis!.dimensionId, selectedCell.x!)}
                  className="flex items-center gap-1 rounded bg-[#1D4ED8]/10 px-2 py-1 text-[10px] font-semibold text-[#1D4ED8] hover:bg-[#1D4ED8]/20"
                >
                  <Filter className="h-2.5 w-2.5" />
                  Slice X
                </button>
              )}
              {selectedCell.y && cubeConfig.yAxis && (
                <button
                  type="button"
                  onClick={() => sliceSingleValue(cubeConfig.yAxis!.dimensionId, selectedCell.y!)}
                  className="flex items-center gap-1 rounded bg-[#047857]/10 px-2 py-1 text-[10px] font-semibold text-[#047857] hover:bg-[#047857]/20"
                >
                  <Filter className="h-2.5 w-2.5" />
                  Slice Y
                </button>
              )}
              {selectedCell.z && cubeConfig.zAxis && (
                <button
                  type="button"
                  onClick={() => sliceSingleValue(cubeConfig.zAxis!.dimensionId, selectedCell.z!)}
                  className="flex items-center gap-1 rounded bg-[#B85A12]/10 px-2 py-1 text-[10px] font-semibold text-[#B85A12] hover:bg-[#B85A12]/20"
                >
                  <Filter className="h-2.5 w-2.5" />
                  Slice Z
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
