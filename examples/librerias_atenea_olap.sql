-- ============================================================================
-- CubitoForge OLAP — Enterprise Retail & Omnichannel Data Warehouse Demo
-- Modelo Copo de Nieve / Constelación de Hechos (22,032 filas de hechos)
--   • 2 Tablas de Hechos: dw.fact_ventas (18,000) + dw.fact_inventario_mensual (4,032)
--   • 6 Dimensiones con jerarquías de hasta 4 niveles (Geografía, Producto, Tiempo, Canal, Segmento, Promoción)
--   • 10 KPIs financieros y operativos listos para Roll-up, Drill-down, Slice, Dice y Pivot
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS dw;

-- ----------------------------------------------------------------------------
-- 1. DIMENSIÓN GEOGRAFÍA (4 niveles: País -> Región -> Ciudad -> Sucursal)
-- ----------------------------------------------------------------------------
CREATE TABLE dw.dim_pais (
    id_pais INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre  VARCHAR(60) NOT NULL UNIQUE
);

CREATE TABLE dw.dim_region (
    id_region INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_pais   INTEGER NOT NULL REFERENCES dw.dim_pais(id_pais),
    nombre    VARCHAR(60) NOT NULL UNIQUE
);

CREATE TABLE dw.dim_ciudad (
    id_ciudad INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_region INTEGER NOT NULL REFERENCES dw.dim_region(id_region),
    nombre    VARCHAR(80) NOT NULL UNIQUE
);

CREATE TABLE dw.dim_sucursal (
    id_sucursal INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_ciudad   INTEGER NOT NULL REFERENCES dw.dim_ciudad(id_ciudad),
    nombre      VARCHAR(80) NOT NULL UNIQUE,
    formato     VARCHAR(30) NOT NULL
);

-- ----------------------------------------------------------------------------
-- 2. DIMENSIÓN PRODUCTO (4 niveles: Línea -> Categoría -> Subcategoría -> SKU)
-- ----------------------------------------------------------------------------
CREATE TABLE dw.dim_linea (
    id_linea INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre   VARCHAR(60) NOT NULL UNIQUE
);

CREATE TABLE dw.dim_categoria (
    id_categoria INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_linea     INTEGER NOT NULL REFERENCES dw.dim_linea(id_linea),
    nombre       VARCHAR(80) NOT NULL UNIQUE
);

CREATE TABLE dw.dim_subcategoria (
    id_subcategoria INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_categoria    INTEGER NOT NULL REFERENCES dw.dim_categoria(id_categoria),
    nombre          VARCHAR(80) NOT NULL UNIQUE
);

CREATE TABLE dw.dim_producto (
    id_producto     INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_subcategoria INTEGER NOT NULL REFERENCES dw.dim_subcategoria(id_subcategoria),
    sku             VARCHAR(24) NOT NULL UNIQUE,
    nombre          VARCHAR(120) NOT NULL,
    precio_unitario NUMERIC(10, 2) NOT NULL,
    costo_unitario  NUMERIC(10, 2) NOT NULL
);

-- ----------------------------------------------------------------------------
-- 3. DIMENSIONES DE CANAL, SEGMENTO Y PROMOCIÓN
-- ----------------------------------------------------------------------------
CREATE TABLE dw.dim_canal (
    id_canal INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre   VARCHAR(50) NOT NULL UNIQUE
);

CREATE TABLE dw.dim_segmento (
    id_segmento INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre      VARCHAR(50) NOT NULL UNIQUE
);

CREATE TABLE dw.dim_promocion (
    id_promocion  INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre        VARCHAR(60) NOT NULL UNIQUE,
    pct_descuento NUMERIC(5, 2) NOT NULL
);

