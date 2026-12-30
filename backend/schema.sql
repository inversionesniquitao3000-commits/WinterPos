-- ==========================================
-- WINTERPOS - ESQUEMA DE BASE DE DATOS POSTGRESQL (OFICIAL)
-- Compatible con PostgreSQL 10, 11, 12, 13, 14, 15, 16, 17+
-- ==========================================

-- 1. CONFIGURACIÓN GENERAL DEL NEGOCIO
CREATE TABLE IF NOT EXISTS Configuracion_Empresa (
    id SERIAL PRIMARY KEY,
    rif VARCHAR(30) NOT NULL DEFAULT 'J-0000000',
    nombre_comercio VARCHAR(150) NOT NULL DEFAULT 'MI COMERCIO C.A.',
    direccion TEXT,
    telefono VARCHAR(50),
    correo VARCHAR(100),
    moneda_base VARCHAR(10) DEFAULT 'USD',
    mensaje_pie_ticket TEXT,
    metodos_pago_activos JSONB DEFAULT '["efectivo_usd", "efectivo_ves", "tarjeta_ves", "pago_movil", "biopago", "credito"]'::jsonb,
    permitir_multisesion BOOLEAN DEFAULT TRUE,
    compartir_apertura_caja BOOLEAN DEFAULT TRUE,
    logo_url TEXT,
    master_pass VARCHAR(255) DEFAULT '1234',
    google_drive_config TEXT,
    whatsapp_config TEXT,
    moneda_ticket_default VARCHAR(10) DEFAULT 'USD',
    mostrar_fotos_en_buscador_pos BOOLEAN DEFAULT TRUE,
    tamano_foto_buscador_pos VARCHAR(20) DEFAULT 'mediana',
    limite_productos_buscador_pos INT DEFAULT 5,
    biometrico_config TEXT,
    pago_movil_config TEXT,
    cashea_config TEXT
);

-- ==========================================
-- 2. USUARIOS, ROLES Y AUDITORÍA
-- ==========================================
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'rol_usuario') THEN
    CREATE TYPE rol_usuario AS ENUM ('administrador', 'inventario', 'vendedor', 'inventario-vendedor');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS Roles (
    id SERIAL PRIMARY KEY,
    nombre VARCHAR(100) UNIQUE,
    permisos TEXT
);

