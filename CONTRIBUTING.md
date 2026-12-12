# Guía de Contribución — CubitoForge OLAP

Este repositorio sigue un flujo basado en ramas por módulo para que los 5 integrantes del equipo trabajen en paralelo con el mínimo de conflictos de *merge*.

---

## Estructura de ramas

- `main`: rama estable para entregas y demos evaluables. **No hacer commits directos.**
- `dev`: rama de integración continua del equipo. Todos los *Pull Requests* apuntan aquí.
- Ramas de módulo (creadas desde `dev`):
  - `feat/rust-olap-engine` → `src-tauri/src/` (PostgreSQL embebido, conexiones, introspector OLAP, motor de consultas)
  - `feat/cube-3d-viewport` → `src/components/CubeViewport3D.tsx` (escena Three.js, esferas, *Liquid Glass*, cámaras y *raycasting*)
  - `feat/olap-controls-pivot` → `src/components/OlapSidebar.tsx`, `src/components/PivotTable2D.tsx`, `src/store/olapStore.ts`
  - `feat/sql-workbench` → `src/components/SqlWorkbench.tsx` (editor CodeMirror PostgreSQL, ejecución SQL y proyección 3D)

---

## Convención de commits

Usamos **Conventional Commits** en formato `<tipo>(<alcance>): <descripción>`:

- `feat(3d): ...` — nueva funcionalidad en el viewport 3D
- `feat(olap): ...` — operaciones OLAP, controles o tabla dinámica
- `feat(rust): ...` — motor PostgreSQL embebido, introspector o `query_builder`
- `feat(sql): ...` — consola SQL bidireccional
- `fix(...): ...` — corrección de errores
- `docs(...): ...` — documentación (`README.md`, `CONTRIBUTING.md`)
- `chore(...): ...` — configuración, dependencias o mantenimiento

---

## Checklist antes de abrir un Pull Request a `dev`

1. Verifica que el frontend compila sin errores de TypeScript:
   ```bash
   npm run build
   ```
2. Verifica que el backend en Rust compila y pasa sus pruebas unitarias:
   ```bash
   cargo test --manifest-path src-tauri/Cargo.toml
   cargo check --manifest-path src-tauri/Cargo.toml
   ```
3. Asegúrate de que no se incluyan archivos temporales (`.pg_embedded/`, `target/`, `node_modules/`, `dist/`, `.env`).
4. Mantén `Cargo.lock` y `package-lock.json` sincronizados si agregas dependencias.