-- ----------------------------------------------------------------------------
-- 4. TABLAS DE HECHOS (Constelación de Hechos: Ventas + Inventario Mensual)
-- ----------------------------------------------------------------------------
CREATE TABLE dw.fact_ventas (
    id_venta        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    fecha_venta     DATE NOT NULL,
    id_sucursal     INTEGER NOT NULL,
    id_producto     INTEGER NOT NULL,
    id_canal        INTEGER NOT NULL,
    id_segmento     INTEGER NOT NULL,
    id_promocion    INTEGER NOT NULL,
    unidades        INTEGER NOT NULL,
    venta_bruta     NUMERIC(12, 2) NOT NULL,
    descuento       NUMERIC(12, 2) NOT NULL,
    venta_neta      NUMERIC(12, 2) NOT NULL,
    costo_total     NUMERIC(12, 2) NOT NULL,
    margen_utilidad NUMERIC(12, 2) NOT NULL,
    CONSTRAINT fk_01_sucursal  FOREIGN KEY (id_sucursal)  REFERENCES dw.dim_sucursal(id_sucursal),
    CONSTRAINT fk_02_producto  FOREIGN KEY (id_producto)  REFERENCES dw.dim_producto(id_producto),
    CONSTRAINT fk_03_canal     FOREIGN KEY (id_canal)     REFERENCES dw.dim_canal(id_canal),
    CONSTRAINT fk_04_segmento  FOREIGN KEY (id_segmento)  REFERENCES dw.dim_segmento(id_segmento),
    CONSTRAINT fk_05_promocion FOREIGN KEY (id_promocion) REFERENCES dw.dim_promocion(id_promocion)
);

CREATE TABLE dw.fact_inventario_mensual (
    id_snapshot      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    fecha_corte      DATE NOT NULL,
    id_sucursal      INTEGER NOT NULL,
    id_producto      INTEGER NOT NULL,
    stock_disponible INTEGER NOT NULL,
    stock_minimo     INTEGER NOT NULL,
    valor_inventario NUMERIC(12, 2) NOT NULL,
    dias_cobertura   NUMERIC(8, 1) NOT NULL,
    CONSTRAINT fk_inv_01_sucursal FOREIGN KEY (id_sucursal) REFERENCES dw.dim_sucursal(id_sucursal),
    CONSTRAINT fk_inv_02_producto FOREIGN KEY (id_producto) REFERENCES dw.dim_producto(id_producto)
);

-- ----------------------------------------------------------------------------
-- 5. POBLADO DE DIMENSIONES
-- ----------------------------------------------------------------------------
INSERT INTO dw.dim_pais (nombre) VALUES
    ('México'),
    ('Colombia'),
    ('España');

INSERT INTO dw.dim_region (id_pais, nombre)
SELECT p.id_pais, r.nombre
FROM (VALUES
    ('México',   'Centro MX'),
    ('México',   'Norte MX'),
    ('México',   'Occidente MX'),
    ('Colombia', 'Andina'),
    ('Colombia', 'Caribe'),
    ('España',   'Madrid-Centro')
) AS r(pais, nombre)
JOIN dw.dim_pais p ON p.nombre = r.pais;

INSERT INTO dw.dim_ciudad (id_region, nombre)
SELECT r.id_region, c.nombre
FROM (VALUES
    ('Centro MX',     'Ciudad de México'),
    ('Centro MX',     'Puebla'),
    ('Norte MX',      'Monterrey'),
    ('Norte MX',      'Chihuahua'),
    ('Occidente MX',  'Guadalajara'),
    ('Occidente MX',  'León'),
    ('Andina',        'Bogotá'),
    ('Andina',        'Medellín'),
    ('Caribe',        'Cartagena'),
    ('Madrid-Centro', 'Madrid')
) AS c(region, nombre)
JOIN dw.dim_region r ON r.nombre = c.region;

