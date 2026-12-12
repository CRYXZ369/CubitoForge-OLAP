# CubitoForge OLAP

Aplicación de escritorio nativa (**Tauri v2 + Rust + React + Three.js**) para modelar, explorar y manipular **Cubos OLAP 3D de Data Warehouse** (proyecto de Bases de Datos II).

Permite importar archivos `.sql` en crudo (esquemas estrella, copo de nieve o 3FN de PostgreSQL) mediante una instancia embebida real de PostgreSQL o conectarse a un servidor PostgreSQL existente, introspectar automáticamente tablas de hechos, dimensiones, jerarquías y métricas, y explorar el cubo 3D tanto visualmente como con sentencias SQL reales (`Roll-up`, `Drill-down`, `Slice`, `Dice`, `Pivot`, `GROUP BY CUBE`, `GROUP BY ROLLUP` y `PIVOT FILTER`).

---

## Características principales

- **Importación `.sql` en crudo con PostgreSQL real embebido (`postgresql_embedded`)**: ejecuta scripts con `GENERATED ALWAYS AS IDENTITY`, `CROSS JOIN LATERAL`, `CUBE`, `ROLLUP`, `FILTER (WHERE ...)` y limpia automáticamente comandos de consola `psql` (`\c`, `\dt`, `CREATE/DROP DATABASE`).
- **Conexión directa a PostgreSQL (`tokio-postgres`)**: por URI o parámetros individuales (`host`, `port`, `database`, `user`, `password`).
- **Auto-introspector OLAP (`pg_catalog`)**:
  - Detecta tablas de hechos (`olap`/`dw`/`fact_`/`cubo_` o tablas transaccionales 3FN con mayor puntaje de FKs y métricas).
  - Construye cadenas multinivel de FKs (ej. `sucursal → ciudad → región`) y jerarquías automáticas para columnas `DATE`/`TIMESTAMP` (`Año → Trimestre → Mes → Día`).
- **Cubo 3D interactivo (*Liquid Glass* + Esferas)**:
  - Cubo completo siempre visible con contorno *Liquid Glass*, cuadrícula interior completa y ejes de alto contraste (`X`, `Y`, `Z`).
  - Esferas de datos codificadas por color y tamaño, presets de cámara (`Iso`, `XY`, `XZ`, `YZ`), *raycasting* con inspector y **Slice** directo desde cada esfera.
- **Controles OLAP & Tabla Dinámica 2D**:
  - **Roll-up / Drill-down** por niveles, **Slice / Dice** con casillas **Todas** / **Ninguna**, **Pivot** (`X↔Y`, `Y↔Z`, `X↔Z`, rotar ejes) y barra superior de operación OLAP en vivo.
  - Tabla Dinámica 2D (`X × Y`) con mapa de calor, totales y filtro por capa `Z`.
- **Consola SQL bidireccional (`CodeMirror` + `sqlparser`)**:
  - Sincronizada en tiempo real con el cubo en 4 modos (`GROUP BY`, `CUBE`, `ROLLUP`, `PIVOT FILTER`), validación sintáctica con `sqlparser`, copia rápida y proyección directa de resultados SQL (2–3 ejes + métrica) al cubo 3D.

---

## Requisitos del sistema

- **Rust y Cargo** (toolchain estable reciente, `rustc >= 1.77`)
- **Node.js y npm** (`node >= 20`, `npm >= 10`)
- **Dependencias de sistema en Linux (WebKitGTK / GTK3 / OpenSSL)**:
  - **Fedora / RHEL**:
    ```bash
    sudo dnf install -y openssl-devel webkit2gtk4.1-devel gtk3-devel libsoup3-devel libappindicator-gtk3-devel librsvg2-devel
    ```
  - **Ubuntu / Debian**:
    ```bash
    sudo apt update && sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
    ```

---

## Instalación, ejecución y pruebas

```bash
# 1. Instalar dependencias de Node.js
npm install

# 2. Ejecutar en modo desarrollo (Tauri + Vite HMR)
npm run tauri dev

# 3. Verificar frontend y pruebas unitarias de Rust
npm run build
cargo test --manifest-path src-tauri/Cargo.toml

# 4. Compilar binario e instalador para producción
npm run tauri build
```

