import {
  Component,
  type ErrorInfo,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Canvas, type ThreeEvent, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import {
  AlertTriangle,
  Box,
  Camera,
  Crosshair,
  Eye,
  EyeOff,
  Filter,
  RotateCcw,
  Sparkles,
  Table,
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

interface PositionedSphere {
  cell: CubeCell;
  px: number;
  py: number;
  pz: number;
  diameter: number;
  color: string;
}

const STEP = 1.45;
const SPHERE_GEO = new THREE.SphereGeometry(0.5, 18, 18);
const HALO_GEO = new THREE.SphereGeometry(0.5, 14, 14);
const SLAB_GEO = new THREE.BoxGeometry(STEP * 0.94, STEP * 0.94, STEP * 0.94);

class CanvasErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("WebGL CubeViewport3D error:", error, info);
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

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

function sameCell(a: CubeCell | null, b: CubeCell | null): boolean {
  if (!a || !b) return false;
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.z === b.z &&
    a.isSubtotal === b.isSubtotal
  );
}

/**
 * Lightweight 2D CanvasTexture sprite label (zero Web Workers, zero remote font fetches).
 */
function SpriteLabel({
  text,
  position,
  color = "#14213D",
  scale = 0.42,
  bold = false,
}: {
  text: string;
  position: [number, number, number];
  color?: string;
  scale?: number;
  bold?: boolean;
}) {
  const { texture, aspect } = useMemo(() => {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    const fontPx = 40;
    const font = `${bold ? "700" : "600"} ${fontPx}px system-ui, -apple-system, sans-serif`;
    let textWidth = 120;
    if (ctx) {
      ctx.font = font;
      textWidth = Math.ceil(ctx.measureText(text).width);
    }
    const padX = 20;
    const padY = 14;
    canvas.width = Math.max(64, textWidth + padX * 2);
    canvas.height = fontPx + padY * 2;

    if (ctx) {
      ctx.font = font;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineJoin = "round";
      ctx.lineWidth = 7;
      ctx.strokeStyle = "#FFFFFF";
      ctx.strokeText(text, canvas.width / 2, canvas.height / 2);
      ctx.fillStyle = color;
      ctx.fillText(text, canvas.width / 2, canvas.height / 2);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return { texture: tex, aspect: canvas.width / canvas.height };
  }, [text, color, bold]);

  useEffect(() => {
    return () => {
      texture.dispose();
    };
  }, [texture]);

  return (
    <sprite position={position} scale={[scale * aspect, scale, 1]} raycast={() => null}>
      <spriteMaterial map={texture} transparent depthTest depthWrite={false} />
    </sprite>
  );
}

function AxisSegment({
  start,
  end,
  color,
}: {
  start: [number, number, number];
  end: [number, number, number];
  color: string;
}) {
  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute([...start, ...end], 3),
    );
    return geo;
  }, [start[0], start[1], start[2], end[0], end[1], end[2]]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  return (
    <lineSegments geometry={geometry} raycast={() => null}>
      <lineBasicMaterial color={color} />
    </lineSegments>
  );
}