INSERT INTO dw.dim_sucursal (id_ciudad, nombre, formato)
SELECT c.id_ciudad, s.nombre, s.formato
FROM (VALUES
    ('Ciudad de México', 'CDMX Polanco',      'Flagship'),
    ('Ciudad de México', 'CDMX Centro',       'Urbana'),
    ('Ciudad de México', 'CDMX Santa Fe',     'Centro Comercial'),
    ('Puebla',           'Angelópolis',       'Centro Comercial'),
    ('Puebla',           'Tlaxcala Centro',   'Urbana'),
    ('Monterrey',        'MTY Valle',         'Flagship'),
    ('Chihuahua',        'Chihuahua Centro',  'Urbana'),
    ('Guadalajara',      'GDL Zapopan',       'Centro Comercial'),
    ('León',             'León Altacia',      'Centro Comercial'),
    ('Bogotá',           'BOG Chapinero',     'Flagship'),
    ('Medellín',         'Medellín Poblado',  'Urbana'),
    ('Cartagena',        'Cartagena Centro',  'Boutique'),
    ('Madrid',           'Madrid Gran Vía',   'Flagship'),
    ('Madrid',           'Madrid Salamanca',  'Boutique')
) AS s(ciudad, nombre, formato)
JOIN dw.dim_ciudad c ON c.nombre = s.ciudad;

INSERT INTO dw.dim_linea (nombre) VALUES
    ('Libros'),
    ('Tecnología'),
    ('Papelería y Oficina');

INSERT INTO dw.dim_categoria (id_linea, nombre)
SELECT l.id_linea, c.nombre
FROM (VALUES
    ('Libros',              'Literatura'),
    ('Libros',              'Académicos'),
    ('Tecnología',          'Cómputo'),
    ('Tecnología',          'Accesorios Tech'),
    ('Papelería y Oficina', 'Escolar'),
    ('Papelería y Oficina', 'Arte y Diseño')
) AS c(linea, nombre)
JOIN dw.dim_linea l ON l.nombre = c.linea;

INSERT INTO dw.dim_subcategoria (id_categoria, nombre)
SELECT c.id_categoria, sc.nombre
FROM (VALUES
    ('Literatura',      'Novela'),
    ('Literatura',      'Infantil'),
    ('Académicos',      'Ingeniería'),
    ('Académicos',      'Idiomas'),
    ('Cómputo',         'Laptops'),
    ('Cómputo',         'Monitores'),
    ('Accesorios Tech', 'Periféricos'),
    ('Accesorios Tech', 'Audio'),
    ('Escolar',         'Cuadernos'),
    ('Escolar',         'Escritura'),
    ('Arte y Diseño',   'Pintura'),
    ('Arte y Diseño',   'Mobiliario')
) AS sc(cat, nombre)
JOIN dw.dim_categoria c ON c.nombre = sc.cat;

INSERT INTO dw.dim_producto (id_subcategoria, sku, nombre, precio_unitario, costo_unitario)
SELECT sc.id_subcategoria, p.sku, p.nombre, p.precio, p.costo
FROM (VALUES
    ('Novela',      'LIB-NOV-01', 'Cien Años de Lectura (Ed. Especial)', 390.00,  210.00),
    ('Novela',      'LIB-NOV-02', 'Crónicas del Altiplano',              320.00,  175.00),
    ('Infantil',    'LIB-INF-01', 'Atlas Ilustrado del Universo',        450.00,  240.00),
    ('Infantil',    'LIB-INF-02', 'Cuentos Interactivos 3D',             280.00,  150.00),
    ('Ingeniería',  'ACA-ING-01', 'Bases de Datos Distribuidas',         890.00,  510.00),
    ('Ingeniería',  'ACA-ING-02', 'Arquitectura de Data Warehouses',     960.00,  545.00),
    ('Idiomas',     'ACA-IDI-01', 'Guía Técnica de Inglés C1',           540.00,  295.00),
    ('Idiomas',     'ACA-IDI-02', 'Gramática Avanzada Español',          480.00,  260.00),
    ('Laptops',     'TEC-LAP-01', 'Ultrabook Forge 14"',               18500.00, 13400.00),
    ('Laptops',     'TEC-LAP-02', 'Workstation Pro 16"',               26900.00, 19800.00),
    ('Monitores',   'TEC-MON-01', 'Monitor 4K IPS 27"',                 6800.00,  4750.00),
    ('Monitores',   'TEC-MON-02', 'Monitor Ultrawide 34"',              9900.00,  6950.00),
    ('Periféricos', 'TEC-PER-01', 'Teclado Mecánico Inalámbrico',       1650.00,   980.00),
    ('Periféricos', 'TEC-PER-02', 'Mouse Ergonómico Precisión',          950.00,   520.00),
    ('Audio',       'TEC-AUD-01', 'Audífonos Studio ANC',               3200.00,  1950.00),
    ('Audio',       'TEC-AUD-02', 'Micrófono USB Condensador',          2100.00,  1250.00),
    ('Cuadernos',   'PAP-CUA-01', 'Cuaderno Profesional Pasta Dura',     145.00,    68.00),
    ('Cuadernos',   'PAP-CUA-02', 'Bitácora Punteada A5',                185.00,    82.00),
    ('Escritura',   'PAP-ESC-01', 'Set Pluma Fuente Ejecutiva',          690.00,   340.00),
    ('Escritura',   'PAP-ESC-02', 'Estuche Marcadores Arquitectura',     420.00,   205.00),
    ('Pintura',     'ART-PIN-01', 'Set Acrílicos Profesionales 24p',     840.00,   430.00),
    ('Pintura',     'ART-PIN-02', 'Block Acuarela Algodón 300g',         390.00,   185.00),
    ('Mobiliario',  'OFI-MOB-01', 'Silla Ergonómica Malla Pro',         4600.00,  2850.00),
    ('Mobiliario',  'OFI-MOB-02', 'Escritorio Elevable Eléctrico',      8900.00,  5700.00)
) AS p(subcat, sku, nombre, precio, costo)
JOIN dw.dim_subcategoria sc ON sc.nombre = p.subcat;