> **Nota para Linux (Wayland / baja memoria):**
> - [src-tauri/src/main.rs](src-tauri/src/main.rs) configura `WEBKIT_DISABLE_DMABUF_RENDERER=1` en Linux para evitar bloqueos de WebKitGTK + WebGL en sesiones Wayland.
> - [src-tauri/.cargo/config.toml](src-tauri/.cargo/config.toml) y [src-tauri/Cargo.toml](src-tauri/Cargo.toml) limitan `jobs = 2` y reducen símbolos DWARF de dependencias en perfil `dev` para evitar saturación de RAM al compilar y enlazar.

---

## Arquitectura del Proyecto

```text
├── src/
│   ├── App.tsx                       # Layout principal y barra de operación OLAP en vivo
│   ├── store/olapStore.ts            # Estado global Zustand y sincronización IPC/SQL
│   ├── lib/tauriApi.ts               # Cliente tipado para comandos Tauri IPC y diálogos
│   ├── types/olap.ts                 # Tipos TypeScript alineados con los structs Rust
│   └── components/
│       ├── ConnectionModal.tsx       # Carga de .sql embebido o conexión a PostgreSQL
│       ├── SchemaDrawer.tsx          # Explorador de esquema, PKs/FKs y cambio de hechos
│       ├── CubeViewport3D.tsx        # Escena Three.js (Liquid Glass, esferas y raycasting)
│       ├── OlapSidebar.tsx           # Controles Roll-up/Drill-down/Slice/Dice/Pivot
│       ├── PivotTable2D.tsx          # Tabla dinámica 2D con mapa de calor y capa Z
│       └── SqlWorkbench.tsx          # Consola SQL CodeMirror bidireccional + resultados
└── src-tauri/
    ├── .cargo/config.toml            # Límite de concurrencia de compilación (jobs = 2)
    └── src/
        ├── main.rs                   # Entrypoint y entorno Linux WebKitGTK
        ├── lib.rs                    # Registro de plugins Tauri y comandos IPC
        ├── state.rs                  # Estado global compartido (Arc<Mutex<AppState>>)
        ├── commands.rs               # Comandos #[tauri::command] expuestos al frontend
        ├── db/
        │   ├── embedded.rs           # PostgreSQL embebido y sanitización de scripts psql
        │   └── postgres.rs           # Conexiones a PostgreSQL externo/local (tokio-postgres)
        └── olap/
            ├── models.rs             # Modelos Serialize/Deserialize para esquemas, cubos y SQL
            ├── introspector.rs       # Auto-detección de hechos, FKs, jerarquías y medidas
            └── query_builder.rs      # Consultas parametrizadas, CUBE/ROLLUP/PIVOT y SQL libre
```

---

## Guía de trabajo en equipo en Git (5 integrantes)

Para evitar conflictos de *merge*, cada módulo se desarrolla en su rama dedicada a partir de `dev` (consulta [CONTRIBUTING.md](CONTRIBUTING.md) para convenciones de commits y checklist de PR):

| Rama | Responsable / Módulo | Alcance principal |
| :--- | :--- | :--- |
| `main` | Entregas estables / Producción | Solo recibe *merges* validados desde `dev` |
| `dev` | Integración del equipo | Rama base de integración continua y pruebas conjuntas |
| `feat/rust-olap-engine` | Backend Rust (`src-tauri/src/`) | PostgreSQL embebido, conexiones, introspector OLAP y motor de consultas |
| `feat/cube-3d-viewport` | Viewport 3D (`Three.js` / R3F) | Escena 3D, esferas, *Liquid Glass*, cámaras, luces y *raycasting* |
| `feat/olap-controls-pivot` | Controles OLAP y Pivot 2D | Acciones Roll-up, Drill-down, Slice, Dice, Pivot y tabla dinámica 2D |
| `feat/sql-workbench` | Consola SQL bidireccional | Editor CodeMirror con dialecto PostgreSQL, historial y proyección 3D |

### Flujo recomendado por integrante

```bash
# 1. Sincronizar dev antes de empezar
git checkout dev
git pull origin dev

# 2. Crear o actualizar tu rama de módulo
git checkout -b feat/mi-modulo dev   # o: git checkout feat/mi-modulo && git merge dev

# 3. Trabajar con commits pequeños y descriptivos
git add <archivos>
git commit -m "feat(modulo): descripción clara del cambio"

# 4. Subir la rama y abrir Pull Request hacia dev
git push -u origin feat/mi-modulo
```