CREATE TABLE IF NOT EXISTS Usuarios (
    id BIGSERIAL PRIMARY KEY,
    usuario VARCHAR(50) NOT NULL UNIQUE,
    clave VARCHAR(255) NOT NULL DEFAULT 'admin*',
    nombre VARCHAR(100) NOT NULL,
    rol VARCHAR(100) NOT NULL,
    permisos TEXT,
    huella_template TEXT,
    huella_dedo VARCHAR(50),
    huella_fecha VARCHAR(50),
    huellas JSONB DEFAULT '[]'::jsonb,
    estado VARCHAR(10) DEFAULT 'Activo' CHECK (estado IN ('Activo', 'Inactivo')),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS Bitacora_Auditoria (
    id BIGSERIAL PRIMARY KEY,
    usuario_id BIGINT REFERENCES Usuarios(id) ON DELETE SET NULL,
    modulo VARCHAR(50) NOT NULL,
    accion VARCHAR(50) NOT NULL,
    detalles TEXT,
    ip_origen VARCHAR(45),
    fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================
-- 3. CATEGORÍAS DE PRODUCTOS
-- ==========================================
CREATE TABLE IF NOT EXISTS Categorias (
    id SERIAL PRIMARY KEY,
    nombre VARCHAR(100) NOT NULL UNIQUE
);

-- ==========================================
-- 4. CATÁLOGO MAESTRO DE PRODUCTOS
-- ==========================================
CREATE TABLE IF NOT EXISTS Productos (
    id BIGSERIAL PRIMARY KEY,
    codigo_barras_clave VARCHAR(100) NOT NULL UNIQUE,
    descripcion VARCHAR(255) NOT NULL,
    categoria VARCHAR(100),
    stock_actual NUMERIC(12, 3) DEFAULT 0.000,
    stock_minimo NUMERIC(12, 3) DEFAULT 0.000,
    precio_costo_usd NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    precio_detalle_usd NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    precio_mayor_usd NUMERIC(12, 2) DEFAULT 0.00,
    cantidad_mayorista INT DEFAULT 0,
    precio_bulto_usd NUMERIC(12, 2) DEFAULT 0.00,
    cant_bulto INT DEFAULT 0,
    ganancia_detalle NUMERIC(8, 2) DEFAULT 0.00,
    ganancia_mayor NUMERIC(8, 2) DEFAULT 0.00,
    ganancia_bulto NUMERIC(8, 2) DEFAULT 0.00,
    fijar_margen BOOLEAN DEFAULT FALSE,
    usar_margen_sugerido BOOLEAN DEFAULT FALSE,
    porcentaje_impuesto NUMERIC(5, 2) DEFAULT 0.00,
    a_granel BOOLEAN DEFAULT FALSE,
    fecha_vencimiento VARCHAR(50),
    exento_impuesto BOOLEAN DEFAULT FALSE,
    imagen_url TEXT,
    etiqueta_mayor VARCHAR(60),
    imagen_mayor_url TEXT,
    etiqueta_bulto VARCHAR(60),
    imagen_bulto_url TEXT,
    preguntar_presentacion BOOLEAN DEFAULT FALSE,
    estado VARCHAR(10) DEFAULT 'Activo' CHECK (estado IN ('Activo', 'Inactivo')),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================
-- 5. HISTORIAL DE TASAS DE CAMBIO (BCV / PARALELO)
-- ==========================================
CREATE TABLE IF NOT EXISTS Tasas_Cambio (
    id BIGSERIAL PRIMARY KEY,
    tasa_cobro NUMERIC(12, 4) NOT NULL DEFAULT 0,
    tasa_vuelto NUMERIC(12, 4) NOT NULL DEFAULT 0,
    tasa_oficial NUMERIC(12, 4) DEFAULT 0,
    diferencial_porcentaje NUMERIC(5, 2) DEFAULT 0.00,
    fecha_actualizacion VARCHAR(50) NOT NULL DEFAULT TO_CHAR(NOW(), 'YYYY-MM-DD HH24:MI'),
    fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    usuario_id BIGINT REFERENCES Usuarios(id) ON DELETE SET NULL
);

-- ==========================================
-- 6. CLIENTES (DIRECTORIO MAESTRO)
-- ==========================================
CREATE TABLE IF NOT EXISTS Clientes (
    id BIGSERIAL PRIMARY KEY,
    cedula_rif VARCHAR(30) NOT NULL UNIQUE,
    nombre VARCHAR(150) NOT NULL,
    telefono VARCHAR(50),
    direccion TEXT,
    limite_credito NUMERIC(12, 2) DEFAULT 0.00 CHECK (limite_credito >= 0),
    credito_disponible NUMERIC(12, 2) DEFAULT 0.00,
    saldo_pendiente NUMERIC(12, 2) DEFAULT 0.00 CHECK (saldo_pendiente >= 0),
    porcentaje_descuento NUMERIC(5, 2) DEFAULT 0.00 CHECK (porcentaje_descuento >= 0 AND porcentaje_descuento <= 100),
    estado VARCHAR(10) DEFAULT 'Activo' CHECK (estado IN ('Activo', 'Inactivo')),
    aplica_precio_costo BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================
-- 7. APERTURA Y CIERRE DE CAJAS (TURNOS)
-- ==========================================
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'estado_caja') THEN
    CREATE TYPE estado_caja AS ENUM ('Abierta', 'Cerrada');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS Cajas_Apertura_Cierre (
    id BIGSERIAL PRIMARY KEY,
    usuario_id BIGINT NOT NULL REFERENCES Usuarios(id),
    estacion_nombre VARCHAR(50) NOT NULL,
    monto_apertura_usd NUMERIC(18, 2) NOT NULL DEFAULT 0.00,
    monto_apertura_ves NUMERIC(18, 2) NOT NULL DEFAULT 0.00,
    fecha_apertura TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    fecha_cierre TIMESTAMP,
    monto_cierre_estimado_usd NUMERIC(18, 2) DEFAULT 0.00,
    monto_cierre_esperado_usd NUMERIC(18, 2) DEFAULT 0.00,
    monto_cierre_esperado_ves NUMERIC(18, 2) DEFAULT 0.00,
    monto_cierre_real_usd NUMERIC(18, 2) DEFAULT 0.00,
    monto_cierre_real_ves NUMERIC(18, 2) DEFAULT 0.00,
    diferencia_usd NUMERIC(18, 2) DEFAULT 0.00,
    estatus estado_caja DEFAULT 'Abierta',
    detalles_json JSONB
);

CREATE TABLE IF NOT EXISTS Movimientos_Caja (
    id BIGSERIAL PRIMARY KEY,
    caja_id BIGINT NOT NULL REFERENCES Cajas_Apertura_Cierre(id) ON DELETE CASCADE,
    usuario_id BIGINT NOT NULL REFERENCES Usuarios(id),
    tipo VARCHAR(10) NOT NULL CHECK (tipo IN ('Entrada', 'Salida')),
    descripcion TEXT NOT NULL,
    monto_usd NUMERIC(18, 2) NOT NULL DEFAULT 0.00,
    monto_ves NUMERIC(18, 2) NOT NULL DEFAULT 0.00,
    fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================
-- 8. VENTAS (HISTÓRICO TRANSACCIONAL)
-- ==========================================
CREATE SEQUENCE IF NOT EXISTS seq_factura START WITH 1;

CREATE TABLE IF NOT EXISTS Ventas (
    id BIGSERIAL PRIMARY KEY,
    caja_id BIGINT REFERENCES Cajas_Apertura_Cierre(id) ON DELETE SET NULL,
    usuario_id BIGINT NOT NULL REFERENCES Usuarios(id),
    cliente_id BIGINT NOT NULL REFERENCES Clientes(id) ON DELETE RESTRICT,
    vendedor_id BIGINT REFERENCES Usuarios(id) ON DELETE SET NULL,
    tipo_documento VARCHAR(20) NOT NULL,
    factura_nro VARCHAR(50) NOT NULL,
    subtotal_usd NUMERIC(18, 2) NOT NULL,
    descuento_usd NUMERIC(18, 2) DEFAULT 0.00,
    total_usd NUMERIC(18, 2) NOT NULL,
    total_ves NUMERIC(18, 2) NOT NULL,
    tasa_cambio NUMERIC(14, 4) DEFAULT 1.00,
    vuelto_usd NUMERIC(18, 2) DEFAULT 0.00,
    vuelto_ves NUMERIC(18, 2) DEFAULT 0.00,
    con_ticket BOOLEAN DEFAULT TRUE,
    fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    estacion_nombre VARCHAR(50) DEFAULT 'LOCAL',
    nro_control_fiscal VARCHAR(50),
    client_uuid VARCHAR(64) UNIQUE,
    serial_impresora_fiscal VARCHAR(50),
    nro_z VARCHAR(20),
    estatus_fiscal VARCHAR(20) DEFAULT 'NO_APLICA',
    base_imponible_usd NUMERIC(18, 2) DEFAULT 0.00,
    iva_usd NUMERIC(18, 2) DEFAULT 0.00,
    exento_usd NUMERIC(18, 2) DEFAULT 0.00,
    igtf_usd NUMERIC(18, 2) DEFAULT 0.00,
    estatus VARCHAR(10) DEFAULT 'Procesada' CHECK (estatus IN ('Procesada', 'Anulada'))
);

-- ==========================================
-- 9. DETALLE DE VENTAS
-- ==========================================
CREATE TABLE IF NOT EXISTS Ventas_Detalle (
    id BIGSERIAL PRIMARY KEY,
    venta_id BIGINT NOT NULL REFERENCES Ventas(id) ON DELETE CASCADE,
    producto_id BIGINT NOT NULL REFERENCES Productos(id),
    cantidad NUMERIC(14, 3) NOT NULL CHECK (cantidad > 0),
    precio_unitario_usd NUMERIC(18, 2) NOT NULL,
    tipo_precio VARCHAR(10),
    total_fila_usd NUMERIC(18, 2) NOT NULL
);

-- ==========================================
-- 10. PAGOS ASOCIADOS A VENTAS
-- ==========================================
CREATE TABLE IF NOT EXISTS Pagos_Venta (
    id BIGSERIAL PRIMARY KEY,
    venta_id BIGINT NOT NULL REFERENCES Ventas(id) ON DELETE CASCADE,
    metodo_pago VARCHAR(50) NOT NULL,
    monto_entregado_usd NUMERIC(18, 2) DEFAULT 0.00,
    monto_entregado_ves NUMERIC(18, 2) DEFAULT 0.00,
    monto_vuelto_usd NUMERIC(18, 2) DEFAULT 0.00,
    monto_vuelto_ves NUMERIC(18, 2) DEFAULT 0.00,
    banco_emisor VARCHAR(100),
    numero_referencia VARCHAR(50), 
    telefono_pago_movil VARCHAR(20)
);

-- ==========================================
-- 11. ABONOS DE CRÉDITO DE CLIENTES
-- ==========================================
CREATE TABLE IF NOT EXISTS Abonos (
    id BIGSERIAL PRIMARY KEY,
    cliente_id BIGINT REFERENCES Clientes(id) ON DELETE CASCADE,
    usuario_id BIGINT REFERENCES Usuarios(id) ON DELETE SET NULL,
    monto_usd NUMERIC(18, 2) NOT NULL DEFAULT 0.00,
    monto_ves NUMERIC(18, 2) NOT NULL DEFAULT 0.00,
    metodo_pago VARCHAR(50),
    banco_emisor VARCHAR(100),
    numero_referencia VARCHAR(50),
    observacion TEXT,
    client_uuid VARCHAR(64) UNIQUE,
    fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================
-- 12. TRAZABILIDAD DE INVENTARIO (KARDEX / MERMAS)
-- ==========================================
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'tipo_movimiento_inv') THEN
    CREATE TYPE tipo_movimiento_inv AS ENUM ('Entrada', 'Salida', 'Merma', 'Venta', 'Devolucion', 'Entrada Rápida');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS Movimientos_Inventario (
    id BIGSERIAL PRIMARY KEY,
    producto_id BIGINT NOT NULL REFERENCES Productos(id) ON DELETE CASCADE,
    usuario_id BIGINT NOT NULL REFERENCES Usuarios(id),
    tipo tipo_movimiento_inv NOT NULL,
    cantidad NUMERIC(12, 3) NOT NULL CHECK (cantidad <> 0),
    stock_anterior NUMERIC(12, 3) NOT NULL,
    stock_posterior NUMERIC(12, 3) NOT NULL,
    motivo VARCHAR(255) NOT NULL,
    fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================
-- 13. TRAZABILIDAD DE AJUSTE DE PRECIOS (AUDITORÍA)
-- ==========================================
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'tipo_precio_ajuste') THEN
    CREATE TYPE tipo_precio_ajuste AS ENUM ('Costo', 'Detalle', 'Mayor', 'Bulto');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS Historial_Precios (
    id BIGSERIAL PRIMARY KEY,
    producto_id BIGINT NOT NULL REFERENCES Productos(id) ON DELETE CASCADE,
    usuario_id BIGINT NOT NULL REFERENCES Usuarios(id),
    tipo_precio tipo_precio_ajuste NOT NULL,
    precio_anterior NUMERIC(12, 2) NOT NULL,
    precio_nuevo NUMERIC(12, 2) NOT NULL,
    motivo VARCHAR(255) NOT NULL,
    fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================
-- 14. ACCIONISTAS E INVERSIONES DE CAPITAL
-- ==========================================
CREATE TABLE IF NOT EXISTS Accionistas (
    id BIGSERIAL PRIMARY KEY,
    nombre VARCHAR(150) NOT NULL UNIQUE,
    cedula_rif VARCHAR(50),
    telefono VARCHAR(50),
    estado VARCHAR(10) DEFAULT 'Activo' CHECK (estado IN ('Activo', 'Inactivo')),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS Inversiones_Accionistas (
    id BIGSERIAL PRIMARY KEY,
    accionista_id BIGINT NOT NULL REFERENCES Accionistas(id) ON DELETE CASCADE,
    fecha VARCHAR(50) NOT NULL,
    monto_usd NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    observacion TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================
-- 15. PROVEEDORES (DIRECTORIO MAESTRO)
-- ==========================================
CREATE TABLE IF NOT EXISTS Proveedores (
    id BIGSERIAL PRIMARY KEY,
    rif VARCHAR(30) NOT NULL UNIQUE,
    razon_social VARCHAR(150) NOT NULL,
    contacto_nombre VARCHAR(100),
    telefono VARCHAR(50) NOT NULL,
    correo VARCHAR(100),
    direccion TEXT,
    dias_credito INT DEFAULT 0 CHECK (dias_credito >= 0),
    limite_credito_usd NUMERIC(12, 2) DEFAULT 0.00 CHECK (limite_credito_usd >= 0),
    saldo_pendiente_usd NUMERIC(12, 2) DEFAULT 0.00 CHECK (saldo_pendiente_usd >= 0),
    estado VARCHAR(10) DEFAULT 'Activo' CHECK (estado IN ('Activo', 'Inactivo')),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================
-- 16. COMPRAS Y RECEPCIÓN DE MERCANCÍA
-- ==========================================
CREATE TABLE IF NOT EXISTS Compras (
    id BIGSERIAL PRIMARY KEY,
    numero_factura VARCHAR(50) NOT NULL,
    proveedor_id BIGINT NOT NULL REFERENCES Proveedores(id) ON DELETE RESTRICT,
    usuario_id BIGINT NOT NULL REFERENCES Usuarios(id),
    fecha_emision TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    fecha_vencimiento TIMESTAMP,
    condicion_pago VARCHAR(20) DEFAULT 'Contado' CHECK (condicion_pago IN ('Contado', 'Credito')),
    subtotal_usd NUMERIC(12, 2) NOT NULL,
    impuesto_usd NUMERIC(12, 2) DEFAULT 0.00,
    descuento_usd NUMERIC(12, 2) DEFAULT 0.00,
    total_usd NUMERIC(12, 2) NOT NULL,
    total_ves NUMERIC(12, 2) NOT NULL,
    saldo_pendiente_usd NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    estatus VARCHAR(20) DEFAULT 'Pendiente' CHECK (estatus IN ('Pendiente', 'Parcial', 'Pagada', 'Anulada')),
    observaciones TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================
-- 17. DETALLE DE COMPRAS
-- ==========================================
CREATE TABLE IF NOT EXISTS Compras_Detalle (
    id BIGSERIAL PRIMARY KEY,
    compra_id BIGINT NOT NULL REFERENCES Compras(id) ON DELETE CASCADE,
    producto_id BIGINT NOT NULL REFERENCES Productos(id),
    cantidad NUMERIC(12, 3) NOT NULL CHECK (cantidad > 0),
    costo_unitario_usd NUMERIC(12, 2) NOT NULL CHECK (costo_unitario_usd >= 0),
    total_usd NUMERIC(12, 2) NOT NULL
);

-- ==========================================
-- 18. PAGOS Y ABONOS A PROVEEDORES (CXP)
-- ==========================================
CREATE TABLE IF NOT EXISTS Pagos_Proveedores (
    id BIGSERIAL PRIMARY KEY,
    compra_id BIGINT REFERENCES Compras(id) ON DELETE SET NULL,
    proveedor_id BIGINT NOT NULL REFERENCES Proveedores(id) ON DELETE CASCADE,
    usuario_id BIGINT NOT NULL REFERENCES Usuarios(id),
    caja_id BIGINT REFERENCES Cajas_Apertura_Cierre(id) ON DELETE SET NULL,
    monto_usd NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    monto_ves NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    tasa_cambio NUMERIC(12, 4) NOT NULL,
    metodo_pago VARCHAR(50) NOT NULL,
    banco_origen VARCHAR(100),
    numero_referencia VARCHAR(50),
    afecto_caja_efectivo BOOLEAN DEFAULT FALSE,
    observacion TEXT,
    fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================
-- 19. COTIZACIONES DE PROVEEDORES
-- ==========================================
CREATE TABLE IF NOT EXISTS Cotizaciones_Proveedores (
    id BIGSERIAL PRIMARY KEY,
    numero_cotizacion VARCHAR(50),
    proveedor_id BIGINT NOT NULL REFERENCES Proveedores(id) ON DELETE CASCADE,
    usuario_id BIGINT NOT NULL REFERENCES Usuarios(id),
    fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    fecha_vigencia TIMESTAMP,
    total_usd NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    total_ves NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    detalles_json JSONB NOT NULL,
    estatus VARCHAR(20) DEFAULT 'Pendiente' CHECK (estatus IN ('Pendiente', 'Aprobada', 'Rechazada', 'Convertida'))
);

-- ==========================================
-- 20. ÍNDICES DE ALTO RENDIMIENTO (MULTI-TERMINAL POS)
-- ==========================================
CREATE INDEX IF NOT EXISTS idx_ventas_caja_id ON Ventas(caja_id);
CREATE INDEX IF NOT EXISTS idx_ventas_cliente_id ON Ventas(cliente_id);
CREATE INDEX IF NOT EXISTS idx_ventas_usuario_id ON Ventas(usuario_id);
CREATE INDEX IF NOT EXISTS idx_ventas_fecha ON Ventas(fecha);
CREATE INDEX IF NOT EXISTS idx_ventas_factura_nro ON Ventas(factura_nro);
CREATE INDEX IF NOT EXISTS idx_ventas_id_desc ON Ventas(id DESC);

CREATE INDEX IF NOT EXISTS idx_ventas_detalle_venta_id ON Ventas_Detalle(venta_id);
CREATE INDEX IF NOT EXISTS idx_ventas_detalle_producto_id ON Ventas_Detalle(producto_id);

CREATE INDEX IF NOT EXISTS idx_pagos_venta_venta_id ON Pagos_Venta(venta_id);

CREATE INDEX IF NOT EXISTS idx_movimientos_caja_caja_id ON Movimientos_Caja(caja_id);
CREATE INDEX IF NOT EXISTS idx_movimientos_inv_producto_id ON Movimientos_Inventario(producto_id);

CREATE INDEX IF NOT EXISTS idx_productos_barcode ON Productos(codigo_barras_clave);
CREATE INDEX IF NOT EXISTS idx_clientes_cedula ON Clientes(cedula_rif);
CREATE INDEX IF NOT EXISTS idx_abonos_cliente_id ON Abonos(cliente_id);
CREATE INDEX IF NOT EXISTS idx_cajas_estatus ON Cajas_Apertura_Cierre(estatus);
CREATE INDEX IF NOT EXISTS idx_cajas_estatus_usuario ON Cajas_Apertura_Cierre(estatus, usuario_id);
CREATE INDEX IF NOT EXISTS idx_cajas_estatus_terminal ON Cajas_Apertura_Cierre(estatus, estacion_nombre);

-- ==========================================
-- 21. REPOSITORIO DE DOCUMENTOS DE LA EMPRESA
-- ==========================================
CREATE TABLE IF NOT EXISTS Documentos_Empresa (
    id BIGSERIAL PRIMARY KEY,
    categoria VARCHAR(50) NOT NULL CHECK (categoria IN ('SENIAT', 'MERCANTIL', 'MUNICIPAL', 'PARAFISCAL', 'OTROS')),
    titulo VARCHAR(150) NOT NULL,
    descripcion TEXT,
    nombre_archivo VARCHAR(255) NOT NULL,
    ruta_archivo TEXT NOT NULL,
    mime_type VARCHAR(100),
    tamano_bytes BIGINT DEFAULT 0,
    fecha_emision DATE,
    fecha_vencimiento DATE,
    estatus VARCHAR(20) DEFAULT 'Vigente' CHECK (estatus IN ('Vigente', 'Vencido', 'En Tramite', 'Historico')),
    es_historico BOOLEAN DEFAULT FALSE,
    requisito_key VARCHAR(100),
    created_by VARCHAR(100),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_documentos_categoria ON Documentos_Empresa(categoria);
CREATE INDEX IF NOT EXISTS idx_documentos_vencimiento ON Documentos_Empresa(fecha_vencimiento);

-- ==========================================
-- 22. COMBOS Y VÍNCULOS BULTO-DETAL
-- ==========================================
ALTER TABLE Productos ADD COLUMN IF NOT EXISTS es_combo BOOLEAN DEFAULT FALSE;
ALTER TABLE Productos ADD COLUMN IF NOT EXISTS producto_bulto_padre_id BIGINT REFERENCES Productos(id) ON DELETE SET NULL;
ALTER TABLE Productos ADD COLUMN IF NOT EXISTS factor_conversion_bulto NUMERIC(12, 3) DEFAULT 1;
ALTER TABLE Productos DROP CONSTRAINT IF EXISTS productos_cantidad_mayorista_check;
ALTER TABLE Productos ADD CONSTRAINT productos_cantidad_mayorista_check CHECK (cantidad_mayorista >= 0);

CREATE TABLE IF NOT EXISTS Combos_Recetas (
    id BIGSERIAL PRIMARY KEY,
    producto_padre_id BIGINT NOT NULL REFERENCES Productos(id) ON DELETE CASCADE,
    producto_hijo_id BIGINT NOT NULL REFERENCES Productos(id) ON DELETE CASCADE,
    cantidad NUMERIC(12, 3) NOT NULL CHECK (cantidad > 0),
    CONSTRAINT uk_combo_padre_hijo UNIQUE (producto_padre_id, producto_hijo_id)
);

-- ==========================================
-- 23. POLÍTICAS Y EXCEPCIONES DE MÁRGENES POR CATEGORÍA (MULTI-COMERCIO)
-- ==========================================
CREATE TABLE IF NOT EXISTS Politicas_Margen_Categoria (
    id SERIAL PRIMARY KEY,
    categoria VARCHAR(120) NOT NULL UNIQUE,
    detalle_min NUMERIC(8, 2) NOT NULL DEFAULT 20.00,
    detalle_sugerido NUMERIC(8, 2) NOT NULL DEFAULT 30.00,
    detalle_max NUMERIC(8, 2) NOT NULL DEFAULT 40.00,
    mayor_min NUMERIC(8, 2) NOT NULL DEFAULT 12.00,
    mayor_sugerido NUMERIC(8, 2) NOT NULL DEFAULT 15.00,
    mayor_max NUMERIC(8, 2) NOT NULL DEFAULT 22.00,
    bulto_min NUMERIC(8, 2) NOT NULL DEFAULT 6.00,
    bulto_sugerido NUMERIC(8, 2) NOT NULL DEFAULT 8.00,
    bulto_max NUMERIC(8, 2) NOT NULL DEFAULT 14.00,
    criterio_observaciones TEXT DEFAULT '',
    activo BOOLEAN DEFAULT TRUE,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS Excepciones_Margen (
    id SERIAL PRIMARY KEY,
    nombre VARCHAR(120) NOT NULL,
    palabras_clave TEXT NOT NULL,
    categorias_aplicables TEXT DEFAULT '',
    detalle_min NUMERIC(8, 2) NOT NULL DEFAULT 10.00,
    detalle_sugerido NUMERIC(8, 2) NOT NULL DEFAULT 12.00,
    detalle_max NUMERIC(8, 2) NOT NULL DEFAULT 15.00,
    mayor_min NUMERIC(8, 2) NOT NULL DEFAULT 6.00,
    mayor_sugerido NUMERIC(8, 2) NOT NULL DEFAULT 9.00,
    mayor_max NUMERIC(8, 2) NOT NULL DEFAULT 12.00,
    bulto_min NUMERIC(8, 2) NOT NULL DEFAULT 4.00,
    bulto_sugerido NUMERIC(8, 2) NOT NULL DEFAULT 6.00,
    bulto_max NUMERIC(8, 2) NOT NULL DEFAULT 8.00,
    criterio_observaciones TEXT DEFAULT '',
    activo BOOLEAN DEFAULT TRUE,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_combos_padre ON Combos_Recetas(producto_padre_id);
CREATE INDEX IF NOT EXISTS idx_combos_hijo ON Combos_Recetas(producto_hijo_id);