INSERT INTO dw.dim_canal (nombre) VALUES
    ('Tienda Física'),
    ('E-Commerce Web'),
    ('App Móvil'),
    ('Corporativo B2B');

INSERT INTO dw.dim_segmento (nombre) VALUES
    ('Estudiantes'),
    ('Profesionales'),
    ('Instituciones'),
    ('Empresas');

INSERT INTO dw.dim_promocion (nombre, pct_descuento) VALUES
    ('Precio Regular',    0.00),
    ('Regreso a Clases', 12.00),
    ('Buen Fin',         20.00),
    ('Feria del Libro',  15.00);

-- ----------------------------------------------------------------------------
-- 6. POBLADO DE 18,000 VENTAS DETERMINISTAS (2024-01-01 a 2026-12-31)
-- ----------------------------------------------------------------------------
WITH raw_events AS (
    SELECT
        n,
        (DATE '2024-01-01' + ((n * 13 + (n / 7) * 5) % 1096))::date AS fecha_venta,
        ((n * 3 + (n / 14)) % 14) + 1                               AS id_sucursal,
        ((n * 5 + (n / 24) * 3) % 24) + 1                           AS id_producto,
        ((n + (n / 11)) % 4) + 1                                    AS id_canal,
        ((n * 7 + (n / 19)) % 4) + 1                                AS id_segmento,
        CASE
            WHEN (n % 10) IN (0, 1, 2, 3, 4) THEN 1
            WHEN (n % 10) IN (5, 6)          THEN 2
            WHEN (n % 10) IN (7, 8)          THEN 3
            ELSE 4
        END                                                         AS id_promocion
    FROM generate_series(1, 18000) AS g(n)
),
enriched AS (
    SELECT
        r.fecha_venta,
        r.id_sucursal,
        r.id_producto,
        r.id_canal,
        r.id_segmento,
        r.id_promocion,
        GREATEST(
            1,
            (
                CASE WHEN p.precio_unitario >= 5000 THEN 1 ELSE 3 END
                + (r.n % CASE WHEN p.precio_unitario >= 5000 THEN 3 ELSE 7 END)
                + CASE WHEN r.id_canal = 4 THEN 4 ELSE 0 END
                + CASE WHEN EXTRACT(MONTH FROM r.fecha_venta) IN (8, 11, 12) THEN 2 ELSE 0 END
            )
        )::integer AS unidades,
        p.precio_unitario,
        p.costo_unitario,
        pr.pct_descuento
    FROM raw_events r
    JOIN dw.dim_producto  p  ON p.id_producto   = r.id_producto
    JOIN dw.dim_promocion pr ON pr.id_promocion = r.id_promocion
),
calc AS (
    SELECT
        fecha_venta,
        id_sucursal,
        id_producto,
        id_canal,
        id_segmento,
        id_promocion,
        unidades,
        ROUND((unidades * precio_unitario)::numeric, 2) AS venta_bruta,
        ROUND((unidades * precio_unitario * (pct_descuento / 100.0))::numeric, 2) AS descuento,
        ROUND((unidades * costo_unitario)::numeric, 2) AS costo_total
    FROM enriched
)
INSERT INTO dw.fact_ventas (
    fecha_venta, id_sucursal, id_producto, id_canal, id_segmento, id_promocion,
    unidades, venta_bruta, descuento, venta_neta, costo_total, margen_utilidad
)
SELECT
    fecha_venta,
    id_sucursal,
    id_producto,
    id_canal,
    id_segmento,
    id_promocion,
    unidades,
    venta_bruta,
    descuento,
    (venta_bruta - descuento)                 AS venta_neta,
    costo_total,
    ((venta_bruta - descuento) - costo_total) AS margen_utilidad
