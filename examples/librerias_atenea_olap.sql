-- ============================================================================
-- CubitoForge OLAP — Esquema Demo Integrado: Librerías Atenea (PostgreSQL)
-- Modelo Copo de Nieve / Estrella normalizado con 720 registros de ventas
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS olap;

CREATE TABLE olap.dim_region (
    id_region INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre    VARCHAR(60) NOT NULL UNIQUE
);

CREATE TABLE olap.dim_sucursal (
    id_sucursal INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_region   INTEGER NOT NULL REFERENCES olap.dim_region(id_region),
    nombre      VARCHAR(80) NOT NULL UNIQUE
);

CREATE TABLE olap.dim_linea (
    id_linea INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre   VARCHAR(60) NOT NULL UNIQUE
);

CREATE TABLE olap.dim_categoria (
    id_categoria INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_linea     INTEGER NOT NULL REFERENCES olap.dim_linea(id_linea),
    nombre       VARCHAR(80) NOT NULL UNIQUE
);

CREATE TABLE olap.fact_ventas (
    id_venta     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    fecha_venta  DATE NOT NULL,
    id_sucursal  INTEGER NOT NULL REFERENCES olap.dim_sucursal(id_sucursal),
    id_categoria INTEGER NOT NULL REFERENCES olap.dim_categoria(id_categoria),
    unidades     INTEGER NOT NULL,
    importe      NUMERIC(12, 2) NOT NULL
);

INSERT INTO olap.dim_region (nombre) VALUES
    ('Centro'),
    ('Bajío'),
    ('Noroeste');

INSERT INTO olap.dim_sucursal (id_region, nombre)
SELECT r.id_region, s.nombre
FROM (VALUES
    ('Centro',   'Angelópolis'),
    ('Centro',   'Centro Histórico'),
    ('Centro',   'Tlaxcala Centro'),
    ('Bajío',    'Juriquilla'),
    ('Bajío',    'León Altacia'),
    ('Noroeste', 'La Paz')
) AS s(region, nombre)
JOIN olap.dim_region r ON r.nombre = s.region;

INSERT INTO olap.dim_linea (nombre) VALUES
    ('Libros'),
    ('Papelería');

INSERT INTO olap.dim_categoria (id_linea, nombre)
SELECT l.id_linea, c.nombre
FROM (VALUES
    ('Libros',    'Literatura'),
    ('Libros',    'Infantil'),
    ('Libros',    'Académicos'),
    ('Papelería', 'Escolar'),
    ('Papelería', 'Arte')
) AS c(linea, nombre)
JOIN olap.dim_linea l ON l.nombre = c.linea;

-- Genera 24 meses (2025-2026) x 6 sucursales x 5 categorías = 720 filas deterministas
INSERT INTO olap.fact_ventas (fecha_venta, id_sucursal, id_categoria, unidades, importe)
SELECT
    (DATE '2025-01-15' + (m.idx || ' months')::interval)::date AS fecha_venta,
    s.id_sucursal,
    c.id_categoria,
    ROUND(
        160
        * CASE s.nombre
            WHEN 'Angelópolis'      THEN 1.32
            WHEN 'Centro Histórico' THEN 1.15
            WHEN 'Juriquilla'       THEN 1.08
            WHEN 'León Altacia'     THEN 0.96
            WHEN 'La Paz'           THEN 0.88
            ELSE 0.74
          END
        * CASE WHEN EXTRACT(MONTH FROM (DATE '2025-01-15' + (m.idx || ' months')::interval)) IN (8, 12)
               THEN 1.35 ELSE 1.00 END
        * CASE c.nombre
            WHEN 'Literatura' THEN 1.38
            WHEN 'Escolar'    THEN 1.18
            WHEN 'Infantil'   THEN 1.05
            WHEN 'Académicos' THEN 0.95
            ELSE 0.85
          END
        * (0.92 + ((m.idx + s.id_sucursal * 3 + c.id_categoria * 7) % 17) * 0.01)
    )::integer AS unidades,
    ROUND(
        (
            ROUND(
                160
                * CASE s.nombre
                    WHEN 'Angelópolis'      THEN 1.32
                    WHEN 'Centro Histórico' THEN 1.15
                    WHEN 'Juriquilla'       THEN 1.08
                    WHEN 'León Altacia'     THEN 0.96
                    WHEN 'La Paz'           THEN 0.88
                    ELSE 0.74
                  END
                * CASE WHEN EXTRACT(MONTH FROM (DATE '2025-01-15' + (m.idx || ' months')::interval)) IN (8, 12)
                       THEN 1.35 ELSE 1.00 END
                * CASE c.nombre
                    WHEN 'Literatura' THEN 1.38
                    WHEN 'Escolar'    THEN 1.18
                    WHEN 'Infantil'   THEN 1.05
                    WHEN 'Académicos' THEN 0.95
                    ELSE 0.85
                  END
                * (0.92 + ((m.idx + s.id_sucursal * 3 + c.id_categoria * 7) % 17) * 0.01)
            )
            * CASE c.nombre
                WHEN 'Académicos' THEN 310.00
                WHEN 'Literatura' THEN 265.00
                WHEN 'Arte'       THEN 240.00
                WHEN 'Infantil'   THEN 210.00
                ELSE 165.00
              END
        )::numeric,
        2
    ) AS importe
FROM generate_series(0, 23) AS m(idx)
CROSS JOIN olap.dim_sucursal s
CROSS JOIN olap.dim_categoria c;

ANALYZE olap.dim_region;
ANALYZE olap.dim_sucursal;
ANALYZE olap.dim_linea;
ANALYZE olap.dim_categoria;
ANALYZE olap.fact_ventas;
