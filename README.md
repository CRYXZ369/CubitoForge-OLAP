# CubitoForge OLAP

[![CI](https://github.com/CRYXZ369/CubitoForge-OLAP/actions/workflows/ci.yml/badge.svg)](https://github.com/CRYXZ369/CubitoForge-OLAP/actions/workflows/ci.yml)
[![Release](https://github.com/CRYXZ369/CubitoForge-OLAP/actions/workflows/release.yml/badge.svg)](https://github.com/CRYXZ369/CubitoForge-OLAP/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-14213D.svg)](LICENSE)
[![Platforms](https://img.shields.io/badge/Platforms-Windows%20%7C%20Ubuntu%20%7C%20Debian%20%7C%20Fedora-2F5D8A.svg)](#descarga-directa-windows-ubuntudebian-fedora)
[![Stack](https://img.shields.io/badge/Stack-Tauri%20v2%20%2B%20Rust%20%2B%20Three.js-B85A12.svg)](#arquitectura-del-proyecto)

Aplicación de escritorio nativa (**Tauri v2 + Rust + React + Three.js**) para modelar, explorar y manipular **Cubos OLAP 3D de Data Warehouse**.

Permite importar scripts `.sql` en crudo (esquemas estrella, copo de nieve o 3FN de PostgreSQL) mediante una instancia embebida real de PostgreSQL, conectarse a un servidor PostgreSQL existente o probar la **demo integrada en 1 clic**, introspectar automáticamente tablas de hechos, dimensiones, jerarquías y métricas, y manipular el cubo 3D tanto visualmente como ejecutando sentencias SQL reales (`Roll-up`, `Drill-down`, `Slice`, `Dice`, `Pivot`, `GROUP BY CUBE`, `GROUP BY ROLLUP` y `PIVOT FILTER`).

---

## Descarga directa (Windows, Ubuntu/Debian, Fedora)

Si solo quieres **descargar y usar la aplicación sin compilar nada**, entra a [**GitHub Releases (última versión)**](https://github.com/CRYXZ369/CubitoForge-OLAP/releases/latest):

| Plataforma | Paquete recomendado | Instalación / Uso |
| :--- | :--- | :--- |
| **Windows 10/11 (64-bit)** | `.exe` (NSIS) o `.msi` | Ejecuta el instalador (modo usuario actual, sin permisos de administrador obligatorios). |
| **Ubuntu / Debian** | `.deb` o `.AppImage` | `sudo apt install ./CubitoForge*.deb` |
| **Fedora / RHEL** | `.rpm` o `.AppImage` | `sudo dnf install ./CubitoForge*.rpm` |
| **Linux universal** | `.AppImage` | `chmod +x CubitoForge*.AppImage && ./CubitoForge*.AppImage` |

---

## Demo integrada en 1 clic

Al abrir **CubitoForge OLAP**, puedes pulsar **"Probar Demo Integrada (Librerías Atenea · 720 ventas)"** para levantar automáticamente el esquema normalizado [examples/librerias_atenea_olap.sql](examples/librerias_atenea_olap.sql) dentro de PostgreSQL embebido:
- Cadenas de llaves foráneas multinivel (`fact_ventas → dim_sucursal → dim_region` y `fact_ventas → dim_categoria → dim_linea`).
- Jerarquía temporal automática desde `DATE` (`Año → Trimestre → Mes → Día`).
- Medidas listas para agregar (`importe`, `unidades`) con `SUM`, `AVG`, `COUNT`, `MIN`, `MAX` y exportación a **CSV**.

---

## Características principales

- **PostgreSQL real embebido (`postgresql_embedded`)**: ejecuta scripts `.sql` en crudo (`GENERATED ALWAYS AS IDENTITY`, `CROSS JOIN LATERAL`, `CUBE`, `ROLLUP`, `FILTER`) limpiando comandos `psql` (`\c`, `\dt`, `CREATE/DROP/ALTER DATABASE`) y cerrando el proceso limpiamente al salir de la app.
- **Conexión directa a PostgreSQL (`tokio-postgres`)**: por URI o parámetros individuales (`host`, `port`, `database`, `user`, `password`).
- **Auto-introspector OLAP (`pg_catalog`)**: detecta candidatos a tabla de hechos, cadenas de dimensiones, jerarquías de fecha y medidas numéricas.
- **Cubo 3D interactivo (*Liquid Glass* + Esferas)**: cubo completo siempre visible con contorno *Liquid Glass*, ejes de alto contraste, esferas codificadas por volumen y color, presets de cámara (`Iso`, `XY`, `XZ`, `YZ`), *raycasting* con inspector y **Slice** directo.
- **Controles OLAP, Pivot 2D y Exportación CSV**: **Roll-up / Drill-down**, **Slice / Dice** con botones **Todas** / **Ninguna**, **Pivot** (`X↔Y`, `Y↔Z`, `X↔Z`, rotar), barra de operación OLAP en vivo y tabla dinámica 2D exportable a CSV.
- **Consola SQL bidireccional (`CodeMirror` + `sqlparser`)**: sincronizada con el cubo en 4 modos (`GROUP BY`, `CUBE`, `ROLLUP`, `PIVOT FILTER`), validación sintáctica, copia rápida, exportación CSV y proyección de consultas de 2–3 ejes + métrica al cubo 3D.

---

## Instalación rápida desde código fuente

### Prerrequisitos base
- **Rust y Cargo** (`rustc >= 1.77`): [rustup.rs](https://rustup.rs/)
- **Node.js y npm** (`node >= 20`, `npm >= 10`): [nodejs.org](https://nodejs.org/)

### Linux (Ubuntu, Debian, Fedora)
```bash
git clone https://github.com/CRYXZ369/CubitoForge-OLAP.git
cd CubitoForge-OLAP
chmod +x scripts/setup-linux.sh
./scripts/setup-linux.sh
npm run tauri dev
```

### Windows (PowerShell)
Requiere **Visual Studio Build Tools** (*Desktop development with C++*) y **Microsoft Edge WebView2 Runtime** (preinstalado en Windows 10/11).
```powershell
git clone https://github.com/CRYXZ369/CubitoForge-OLAP.git
cd CubitoForge-OLAP
.\scripts\setup-windows.ps1
npm run tauri dev
```

### Comandos principales
```bash
npm run tauri dev                          # Modo desarrollo (Tauri + Vite HMR)
npm run build                              # Compilar y validar TypeScript + Vite
cargo test --manifest-path src-tauri/Cargo.toml   # Pruebas unitarias en Rust
npm run tauri build                        # Generar instaladores nativos
```

> **Nota para Linux (Wayland / baja memoria):**
> - [src-tauri/src/main.rs](src-tauri/src/main.rs) configura `WEBKIT_DISABLE_DMABUF_RENDERER=1` en Linux para evitar bloqueos de WebKitGTK + WebGL en sesiones Wayland.
> - [src-tauri/.cargo/config.toml](src-tauri/.cargo/config.toml) y [src-tauri/Cargo.toml](src-tauri/Cargo.toml) limitan `jobs = 2` y optimizan símbolos en perfil `dev` y `release` (`lto = true`, `strip = true`).

---

## Publicar una nueva Release (Windows + Ubuntu/Debian + Fedora)

El flujo [.github/workflows/release.yml](.github/workflows/release.yml) compila automáticamente los instaladores `.exe`/`.msi`, `.deb`, `.rpm` y `.AppImage` y los adjunta a un GitHub Release cada vez que subes un tag `v*` (o lo lanzas manualmente desde la pestaña *Actions*):

```bash
git tag v0.1.0
git push origin v0.1.0
```

---

## Arquitectura del Proyecto

```text
├── .github/workflows/
│   ├── ci.yml                        # CI en Ubuntu + Windows (npm run build + cargo test/check)
│   └── release.yml                   # Releases automáticas (.exe, .msi, .deb, .rpm, .AppImage)
├── examples/
│   └── librerias_atenea_olap.sql     # Demo OLAP normalizada (720 ventas) embebida en la app
├── scripts/
│   ├── setup-linux.sh                # Instalador de dependencias para Ubuntu/Debian/Fedora
│   └── setup-windows.ps1             # Verificador de entorno para Windows
├── src/
│   ├── App.tsx                       # Layout principal, lazy loading y barra OLAP en vivo
│   ├── store/olapStore.ts            # Estado global Zustand y sincronización IPC/SQL
│   ├── lib/
│   │   ├── tauriApi.ts               # Cliente tipado para comandos Tauri IPC y diálogos
│   │   └── csvExport.ts              # Exportación CSV con UTF-8 BOM (Excel / LibreOffice)
│   ├── types/olap.ts                 # Tipos TypeScript alineados con los structs Rust
│   └── components/
│       ├── ConnectionModal.tsx       # Demo 1 clic, .sql embebido o conexión PostgreSQL
│       ├── SchemaDrawer.tsx          # Explorador de esquema, PKs/FKs y cambio de hechos
│       ├── CubeViewport3D.tsx        # Escena Three.js (Liquid Glass, esferas y raycasting)
│       ├── OlapSidebar.tsx           # Controles Roll-up/Drill-down/Slice/Dice/Pivot
│       ├── PivotTable2D.tsx          # Tabla dinámica 2D con mapa de calor y CSV
│       └── SqlWorkbench.tsx          # Consola SQL CodeMirror bidireccional + resultados + CSV
└── src-tauri/
    ├── .cargo/config.toml            # Límite de concurrencia de compilación (jobs = 2)
    ├── tauri.conf.json               # Configuración Tauri v2 y metadatos multiplataforma
    └── src/
        ├── main.rs                   # Entrypoint y entorno Linux WebKitGTK
        ├── lib.rs                    # Registro IPC y apagado limpio de Postgres embebido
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

Para evitar conflictos de *merge*, cada módulo se desarrolla en su rama dedicada a partir de `dev` (consulta [CONTRIBUTING.md](CONTRIBUTING.md)):

| Rama | Módulo | Alcance principal |
| :--- | :--- | :--- |
| `main` | Entregas estables / Producción | Solo recibe *merges* validados desde `dev` |
| `dev` | Integración del equipo | Rama base de integración continua y pruebas conjuntas |
| `feat/rust-olap-engine` | Backend Rust (`src-tauri/src/`) | PostgreSQL embebido, conexiones, introspector OLAP y motor de consultas |
| `feat/cube-3d-viewport` | Viewport 3D (`Three.js` / R3F) | Escena 3D, esferas, *Liquid Glass*, cámaras, luces y *raycasting* |
| `feat/olap-controls-pivot` | Controles OLAP y Pivot 2D | Acciones Roll-up, Drill-down, Slice, Dice, Pivot y tabla dinámica 2D |
| `feat/sql-workbench` | Consola SQL bidireccional | Editor CodeMirror con dialecto PostgreSQL, historial y proyección 3D |
