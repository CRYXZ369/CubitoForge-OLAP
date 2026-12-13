<div align="center">

# CubitoForge OLAP

**Explorador de escritorio nativo de Cubos OLAP 3D para PostgreSQL y Data Warehouses**  
*Tauri v2 · Rust · React · Three.js · CodeMirror*

[![Release](https://img.shields.io/github/v/release/CRYXZ369/CubitoForge-OLAP?label=Release&color=14213D)](https://github.com/CRYXZ369/CubitoForge-OLAP/releases/latest)
[![CI](https://github.com/CRYXZ369/CubitoForge-OLAP/actions/workflows/ci.yml/badge.svg)](https://github.com/CRYXZ369/CubitoForge-OLAP/actions/workflows/ci.yml)
[![Release Build](https://img.shields.io/github/actions/workflow/status/CRYXZ369/CubitoForge-OLAP/release.yml?label=Installers)](https://github.com/CRYXZ369/CubitoForge-OLAP/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-2F5D8A.svg)](LICENSE)
[![Platforms](https://img.shields.io/badge/SO-Windows%20%7C%20Ubuntu%20%7C%20Debian%20%7C%20Fedora-B85A12.svg)](#instalación-sin-compilar-nada)

[Descargar última versión](https://github.com/CRYXZ369/CubitoForge-OLAP/releases/latest) ·
[Instalación](#instalación-sin-compilar-nada) ·
[Cómo empezar en 30 s](#cómo-empezar-en-30-segundos) ·
[Características](#características-principales) ·
[Compilar desde código](#compilar-desde-código-fuente) ·
[Contribuir](CONTRIBUTING.md)

</div>

---

**CubitoForge OLAP** permite importar archivos `.sql` en crudo (esquemas estrella, copo de nieve o 3FN de PostgreSQL) dentro de un servidor PostgreSQL embebido real, conectarse a un servidor PostgreSQL existente o abrir la **demo integrada en 1 clic**. Analiza automáticamente hechos, dimensiones, jerarquías y métricas para construir un **cubo 3D interactivo** manipulable visualmente y mediante sentencias SQL reales.

---

<img width="1593" height="925" alt="image" src="https://github.com/user-attachments/assets/c1865493-a797-447f-9cd1-2f0e8cc0fe5b" />


## Instalación (sin compilar nada)

Descarga el instalador correspondiente a tu sistema operativo desde [**GitHub Releases (última versión)**](https://github.com/CRYXZ369/CubitoForge-OLAP/releases/latest).

### Windows 10 / 11 (64-bit)
1. Descarga el instalador **`CubitoForge OLAP_*_x64-setup.exe`** (recomendado) o **`.msi`**.
2. Haz doble clic en el archivo descargado y sigue el asistente (*el instalador `.exe` se instala en tu usuario sin requerir permisos de administrador*).
3. Abre **CubitoForge OLAP** desde el Menú Inicio.

> **Nota sobre Windows SmartScreen:** como es un proyecto académico/open-source sin firma comercial de pago, Windows puede mostrar *"Windows protegió su PC"*. Haz clic en **Más información** → **Ejecutar de todas formas**.

---

### Ubuntu / Debian / Linux Mint / Pop!_OS
1. Descarga el paquete **`.deb`** desde [Releases](https://github.com/CRYXZ369/CubitoForge-OLAP/releases/latest).
2. Instálalo desde terminal (resuelve dependencias automáticamente):
   ```bash
   sudo apt update
   sudo apt install -y ./CubitoForge*.deb
   ```
   *(También puedes abrir el `.deb` con doble clic en el Centro de Software).*
3. Ejecuta `cubitoforge-olap` desde tu menú de aplicaciones o terminal.

---

### Fedora / RHEL
1. Descarga el paquete **`.rpm`** desde [Releases](https://github.com/CRYXZ369/CubitoForge-OLAP/releases/latest).
2. Instálalo con `dnf`:
   ```bash
   sudo dnf install -y ./CubitoForge*.rpm
   ```
3. Ejecuta `cubitoforge-olap` desde tu menú de aplicaciones o terminal.

---

### Linux Portable (`.AppImage` — cualquier distribución)
1. Descarga el archivo **`.AppImage`** desde [Releases](https://github.com/CRYXZ369/CubitoForge-OLAP/releases/latest).
2. Dale permisos de ejecución y ábrelo:
   ```bash
   chmod +x CubitoForge*.AppImage
   ./CubitoForge*.AppImage
   ```
   *(En Ubuntu 22.04/24.04, si el AppImage pide FUSE, instala `sudo apt install -y libfuse2`).*

> **Primera ejecución con archivos `.sql`:** la primera vez que cargues un `.sql` o la demo integrada, CubitoForge descarga y cachea automáticamente el binario de PostgreSQL embebido (~50 MB, una sola vez). En los usos siguientes inicia en pocos segundos.

---

## Cómo empezar en 30 segundos

Al abrir la aplicación verás tres formas de comenzar de inmediato:

1. **Data Warehouse Demo en 1 clic *(recomendado para probar)***: pulsa **"Probar Data Warehouse Demo (Atenea Enterprise · 10,000+ filas)"**. Carga automáticamente [examples/librerias_atenea_olap.sql](examples/librerias_atenea_olap.sql) con 2 tablas de hechos (`dw.fact_ventas` con 8,000 ventas y `dw.fact_inventario_mensual` con 2,016 snapshots), 6 dimensiones, jerarquías de 4 niveles (`País → Región → Ciudad → Sucursal`, `Línea → Categoría → Subcategoría → Producto`, `Año → Trimestre → Mes → Día`) y 10 KPIs financieros/operativos.
2. **Importar tu propio archivo `.sql`**: selecciona cualquier script de PostgreSQL (aunque incluya `\c`, `\dt` o `CREATE/DROP DATABASE`); CubitoForge lo ejecuta en una base limpia dentro de PostgreSQL embebido.
3. **Conectar a PostgreSQL existente**: conéctate mediante URI o `host / puerto / base / usuario / contraseña` a tu servidor local o remoto.

---

## Características principales

| Capacidad | Qué incluye |
| :--- | :--- |
| **Auto-introspector OLAP** | Consulta `pg_catalog` para detectar tabla de hechos, cadenas de llaves foráneas multinivel, jerarquías de fecha (`DATE`/`TIMESTAMP`) y medidas numéricas. |
| **Cubo 3D *Liquid Glass*** | Escena interactiva en Three.js con cubo completo siempre visible, esferas codificadas por color y volumen, ejes de alto contraste, cámaras (`Iso`, `XY`, `XZ`, `YZ`) y *raycasting* con **Slice** directo. |
| **Operaciones OLAP visuales** | **Roll-up / Drill-down** por niveles, **Slice / Dice** con casillas **Todas** / **Ninguna**, **Pivot** (`X↔Y`, `Y↔Z`, `X↔Z`, rotar ejes) y barra de operación OLAP en vivo. |
| **Tabla Dinámica 2D + CSV** | Matriz cruzada (`X × Y`) con mapa de calor, totales por fila/columna/general, selector de capa `Z` y exportación **CSV** compatible con Excel y LibreOffice Calc. |
| **Consola SQL bidireccional** | Editor CodeMirror con dialecto PostgreSQL sincronizado en 4 modos (`GROUP BY`, `CUBE`, `ROLLUP`, `PIVOT FILTER`), validación con `sqlparser`, copia rápida, exportación CSV y proyección directa de resultados al cubo 3D. |

---

## Compilar desde código fuente

### Prerrequisitos
- **Rust y Cargo** (`rustc >= 1.77`): [rustup.rs](https://rustup.rs/)
- **Node.js y npm** (`node >= 20`, `npm >= 10`): [nodejs.org](https://nodejs.org/)
- **Windows:** *Visual Studio Build Tools (Desktop development with C++)* y *Edge WebView2 Runtime* (incluido en Windows 10/11).

### Setup automático en 1 paso

**Linux (Ubuntu, Debian, Fedora):**
```bash
git clone https://github.com/CRYXZ369/CubitoForge-OLAP.git
cd CubitoForge-OLAP
chmod +x scripts/setup-linux.sh
./scripts/setup-linux.sh
npm run tauri dev
```

**Windows (PowerShell):**
```powershell
git clone https://github.com/CRYXZ369/CubitoForge-OLAP.git
cd CubitoForge-OLAP
.\scripts\setup-windows.ps1
npm run tauri dev
```

### Comandos útiles
```bash
npm run tauri dev                                # Ejecutar en modo desarrollo (Tauri + Vite)
npm run build                                    # Compilar y validar TypeScript + Vite
cargo test --manifest-path src-tauri/Cargo.toml  # Ejecutar pruebas unitarias de Rust
npm run tauri build                              # Generar instaladores nativos
```

<details>
<summary><strong>Detalles técnicos: Wayland en Linux, memoria de compilación y Release CI/CD</strong></summary>

- **Linux Wayland / WebKitGTK:** [src-tauri/src/main.rs](src-tauri/src/main.rs) establece `WEBKIT_DISABLE_DMABUF_RENDERER=1` al iniciar en Linux para evitar bloqueos de WebGL con WebKitGTK en sesiones Wayland.
- **Compilación ligera en desarrollo:** [src-tauri/.cargo/config.toml](src-tauri/.cargo/config.toml) y [src-tauri/Cargo.toml](src-tauri/Cargo.toml) limitan `jobs = 2` y omiten símbolos DWARF pesados en dependencias para evitar picos de RAM al compilar.
- **Publicar una nueva Release automática:** [.github/workflows/release.yml](.github/workflows/release.yml) genera y publica los instaladores `.exe`, `.msi`, `.deb`, `.rpm` y `.AppImage` al subir un tag `v*`:
  ```bash
  git tag v0.1.1
  git push origin v0.1.1
  ```

</details>

<details>
<summary><strong>Estructura del repositorio</strong></summary>

```text
├── .github/workflows/
│   ├── ci.yml                        # CI en Ubuntu + Windows (npm run build + cargo test/check)
│   └── release.yml                   # Releases automáticas (.exe, .msi, .deb, .rpm, .AppImage)
├── examples/
│   └── librerias_atenea_olap.sql     # Demo Enterprise DW (10,016 filas, 2 hechos, 6 dims) embebida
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

</details>

---

## Flujo de trabajo en equipo

Consulta [CONTRIBUTING.md](CONTRIBUTING.md) para ver convenciones de commits y checklist de Pull Requests. Cada módulo se desarrolla en su propia rama a partir de `dev`:

| Rama | Módulo | Alcance |
| :--- | :--- | :--- |
| `main` | Producción / Releases | Recibe únicamente *merges* validados desde `dev` |
| `dev` | Integración | Rama base del equipo y punto de integración |
| `feat/rust-olap-engine` | Backend Rust (`src-tauri/src/`) | PostgreSQL embebido, conexiones, introspector OLAP y consultas |
| `feat/cube-3d-viewport` | Viewport 3D (`Three.js` / R3F) | Escena 3D, esferas, *Liquid Glass*, cámaras y *raycasting* |
| `feat/olap-controls-pivot` | Controles OLAP y Pivot 2D | Roll-up, Drill-down, Slice, Dice, Pivot y tabla dinámica 2D |
| `feat/sql-workbench` | Consola SQL bidireccional | Editor CodeMirror PostgreSQL, historial y proyección 3D |

---

<div align="center">

Licenciado bajo [MIT](LICENSE) · Proyecto de Bases de Datos II

</div>