function SpheresInstanced({
  items,
  selectedCell,
  hoveredCell,
  onHover,
  onSelect,
}: {
  items: PositionedSphere[];
  selectedCell: CubeCell | null;
  hoveredCell: CubeCell | null;
  onHover: (cell: CubeCell | null) => void;
  onSelect: (cell: CubeCell) => void;
}) {
  const meshRef = useRef<THREE.InstancedMesh | null>(null);
  const lastHoverIdxRef = useRef<number | null>(null);
  const invalidate = useThree((s) => s.invalidate);

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh || items.length === 0) return;

    const dummy = new THREE.Object3D();
    const tmpColor = new THREE.Color();

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const active =
        sameCell(item.cell, selectedCell) || sameCell(item.cell, hoveredCell);
      const d = active ? item.diameter * 1.14 : item.diameter;

      dummy.position.set(item.px, item.py, item.pz);
      dummy.scale.setScalar(d);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);

      tmpColor.set(item.color);
      mesh.setColorAt(i, tmpColor);
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
    mesh.computeBoundingSphere();
    invalidate();
  }, [items, selectedCell, hoveredCell, invalidate]);

  if (items.length === 0) return null;

  const handleMove = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const idx = e.instanceId;
    if (idx === undefined || idx >= items.length) return;
    if (lastHoverIdxRef.current === idx) return;
    lastHoverIdxRef.current = idx;
    document.body.style.cursor = "pointer";
    onHover(items[idx].cell);
  };

  const handleOut = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (lastHoverIdxRef.current !== null) {
      lastHoverIdxRef.current = null;
      document.body.style.cursor = "default";
      onHover(null);
    }
  };

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const idx = e.instanceId;
    if (idx === undefined || idx >= items.length) return;
    onSelect(items[idx].cell);
  };

  return (
    <instancedMesh
      key={items.length}
      ref={meshRef}
      args={[SPHERE_GEO, undefined, items.length]}
      onPointerMove={handleMove}
      onPointerOut={handleOut}
      onClick={handleClick}
      renderOrder={2}
    >
      <meshPhongMaterial color="#ffffff" shininess={90} specular="#ffffff" />
    </instancedMesh>
  );
}