FROM calc;

-- ----------------------------------------------------------------------------
-- 7. POBLADO DE 4,032 SNAPSHOTS DE INVENTARIO MENSUAL (12 meses x 14 suc x 24 prod)
-- ----------------------------------------------------------------------------
INSERT INTO dw.fact_inventario_mensual (
    fecha_corte, id_sucursal, id_producto, stock_disponible, stock_minimo, valor_inventario, dias_cobertura
)
SELECT
    (DATE '2026-01-01' + ((m.idx + 1) || ' months')::interval - interval '1 day')::date AS fecha_corte,
    s.id_sucursal,
    p.id_producto,
    (12 + ((s.id_sucursal * 7 + p.id_producto * 5 + m.idx * 11) % 65))::integer        AS stock_disponible,
    (10 + ((s.id_sucursal + p.id_producto) % 15))::integer                             AS stock_minimo,
    ROUND(
        ((12 + ((s.id_sucursal * 7 + p.id_producto * 5 + m.idx * 11) % 65)) * p.costo_unitario)::numeric,
        2
    )                                                                                  AS valor_inventario,
    ROUND(
        (8.0 + ((s.id_sucursal * 3 + p.id_producto * 2 + m.idx * 5) % 42))::numeric,
        1
    )                                                                                  AS dias_cobertura
FROM generate_series(0, 11) AS m(idx)
CROSS JOIN dw.dim_sucursal s
CROSS JOIN dw.dim_producto p;

-- ----------------------------------------------------------------------------
-- 8. ÍNDICES DE DATA WAREHOUSE Y ESTADÍSTICAS
-- ----------------------------------------------------------------------------
CREATE INDEX idx_fv_fecha      ON dw.fact_ventas (fecha_venta);
CREATE INDEX idx_fv_sucursal   ON dw.fact_ventas (id_sucursal);
CREATE INDEX idx_fv_producto   ON dw.fact_ventas (id_producto);
CREATE INDEX idx_fv_canal      ON dw.fact_ventas (id_canal);
CREATE INDEX idx_fv_segmento   ON dw.fact_ventas (id_segmento);
CREATE INDEX idx_fv_promocion  ON dw.fact_ventas (id_promocion);
CREATE INDEX idx_inv_fecha     ON dw.fact_inventario_mensual (fecha_corte);
CREATE INDEX idx_inv_sucursal  ON dw.fact_inventario_mensual (id_sucursal);
CREATE INDEX idx_inv_producto  ON dw.fact_inventario_mensual (id_producto);

ANALYZE dw.dim_pais;
ANALYZE dw.dim_region;
ANALYZE dw.dim_ciudad;
ANALYZE dw.dim_sucursal;
ANALYZE dw.dim_linea;
ANALYZE dw.dim_categoria;
ANALYZE dw.dim_subcategoria;
ANALYZE dw.dim_producto;
ANALYZE dw.dim_canal;
ANALYZE dw.dim_segmento;
ANALYZE dw.dim_promocion;
ANALYZE dw.fact_ventas;
ANALYZE dw.fact_inventario_mensual;