function SlabsInstanced({ items }: { items: PositionedSphere[] }) {
  const meshRef = useRef<THREE.InstancedMesh | null>(null);
  const invalidate = useThree((s) => s.invalidate);

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh || items.length === 0) return;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < items.length; i++) {
      dummy.position.set(items[i].px, items[i].py, items[i].pz);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    invalidate();
  }, [items, invalidate]);

  if (items.length === 0) return null;

  return (
    <instancedMesh
      key={items.length}
      ref={meshRef}
      args={[SLAB_GEO, undefined, items.length]}
      raycast={() => null}
      renderOrder={1}
    >
      <meshPhongMaterial
        color="#8EC5FF"
        transparent
        opacity={0.14}
        shininess={100}
        specular="#ffffff"
        depthWrite={false}
      />
    </instancedMesh>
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
  invalidateRef,
}: {
  view: NormalizedCubeView;
  showValues: boolean;
  selectedCell: CubeCell | null;
  hoveredCell: CubeCell | null;
  onHover: (cell: CubeCell | null) => void;
  onSelect: (cell: CubeCell) => void;
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
  invalidateRef: React.MutableRefObject<(() => void) | null>;
}) {
  const invalidate = useThree((s) => s.invalidate);

  useEffect(() => {
    invalidateRef.current = invalidate;
    invalidate();
  }, [invalidate, invalidateRef, view, showValues, selectedCell, hoveredCell]);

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

  const span = Math.max(1e-9, view.maxValue - view.minValue);

  const positionedSpheres = useMemo<PositionedSphere[]>(() => {
    return view.cells.map((cell) => {
      const xi = cell.x != null ? (xIndex.get(cell.x) ?? 0) : 0;
      const yi = cell.y != null ? (yIndex.get(cell.y) ?? 0) : 0;
      const zi = cell.z != null ? (zIndex.get(cell.z) ?? 0) : 0;

      const px = (xi - (nx - 1) / 2) * STEP;
      const py = (yi - (ny - 1) / 2) * STEP;
      const pz = (zi - (nz - 1) / 2) * STEP;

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

      return { cell, px, py, pz, diameter, color };
    });
  }, [view.cells, view.maxValue, view.minValue, span, xIndex, yIndex, zIndex, nx, ny, nz]);

  const nonSubtotalSpheres = useMemo(
    () => positionedSpheres.filter((s) => !s.cell.isSubtotal),
    [positionedSpheres],
  );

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
    for (const { px, py, pz } of nonSubtotalSpheres) {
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
  }, [isFilteredSubset, nonSubtotalSpheres]);

  useEffect(() => {
    return () => {
      filteredSlabEdgesGeo?.dispose();
    };
  }, [filteredSlabEdgesGeo]);

  const highlightSphere = useMemo(() => {
    const target = selectedCell ?? hoveredCell;
    if (!target) return null;
    return positionedSpheres.find((s) => sameCell(s.cell, target)) ?? null;
  }, [positionedSpheres, selectedCell, hoveredCell]);

  const showValueLabels = showValues && nonSubtotalSpheres.length <= 24;
  const xStride = Math.max(1, Math.ceil(nx / 12));
  const yStride = Math.max(1, Math.ceil(ny / 12));
  const zStride = Math.max(1, Math.ceil(nz / 12));

  return (
    <>
      <color attach="background" args={["#F5F7FB"]} />
      <ambientLight intensity={0.9} />
      <hemisphereLight args={["#ffffff", "#cbd5e1", 0.65]} />
      <directionalLight position={[14, 22, 16]} intensity={1.05} />
      <directionalLight position={[-12, -10, -14]} intensity={0.45} color="#bfdbfe" />

      <OrbitControls
        ref={controlsRef}
        enableDamping={false}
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
        <meshPhongMaterial
          color="#dbeafe"
          transparent
          opacity={0.14}
          shininess={120}
          specular="#ffffff"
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

      {/* Filtered sub-cube frosted slabs (1 draw call) */}
      {isFilteredSubset && <SlabsInstanced items={nonSubtotalSpheres} />}
      {filteredSlabEdgesGeo && (
        <lineSegments geometry={filteredSlabEdgesGeo} raycast={() => null}>
          <lineBasicMaterial color="#2F5D8A" transparent opacity={0.55} />
        </lineSegments>
      )}

      {/* High-contrast 3 primary axes */}
      <AxisSegment
        start={[-halfX, -halfY, halfZ]}
        end={[halfX, -halfY, halfZ]}
        color="#1D4ED8"
      />
      <AxisSegment
        start={[-halfX, -halfY, -halfZ]}
        end={[-halfX, halfY, -halfZ]}
        color="#047857"
      />
      <AxisSegment
        start={[halfX, -halfY, -halfZ]}
        end={[halfX, -halfY, halfZ]}
        color="#B85A12"
      />

      {/* High-contrast Axis Titles (native CanvasTexture sprites, zero Web Workers) */}
      <SpriteLabel
        text={`X: ${view.xTitle}`}
        position={[0, -halfY - 1.45, halfZ + 0.6]}
        color="#1D4ED8"
        scale={0.62}
        bold
      />
      <SpriteLabel
        text={`Y: ${view.yTitle}`}
        position={[-halfX - 1.85, 0, -halfZ]}
        color="#047857"
        scale={0.62}
        bold
      />
      <SpriteLabel
        text={`Z: ${view.zTitle}`}
        position={[halfX + 1.65, -halfY - 0.85, 0]}
        color="#B85A12"
        scale={0.62}
        bold
      />

      {/* Axis tick labels */}
      {view.xLabels.map((label, i) =>
        i % xStride === 0 ? (
          <SpriteLabel
            key={`xl-${label}`}
            text={label.slice(0, 14)}
            position={[(i - (nx - 1) / 2) * STEP, -halfY - 0.55, halfZ + 0.15]}
            color="#14213D"
            scale={0.38}
          />
        ) : null,
      )}

      {view.yLabels.map((label, i) =>
        i % yStride === 0 ? (
          <SpriteLabel
            key={`yl-${label}`}
            text={label.slice(0, 14)}
            position={[-halfX - 0.85, (i - (ny - 1) / 2) * STEP, -halfZ]}
            color="#14213D"
            scale={0.38}
          />
        ) : null,
      )}

      {view.zLabels.map((label, i) =>
        i % zStride === 0 ? (
          <SpriteLabel
            key={`zl-${label}`}
            text={label.slice(0, 14)}
            position={[halfX + 0.85, -halfY - 0.2, (i - (nz - 1) / 2) * STEP]}
            color="#14213D"
            scale={0.38}
          />
        ) : null,
      )}

      {/* Glossy Data Spheres (single draw call InstancedMesh) */}
      <SpheresInstanced
        items={positionedSpheres}
        selectedCell={selectedCell}
        hoveredCell={hoveredCell}
        onHover={onHover}
        onSelect={onSelect}
      />

      {/* Highlight halo on active/hovered sphere */}
      {highlightSphere && (
        <mesh
          geometry={HALO_GEO}
          position={[highlightSphere.px, highlightSphere.py, highlightSphere.pz]}
          scale={[
            highlightSphere.diameter * 1.24,
            highlightSphere.diameter * 1.24,
            highlightSphere.diameter * 1.24,
          ]}
          raycast={() => null}
        >
          <meshBasicMaterial
            color={selectedCell ? "#B85A12" : "#14213D"}
            wireframe
            transparent
            opacity={0.75}
          />
        </mesh>
      )}

      {/* Opt-in value labels above spheres */}
      {showValueLabels &&
        nonSubtotalSpheres.map((s, idx) => (
          <SpriteLabel
            key={`val-${idx}`}
            text={formatCompactMetric(s.cell.value)}
            position={[s.px, s.py + s.diameter * 0.65 + 0.18, s.pz]}
            color="#14213D"
            scale={0.3}
          />
        ))}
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
    setMainView,
    showSubtotals,
    selectedCell,
    hoveredCell,
    setSelectedCell,
    setHoveredCell,
    sliceSingleValue,
    isQuerying,
  } = useOlapStore();

  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const invalidateRef = useRef<(() => void) | null>(null);
  const [cameraPreset, setCameraPreset] = useState<"iso" | "xy" | "xz" | "yz">("iso");
  const [showValues, setShowValues] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);
  const [canvasKey, setCanvasKey] = useState(0);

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
    invalidateRef.current?.();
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

  const webglFallback = (
    <div className="flex h-full flex-col items-center justify-center bg-[#F5F7FB] p-6 text-center text-[#14213D]">
      <AlertTriangle className="mb-3 h-10 w-10 text-[#B85A12]" />
      <p className="text-sm font-semibold">No se pudo inicializar el contexto WebGL 3D</p>
      <p className="mt-1 max-w-md text-xs text-[#4A5568]">
        Tu tarjeta gráfica virtual o driver suspendió el renderizado 3D. Puedes usar la Tabla
        Dinámica 2D o reintentar la escena 3D.
      </p>
      <div className="mt-4 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setMainView("pivot")}
          className="flex items-center gap-1.5 rounded-lg bg-[#14213D] px-3 py-2 text-xs font-semibold text-[#F7F6F2] hover:bg-[#2F5D8A]"
        >
          <Table className="h-3.5 w-3.5" />
          Cambiar a Tabla Dinámica 2D
        </button>
        <button
          type="button"
          onClick={() => {
            setWebglFailed(false);
            setCanvasKey((k) => k + 1);
          }}
          className="rounded-lg border border-[#E2DED5] bg-white px-3 py-2 text-xs font-semibold text-[#14213D] hover:border-[#2F5D8A]"
        >
          Reintentar 3D
        </button>
      </div>
    </div>
  );

  if (webglFailed) {
    return webglFallback;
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
            title="Mostrar u ocultar etiquetas numéricas en las esferas (máx. 24)"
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

      {/* On-demand Three.js Canvas with WebGL fallback */}
      <CanvasErrorBoundary fallback={webglFallback}>
        <Canvas
          key={canvasKey}
          frameloop="demand"
          dpr={[1, 1.5]}
          gl={{
            antialias: true,
            powerPreference: "low-power",
            alpha: false,
            stencil: false,
            failIfMajorPerformanceCaveat: false,
          }}
          camera={{ position: [12, 10, 14], fov: 44 }}
          onPointerMissed={() => setSelectedCell(null)}
          onCreated={({ gl }) => {
            gl.domElement.addEventListener("webglcontextlost", (e) => {
              e.preventDefault();
              setWebglFailed(true);
            });
          }}
        >
          <CubeLatticeScene
            view={view}
            showValues={showValues}
            selectedCell={selectedCell}
            hoveredCell={hoveredCell}
            onHover={setHoveredCell}
            onSelect={(c) => setSelectedCell(c)}
            controlsRef={controlsRef}
            invalidateRef={invalidateRef}
          />
        </Canvas>
      </CanvasErrorBoundary>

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
