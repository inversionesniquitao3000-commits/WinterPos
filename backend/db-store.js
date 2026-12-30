import fs from 'fs';
import path from 'path';
import pg from 'pg';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import { initDatabase, startPostgresWindowsServiceAsync } from './init-db.js';
import { DEFAULT_CASHEA_CONFIG } from './cashea-service.js';
import {
  mockUsers, mockProducts, mockClients, mockTasaHistory, mockConfig
} from './mockData.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config();
if (!process.env.DB_PASSWORD && fs.existsSync(path.join(__dirname, '.env'))) {
  dotenv.config({ path: path.join(__dirname, '.env') });
}

const { Pool, types } = pg;
// Force pg to return timestamp strings directly without shifting to UTC Date objects
types.setTypeParser(1114, str => str); // TIMESTAMP
types.setTypeParser(1184, str => str); // TIMESTAMPTZ
types.setTypeParser(1082, str => str); // DATE

const DATA_DIR = path.resolve('./data');

// Ensure data directory exists for JSON storage
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Local timezone Date/Time formatter helper
function getLocalISODateString(d = new Date()) {
  if (!d) return '';
  let dateObj = d;
  if (typeof d === 'string') {
    const trimmed = d.trim();
    if (!trimmed) return '';

    // 1. Date-only format: YYYY-MM-DD -> return as-is (do NOT parse as UTC midnight)
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }

    // 2. Local date-time format: YYYY-MM-DD HH:mm or YYYY-MM-DD HH:mm:ss -> return YYYY-MM-DD HH:mm as-is
    if (/^\d{4}-\d{2}-\d{2}[\sT]+\d{2}:\d{2}/.test(trimmed) && !trimmed.includes('Z') && !trimmed.includes('+')) {
      return trimmed.replace('T', ' ').substring(0, 16);
    }

    // 3. ISO format with explicit UTC timezone (Z or offset): parse to convert UTC to local system time
    if (trimmed.includes('Z') || (trimmed.includes('+') && !trimmed.startsWith('+'))) {
      const parsed = new Date(trimmed);
      if (!isNaN(parsed.getTime())) {
        dateObj = parsed;
      } else {
        return trimmed.replace('T', ' ').substring(0, 16);
      }
    } else {
      return trimmed.replace('T', ' ').substring(0, 16);
    }
  }
  if (!(dateObj instanceof Date) || isNaN(dateObj.getTime())) {
    return '';
  }
  const pad = (n) => String(n).padStart(2, '0');
  return `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())} ${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}`;
}

let usePostgres = false;
let pool = null;
let schemaMigrated = false;

const sysTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Caracas';
const isSecondaryTerminalDb = (process.env.DB_HOST && process.env.DB_HOST !== 'localhost' && process.env.DB_HOST !== '127.0.0.1') || process.env.IS_SECONDARY_TERMINAL === 'true';
const isPostgresConfigured = true; // WinterPos siempre opera con PostgreSQL como motor central

// =========================================================================
// MOTOR DE RESILIENCIA, AUTO-RECUPERACIÓN POSTGRESQL Y COLA WAL (JSONL)
// =========================================================================
const PENDING_TX_FILE = path.join(DATA_DIR, 'pending_tx.jsonl');
const PENDING_TX_DEADLETTER_FILE = path.join(DATA_DIR, 'pending_tx_deadletter.jsonl');

const pgHealth = {
  connected: false,
  reconnecting: false,
  flushingQueue: false,
  consecutiveFailures: 0,
  lastError: null,
  lastCheckAt: null,
  lastRecoveredAt: null,
  lastServiceStartAttemptAt: 0,
  serviceAccessDenied: false,
  detectedPgService: null
};

// Simulación segura de caída de BD para pruebas técnicas QA (auto-apagado máximo 5 min)
let simulatedOutageUntil = 0;
let simulatedOutageTimer = null;

export function isSimulatedDbOutageActive() {
  return simulatedOutageUntil > Date.now();
}

export function setSimulatedDbOutage(enabled, durationSeconds = 300) {
  if (simulatedOutageTimer) {
    clearTimeout(simulatedOutageTimer);
    simulatedOutageTimer = null;
  }
  if (enabled) {
    const secs = Math.min(Math.max(30, Number(durationSeconds) || 300), 600);
    simulatedOutageUntil = Date.now() + secs * 1000;
    pgHealth.connected = false;
    pgHealth.lastError = 'Simulación técnica de caída de BD activa (QA)';
    pgHealth.lastCheckAt = new Date().toISOString();
    simulatedOutageTimer = setTimeout(() => {
      simulatedOutageUntil = 0;
      simulatedOutageTimer = null;
      console.log('🧪 [QA Simulación] Tiempo límite alcanzado -> restaurando conexión con PostgreSQL automáticamente.');
      forceReconnectPostgres().catch(() => {});
    }, secs * 1000);
    console.warn(`🧪 [QA Simulación] Corte simulado de BD ACTIVADO por ${secs}s.`);
    return { active: true, remainingSeconds: secs };
  } else {
    simulatedOutageUntil = 0;
    console.log('🧪 [QA Simulación] Corte simulado DESACTIVADO -> reconectando con PostgreSQL.');
    return { active: false, remainingSeconds: 0 };
  }
}

export function getDataDirPath() {
  return DATA_DIR;
}

export function isPgConnectionError(err) {
  if (!err) return false;
  // Node.js v20+ lanza AggregateError al intentar conectar a ::1 y 127.0.0.1 cuando PostgreSQL está detenido
  if (err.name === 'AggregateError' || Array.isArray(err.errors)) {
    if (Array.isArray(err.errors) && err.errors.length > 0) {
      if (err.errors.some(sub => isPgConnectionError(sub))) return true;
    }
    return true;
  }
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || err).toLowerCase();
  const connCodes = new Set([
    'ECONNREFUSED', 'ETIMEDOUT', 'ECONNRESET', 'EPIPE', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH',
    '57P01', '57P02', '57P03', // admin_shutdown, crash_shutdown, cannot_connect_now
    '08000', '08001', '08003', '08004', '08006', '08007', '08P01', // connection exceptions
    '53300', '53400' // too_many_connections / configuration_limit_exceeded
  ]);
  if (connCodes.has(code)) return true;
  if (
    msg.includes('connection timeout') ||
    msg.includes('timeout expired') ||
    msg.includes('connection terminated') ||
    msg.includes('terminating connection') ||
    msg.includes('the database system is starting up') ||
    msg.includes('the database system is shutting down') ||
    msg.includes('connect econnrefused') ||
    msg.includes('socket hang up') ||
    msg.includes('server closed the connection unexpectedly') ||
    msg.includes('cannot use a pool after calling end') ||
    msg.includes('client has encountered a connection error') ||
    msg.includes('query read timeout')
  ) {
    return true;
  }
  return false;
}

function extractReadablePgError(err) {
  if (!err) return 'Conexión perdida con PostgreSQL';
  if (Array.isArray(err.errors) && err.errors.length > 0) {
    const first = err.errors.find(e => e && (e.message || e.code)) || err.errors[0];
    return first.message || first.code || 'PostgreSQL detenido o sin respuesta (ECONNREFUSED)';
  }
  return err.message || err.code || String(err);
}

function markPostgresDegraded(err) {
  pgHealth.connected = false;
  pgHealth.consecutiveFailures += 1;
  pgHealth.lastError = extractReadablePgError(err);
  pgHealth.lastCheckAt = new Date().toISOString();
}

function readPendingTxEntries() {
  try {
    if (!fs.existsSync(PENDING_TX_FILE)) return [];
    const raw = fs.readFileSync(PENDING_TX_FILE, 'utf8');
    if (!raw.trim()) return [];
    const lines = raw.split(/\r?\n/).filter(l => l.trim().length > 0);
    const entries = [];
    for (const line of lines) {
      try {
        entries.push(JSON.parse(line));
      } catch (_) {
        // Ignorar línea corrupta parcial si hubo corte de energía exacto en escritura
      }
    }
    return entries;
  } catch (err) {
    console.error('[WAL] Error leyendo pending_tx.jsonl:', err.message);
    return [];
  }
}

function writePendingTxEntriesAtomic(entries) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmpFile = `${PENDING_TX_FILE}.tmp`;
    const body = entries.length > 0 ? entries.map(e => JSON.stringify(e)).join('\n') + '\n' : '';
    fs.writeFileSync(tmpFile, body, 'utf8');
    fs.renameSync(tmpFile, PENDING_TX_FILE);
  } catch (err) {
    console.error('[WAL] Error actualizando pending_tx.jsonl:', err.message);
  }
}

function appendDeadLetterTx(entry, reason) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(
      PENDING_TX_DEADLETTER_FILE,
      JSON.stringify({ ...entry, deadLetterReason: reason, failedAt: new Date().toISOString() }) + '\n',
      'utf8'
    );
  } catch (_) {}
}

export function getPendingTxCount() {
  return readPendingTxEntries().length;
}

export function enqueuePendingTx(type, payload) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const existing = readPendingTxEntries();
  const clientUuid = (payload && (payload.client_uuid || payload.clientUuid))
    ? String(payload.client_uuid || payload.clientUuid).trim()
    : crypto.randomUUID();

  // Deduplicación en la propia cola en disco por client_uuid
  const alreadyQueued = existing.find(e => e.type === type && e.client_uuid === clientUuid);
  if (alreadyQueued) {
    console.log(`🛡️ [WAL] Transacción ${type} (${clientUuid}) ya estaba resguardada en pending_tx.jsonl.`);
    return alreadyQueued.responsePreview || { ...payload, client_uuid: clientUuid, queued: true, offlineQueued: true };
  }

  let responsePreview = { ...payload, client_uuid: clientUuid, queued: true, offlineQueued: true };
  if (type === 'sale') {
    const provisionalFac = (payload.factura_nro && (payload.factura_nro.startsWith('DEV-') || payload.factura_nro.startsWith('CONT-')))
      ? payload.factura_nro
      : `CONT-${String(Date.now()).slice(-6)}`;
    const saleTimestamp = payload.fecha || getLocalISODateString();
    payload = { ...payload, client_uuid: clientUuid, fecha: saleTimestamp };
    responsePreview = {
      ...payload,
      id: Date.now(),
      factura_nro: provisionalFac,
      client_uuid: clientUuid,
      fecha: saleTimestamp,
      queued: true,
      offlineQueued: true
    };
  }

  const entry = {
    txId: crypto.randomUUID(),
    client_uuid: clientUuid,
    type,
    enqueuedAt: new Date().toISOString(),
    payload,
    responsePreview
  };

  fs.appendFileSync(PENDING_TX_FILE, JSON.stringify(entry) + '\n', 'utf8');
  console.warn(`💾 [WAL Contingencia] Transacción "${type}" (${clientUuid}) guardada en disco (pending_tx.jsonl). Total en cola: ${existing.length + 1}`);
  return responsePreview;
}

export function getDbResilienceStatus() {
  const simActive = isSimulatedDbOutageActive();
  return {
    usePostgres,
    dbConnected: Boolean(usePostgres && pgHealth.connected && !simActive),
    reconnecting: pgHealth.reconnecting,
    flushingQueue: pgHealth.flushingQueue,
    pendingTxCount: getPendingTxCount(),
    consecutiveFailures: pgHealth.consecutiveFailures,
    lastError: pgHealth.lastError,
    lastCheckAt: pgHealth.lastCheckAt,
    lastRecoveredAt: pgHealth.lastRecoveredAt,
    serviceAccessDenied: pgHealth.serviceAccessDenied,
    detectedPgService: pgHealth.detectedPgService,
    simulatedOutageActive: simActive,
    simulatedOutageRemainingSec: simActive ? Math.max(0, Math.ceil((simulatedOutageUntil - Date.now()) / 1000)) : 0
  };
}

export function getPoolDiagnostics() {
  return {
    max: 50,
    totalCount: pool ? pool.totalCount : 0,
    idleCount: pool ? pool.idleCount : 0,
    waitingCount: pool ? pool.waitingCount : 0,
    initialized: Boolean(pool)
  };
}

export function getWalDetails() {
  const pending = readPendingTxEntries();
  let dead = [];
  try {
    if (fs.existsSync(PENDING_TX_DEADLETTER_FILE)) {
      const raw = fs.readFileSync(PENDING_TX_DEADLETTER_FILE, 'utf8');
      dead = raw.split(/\r?\n/).filter(l => l.trim()).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    }
  } catch (_) {}
  return {
    pendingCount: pending.length,
    pendingEntries: pending.slice(-20).map(e => ({
      txId: e.txId,
      client_uuid: e.client_uuid,
      type: e.type,
      enqueuedAt: e.enqueuedAt,
      factura_nro: e.responsePreview?.factura_nro || e.payload?.factura_nro || null,
      total_usd: e.payload?.total_usd ?? e.payload?.montoUsd ?? null
    })),
    deadLetterCount: dead.length,
    deadLetterEntries: dead.slice(-10).map(e => ({
      txId: e.txId,
      type: e.type,
      failedAt: e.failedAt,
      reason: e.deadLetterReason
    }))
  };
}

export async function retryDeadLetterEntries() {
  let dead = [];
  try {
    if (fs.existsSync(PENDING_TX_DEADLETTER_FILE)) {
      const raw = fs.readFileSync(PENDING_TX_DEADLETTER_FILE, 'utf8');
      dead = raw.split(/\r?\n/).filter(l => l.trim()).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    }
  } catch (_) {}
  if (dead.length === 0) return { retried: 0, flushed: 0, remaining: getPendingTxCount() };
  const existing = readPendingTxEntries();
  const cleaned = dead.map(({ deadLetterReason, failedAt, ...rest }) => rest);
  writePendingTxEntriesAtomic([...existing, ...cleaned]);
  try { fs.writeFileSync(PENDING_TX_DEADLETTER_FILE, '', 'utf8'); } catch (_) {}
  const flushRes = await flushPendingTransactions();
  return { retried: cleaned.length, flushed: flushRes.processed, remaining: flushRes.remaining };
}

export async function testDbLatencyAndInfo() {
  if (isSimulatedDbOutageActive()) {
    return { ok: false, latencyMs: null, dataDirectory: null, version: null, error: 'Simulación técnica de caída de BD activa' };
  }
  if (!pool) {
    return { ok: false, latencyMs: null, dataDirectory: null, version: null, error: 'Pool de PostgreSQL no inicializado' };
  }
  const t0 = Date.now();
  try {
    const [pingRes, dirRes, verRes] = await Promise.all([
      pool.query('SELECT 1 AS ok'),
      pool.query('SHOW data_directory').catch(() => ({ rows: [] })),
      pool.query('SELECT version()').catch(() => ({ rows: [] }))
    ]);
    const latencyMs = Date.now() - t0;
    return {
      ok: pingRes.rowCount > 0,
      latencyMs,
      dataDirectory: dirRes.rows?.[0]?.data_directory || null,
      version: (verRes.rows?.[0]?.version || '').split(',')[0] || null
    };
  } catch (err) {
    return { ok: false, latencyMs: null, dataDirectory: null, version: null, error: extractReadablePgError(err) };
  }
}

function createPgPoolIfNeeded() {
  if (!pool) {
    pool = new Pool({
      user: process.env.DB_USER || 'postgres',
      password: String(process.env.DB_PASSWORD || 'postgres'),
      host: process.env.DB_HOST || 'localhost',
      port: parseInt(process.env.DB_PORT || '5432'),
      database: process.env.DB_DATABASE || 'Winter',
      max: 50,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 8000,
      statement_timeout: 30000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000
    });

    // Proteger Node.js contra caídas por desconexión inesperada de PostgreSQL
    pool.on('error', (err) => {
      console.error('⚠️ [PostgreSQL Pool] Conexión inactiva perdida (auto-recuperación activada):', err.message);
      markPostgresDegraded(err);
    });
  }
  return pool;
}

function recreatePgPool() {
  const oldPool = pool;
  pool = null;
  if (oldPool) {
    try {
      oldPool.end().catch(() => {});
    } catch (_) {}
  }
  return createPgPoolIfNeeded();
}

async function runSchemaMigrationsOnClient(client) {

  // Auto-adjust existing UTC timestamps created that were shifted ahead of local machine time
  try {
    await client.query(`
      UPDATE Ventas SET fecha = fecha - INTERVAL '4 hours' WHERE fecha > (NOW() + INTERVAL '5 minutes');
      UPDATE Movimientos_Inventario SET fecha = fecha - INTERVAL '4 hours' WHERE fecha > (NOW() + INTERVAL '5 minutes');
    `);
  } catch (tzFixErr) {
    // Ignore if timestamps are already local
  }

  // Run schema migration to add new closure fields and high-performance indexes if they do not exist
  await client.query(`
    CREATE TABLE IF NOT EXISTS Roles (
      id SERIAL PRIMARY KEY,
      nombre VARCHAR(100) UNIQUE,
      permisos TEXT
    );
    CREATE TABLE IF NOT EXISTS Tasas_Cambio (
      id SERIAL PRIMARY KEY,
      tasa_cobro NUMERIC(10,2) NOT NULL,
      tasa_vuelto NUMERIC(10,2) NOT NULL,
      fecha_actualizacion VARCHAR(50) NOT NULL,
      usuario_id INT REFERENCES Usuarios(id) ON DELETE SET NULL
    );
    CREATE TABLE IF NOT EXISTS Abonos (
      id SERIAL PRIMARY KEY,
      cliente_id INT REFERENCES Clientes(id) ON DELETE CASCADE,
      usuario_id INT REFERENCES Usuarios(id) ON DELETE SET NULL,
      monto_usd NUMERIC(12,2) NOT NULL DEFAULT 0,
      monto_ves NUMERIC(12,2) NOT NULL DEFAULT 0,
      metodo_pago VARCHAR(50),
      banco_emisor VARCHAR(100),
      numero_referencia VARCHAR(50),
      observacion TEXT,
      fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    -- ==========================================
    -- HIGH PERFORMANCE INDEXES FOR PRODUCTION POS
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

    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS monto_apertura_usd NUMERIC(12, 2) DEFAULT 0;
    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS monto_apertura_ves NUMERIC(12, 2) DEFAULT 0;
    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS monto_cierre_esperado_usd NUMERIC(12, 2) DEFAULT 0;
    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS monto_cierre_esperado_ves NUMERIC(12, 2) DEFAULT 0;
    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS monto_cierre_real_usd NUMERIC(12, 2) DEFAULT 0;
    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS monto_cierre_real_ves NUMERIC(12, 2) DEFAULT 0;
    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS venta_total_usd NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS utilidad_usd NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS detalles_json TEXT;
    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS vuelto_entregado_usd NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS vuelto_entregado_ves NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS ventas_efectivo_usd NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS ventas_efectivo_ves NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS abono_clientes_usd NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS abono_clientes_ves NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS entrada_efectivo_usd NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS entrada_efectivo_ves NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS salida_efectivo_usd NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS salida_efectivo_ves NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS devolucion_efectivo_usd NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS devolucion_efectivo_ves NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Clientes ADD COLUMN IF NOT EXISTS aplica_precio_costo BOOLEAN DEFAULT FALSE;
    ALTER TABLE IF EXISTS Clientes ADD COLUMN IF NOT EXISTS saldo_pendiente NUMERIC(12, 2) GENERATED ALWAYS AS (limite_credito - credito_disponible) STORED;
    ALTER TABLE IF EXISTS Ventas_Detalle DROP CONSTRAINT IF EXISTS ventas_detalle_tipo_precio_check;
    ALTER TABLE IF EXISTS Pagos_Venta DROP CONSTRAINT IF EXISTS pagos_venta_metodo_pago_check;
    ALTER TABLE IF EXISTS Abonos DROP CONSTRAINT IF EXISTS abonos_metodo_pago_check;
    ALTER TABLE IF EXISTS Abonos ADD COLUMN IF NOT EXISTS caja_id INT REFERENCES Cajas_Apertura_Cierre(id) ON DELETE SET NULL;
    ALTER TABLE IF EXISTS Abonos ADD COLUMN IF NOT EXISTS client_uuid VARCHAR(64);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_abonos_client_uuid_unique ON Abonos(client_uuid) WHERE client_uuid IS NOT NULL;
    ALTER TABLE IF EXISTS Usuarios ADD COLUMN IF NOT EXISTS clave VARCHAR(100) DEFAULT 'admin*';
    ALTER TABLE IF EXISTS Usuarios ADD COLUMN IF NOT EXISTS huella_template TEXT;
    ALTER TABLE IF EXISTS Usuarios ADD COLUMN IF NOT EXISTS huella_dedo VARCHAR(50);
    ALTER TABLE IF EXISTS Usuarios ADD COLUMN IF NOT EXISTS huella_fecha VARCHAR(50);
    ALTER TABLE IF EXISTS Usuarios ADD COLUMN IF NOT EXISTS huellas JSONB DEFAULT '[]'::jsonb;
    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS tasa_cambio NUMERIC(12, 4) DEFAULT 1.00;
    ALTER TABLE IF EXISTS Ventas ALTER COLUMN tasa_cambio DROP NOT NULL;
    ALTER TABLE IF EXISTS Ventas ALTER COLUMN tasa_cambio SET DEFAULT 1.00;
    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS con_ticket BOOLEAN DEFAULT TRUE;
    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS estacion_nombre VARCHAR(50) DEFAULT 'CAJA_PRINCIPAL';
    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS vuelto_usd NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS vuelto_ves NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS tipo_documento VARCHAR(30) DEFAULT 'FACTURA_FISCAL';
    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS nro_fiscal VARCHAR(50);
    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS serial_fiscal VARCHAR(50);
    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS nro_z VARCHAR(20);
    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS estatus_fiscal VARCHAR(20) DEFAULT 'NO_APLICA';
    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS base_imponible_usd NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS iva_usd NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS exento_usd NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS igtf_usd NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS client_uuid VARCHAR(64);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_ventas_client_uuid_unique ON Ventas(client_uuid) WHERE client_uuid IS NOT NULL;
    ALTER TABLE IF EXISTS Pagos_Venta ADD COLUMN IF NOT EXISTS monto_vuelto_usd NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Pagos_Venta ADD COLUMN IF NOT EXISTS monto_vuelto_ves NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Movimientos_Caja ADD COLUMN IF NOT EXISTS estacion_nombre VARCHAR(50) DEFAULT 'CAJA_PRINCIPAL';
    ALTER TABLE IF EXISTS Movimientos_Caja ADD COLUMN IF NOT EXISTS metodo_pago VARCHAR(50) DEFAULT 'EFECTIVO';
    ALTER TABLE IF EXISTS Movimientos_Caja ADD COLUMN IF NOT EXISTS comision_ves NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Movimientos_Caja ADD COLUMN IF NOT EXISTS comision_usd NUMERIC DEFAULT 0;
    ALTER TABLE IF EXISTS Productos ADD COLUMN IF NOT EXISTS precio_bulto_usd NUMERIC(12, 2) DEFAULT 0;
    ALTER TABLE IF EXISTS Productos ADD COLUMN IF NOT EXISTS cant_bulto INT DEFAULT 0;
    ALTER TABLE IF EXISTS Productos ADD COLUMN IF NOT EXISTS ganancia_detalle NUMERIC(8, 2) DEFAULT 0;
    ALTER TABLE IF EXISTS Productos ADD COLUMN IF NOT EXISTS ganancia_mayor NUMERIC(8, 2) DEFAULT 0;
    ALTER TABLE IF EXISTS Productos ADD COLUMN IF NOT EXISTS ganancia_bulto NUMERIC(8, 2) DEFAULT 0;
    ALTER TABLE IF EXISTS Productos ADD COLUMN IF NOT EXISTS fijar_margen BOOLEAN DEFAULT FALSE;
    ALTER TABLE IF EXISTS Productos ADD COLUMN IF NOT EXISTS usar_margen_sugerido BOOLEAN DEFAULT FALSE;
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'tipo_precio_ajuste') THEN
        ALTER TYPE tipo_precio_ajuste ADD VALUE IF NOT EXISTS 'Bulto';
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END $$;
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
    ALTER TABLE IF EXISTS Productos ADD COLUMN IF NOT EXISTS porcentaje_impuesto NUMERIC(5, 2) DEFAULT 0;
    ALTER TABLE IF EXISTS Productos ADD COLUMN IF NOT EXISTS a_granel BOOLEAN DEFAULT FALSE;
    ALTER TABLE IF EXISTS Productos ADD COLUMN IF NOT EXISTS fecha_vencimiento VARCHAR(50);
    ALTER TABLE IF EXISTS Productos ADD COLUMN IF NOT EXISTS estado VARCHAR(10) DEFAULT 'Activo';
    ALTER TABLE IF EXISTS Productos ALTER COLUMN imagen_url TYPE TEXT;
    ALTER TABLE IF EXISTS Productos ADD COLUMN IF NOT EXISTS etiqueta_mayor VARCHAR(60);
    ALTER TABLE IF EXISTS Productos ADD COLUMN IF NOT EXISTS imagen_mayor_url TEXT;
    ALTER TABLE IF EXISTS Productos ADD COLUMN IF NOT EXISTS etiqueta_bulto VARCHAR(60);
    ALTER TABLE IF EXISTS Productos ADD COLUMN IF NOT EXISTS imagen_bulto_url TEXT;
    ALTER TABLE IF EXISTS Productos ADD COLUMN IF NOT EXISTS preguntar_presentacion BOOLEAN DEFAULT FALSE;
    ALTER TABLE IF EXISTS Productos ALTER COLUMN preguntar_presentacion SET DEFAULT FALSE;
    ALTER TABLE IF EXISTS Configuracion_Empresa ADD COLUMN IF NOT EXISTS permitir_multisesion BOOLEAN DEFAULT TRUE;
    CREATE TABLE IF NOT EXISTS Gastos_Operativos (
      id SERIAL PRIMARY KEY,
      concepto VARCHAR(150) NOT NULL,
      monto_usd NUMERIC(10,2) NOT NULL,
      fecha VARCHAR(50) NOT NULL,
      observacion TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
    UPDATE Gastos_Operativos SET fecha = '2026-08-05' WHERE fecha LIKE '2026-08-04%' OR fecha LIKE '%20:00%';
    ALTER TABLE IF EXISTS Configuracion_Empresa ADD COLUMN IF NOT EXISTS compartir_apertura_caja BOOLEAN DEFAULT TRUE;
    ALTER TABLE IF EXISTS Configuracion_Empresa ADD COLUMN IF NOT EXISTS master_pass VARCHAR(255) DEFAULT '1234';
    ALTER TABLE IF EXISTS Configuracion_Empresa ADD COLUMN IF NOT EXISTS logo_url TEXT DEFAULT '';
    ALTER TABLE IF EXISTS Configuracion_Empresa ADD COLUMN IF NOT EXISTS gdrive_config TEXT;
    ALTER TABLE IF EXISTS Configuracion_Empresa ADD COLUMN IF NOT EXISTS whatsapp_config TEXT;
    ALTER TABLE IF EXISTS Configuracion_Empresa ADD COLUMN IF NOT EXISTS moneda_ticket_default VARCHAR(10) DEFAULT 'USD';
    ALTER TABLE IF EXISTS Configuracion_Empresa ADD COLUMN IF NOT EXISTS mostrar_fotos_en_buscador_pos BOOLEAN DEFAULT TRUE;
    ALTER TABLE IF EXISTS Configuracion_Empresa ADD COLUMN IF NOT EXISTS tamano_foto_buscador_pos VARCHAR(20) DEFAULT 'mediana';
    ALTER TABLE IF EXISTS Configuracion_Empresa ADD COLUMN IF NOT EXISTS limite_productos_buscador_pos INT DEFAULT 5;
    ALTER TABLE IF EXISTS Configuracion_Empresa ADD COLUMN IF NOT EXISTS biometrico_config TEXT;
    ALTER TABLE IF EXISTS Configuracion_Empresa ADD COLUMN IF NOT EXISTS cashea_config TEXT;
    ALTER TABLE IF EXISTS Configuracion_Empresa ADD COLUMN IF NOT EXISTS auto_tasa_config TEXT;
    -- Ampliar precisión monetaria a NUMERIC(18, 2) para evitar desbordamiento de campo numeric en Bs o totales altos
    DO $$
    DECLARE
      col_rec RECORD;
    BEGIN
      FOR col_rec IN
        SELECT table_name, column_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND data_type = 'numeric'
          AND numeric_precision IS NOT NULL
          AND numeric_precision < 18
          AND numeric_scale = 2
          AND table_name IN ('ventas', 'ventas_detalle', 'pagos_venta', 'cajas_apertura_cierre', 'movimientos_caja', 'abonos')
      LOOP
        BEGIN
          EXECUTE format('ALTER TABLE %I ALTER COLUMN %I TYPE NUMERIC(18, 2)', col_rec.table_name, col_rec.column_name);
        EXCEPTION WHEN OTHERS THEN
          NULL;
        END;
      END LOOP;
    END $$;
    ALTER TABLE IF EXISTS Tasas_Cambio ADD COLUMN IF NOT EXISTS fecha_actualizacion VARCHAR(50);
    ALTER TABLE IF EXISTS Tasas_Cambio ADD COLUMN IF NOT EXISTS tasa_vuelto NUMERIC(12, 4) DEFAULT 0;
    ALTER TABLE IF EXISTS Tasas_Cambio ADD COLUMN IF NOT EXISTS tasa_oficial NUMERIC(12, 4) DEFAULT 0;
    ALTER TABLE IF EXISTS Tasas_Cambio ALTER COLUMN tasa_oficial DROP NOT NULL;
    ALTER TABLE IF EXISTS Tasas_Cambio ALTER COLUMN tasa_oficial SET DEFAULT 0;
    ALTER TABLE IF EXISTS Tasas_Cambio ADD COLUMN IF NOT EXISTS diferencial_porcentaje NUMERIC(5, 2) DEFAULT 0;
    ALTER TABLE IF EXISTS Tasas_Cambio ALTER COLUMN diferencial_porcentaje DROP NOT NULL;
    ALTER TABLE IF EXISTS Tasas_Cambio ALTER COLUMN diferencial_porcentaje SET DEFAULT 0;
    ALTER TABLE IF EXISTS Tasas_Cambio ALTER COLUMN usuario_id DROP NOT NULL;
    ALTER TABLE IF EXISTS Tasas_Cambio ALTER COLUMN tasa_cobro TYPE NUMERIC(12, 4);
    ALTER TABLE IF EXISTS Tasas_Cambio ALTER COLUMN tasa_vuelto TYPE NUMERIC(12, 4);
    DELETE FROM Tasas_Cambio WHERE tasa_cobro < 5 AND EXISTS (SELECT 1 FROM Tasas_Cambio WHERE tasa_cobro > 100);

    CREATE TABLE IF NOT EXISTS Accionistas (
      id SERIAL PRIMARY KEY,
      nombre VARCHAR(150) NOT NULL UNIQUE,
      cedula_rif VARCHAR(50),
      telefono VARCHAR(50),
      estado VARCHAR(10) DEFAULT 'Activo',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS Inversiones_Accionistas (
      id SERIAL PRIMARY KEY,
      accionista_id INT REFERENCES Accionistas(id) ON DELETE CASCADE,
      fecha VARCHAR(50) NOT NULL,
      monto_usd NUMERIC(12,2) NOT NULL DEFAULT 0,
      observacion TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS Proveedores (
      id BIGSERIAL PRIMARY KEY,
      rif VARCHAR(30) NOT NULL UNIQUE,
      razon_social VARCHAR(150) NOT NULL,
      contacto_nombre VARCHAR(100),
      telefono VARCHAR(50) NOT NULL,
      correo VARCHAR(100),
      direccion TEXT,
      dias_credito INT DEFAULT 0,
      limite_credito_usd NUMERIC(12, 2) DEFAULT 0.00,
      saldo_pendiente_usd NUMERIC(12, 2) DEFAULT 0.00,
      estado VARCHAR(10) DEFAULT 'Activo',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS Compras (
      id BIGSERIAL PRIMARY KEY,
      numero_factura VARCHAR(50) NOT NULL,
      proveedor_id BIGINT REFERENCES Proveedores(id) ON DELETE RESTRICT,
      usuario_id BIGINT REFERENCES Usuarios(id),
      fecha_emision TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      fecha_vencimiento TIMESTAMP,
      condicion_pago VARCHAR(20) DEFAULT 'Contado',
      subtotal_usd NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      impuesto_usd NUMERIC(12, 2) DEFAULT 0.00,
      descuento_usd NUMERIC(12, 2) DEFAULT 0.00,
      total_usd NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      total_ves NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      saldo_pendiente_usd NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      estatus VARCHAR(50) DEFAULT 'Pendiente',
      observaciones TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    ALTER TABLE IF EXISTS Compras ADD COLUMN IF NOT EXISTS numero_control VARCHAR(50) DEFAULT '';
    ALTER TABLE IF EXISTS Compras ADD COLUMN IF NOT EXISTS tasa_cambio NUMERIC(12, 4) DEFAULT 1;
    ALTER TABLE IF EXISTS Compras ADD COLUMN IF NOT EXISTS monto_exento_usd NUMERIC(12, 2) DEFAULT 0;
    ALTER TABLE IF EXISTS Compras ADD COLUMN IF NOT EXISTS base_imponible_usd NUMERIC(12, 2) DEFAULT 0;
    ALTER TABLE IF EXISTS Compras ADD COLUMN IF NOT EXISTS alicuota_iva_pct NUMERIC(5, 2) DEFAULT 16;
    ALTER TABLE IF EXISTS Compras ADD COLUMN IF NOT EXISTS retencion_iva_pct NUMERIC(5, 2) DEFAULT 0;
    ALTER TABLE IF EXISTS Compras ADD COLUMN IF NOT EXISTS monto_retencion_iva_usd NUMERIC(12, 2) DEFAULT 0;
    ALTER TABLE IF EXISTS Compras ADD COLUMN IF NOT EXISTS nro_comprobante_ret_iva VARCHAR(50) DEFAULT '';
    ALTER TABLE IF EXISTS Compras ADD COLUMN IF NOT EXISTS retencion_islr_pct NUMERIC(5, 2) DEFAULT 0;
    ALTER TABLE IF EXISTS Compras ADD COLUMN IF NOT EXISTS concepto_islr_codigo VARCHAR(20) DEFAULT '';
    ALTER TABLE IF EXISTS Compras ADD COLUMN IF NOT EXISTS monto_retencion_islr_usd NUMERIC(12, 2) DEFAULT 0;
    ALTER TABLE IF EXISTS Compras ADD COLUMN IF NOT EXISTS nro_comprobante_ret_islr VARCHAR(50) DEFAULT '';

    ALTER TABLE IF EXISTS Configuracion_Empresa ADD COLUMN IF NOT EXISTS tipo_contribuyente VARCHAR(30) DEFAULT 'ORDINARIO';
    ALTER TABLE IF EXISTS Configuracion_Empresa ADD COLUMN IF NOT EXISTS porcentaje_retencion_iva_default INT DEFAULT 75;
    ALTER TABLE IF EXISTS Configuracion_Empresa ADD COLUMN IF NOT EXISTS imprenta_api_url TEXT DEFAULT '';
    ALTER TABLE IF EXISTS Configuracion_Empresa ADD COLUMN IF NOT EXISTS imprenta_api_token TEXT DEFAULT '';
    ALTER TABLE IF EXISTS Configuracion_Empresa ADD COLUMN IF NOT EXISTS ultimo_nro_control VARCHAR(50) DEFAULT '00-00000001';

    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS nro_control VARCHAR(50) DEFAULT '';
    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS factura_afectada VARCHAR(50) DEFAULT '';
    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS fecha_factura_afectada VARCHAR(50) DEFAULT '';
    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS serial_maquina_afectada VARCHAR(50) DEFAULT '';
    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS comprobante_retencion_iva VARCHAR(50) DEFAULT '';
    ALTER TABLE IF EXISTS Ventas ADD COLUMN IF NOT EXISTS monto_retencion_iva_ves NUMERIC(12, 2) DEFAULT 0;

    CREATE TABLE IF NOT EXISTS Auditoria_Fiscal_Seniat (
      id BIGSERIAL PRIMARY KEY,
      evento VARCHAR(50) NOT NULL,
      documento_nro VARCHAR(50) NOT NULL,
      nro_control VARCHAR(50),
      factura_afectada VARCHAR(50),
      monto_usd NUMERIC(12, 2) DEFAULT 0,
      monto_ves NUMERIC(12, 2) DEFAULT 0,
      tasa_bcv NUMERIC(12, 4) DEFAULT 1,
      usuario VARCHAR(100),
      terminal VARCHAR(50),
      hash_integridad VARCHAR(128),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS Compras_Detalle (
      id BIGSERIAL PRIMARY KEY,
      compra_id BIGINT REFERENCES Compras(id) ON DELETE CASCADE,
      producto_id BIGINT REFERENCES Productos(id),
      cantidad NUMERIC(12, 3) NOT NULL,
      costo_unitario_usd NUMERIC(12, 2) NOT NULL,
      total_usd NUMERIC(12, 2) NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Pagos_Proveedores (
      id BIGSERIAL PRIMARY KEY,
      compra_id BIGINT REFERENCES Compras(id) ON DELETE SET NULL,
      proveedor_id BIGINT REFERENCES Proveedores(id) ON DELETE CASCADE,
      usuario_id BIGINT REFERENCES Usuarios(id),
      caja_id BIGINT REFERENCES Cajas_Apertura_Cierre(id) ON DELETE SET NULL,
      monto_usd NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      monto_ves NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      tasa_cambio NUMERIC(12, 4) NOT NULL DEFAULT 1.0000,
      metodo_pago VARCHAR(50) NOT NULL,
      banco_origen VARCHAR(100),
      numero_referencia VARCHAR(50),
      afecto_caja_efectivo BOOLEAN DEFAULT FALSE,
      observacion TEXT,
      fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS Cotizaciones_Proveedores (
      id BIGSERIAL PRIMARY KEY,
      numero_cotizacion VARCHAR(50),
      proveedor_id BIGINT REFERENCES Proveedores(id) ON DELETE CASCADE,
      usuario_id BIGINT REFERENCES Usuarios(id),
      fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      fecha_vigencia TIMESTAMP,
      total_usd NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      total_ves NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      detalles_json JSONB NOT NULL,
      estatus VARCHAR(20) DEFAULT 'Pendiente'
    );

    CREATE TABLE IF NOT EXISTS Salidas_Pausadas (
      id VARCHAR(100) PRIMARY KEY,
      usuario_id BIGINT,
      motivo VARCHAR(100),
      origen VARCHAR(50),
      factura_id BIGINT,
      numero_factura VARCHAR(100),
      observaciones TEXT,
      items JSONB NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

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

    CREATE SEQUENCE IF NOT EXISTS seq_factura START WITH 1;

    CREATE TABLE IF NOT EXISTS Combos_Recetas (
      id BIGSERIAL PRIMARY KEY,
      producto_padre_id BIGINT NOT NULL REFERENCES Productos(id) ON DELETE CASCADE,
      producto_hijo_id BIGINT NOT NULL REFERENCES Productos(id) ON DELETE CASCADE,
      cantidad NUMERIC(15, 3) NOT NULL DEFAULT 1,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT uq_combo_padre_hijo UNIQUE (producto_padre_id, producto_hijo_id)
    );

    CREATE INDEX IF NOT EXISTS idx_combos_padre ON Combos_Recetas(producto_padre_id);
    CREATE INDEX IF NOT EXISTS idx_combos_hijo ON Combos_Recetas(producto_hijo_id);

    DO $$ BEGIN
      IF EXISTS (SELECT FROM pg_tables WHERE tablename = 'usuarios') THEN
        ALTER TABLE Usuarios ALTER COLUMN rol TYPE VARCHAR(100) USING rol::text;
        PERFORM setval(pg_get_serial_sequence('Usuarios', 'id'), COALESCE((SELECT MAX(id) FROM Usuarios), 1));
      END IF;
      IF EXISTS (SELECT FROM pg_tables WHERE tablename = 'roles') THEN
        PERFORM setval(pg_get_serial_sequence('Roles', 'id'), COALESCE((SELECT MAX(id) FROM Roles), 1));
      END IF;
      IF EXISTS (SELECT FROM pg_tables WHERE tablename = 'productos') THEN
        ALTER TABLE Productos ADD COLUMN IF NOT EXISTS porcentaje_impuesto NUMERIC DEFAULT 0;
        ALTER TABLE Productos ADD COLUMN IF NOT EXISTS es_combo BOOLEAN DEFAULT FALSE;
        ALTER TABLE Productos ADD COLUMN IF NOT EXISTS producto_bulto_padre_id BIGINT;
        ALTER TABLE Productos ADD COLUMN IF NOT EXISTS factor_conversion_bulto NUMERIC DEFAULT 1;
        UPDATE Productos SET porcentaje_impuesto = 16 WHERE exento_impuesto = FALSE AND (porcentaje_impuesto IS NULL OR porcentaje_impuesto = 0);
        UPDATE Productos SET porcentaje_impuesto = 0 WHERE exento_impuesto = TRUE;
        ALTER TABLE Productos DROP CONSTRAINT IF EXISTS productos_cantidad_mayorista_check;
        ALTER TABLE Productos ADD CONSTRAINT productos_cantidad_mayorista_check CHECK (cantidad_mayorista >= 0);
        PERFORM setval(pg_get_serial_sequence('Productos', 'id'), COALESCE((SELECT MAX(id) FROM Productos), 1));
      END IF;
      IF EXISTS (SELECT FROM pg_tables WHERE tablename = 'clientes') THEN
        PERFORM setval(pg_get_serial_sequence('Clientes', 'id'), COALESCE((SELECT MAX(id) FROM Clientes), 1));
      END IF;
      IF EXISTS (SELECT FROM pg_tables WHERE tablename = 'abonos') THEN
        ALTER TABLE Abonos ALTER COLUMN cliente_id TYPE BIGINT;
        ALTER TABLE Abonos ALTER COLUMN usuario_id TYPE BIGINT;
        UPDATE Abonos a
        SET caja_id = (
          SELECT c.id FROM Cajas_Apertura_Cierre c
          WHERE (c.usuario_id = a.usuario_id OR a.usuario_id IS NULL)
            AND c.fecha_apertura <= a.fecha
          ORDER BY c.id DESC
          LIMIT 1
        )
        WHERE a.caja_id IS NULL;
      END IF;
      IF EXISTS (SELECT FROM pg_tables WHERE tablename = 'ventas') THEN
        PERFORM setval(pg_get_serial_sequence('Ventas', 'id'), COALESCE((SELECT MAX(id) FROM Ventas), 1));
        PERFORM setval('seq_factura', COALESCE((SELECT MAX(CAST(NULLIF(regexp_replace(factura_nro, '[^0-9]', '', 'g'), '') AS INTEGER)) FROM Ventas WHERE factura_nro LIKE 'FAC-%'), 1));
      END IF;
      IF EXISTS (SELECT FROM pg_tables WHERE tablename = 'tasas_cambio') THEN
        PERFORM setval(pg_get_serial_sequence('Tasas_Cambio', 'id'), COALESCE((SELECT MAX(id) FROM Tasas_Cambio), 1));
        IF EXISTS (SELECT FROM information_schema.columns WHERE table_name = 'tasas_cambio' AND column_name = 'fecha_actualizacion') THEN
          DELETE FROM Tasas_Cambio WHERE fecha_actualizacion IN ('2026-07-10 08:15', '2026-07-10 14:00', '2026-07-15 08:05');
        END IF;
      END IF;
      -- Cajas_Apertura_Cierre: se preserva intacto el estado real de cajas abiertas sin cierre forzado en el inicio
    END $$;
  `);

  // Alter enum type outside of main multi-statement query to prevent implicit transaction block errors in Postgres
  try {
    await client.query("ALTER TYPE tipo_movimiento_inv ADD VALUE IF NOT EXISTS 'Entrada Rápida'");
  } catch (enumErr) {
    console.log("ℹ️ Nota: No se pudo alterar tipo_movimiento_inv (puede que ya exista o no sea compatible):", enumErr.message);
  }
  try {
    await client.query("ALTER TYPE tipo_movimiento_inv ADD VALUE IF NOT EXISTS 'Ajuste'");
  } catch (enumErr) { }

  console.log('📋 Migración de base de datos PostgreSQL completada (columnas de cierres verificadas).');

  // Sync master_pass from config.json → PG (one-time migration if DB column is NULL)
  try {
    const mpRow = await client.query('SELECT id, master_pass, nombre_comercio FROM Configuracion_Empresa ORDER BY id DESC LIMIT 1');
    if (mpRow.rowCount === 0) {
      let initName = 'Mi Comercio C.A.';
      let initRif = 'J-000000000';
      try {
        const licPath = path.join(path.resolve('.'), 'license.lic');
        if (fs.existsSync(licPath)) {
          const licData = JSON.parse(fs.readFileSync(licPath, 'utf8'));
          if (licData?.payload?.cliente) initName = licData.payload.cliente;
          if (licData?.payload?.rif) initRif = licData.payload.rif;
        }
      } catch (_) { }
      await client.query("INSERT INTO Configuracion_Empresa (nombre_comercio, rif, master_pass) VALUES ($1, $2, '1234')", [initName, initRif]);
      console.log(`🔑 Fila de Configuracion_Empresa inicializada para '${initName}' con Master Pass por defecto (1234).`);
    } else if (!mpRow.rows[0].master_pass) {
      const jsonPath = path.join(path.resolve('./data'), 'config.json');
      let jsonPass = '1234';
      if (fs.existsSync(jsonPath)) {
        try {
          const jsonData = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
          if (jsonData.master_pass) jsonPass = String(jsonData.master_pass);
        } catch (_) { }
      }
      await client.query('UPDATE Configuracion_Empresa SET master_pass = $1 WHERE id = $2', [jsonPass, mpRow.rows[0].id]);
      console.log(`🔑 Master Pass sincronizado a PostgreSQL.`);
    } else {
      console.log(`🔑 Master Pass ya configurado en PostgreSQL.`);
    }
  } catch (mpErr) {
    console.warn('⚠️ No se pudo sincronizar master_pass:', mpErr.message);
  }

  schemaMigrated = true;
}

let activeReconnectPromise = null;

async function testPoolConnectionAndMigrate(forceRecreate = false) {
  if (forceRecreate || !pool) {
    recreatePgPool();
  }
  process.env.PGTZ = sysTimeZone;

  let client = null;
  try {
    client = await pool.connect();
    await client.query(`SET TIME ZONE '${sysTimeZone}'`).catch(() => { });

    if (!schemaMigrated) {
      console.log(`✅ Base de datos central PostgreSQL conectada (Zona Horaria: ${sysTimeZone}).`);
      usePostgres = true;
      await runSchemaMigrationsOnClient(client);
    } else {
      await client.query('SELECT 1');
    }

    client.release();
    client = null;
    return true;
  } catch (err) {
    if (client) {
      try { client.release(true); } catch (_) {}
    }
    throw err;
  }
}

export async function connectAndInitializePostgres(options = {}) {
  const { tryStartService = false, forceStartService = false, forceRecreatePool = false } = options;
  if (isSimulatedDbOutageActive()) {
    pgHealth.connected = false;
    return false;
  }

  // Si ya hay una reconexión en curso, esperar esa misma promesa en vez de retornar false prematuramente
  if (activeReconnectPromise) {
    return activeReconnectPromise;
  }

  activeReconnectPromise = (async () => {
    pgHealth.reconnecting = true;
    try {
      // 1. Si no se migró el esquema aún, asegurar BD inicial
      if (!schemaMigrated) {
        await initDatabase();
      }

      // 2. Intentar conexión directa primero (<50ms si PostgreSQL ya está corriendo)
      // Si veníamos degradados o se pidió forzar, recrear pool limpio para purgar sockets muertos
      const shouldRecreateNow = forceRecreatePool || !pgHealth.connected || pgHealth.consecutiveFailures >= 1;
      let connectedOk = false;
      let firstErr = null;

      try {
        connectedOk = await testPoolConnectionAndMigrate(shouldRecreateNow);
      } catch (err) {
        firstErr = err;
      }

      // 3. Si falló la conexión directa y corresponde intentar levantar el servicio de Windows (asíncrono, sin congelar Node)
      if (!connectedOk && tryStartService && !isSecondaryTerminalDb && isPgConnectionError(firstErr)) {
        const now = Date.now();
        if (forceStartService || now - pgHealth.lastServiceStartAttemptAt > 15000) {
          pgHealth.lastServiceStartAttemptAt = now;
          const svcRes = await startPostgresWindowsServiceAsync();
          if (svcRes && typeof svcRes === 'object') {
            pgHealth.serviceAccessDenied = Boolean(svcRes.accessDenied);
            if (svcRes.serviceName) pgHealth.detectedPgService = svcRes.serviceName;
            if (svcRes.started) {
              // Dar breve respiro si acaba de arrancar el servicio y recrear pool limpio
              if (!svcRes.alreadyRunning) {
                await new Promise(r => setTimeout(r, 1500));
              }
              connectedOk = await testPoolConnectionAndMigrate(true);
            }
          }
        }
      }

      if (!connectedOk) {
        throw firstErr || new Error('No se pudo establecer conexión con PostgreSQL');
      }

      const wasOffline = !pgHealth.connected || !usePostgres;
      usePostgres = true;
      pgHealth.connected = true;
      pgHealth.consecutiveFailures = 0;
      pgHealth.lastError = null;
      pgHealth.serviceAccessDenied = false;
      pgHealth.lastCheckAt = new Date().toISOString();

      if (wasOffline) {
        pgHealth.lastRecoveredAt = new Date().toISOString();
        console.log('✅ [Auto-Recuperación] Conexión con PostgreSQL restablecida y operativa.');
      }

      // Automatically populate PostgreSQL with sales, closures and transactions if Ventas table is empty
      await syncJsonBackupsToPostgresIfEmpty();

      // Drenar automáticamente cualquier transacción pendiente en pending_tx.jsonl
      if (getPendingTxCount() > 0 && !pgHealth.flushingQueue) {
        setTimeout(() => {
          flushPendingTransactions().catch(() => {});
        }, 150);
      }

      return true;
    } catch (err) {
      markPostgresDegraded(err);
      if (!schemaMigrated) {
        console.warn('⚠️ No se pudo conectar a PostgreSQL al iniciar. Activado modo Contingencia + Watchdog de auto-recuperación.');
        console.warn('Detalle del error:', extractReadablePgError(err));
        usePostgres = false;
      } else {
        console.warn('⚠️ [Auto-Recuperación] PostgreSQL aún no responde:', extractReadablePgError(err));
      }
      return false;
    } finally {
      pgHealth.reconnecting = false;
      activeReconnectPromise = null;
    }
  })();

  return activeReconnectPromise;
}

export async function flushPendingTransactions() {
  if (pgHealth.flushingQueue) return { processed: 0, remaining: getPendingTxCount() };
  if (!usePostgres || !pgHealth.connected || !pool) {
    return { processed: 0, remaining: getPendingTxCount() };
  }

  const entries = readPendingTxEntries();
  if (entries.length === 0) return { processed: 0, remaining: 0 };

  pgHealth.flushingQueue = true;
  let processed = 0;
  const remaining = [];

  console.log(`🔄 [WAL Sync] Iniciando sincronización automática de ${entries.length} transacción(es) pendiente(s) hacia PostgreSQL...`);

  try {
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      try {
        if (entry.type === 'sale') {
          await saveSale({ ...entry.payload, client_uuid: entry.client_uuid, _fromWalFlush: true });
        } else if (entry.type === 'caja_mov') {
          const p = entry.payload;
          await registrarCajaMovimiento(
            p.tipo, p.descripcion, p.usd, p.ves, p.terminal,
            p.usuarioId, p.usuarioNombre, p.metodoPago, p.comisionVes, p.comisionUsd,
            { _fromWalFlush: true }
          );
        } else if (entry.type === 'cierre') {
          await cerrarCaja({ ...entry.payload, _fromWalFlush: true });
        } else if (entry.type === 'abono') {
          const p = entry.payload;
          await registerAbono(
            p.clientId, p.montoUsd, p.montoVes, p.metodoPago,
            p.referencia, p.observacion, p.usuarioId,
            { client_uuid: entry.client_uuid, terminal: p.terminal, _fromWalFlush: true }
          );
        }
        processed++;
      } catch (txErr) {
        if (isPgConnectionError(txErr)) {
          // Si PostgreSQL volvió a caer a mitad del drenado, preservar esta y todas las siguientes en orden
          markPostgresDegraded(txErr);
          remaining.push(...entries.slice(i));
          console.warn(`⚠️ [WAL Sync] PostgreSQL se desconectó durante el drenado. Se preservan ${remaining.length} transacciones.`);
          break;
        } else {
          // Error permanente de validación/datos: mover a deadletter para no trancar la cola
          console.error(`❌ [WAL Sync] Transacción ${entry.txId} (${entry.type}) falló permanentemente: ${txErr.message}. Movida a pending_tx_deadletter.jsonl.`);
          appendDeadLetterTx(entry, txErr.message);
        }
      }
    }

    writePendingTxEntriesAtomic(remaining);
    if (processed > 0) {
      console.log(`✅ [WAL Sync] Sincronizadas ${processed} transacción(es) a PostgreSQL. Pendientes restantes: ${remaining.length}.`);
    }
    return { processed, remaining: remaining.length };
  } finally {
    pgHealth.flushingQueue = false;
  }
}

export async function forceReconnectPostgres() {
  const ok = await connectAndInitializePostgres({ tryStartService: true, forceStartService: true, forceRecreatePool: true });
  let flushRes = { processed: 0, remaining: getPendingTxCount() };
  if (ok && flushRes.remaining > 0) {
    flushRes = await flushPendingTransactions();
  }
  return {
    ...getDbResilienceStatus(),
    processed: flushRes.processed,
    remaining: flushRes.remaining
  };
}

let pgWatchdogTimer = null;
let watchdogTickCounter = 0;

export function startPostgresWatchdog() {
  if (pgWatchdogTimer) return;
  pgWatchdogTimer = setInterval(async () => {
    watchdogTickCounter++;
    try {
      if (isSimulatedDbOutageActive()) return;
      // 1. Si PostgreSQL figura caído o nunca logró conectar al inicio -> intentar auto-recuperación con pool fresco
      if (!usePostgres || !pgHealth.connected) {
        const shouldTryStartSvc = !isSecondaryTerminalDb && pgHealth.consecutiveFailures >= 1;
        const recovered = await connectAndInitializePostgres({ tryStartService: shouldTryStartSvc, forceRecreatePool: true });
        if (recovered && getPendingTxCount() > 0 && !pgHealth.flushingQueue) {
          await flushPendingTransactions();
        }
        return;
      }

      // 2. Si está conectado pero quedaron transacciones en pending_tx.jsonl -> drenarlas automáticamente
      if (getPendingTxCount() > 0 && !pgHealth.flushingQueue) {
        await flushPendingTransactions();
        return;
      }

      // 3. Heartbeat ligero cada ~24 segundos (cada 3 ticks de 8s) con timeout de 5s para detectar sockets congelados
      if (watchdogTickCounter % 3 === 0 && pool) {
        try {
          await Promise.race([
            pool.query('SELECT 1'),
            new Promise((_, reject) => setTimeout(() => reject(new Error('Connection timeout (watchdog heartbeat 5s)')), 5000))
          ]);
          pgHealth.connected = true;
          pgHealth.consecutiveFailures = 0;
          pgHealth.lastCheckAt = new Date().toISOString();
        } catch (pingErr) {
          if (isPgConnectionError(pingErr)) {
            console.warn('⚠️ [Watchdog PG] Latido fallido, reciclando pool y activando auto-recuperación:', extractReadablePgError(pingErr));
            markPostgresDegraded(pingErr);
            recreatePgPool();
          }
        }
      }
    } catch (_) {
      // Watchdog nunca debe romper el event loop
    }
  }, 8000);
}

// Arranque inicial + activación permanente del Watchdog de auto-recuperación
await connectAndInitializePostgres({ tryStartService: false });
startPostgresWatchdog();

// Helper functions for JSON database fallback
function getJsonPath(filename) {
  return path.join(DATA_DIR, filename);
}

export function readJsonFile(filename, defaultValue) {
  const filePath = getJsonPath(filename);
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    if (!fs.existsSync(filePath)) {
      if (defaultValue !== undefined) {
        try {
          fs.writeFileSync(filePath, JSON.stringify(defaultValue, null, 2), 'utf8');
        } catch (e) {
          console.warn(`No se pudo inicializar ${filename} en disco:`, e.message);
        }
      }
      return defaultValue;
    }
    const content = fs.readFileSync(filePath, 'utf8');
    if (!content || !content.trim()) {
      return defaultValue;
    }
    const parsed = JSON.parse(content);
    if (parsed === null || parsed === undefined) {
      return defaultValue;
    }
    if (Array.isArray(defaultValue) && !Array.isArray(parsed)) {
      return defaultValue;
    }
    return parsed;
  } catch (err) {
    console.error(`Error al leer archivo JSON ${filename}:`, err);
    return defaultValue;
  }
}

export function writeJsonFile(filename, data) {
  const filePath = getJsonPath(filename);
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    console.error(`Error al escribir archivo JSON ${filename}:`, err);
  }
}

export function writeJsonFileAtomic(filename, data) {
  const filePath = getJsonPath(filename);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const serialized = JSON.stringify(data, null, 2);
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    try {
      fs.renameSync(tmpPath, filePath);
    } catch (_) {
      // Windows fallback when destination is briefly locked by AV/indexer
      fs.writeFileSync(filePath, serialized, 'utf8');
      try { fs.unlinkSync(tmpPath); } catch (_u) {}
    }
    return true;
  } catch (err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_u) {}
    console.error(`Error al escribir atómicamente archivo JSON ${filename}:`, err);
    return false;
  }
}

const DEFAULT_AUTO_TASA_CONFIG = {
  mode: 'off',
  interval: '10',
  fixedTime: '17:00'
};

function normalizeAutoTasaConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawMode = String(src.mode ?? src.auto_tasa_mode ?? 'off').toLowerCase().trim();
  const mode = (rawMode === 'usd' || rawMode === 'eur' || rawMode === 'binance') ? rawMode : 'off';
  const rawInterval = String(src.interval ?? src.auto_tasa_interval ?? '10').trim();
  const validIntervals = ['10', '15', '20', '30', '60', '120', 'fixed'];
  const interval = validIntervals.includes(rawInterval) ? rawInterval : '10';
  const rawFixed = String(src.fixedTime ?? src.auto_tasa_fixed_time ?? '17:00').trim();
  const fixedTime = /^\d{2}:\d{2}$/.test(rawFixed) ? rawFixed : '17:00';
  return { mode, interval, fixedTime };
}

export async function getAutoTasaConfigDb() {
  const jsonFallback = normalizeAutoTasaConfig(readJsonFile('auto_tasa_config.json', DEFAULT_AUTO_TASA_CONFIG));
  if (usePostgres) {
    try {
      const res = await pool.query('SELECT auto_tasa_config FROM Configuracion_Empresa ORDER BY id DESC LIMIT 1');
      if (res.rowCount > 0 && res.rows[0].auto_tasa_config) {
        const parsed = typeof res.rows[0].auto_tasa_config === 'string'
          ? JSON.parse(res.rows[0].auto_tasa_config)
          : res.rows[0].auto_tasa_config;
        return normalizeAutoTasaConfig(parsed);
      }
    } catch (err) {
      console.error('Error en getAutoTasaConfigDb (Postgres):', err.message);
    }
  }
  return jsonFallback;
}

export async function saveAutoTasaConfigDb(cfg) {
  const normalized = normalizeAutoTasaConfig(cfg);
  writeJsonFileAtomic('auto_tasa_config.json', normalized);
  invalidateCompanyConfigCache();
  if (usePostgres) {
    try {
      const existing = await pool.query('SELECT id FROM Configuracion_Empresa ORDER BY id DESC LIMIT 1');
      if (existing.rowCount > 0) {
        await pool.query(
          'UPDATE Configuracion_Empresa SET auto_tasa_config = $1 WHERE id = $2',
          [JSON.stringify(normalized), existing.rows[0].id]
        );
      }
    } catch (err) {
      console.error('Error en saveAutoTasaConfigDb (Postgres):', err.message);
    }
  }
  return normalized;
}

// In-memory cache for company config to prevent redundant DB roundtrips on checkout
let _cachedCompanyConfig = null;
let _cachedCompanyConfigTimestamp = 0;

export function invalidateCompanyConfigCache() {
  _cachedCompanyConfig = null;
  _cachedCompanyConfigTimestamp = 0;
}

// CORE DATA ACCESS METHODS (Dual Mode: PostgreSQL / JSON)
export async function getCompanyConfig() {
  const now = Date.now();
  if (_cachedCompanyConfig && (now - _cachedCompanyConfigTimestamp < 30000)) {
    return _cachedCompanyConfig;
  }
  const autoTasaJson = normalizeAutoTasaConfig(readJsonFile('auto_tasa_config.json', DEFAULT_AUTO_TASA_CONFIG));
  if (usePostgres) {
    try {
      const res = await pool.query('SELECT * FROM Configuracion_Empresa ORDER BY id DESC LIMIT 1');
      if (res.rowCount > 0) {
        const row = res.rows[0];
        let bioCfg = null;
        if (row.biometrico_config) {
          try {
            bioCfg = typeof row.biometrico_config === 'string' ? JSON.parse(row.biometrico_config) : row.biometrico_config;
          } catch (_) { }
        }
        let autoTasaCfg = autoTasaJson;
        if (row.auto_tasa_config) {
          try {
            const parsedAuto = typeof row.auto_tasa_config === 'string' ? JSON.parse(row.auto_tasa_config) : row.auto_tasa_config;
            autoTasaCfg = normalizeAutoTasaConfig(parsedAuto);
          } catch (_) { }
        }
        _cachedCompanyConfig = {
          rif: row.rif,
          nombre_comercio: row.nombre_comercio,
          direccion: row.direccion,
          telefono: row.telefono,
          correo: row.correo,
          moneda_base: row.moneda_base,
          mensaje_pie_ticket: row.mensaje_pie_ticket,
          metodos_pago_activos: row.metodos_pago_activos,
          permitir_multisesion: row.permitir_multisesion !== false,
          compartir_apertura_caja: row.compartir_apertura_caja !== false,
          mostrar_fotos_en_buscador_pos: row.mostrar_fotos_en_buscador_pos !== false,
          tamano_foto_buscador_pos: row.tamano_foto_buscador_pos || 'mediana',
          limite_productos_buscador_pos: parseInt(row.limite_productos_buscador_pos, 10) || 5,
          logo_url: row.logo_url || '',
          moneda_ticket_default: row.moneda_ticket_default || 'USD',
          biometrico: bioCfg,
          tipoContribuyente: row.tipo_contribuyente || 'ORDINARIO',
          porcentajeRetencionIvaDefault: parseInt(row.porcentaje_retencion_iva_default, 10) || 75,
          imprentaApiUrl: row.imprenta_api_url || '',
          imprentaApiToken: row.imprenta_api_token || '',
          ultimoNroControl: row.ultimo_nro_control || '00-00000001',
          auto_tasa_mode: autoTasaCfg.mode,
          auto_tasa_interval: autoTasaCfg.interval,
          auto_tasa_fixed_time: autoTasaCfg.fixedTime
        };
        _cachedCompanyConfigTimestamp = now;
        return _cachedCompanyConfig;
      }
    } catch (err) {
      console.error('Error en getCompanyConfig (Postgres):', err.message);
    }
  }
  const c = readJsonFile('config.json', null);
  if (!c) {
    return {
      ...mockConfig,
      auto_tasa_mode: autoTasaJson.mode,
      auto_tasa_interval: autoTasaJson.interval,
      auto_tasa_fixed_time: autoTasaJson.fixedTime
    };
  }
  _cachedCompanyConfig = {
    rif: c.rif ?? '',
    nombre_comercio: c.nombre_comercio ?? '',
    direccion: c.direccion ?? '',
    telefono: c.telefono ?? '',
    correo: c.correo ?? '',
    moneda_base: c.moneda_base || 'USD',
    mensaje_pie_ticket: c.mensaje_pie_ticket ?? '',
    metodos_pago_activos: c.metodos_pago_activos || [],
    permitir_multisesion: c.permitir_multisesion !== false,
    compartir_apertura_caja: c.compartir_apertura_caja !== false,
    mostrar_fotos_en_buscador_pos: c.mostrar_fotos_en_buscador_pos !== false,
    tamano_foto_buscador_pos: c.tamano_foto_buscador_pos || 'mediana',
    limite_productos_buscador_pos: parseInt(c.limite_productos_buscador_pos, 10) || 5,
    logo_url: c.logo_url || '',
    moneda_ticket_default: c.moneda_ticket_default || 'USD',
    biometrico: c.biometrico || null,
    auto_tasa_mode: autoTasaJson.mode,
    auto_tasa_interval: autoTasaJson.interval,
    auto_tasa_fixed_time: autoTasaJson.fixedTime
  };
  _cachedCompanyConfigTimestamp = now;
  return _cachedCompanyConfig;
}

export async function saveCompanyConfig(config) {
  invalidateCompanyConfigCache();
  if (usePostgres) {
    try {
      const existing = await pool.query('SELECT id FROM Configuracion_Empresa ORDER BY id DESC LIMIT 1');
      const pMulti = config.permitir_multisesion !== false;
      const cApertura = config.compartir_apertura_caja !== false;
      const mFotosPos = config.mostrar_fotos_en_buscador_pos !== false;
      const tFotoPos = config.tamano_foto_buscador_pos || 'mediana';
      const lProdPos = parseInt(config.limite_productos_buscador_pos, 10) || 5;
      const mTicket = config.moneda_ticket_default || 'USD';
      const bioStr = config.biometrico ? JSON.stringify(config.biometrico) : null;
      if (existing.rowCount > 0) {
        await pool.query(
          `UPDATE Configuracion_Empresa SET 
            rif = $1, nombre_comercio = $2, direccion = $3, telefono = $4, 
            correo = $5, moneda_base = $6, mensaje_pie_ticket = $7, metodos_pago_activos = $8,
            permitir_multisesion = $9, compartir_apertura_caja = $10, logo_url = $11, moneda_ticket_default = $12,
            mostrar_fotos_en_buscador_pos = $13, tamano_foto_buscador_pos = $14, limite_productos_buscador_pos = $15,
            biometrico_config = $16
           WHERE id = $17`,
          [config.rif, config.nombre_comercio, config.direccion, config.telefono, config.correo, config.moneda_base, config.mensaje_pie_ticket, JSON.stringify(config.metodos_pago_activos), pMulti, cApertura, config.logo_url || '', mTicket, mFotosPos, tFotoPos, lProdPos, bioStr, existing.rows[0].id]
        );
        await pool.query(
          `UPDATE Configuracion_Empresa SET
             tipo_contribuyente = $1, porcentaje_retencion_iva_default = $2,
             imprenta_api_url = $3, imprenta_api_token = $4, ultimo_nro_control = $5
           WHERE id = $6`,
          [
            config.tipoContribuyente || 'ORDINARIO',
            parseInt(config.porcentajeRetencionIvaDefault || 75, 10) || 75,
            config.imprentaApiUrl || '',
            config.imprentaApiToken || '',
            config.ultimoNroControl || '00-00000001',
            existing.rows[0].id
          ]
        );
      } else {
        await pool.query(
          `INSERT INTO Configuracion_Empresa (rif, nombre_comercio, direccion, telefono, correo, moneda_base, mensaje_pie_ticket, metodos_pago_activos, permitir_multisesion, compartir_apertura_caja, logo_url, moneda_ticket_default, mostrar_fotos_en_buscador_pos, tamano_foto_buscador_pos, limite_productos_buscador_pos, biometrico_config)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
          [config.rif, config.nombre_comercio, config.direccion, config.telefono, config.correo, config.moneda_base, config.mensaje_pie_ticket, JSON.stringify(config.metodos_pago_activos), pMulti, cApertura, config.logo_url || '', mTicket, mFotosPos, tFotoPos, lProdPos, bioStr]
        );
      }
      return config;
    } catch (err) {
      console.error('Error en saveCompanyConfig (Postgres):', err.message);
    }
  }
  writeJsonFile('config.json', config);
  return config;
}

// Google Drive Configuration persistence (Dual Mode: PostgreSQL / JSON)
const defaultGDriveConfig = {
  enabled: false,
  method: 'WEBHOOK', // 'WEBHOOK' | 'ACCESS_TOKEN'
  webhookUrl: '',
  folderId: '',
  folderName: 'WinterPOS_Backups',
  accessToken: '',
  lastSync: null,
  lastStatus: 'PENDING'
};

export async function getGDriveConfigDb() {
  if (usePostgres) {
    try {
      const res = await pool.query('SELECT gdrive_config FROM Configuracion_Empresa ORDER BY id DESC LIMIT 1');
      if (res.rowCount > 0 && res.rows[0].gdrive_config) {
        try {
          const parsed = typeof res.rows[0].gdrive_config === 'string'
            ? JSON.parse(res.rows[0].gdrive_config)
            : res.rows[0].gdrive_config;
          return { ...defaultGDriveConfig, ...parsed };
        } catch (_) { }
      }
    } catch (err) {
      console.error('Error en getGDriveConfigDb (Postgres):', err.message);
    }
  }
  return readJsonFile('gdrive_config.json', defaultGDriveConfig);
}

export async function saveGDriveConfigDb(config) {
  const current = await getGDriveConfigDb();
  const merged = { ...defaultGDriveConfig, ...current, ...config };
  if (usePostgres) {
    try {
      const existing = await pool.query('SELECT id FROM Configuracion_Empresa ORDER BY id DESC LIMIT 1');
      if (existing.rowCount > 0) {
        await pool.query(
          'UPDATE Configuracion_Empresa SET gdrive_config = $1 WHERE id = $2',
          [JSON.stringify(merged), existing.rows[0].id]
        );
      }
    } catch (err) {
      console.error('Error en saveGDriveConfigDb (Postgres):', err.message);
    }
  }
  writeJsonFile('gdrive_config.json', merged);
  return { ok: true, config: merged };
}

// WhatsApp Configuration persistence (Dual Mode: PostgreSQL / JSON)
const defaultWhatsAppConfig = {
  enabled: false,
  groupId: '',
  groupName: 'Grupo de Cierres POS',
  messageTemplate: `📊 *REPORTE DE ARQUEO Y CIERRE DE CAJA*

🗓️ *Apertura:* {fechaApertura}
🔒 *Cierre:* {fechaCierre}
👤 *Cajero:* {usuario}
🖥️ *Terminal:* {terminal}
🧾 *Tickets Emitidos:* {totalTickets}

💵 *EFECTIVO ESPERADO EN GAVETA:*
• Dólares (USD): $ {dineroEnCajaExpected}
• Bolívares (VES): Bs {expectedVes}

📥 *EFECTIVO FÍSICO RECIBIDO:*
• Dólares (USD): $ {realUsd}
• Bolívares (VES): Bs {realVes}

⚖️ *DIFERENCIA (BALANCE):*
• Dólares (USD): {diffUsd}
• Bolívares (VES): {diffVes}

💳 *INGRESOS POR MEDIOS DE PAGO:*
{desglosePagos}

🛍️ *VENTAS TOTALES DEL TURNO:* $ {ventaTotalUsd} USD
📉 *DESCUENTOS APLICADOS:* $ {descuentosUsd} USD
💰 *UTILIDAD NETA DEL TURNO:* $ {utilidadNetaUsd} USD

*WinterPosAL Cloud System*`,
  utilidadesMessageTemplate: `💼 *REPORTE DE UTILIDADES Y GASTOS OPERATIVOS*
🏬 *{empresa}*
📅 *Fecha:* {fecha}
💱 *Tasa BCV:* {tasaBcv} Bs/USD

📊 *RESUMEN FINANCIERO:*
📈 *Utilidad Bruta:* ${'{utilidadBrutaUsd}'} USD | Bs {utilidadBrutaVes} VES
🔻 *(-) Gastos Deducibles:* -${'{totalGastosUsd}'} USD | -Bs {totalGastosVes} VES
💰 *(=) Utilidad Neta Distribuable:* *${'{utilidadNetaUsd}'} USD* | *Bs {utilidadNetaVes} VES*

📝 *DESGLOSE DE GASTOS OPERATIVOS ({cantGastos}):*
{desgloseGastos}

👥 *MONTO A COBRAR POR ACCIONISTA:*
{desgloseAccionistas}`,
  cobroClientesMessageTemplate: `👤 *RECORDATORIO DE PAGO DE CUENTA*

🏬 *{empresa}*
📅 *Fecha:* {fecha}
👤 *Cliente:* {cliente}
🆔 *Cédula/RIF:* {cedulaRif}

🚨 *Estimado(a) cliente, le enviamos un cordial saludo para recordarle su estado de cuenta:*

💰 *Monto Adeudado:* *${'{saldoPendienteUsd}'} USD*
🇻🇪 *Monto en Bolívares (Tasa BCV {tasaBcv}):* *Bs {saldoPendienteVes}*

💳 *Límite de Crédito:* ${'{limiteCreditoUsd}'} USD
✅ *Crédito Disponible:* ${'{creditoDisponibleUsd}'} USD

🙏 *Agradecemos realizar su abono a la brevedad posible para mantener activo su margen de crédito. ¡Gracias por su preferencia!*`
};

export async function getWhatsConfigDb() {
  if (usePostgres) {
    try {
      const res = await pool.query('SELECT whatsapp_config FROM Configuracion_Empresa ORDER BY id DESC LIMIT 1');
      if (res.rowCount > 0 && res.rows[0].whatsapp_config) {
        try {
          const parsed = typeof res.rows[0].whatsapp_config === 'string'
            ? JSON.parse(res.rows[0].whatsapp_config)
            : res.rows[0].whatsapp_config;
          return { ...defaultWhatsAppConfig, ...parsed };
        } catch (_) { }
      }
    } catch (err) {
      console.error('Error en getWhatsConfigDb (Postgres):', err.message);
    }
  }
  return readJsonFile('whatsapp_config.json', defaultWhatsAppConfig);
}

export async function saveWhatsConfigDb(config) {
  const current = await getWhatsConfigDb();
  const merged = { ...defaultWhatsAppConfig, ...current, ...config };
  if (usePostgres) {
    try {
      const existing = await pool.query('SELECT id FROM Configuracion_Empresa ORDER BY id DESC LIMIT 1');
      if (existing.rowCount > 0) {
        await pool.query(
          'UPDATE Configuracion_Empresa SET whatsapp_config = $1 WHERE id = $2',
          [JSON.stringify(merged), existing.rows[0].id]
        );
      }
    } catch (err) {
      console.error('Error en saveWhatsConfigDb (Postgres):', err.message);
    }
  }
  writeJsonFile('whatsapp_config.json', merged);
  return merged;
}

export const defaultPagoMovilConfig = {
  tunnelProvider: 'localtunnel', // 'localtunnel' | 'cloudflare' | 'ngrok'
  autoStartTunnel: false,
  localtunnelSubdomain: 'winterpos-niquitao-caja',
  tunnelToken: '',
  cloudflareTunnelToken: '',
  customDomain: '',
  ngrokAuthtoken: '',
  ngrokDomain: '',
  activeWebhookUrl: '',
  bankName: 'Banco de Venezuela (BDV)',
  bancosHabilitados: ['BDV'],
  notifyCajaOnPayment: true,
  // API Oficial Conciliación BDV (Banco de Venezuela)
  bdvApiKey: '070597925FCE6DBE6243E4915DD81EB6',
  bdvAmbiente: 'produccion', // 'produccion' | 'calidad'
  bdvTelefonosDestino: [], // Array de { telefono: string, alias?: string, esDefault?: boolean } o strings
  bdvTelefonoDefault: ''
};

export async function getPagoMovilConfigDb() {
  if (usePostgres) {
    try {
      const res = await pool.query('SELECT pago_movil_config FROM Configuracion_Empresa ORDER BY id DESC LIMIT 1');
      if (res.rowCount > 0 && res.rows[0].pago_movil_config) {
        try {
          const parsed = typeof res.rows[0].pago_movil_config === 'string'
            ? JSON.parse(res.rows[0].pago_movil_config)
            : res.rows[0].pago_movil_config;
          return { ...defaultPagoMovilConfig, ...parsed };
        } catch (_) { }
      }
    } catch (err) {
      console.error('Error en getPagoMovilConfigDb (Postgres):', err.message);
    }
  }
  return readJsonFile('pago_movil_config.json', defaultPagoMovilConfig);
}

export async function savePagoMovilConfigDb(config) {
  const current = await getPagoMovilConfigDb();
  const merged = { ...defaultPagoMovilConfig, ...current, ...config };
  if (usePostgres) {
    try {
      const existing = await pool.query('SELECT id FROM Configuracion_Empresa ORDER BY id DESC LIMIT 1');
      if (existing.rowCount > 0) {
        await pool.query(
          'UPDATE Configuracion_Empresa SET pago_movil_config = $1 WHERE id = $2',
          [JSON.stringify(merged), existing.rows[0].id]
        );
      }
    } catch (err) {
      console.error('Error en savePagoMovilConfigDb (Postgres):', err.message);
    }
  }
  writeJsonFile('pago_movil_config.json', merged);
  return merged;
}

export async function getCasheaConfigDb() {
  if (usePostgres) {
    try {
      const res = await pool.query('SELECT cashea_config FROM Configuracion_Empresa ORDER BY id DESC LIMIT 1');
      if (res.rowCount > 0 && res.rows[0].cashea_config) {
        try {
          const parsed = typeof res.rows[0].cashea_config === 'string'
            ? JSON.parse(res.rows[0].cashea_config)
            : res.rows[0].cashea_config;
          return { ...DEFAULT_CASHEA_CONFIG, ...parsed };
        } catch (_) { }
      }
    } catch (err) {
      console.error('Error en getCasheaConfigDb (Postgres):', err.message);
    }
  }
  return readJsonFile('cashea_config.json', DEFAULT_CASHEA_CONFIG);
}

export async function saveCasheaConfigDb(config = {}) {
  const current = await getCasheaConfigDb();
  const incoming = { ...(config || {}) };
  const clearPrivate = incoming.clearPrivateApiKey === true;
  delete incoming.clearPrivateApiKey;
  delete incoming.hasPrivateApiKey;
  delete incoming.privateApiKeyMasked;

  // Preservar privateApiKey guardada si el cliente no envió una nueva clave
  let finalPrivateKey = current.privateApiKey || '';
  if (clearPrivate) {
    finalPrivateKey = '';
  } else if (typeof incoming.privateApiKey === 'string' && incoming.privateApiKey.trim().length > 0) {
    finalPrivateKey = incoming.privateApiKey.trim();
  }

  const merged = {
    ...DEFAULT_CASHEA_CONFIG,
    ...current,
    ...incoming,
    privateApiKey: finalPrivateKey
  };

  if (usePostgres) {
    try {
      const existing = await pool.query('SELECT id FROM Configuracion_Empresa ORDER BY id DESC LIMIT 1');
      if (existing.rowCount > 0) {
        await pool.query(
          'UPDATE Configuracion_Empresa SET cashea_config = $1 WHERE id = $2',
          [JSON.stringify(merged), existing.rows[0].id]
        );
      }
    } catch (err) {
      console.error('Error en saveCasheaConfigDb (Postgres):', err.message);
    }
  }
  writeJsonFile('cashea_config.json', merged);
  return merged;
}

// Ultra-fast check for invoice sequence reference without loading all sales history
export async function getLastInvoiceNumber() {
  if (usePostgres) {
    try {
      const res = await pool.query("SELECT factura_nro FROM Ventas WHERE factura_nro LIKE 'FAC-%' ORDER BY id DESC LIMIT 1");
      if (res.rowCount > 0) {
        const last = res.rows[0].factura_nro;
        const num = parseInt(last.replace('FAC-', ''), 10) || 0;
        const next = `FAC-${String(num + 1).padStart(6, '0')}`;
        return { last, next };
      }
      return { last: null, next: 'FAC-000001' };
    } catch (err) {
      console.error('Error en getLastInvoiceNumber:', err.message);
    }
  }
  const sales = readJsonFile('sales.json', []);
  const facSales = sales.filter(s => s.factura_nro?.startsWith('FAC-'));
  if (facSales.length > 0) {
    const last = facSales[facSales.length - 1].factura_nro;
    const num = parseInt(last.replace('FAC-', ''), 10) || 0;
    const next = `FAC-${String(num + 1).padStart(6, '0')}`;
    return { last, next };
  }
  return { last: null, next: 'FAC-000001' };
}

// Ultra-fast single aggregation check for multi-terminal /sync/poll in sub-millisecond time
export async function getSyncSummary() {
  if (usePostgres) {
    try {
      const res = await pool.query(`
        SELECT 
          (SELECT COALESCE(MAX(id), 0) FROM Ventas) as max_sale_id,
          (SELECT COUNT(*) FROM Tasas_Cambio) as tasas_count,
          (SELECT tasa_cobro FROM Tasas_Cambio ORDER BY id DESC LIMIT 1) as last_tasa_cobro,
          (SELECT tasa_vuelto FROM Tasas_Cambio ORDER BY id DESC LIMIT 1) as last_tasa_vuelto,
          (SELECT COUNT(*) FROM Cajas_Apertura_Cierre) as cierres_count,
          (SELECT COALESCE(MAX(id), 0) FROM Cajas_Apertura_Cierre) as last_cierre_id,
          (SELECT COALESCE(ROUND(SUM(COALESCE(monto_cierre_real_usd, 0) + COALESCE(monto_cierre_real_ves, 0)) * 100) / 100, 0) FROM Cajas_Apertura_Cierre) as cierres_sig,
          (SELECT COUNT(*) FROM Clientes) as clients_count,
          (SELECT COALESCE(ROUND(SUM(COALESCE(id, 0) + COALESCE(limite_credito, 0) + COALESCE(saldo_pendiente, 0)) * 100) / 100, 0) FROM Clientes) as clients_sig,
          (SELECT COUNT(*) FROM Productos) as products_count,
          (SELECT COALESCE(ROUND(SUM(COALESCE(id, 0) + COALESCE(precio_detalle_usd, 0) + COALESCE(precio_costo_usd, 0)) * 100) / 100, 0) FROM Productos) as products_sig,
          (SELECT COUNT(*) FROM Abonos) as abonos_count,
          (SELECT COALESCE(ROUND(SUM(COALESCE(id, 0) + COALESCE(monto_usd, 0) + COALESCE(monto_ves, 0)) * 100) / 100, 0) FROM Abonos) as abonos_sig
      `);
      if (res.rowCount > 0) {
        const row = res.rows[0];
        return {
          maxSaleId: parseInt(row.max_sale_id || 0, 10),
          tasasCount: parseInt(row.tasas_count || 0, 10),
          lastTasaCobro: parseFloat(row.last_tasa_cobro || 0),
          lastTasaVuelto: parseFloat(row.last_tasa_vuelto || 0),
          cierresCount: parseInt(row.cierres_count || 0, 10),
          lastCierreId: parseInt(row.last_cierre_id || 0, 10),
          cierresSig: parseFloat(row.cierres_sig || 0),
          clientsCount: parseInt(row.clients_count || 0, 10),
          clientsSig: parseFloat(row.clients_sig || 0),
          productsCount: parseInt(row.products_count || 0, 10),
          productsSig: parseFloat(row.products_sig || 0),
          abonosCount: parseInt(row.abonos_count || 0, 10),
          abonosSig: parseFloat(row.abonos_sig || 0)
        };
      }
    } catch (err) {
      console.error('Error en getSyncSummary (Postgres):', err.message);
    }
  }
  return null;
}

export async function getUsers() {
  const defaultPermsAdmin = {
    caja: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
    inventario: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
    ventas: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
    clientes: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
    proveedores: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
    inversiones: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
    documentos: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
    tasa: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
    config: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
    movil: { ver: true, crear: true, editar: true, eliminar: true, admin: true }
  };

  if (usePostgres) {
    try {
      const res = await pool.query('SELECT id, usuario, nombre, rol, estado, clave, permisos, huella_template, huella_dedo, huella_fecha, huellas FROM Usuarios ORDER BY id ASC');
      const mapUserRow = (r) => {
        let parsedHuellas = [];
        if (Array.isArray(r.huellas)) {
          parsedHuellas = r.huellas;
        } else if (typeof r.huellas === 'string') {
          try { parsedHuellas = JSON.parse(r.huellas); } catch (_) { parsedHuellas = []; }
        }
        if ((!parsedHuellas || parsedHuellas.length === 0) && r.huella_template) {
          parsedHuellas = [{
            dedo: r.huella_dedo || 'Índice Derecho',
            template: r.huella_template,
            fecha: r.huella_fecha || ''
          }];
        }
        return {
          id: r.id,
          usuario: r.usuario,
          nombre: r.nombre,
          rol: r.rol,
          estado: r.estado,
          clave: r.clave || 'admin*',
          huella_template: r.huella_template || (parsedHuellas[0]?.template || null),
          huella_dedo: r.huella_dedo || (parsedHuellas[0]?.dedo || null),
          huella_fecha: r.huella_fecha || (parsedHuellas[0]?.fecha || null),
          huellas: parsedHuellas,
          permisos: r.permisos ? (typeof r.permisos === 'string' ? JSON.parse(r.permisos) : r.permisos) : defaultPermsAdmin
        };
      };

      if (res.rowCount > 0) {
        return res.rows.map(mapUserRow);
      } else {
        // Only seed default admin if Usuarios table is completely empty
        await pool.query(
          `INSERT INTO Usuarios (usuario, clave, nombre, rol, estado, permisos, huellas)
           VALUES ($1, $2, $3, $4, $5, $6, '[]'::jsonb)`,
          ['admin', 'admin*', 'Administrador', 'ADMINISTRADOR', 'Activo', JSON.stringify(defaultPermsAdmin)]
        );
        const res2 = await pool.query('SELECT id, usuario, nombre, rol, estado, clave, permisos, huella_template, huella_dedo, huella_fecha, huellas FROM Usuarios ORDER BY id ASC');
        return res2.rows.map(mapUserRow);
      }
    } catch (err) {
      console.error('Error en getUsers (Postgres):', err.message);
    }
  }
  const localUsers = readJsonFile('users.json', null);
  if (!localUsers || localUsers.length === 0) {
    return [{
      id: 1,
      usuario: 'admin',
      nombre: 'Administrador',
      rol: 'ADMINISTRADOR',
      estado: 'Activo',
      clave: 'admin*',
      huella_template: null,
      huella_dedo: null,
      huella_fecha: null,
      permisos: defaultPermsAdmin
    }];
  }
  return localUsers;
}

export async function getProducts() {
  if (usePostgres) {
    try {
      // 1. Calcular stock virtual disponible para todos los combos según sus recetas
      const comboStockMap = {};
      const comboRecipesMap = {};
      try {
        const comboRecipesRes = await pool.query(
          `SELECT c.producto_padre_id, c.producto_hijo_id, c.cantidad, 
                  p.descripcion, p.codigo_barras_clave as barcode, p.stock_actual 
           FROM Combos_Recetas c 
           JOIN Productos p ON c.producto_hijo_id = p.id
           ORDER BY c.id ASC`
        );
        for (const row of comboRecipesRes.rows) {
          const padreId = parseInt(row.producto_padre_id, 10);
          const childStock = Math.max(0, parseFloat(row.stock_actual || 0));
          const reqQty = Math.max(0.001, parseFloat(row.cantidad || 1));
          const possible = Math.floor(childStock / reqQty);
          if (comboStockMap[padreId] === undefined) {
            comboStockMap[padreId] = possible;
          } else {
            comboStockMap[padreId] = Math.min(comboStockMap[padreId], possible);
          }

          if (!comboRecipesMap[padreId]) {
            comboRecipesMap[padreId] = [];
          }
          comboRecipesMap[padreId].push({
            producto_hijo_id: parseInt(row.producto_hijo_id, 10),
            cantidad: reqQty,
            descripcion: row.descripcion || '',
            barcode: row.barcode || '',
            stock_actual: childStock
          });
        }
      } catch (cErr) {
        console.warn('Advertencia calculando stock virtual de combos en getProducts:', cErr.message);
      }

      const res = await pool.query('SELECT * FROM Productos ORDER BY id ASC');
      return res.rows.map(r => {
        const prodId = parseInt(r.id, 10);
        const isCombo = !!r.es_combo;
        const effectiveStock = isCombo
          ? (comboStockMap[prodId] !== undefined ? comboStockMap[prodId] : 0)
          : parseFloat(r.stock_actual || 0);

        return {
          id: prodId,
          barcode: r.codigo_barras_clave || '',
          description: r.descripcion || '',
          category: r.categoria || '',
          stock_actual: effectiveStock,
          stock_minimo: parseFloat(r.stock_minimo || 0),
          precio_costo_usd: parseFloat(r.precio_costo_usd || 0),
          precio_detalle_usd: parseFloat(r.precio_detalle_usd || 0),
          precio_mayor_usd: parseFloat(r.precio_mayor_usd || 0),
          precio_bulto_usd: parseFloat(r.precio_bulto_usd || 0),
          cantidad_mayorista: r.cantidad_mayorista !== null && r.cantidad_mayorista !== undefined ? Math.max(0, parseInt(r.cantidad_mayorista, 10) || 0) : 0,
          cant_bulto: parseInt(r.cant_bulto || 0, 10),
          ganancia_detalle: parseFloat(r.ganancia_detalle || 0),
          ganancia_mayor: parseFloat(r.ganancia_mayor || 0),
          ganancia_bulto: parseFloat(r.ganancia_bulto || 0),
          fijar_margen: !!r.fijar_margen,
          usar_margen_sugerido: !!r.usar_margen_sugerido,
          exento_impuesto: !!r.exento_impuesto,
          imagen_url: r.imagen_url || '',
          etiqueta_mayor: r.etiqueta_mayor || '',
          imagen_mayor_url: r.imagen_mayor_url || '',
          etiqueta_bulto: r.etiqueta_bulto || '',
          imagen_bulto_url: r.imagen_bulto_url || '',
          preguntar_presentacion: !!r.preguntar_presentacion,
          estado: r.estado || 'Activo',
          a_granel: !!r.a_granel,
          es_combo: isCombo,
          receta_items: isCombo ? (comboRecipesMap[prodId] || []) : [],
          receta_resumen: isCombo && comboRecipesMap[prodId] && comboRecipesMap[prodId].length > 0
            ? comboRecipesMap[prodId].map(c => `${c.cantidad}x ${c.descripcion}`).join(' + ')
            : '',
          producto_bulto_padre_id: r.producto_bulto_padre_id ? parseInt(r.producto_bulto_padre_id, 10) : null,
          factor_conversion_bulto: parseFloat(r.factor_conversion_bulto || 1),
          fecha_vencimiento: r.fecha_vencimiento || null,
          porcentaje_impuesto: parseFloat(r.porcentaje_impuesto || 0)
        };
      });
    } catch (err) {
      console.error('Error en getProducts (Postgres):', err.message);
    }
  }
  return readJsonFile('products.json', []);
}

export async function saveProduct(p) {
  const isGranel = !!p.a_granel;
  const stockActual = isGranel ? (p.stock_actual || 0) : Math.round(p.stock_actual || 0);
  const stockMinimo = isGranel ? (p.stock_minimo || 0) : Math.round(p.stock_minimo || 0);

  if (usePostgres) {
    try {
      const barcodeClean = (p.barcode || '').trim();
      if (barcodeClean) {
        const existing = await pool.query(
          'SELECT id, descripcion, estado FROM Productos WHERE UPPER(TRIM(codigo_barras_clave)) = UPPER(TRIM($1)) LIMIT 1',
          [barcodeClean]
        );
        if (existing.rowCount > 0) {
          const found = existing.rows[0];
          if (found.estado === 'Inactivo') {
            throw new Error(`El código '${barcodeClean}' ya pertenece al producto inactivo "${found.descripcion}". Puede reactivarlo filtrando por "Solo Inactivos" en Inventario.`);
          } else {
            throw new Error(`Ya existe otro producto registrado con la clave o código '${barcodeClean}' ("${found.descripcion}").`);
          }
        }
      }

      const cantMayorista = p.cantidad_mayorista !== undefined && p.cantidad_mayorista !== null && !isNaN(parseInt(p.cantidad_mayorista)) ? Math.max(0, parseInt(p.cantidad_mayorista)) : 0;
      const esComboVal = !!p.es_combo;

      const res = await pool.query(
        `INSERT INTO Productos (codigo_barras_clave, descripcion, categoria, stock_actual, stock_minimo, precio_costo_usd, precio_detalle_usd, precio_mayor_usd, precio_bulto_usd, cantidad_mayorista, cant_bulto, ganancia_detalle, ganancia_mayor, ganancia_bulto, fijar_margen, exento_impuesto, imagen_url, estado, a_granel, fecha_vencimiento, porcentaje_impuesto, es_combo, etiqueta_mayor, imagen_mayor_url, etiqueta_bulto, imagen_bulto_url, preguntar_presentacion, usar_margen_sugerido)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28) RETURNING id`,
        [p.barcode, p.description, p.category, stockActual, stockMinimo, parseFloat(p.precio_costo_usd) || 0, parseFloat(p.precio_detalle_usd) || 0, parseFloat(p.precio_mayor_usd) || 0, parseFloat(p.precio_bulto_usd) || 0, cantMayorista, parseInt(p.cant_bulto) || 0, parseFloat(p.ganancia_detalle) || 0, parseFloat(p.ganancia_mayor) || 0, parseFloat(p.ganancia_bulto) || 0, !!p.fijar_margen, p.exento_impuesto, p.imagen_url, p.estado || 'Activo', p.a_granel || false, p.fecha_vencimiento || null, p.porcentaje_impuesto || 0, esComboVal, (p.etiqueta_mayor || '').trim(), p.imagen_mayor_url || '', (p.etiqueta_bulto || '').trim(), p.imagen_bulto_url || '', !!p.preguntar_presentacion, !!p.usar_margen_sugerido]
      );
      return { ...p, id: res.rows[0].id, stock_actual: stockActual, stock_minimo: stockMinimo, cantidad_mayorista: cantMayorista, es_combo: esComboVal, etiqueta_mayor: (p.etiqueta_mayor || '').trim(), imagen_mayor_url: p.imagen_mayor_url || '', etiqueta_bulto: (p.etiqueta_bulto || '').trim(), imagen_bulto_url: p.imagen_bulto_url || '', preguntar_presentacion: !!p.preguntar_presentacion };
    } catch (err) {
      console.error('Error en saveProduct (Postgres):', err.message);
      throw err;
    }
  }
  const products = readJsonFile('products.json', mockProducts);
  const cantMayoristaFallback = p.cantidad_mayorista !== undefined && p.cantidad_mayorista !== null && !isNaN(parseInt(p.cantidad_mayorista)) ? Math.max(0, parseInt(p.cantidad_mayorista)) : 0;
  const newProduct = { ...p, id: Date.now(), stock_actual: stockActual, stock_minimo: stockMinimo, cantidad_mayorista: cantMayoristaFallback, es_combo: !!p.es_combo, estado: p.estado || 'Activo' };
  products.push(newProduct);
  writeJsonFile('products.json', products);
  return newProduct;
}

export async function updateProduct(p) {
  const isGranel = !!p.a_granel;
  const stockMinimo = isGranel ? (parseFloat(p.stock_minimo) || 0) : Math.round(parseFloat(p.stock_minimo) || 0);
  const stockActual = isGranel ? (parseFloat(p.stock_actual) || 0) : Math.round(parseFloat(p.stock_actual) || 0);
  const category = (p.category || p.categoria || '').trim().toUpperCase();
  const barcode = (p.barcode || p.codigo_barras_clave || '').trim();
  const description = (p.description || p.descripcion || '').trim();
  const prodId = parseInt(p.id) || 0;
  const cantMayorista = p.cantidad_mayorista !== undefined && p.cantidad_mayorista !== null && !isNaN(parseInt(p.cantidad_mayorista)) ? Math.max(0, parseInt(p.cantidad_mayorista)) : 0;

  if (usePostgres) {
    try {
      const res = await pool.query(
        `UPDATE Productos 
         SET codigo_barras_clave = $1, descripcion = $2, categoria = $3, stock_minimo = $4, precio_costo_usd = $5, precio_detalle_usd = $6, precio_mayor_usd = $7, precio_bulto_usd = $8, cantidad_mayorista = $9, cant_bulto = $10, ganancia_detalle = $11, ganancia_mayor = $12, ganancia_bulto = $13, fijar_margen = $14, exento_impuesto = $15, imagen_url = $16, estado = $17, a_granel = $18, fecha_vencimiento = $19, porcentaje_impuesto = $20, stock_actual = $21, es_combo = COALESCE($22, es_combo),
             etiqueta_mayor = COALESCE($23, etiqueta_mayor), imagen_mayor_url = COALESCE($24, imagen_mayor_url), etiqueta_bulto = COALESCE($25, etiqueta_bulto), imagen_bulto_url = COALESCE($26, imagen_bulto_url), preguntar_presentacion = COALESCE($27, preguntar_presentacion), usar_margen_sugerido = COALESCE($28, usar_margen_sugerido)
         WHERE id = $29 RETURNING *`,
        [barcode, description, category, stockMinimo, parseFloat(p.precio_costo_usd) || 0, parseFloat(p.precio_detalle_usd) || 0, parseFloat(p.precio_mayor_usd) || 0, parseFloat(p.precio_bulto_usd) || 0, cantMayorista, parseInt(p.cant_bulto) || 0, parseFloat(p.ganancia_detalle) || 0, parseFloat(p.ganancia_mayor) || 0, parseFloat(p.ganancia_bulto) || 0, !!p.fijar_margen, !!p.exento_impuesto, p.imagen_url || '', p.estado || 'Activo', isGranel, p.fecha_vencimiento || null, parseFloat(p.porcentaje_impuesto || 0), stockActual, p.es_combo !== undefined ? !!p.es_combo : null, p.etiqueta_mayor !== undefined ? String(p.etiqueta_mayor || '').trim() : null, p.imagen_mayor_url !== undefined ? String(p.imagen_mayor_url || '') : null, p.etiqueta_bulto !== undefined ? String(p.etiqueta_bulto || '').trim() : null, p.imagen_bulto_url !== undefined ? String(p.imagen_bulto_url || '') : null, p.preguntar_presentacion !== undefined ? !!p.preguntar_presentacion : null, p.usar_margen_sugerido !== undefined ? !!p.usar_margen_sugerido : null, prodId]
      );
      if (res.rowCount > 0) {
        const r = res.rows[0];
        return {
          ...p,
          id: r.id,
          barcode: r.codigo_barras_clave,
          description: r.descripcion,
          category: r.categoria || '',
          stock_actual: parseFloat(r.stock_actual),
          stock_minimo: parseFloat(r.stock_minimo),
          precio_costo_usd: parseFloat(r.precio_costo_usd),
          precio_detalle_usd: parseFloat(r.precio_detalle_usd),
          precio_mayor_usd: parseFloat(r.precio_mayor_usd),
          precio_bulto_usd: parseFloat(r.precio_bulto_usd || 0),
          cantidad_mayorista: r.cantidad_mayorista !== null && r.cantidad_mayorista !== undefined ? Math.max(0, parseInt(r.cantidad_mayorista, 10) || 0) : 0,
          cant_bulto: parseInt(r.cant_bulto || 0),
          ganancia_detalle: parseFloat(r.ganancia_detalle || 0),
          ganancia_mayor: parseFloat(r.ganancia_mayor || 0),
          ganancia_bulto: parseFloat(r.ganancia_bulto || 0),
          fijar_margen: !!r.fijar_margen,
          usar_margen_sugerido: !!r.usar_margen_sugerido,
          exento_impuesto: !!r.exento_impuesto,
          porcentaje_impuesto: parseFloat(r.porcentaje_impuesto || 0),
          a_granel: !!r.a_granel,
          fecha_vencimiento: r.fecha_vencimiento || undefined,
          imagen_url: r.imagen_url || '',
          etiqueta_mayor: r.etiqueta_mayor || '',
          imagen_mayor_url: r.imagen_mayor_url || '',
          etiqueta_bulto: r.etiqueta_bulto || '',
          imagen_bulto_url: r.imagen_bulto_url || '',
          preguntar_presentacion: !!r.preguntar_presentacion,
          estado: r.estado || 'Activo'
        };
      }
    } catch (err) {
      console.error('Error en updateProduct (Postgres):', err.message);
      throw err;
    }
  }
  const products = readJsonFile('products.json', mockProducts);
  const duplicate = barcode ? products.find(item => String(item.id) !== String(prodId) && String(item.id) !== String(p.id) && (item.barcode || item.codigo_barras_clave || '').trim().toUpperCase() === barcode.toUpperCase()) : null;
  if (duplicate) {
    const err = new Error(`Ya existe otro producto registrado con la clave o código '${barcode}'`);
    err.code = '23505';
    throw err;
  }
  const idx = products.findIndex(item => String(item.id) === String(prodId) || String(item.id) === String(p.id));
  if (idx !== -1) {
    products[idx] = { ...products[idx], ...p, category, barcode, description, stock_minimo: stockMinimo, stock_actual: stockActual };
    writeJsonFile('products.json', products);
    return products[idx];
  }
  return null;
}

export async function updateProductStock(prodId, stockActual) {
  let isGranel = false;
  if (usePostgres) {
    try {
      const prodRes = await pool.query('SELECT a_granel FROM Productos WHERE id = $1', [prodId]);
      if (prodRes.rows.length > 0) {
        isGranel = !!prodRes.rows[0].a_granel;
      }
      const finalStock = isGranel ? stockActual : Math.round(stockActual);
      await pool.query(
        "UPDATE Productos SET stock_actual = $1, estado = CASE WHEN $1::numeric > 0 THEN 'Activo' ELSE estado END WHERE id = $2",
        [finalStock, prodId]
      );

      // Si este producto es ingrediente de algún combo, recalcular de inmediato el stock virtual de los combos padre
      try {
        const parentCombos = await pool.query(
          'SELECT DISTINCT producto_padre_id FROM Combos_Recetas WHERE producto_hijo_id = $1',
          [prodId]
        );
        for (const r of parentCombos.rows) {
          const padreId = r.producto_padre_id;
          const recalcRes = await pool.query(
            `SELECT MIN(FLOOR(p.stock_actual / c.cantidad)) AS virtual_stock
             FROM Combos_Recetas c
             JOIN Productos p ON c.producto_hijo_id = p.id
             WHERE c.producto_padre_id = $1 AND c.cantidad > 0`,
            [padreId]
          );
          const newVirtual = Math.max(0, parseFloat(recalcRes.rows[0]?.virtual_stock || 0));
          await pool.query('UPDATE Productos SET stock_actual = $1 WHERE id = $2', [newVirtual, padreId]);
        }
      } catch (comboErr) {
        console.warn('⚠️ No se pudo recalcular combos padre tras actualizar stock:', comboErr.message);
      }

      return true;
    } catch (err) {
      console.error('Error en updateProductStock (Postgres):', err.message);
    }
  }
  const products = readJsonFile('products.json', mockProducts);
  const idx = products.findIndex(p => p.id === prodId);
  if (idx !== -1) {
    isGranel = !!products[idx].a_granel;
    const finalStock = isGranel ? stockActual : Math.round(stockActual);
    products[idx].stock_actual = finalStock;
    if (finalStock > 0 && products[idx].estado === 'Inactivo') {
      products[idx].estado = 'Activo';
    }
    writeJsonFile('products.json', products);
    return true;
  }
  return false;
}

export async function updateProductStockBulk(updates) {
  if (!Array.isArray(updates) || updates.length === 0) return true;
  if (usePostgres) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const touchedProductIds = [];
      for (const update of updates) {
        const prodRes = await client.query('SELECT a_granel FROM Productos WHERE id = $1', [update.prodId]);
        let isGranel = false;
        if (prodRes.rows.length > 0) {
          isGranel = !!prodRes.rows[0].a_granel;
        }
        const finalStock = isGranel ? update.stock_actual : Math.round(update.stock_actual);
        await client.query(
          "UPDATE Productos SET stock_actual = $1, estado = CASE WHEN $1::numeric > 0 THEN 'Activo' ELSE estado END WHERE id = $2",
          [finalStock, update.prodId]
        );
        touchedProductIds.push(update.prodId);
      }

      // Recalcular combos que contengan los productos modificados
      if (touchedProductIds.length > 0) {
        try {
          const parentCombos = await client.query(
            'SELECT DISTINCT producto_padre_id FROM Combos_Recetas WHERE producto_hijo_id = ANY($1)',
            [touchedProductIds]
          );
          for (const r of parentCombos.rows) {
            const padreId = r.producto_padre_id;
            const recalcRes = await client.query(
              `SELECT MIN(FLOOR(p.stock_actual / c.cantidad)) AS virtual_stock
               FROM Combos_Recetas c
               JOIN Productos p ON c.producto_hijo_id = p.id
               WHERE c.producto_padre_id = $1 AND c.cantidad > 0`,
              [padreId]
            );
            const newVirtual = Math.max(0, parseFloat(recalcRes.rows[0]?.virtual_stock || 0));
            await client.query('UPDATE Productos SET stock_actual = $1 WHERE id = $2', [newVirtual, padreId]);
          }
        } catch (cErr) {
          console.warn('⚠️ Error recalculando combos en bulk:', cErr.message);
        }
      }

      await client.query('COMMIT');
      return true;
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('Error en updateProductStockBulk (Postgres):', err.message);
      return false;
    } finally {
      client.release();
    }
  }
  const products = readJsonFile('products.json', mockProducts);
  for (const update of updates) {
    const idx = products.findIndex(p => p.id === update.prodId);
    if (idx !== -1) {
      const isGranel = !!products[idx].a_granel;
      products[idx].stock_actual = isGranel ? update.stock_actual : Math.round(update.stock_actual);
    }
  }
  writeJsonFile('products.json', products);
  return true;
}

export async function updateProductPrices(prodId, prices) {
  if (usePostgres) {
    try {
      const gananciaDetalle = prices.ganancia_detalle !== undefined ? parseFloat(prices.ganancia_detalle) || 0 : null;
      const gananciaMayor = prices.ganancia_mayor !== undefined ? parseFloat(prices.ganancia_mayor) || 0 : null;
      const gananciaBulto = prices.ganancia_bulto !== undefined ? parseFloat(prices.ganancia_bulto) || 0 : null;
      const fijarMargen = prices.fijar_margen !== undefined ? !!prices.fijar_margen : null;

      let setClauses = ['precio_costo_usd = $1', 'precio_detalle_usd = $2', 'precio_mayor_usd = $3'];
      let params = [prices.cost, prices.detail, prices.mayor];
      let pIdx = 4;

      if (prices.bulto !== undefined) {
        setClauses.push(`precio_bulto_usd = $${pIdx++}`);
        params.push(parseFloat(prices.bulto) || 0);
      }
      if (gananciaDetalle !== null) {
        setClauses.push(`ganancia_detalle = $${pIdx++}`);
        params.push(gananciaDetalle);
      }
      if (gananciaMayor !== null) {
        setClauses.push(`ganancia_mayor = $${pIdx++}`);
        params.push(gananciaMayor);
      }
      if (gananciaBulto !== null) {
        setClauses.push(`ganancia_bulto = $${pIdx++}`);
        params.push(gananciaBulto);
      }
      if (fijarMargen !== null) {
        setClauses.push(`fijar_margen = $${pIdx++}`);
        params.push(fijarMargen);
      }
      if (prices.usar_margen_sugerido !== undefined) {
        setClauses.push(`usar_margen_sugerido = $${pIdx++}`);
        params.push(!!prices.usar_margen_sugerido);
      }

      params.push(prodId);
      await pool.query(
        `UPDATE Productos SET ${setClauses.join(', ')} WHERE id = $${pIdx}`,
        params
      );
      return true;
    } catch (err) {
      console.error('Error en updateProductPrices (Postgres):', err.message);
    }
  }
  const products = readJsonFile('products.json', mockProducts);
  const idx = products.findIndex(p => p.id === prodId);
  if (idx !== -1) {
    products[idx].precio_costo_usd = prices.cost;
    products[idx].precio_detalle_usd = prices.detail;
    products[idx].precio_mayor_usd = prices.mayor;
    if (prices.bulto !== undefined) {
      products[idx].precio_bulto_usd = parseFloat(prices.bulto) || 0;
    }
    if (prices.ganancia_detalle !== undefined) products[idx].ganancia_detalle = parseFloat(prices.ganancia_detalle) || 0;
    if (prices.ganancia_mayor !== undefined) products[idx].ganancia_mayor = parseFloat(prices.ganancia_mayor) || 0;
    if (prices.ganancia_bulto !== undefined) products[idx].ganancia_bulto = parseFloat(prices.ganancia_bulto) || 0;
    if (prices.fijar_margen !== undefined) products[idx].fijar_margen = !!prices.fijar_margen;
    writeJsonFile('products.json', products);
    return true;
  }
  return false;
}

export async function updateProductPricesBulk(updates) {
  if (usePostgres) {
    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      for (const update of updates) {
        if (update.bulto !== undefined) {
          await client.query(
            'UPDATE Productos SET precio_costo_usd = $1, precio_detalle_usd = $2, precio_mayor_usd = $3, precio_bulto_usd = $4 WHERE id = $5',
            [update.cost, update.detail, update.mayor, parseFloat(update.bulto) || 0, update.id]
          );
        } else {
          await client.query(
            'UPDATE Productos SET precio_costo_usd = $1, precio_detalle_usd = $2, precio_mayor_usd = $3 WHERE id = $4',
            [update.cost, update.detail, update.mayor, update.id]
          );
        }
      }
      await client.query('COMMIT');
      return true;
    } catch (err) {
      if (client) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackErr) {
          console.error('Error al hacer ROLLBACK:', rollbackErr.message);
        }
      }
      console.error('Error en updateProductPricesBulk (Postgres):', err.message);
      return false;
    } finally {
      if (client) {
        client.release();
      }
    }
  } else {
    const products = readJsonFile('products.json', mockProducts);
    for (const update of updates) {
      const idx = products.findIndex(p => p.id === update.id);
      if (idx !== -1) {
        products[idx].precio_costo_usd = update.cost;
        products[idx].precio_detalle_usd = update.detail;
        products[idx].precio_mayor_usd = update.mayor;
      }
    }
    writeJsonFile('products.json', products);
    return true;
  }
}

export async function getClients() {
  if (usePostgres) {
    try {
      const res = await pool.query('SELECT * FROM Clientes ORDER BY id ASC');
      let rows = res.rows;

      // Auto-heal: Ensure Consumidor Final (V-00000000) always exists in DB
      const hasGeneric = rows.some(r =>
        (r.cedula_rif && r.cedula_rif.trim().toUpperCase() === 'V-00000000') ||
        (r.nombre && /consumidor\s*final|publico\s*general|público\s*general|cliente\s*ocasional/i.test(r.nombre))
      );

      if (!hasGeneric) {
        try {
          const insertRes = await pool.query(
            `INSERT INTO Clientes (cedula_rif, nombre, telefono, direccion, limite_credito, credito_disponible, porcentaje_descuento, estado, aplica_precio_costo)
             VALUES ('V-00000000', 'CONSUMIDOR FINAL', '', 'LOCAL', 0, 0, 0, 'Activo', false) RETURNING *`
          );
          if (insertRes.rows.length > 0) {
            rows.unshift(insertRes.rows[0]);
          }
        } catch (_) { }
      }

      // Sort so generic client (V-00000000 / Consumidor Final) is ALWAYS at index 0
      rows.sort((a, b) => {
        const aDoc = (a.cedula_rif || '').trim().toUpperCase();
        const bDoc = (b.cedula_rif || '').trim().toUpperCase();
        const aIsGen = aDoc === 'V-00000000' || /consumidor\s*final|publico\s*general|público\s*general/i.test(a.nombre || '');
        const bIsGen = bDoc === 'V-00000000' || /consumidor\s*final|publico\s*general|público\s*general/i.test(b.nombre || '');
        if (aIsGen && !bIsGen) return -1;
        if (!aIsGen && bIsGen) return 1;
        return a.id - b.id;
      });

      return rows.map(r => ({
        id: r.id,
        cedula_rif: r.cedula_rif,
        nombre: r.nombre,
        telefono: r.telefono || '',
        direccion: r.direccion || '',
        limite_credito: parseFloat(r.limite_credito || 0),
        credito_disponible: parseFloat(r.credito_disponible || 0),
        porcentaje_descuento: parseFloat(r.porcentaje_descuento || 0),
        estado: r.estado || 'Activo',
        aplica_precio_costo: !!r.aplica_precio_costo,
        saldo_pendiente: parseFloat(r.limite_credito || 0) - parseFloat(r.credito_disponible || 0)
      }));
    } catch (err) {
      console.error('Error en getClients (Postgres):', err.message);
    }
  }
  const genericClient = { id: 1, cedula_rif: 'V-00000000', nombre: 'Consumidor Final', limite_credito: 0, credito_disponible: 0, porcentaje_descuento: 0, estado: 'Activo' };
  let clients = readJsonFile('clients.json', null);
  if (!clients || clients.length === 0) return [genericClient];
  const hasGeneric = clients.some(c => (c.cedula_rif || '').trim().toUpperCase() === 'V-00000000');
  if (!hasGeneric) {
    clients.unshift(genericClient);
    writeJsonFile('clients.json', clients);
  }
  return clients;
}

export async function saveClient(c) {
  const cedula = (c.cedula_rif || '').trim().toUpperCase();
  const digitsOnly = cedula.replace(/\D/g, '');
  if (digitsOnly.length < 4) {
    throw new Error('La cédula o RIF debe contener al menos 4 dígitos numéricos válidos.');
  }

  const nombre = (c.nombre || '').trim().toUpperCase();
  if (!nombre) {
    throw new Error('El nombre o razón social del cliente es obligatorio.');
  }

  const limiteCred = parseFloat(c.limite_credito) || 0;
  const creditoDisp = c.credito_disponible !== undefined && c.credito_disponible !== null
    ? parseFloat(c.credito_disponible)
    : limiteCred;

  if (usePostgres) {
    try {
      const existing = await pool.query('SELECT id, nombre FROM Clientes WHERE cedula_rif = $1', [cedula]);
      if (existing.rowCount > 0) {
        throw new Error(`Ya existe un cliente registrado con la cédula/RIF ${cedula} (${existing.rows[0].nombre}).`);
      }
      const res = await pool.query(
        `INSERT INTO Clientes (cedula_rif, nombre, telefono, direccion, limite_credito, credito_disponible, porcentaje_descuento, estado, aplica_precio_costo)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [cedula, nombre, c.telefono || '', c.direccion || '', limiteCred, creditoDisp, parseFloat(c.porcentaje_descuento) || 0, c.estado || 'Activo', !!c.aplica_precio_costo]
      );
      return {
        ...c,
        id: res.rows[0].id,
        cedula_rif: cedula,
        nombre: nombre,
        limite_credito: limiteCred,
        credito_disponible: creditoDisp,
        saldo_pendiente: Math.max(0, limiteCred - creditoDisp),
        aplica_precio_costo: !!c.aplica_precio_costo
      };
    } catch (err) {
      console.error('Error en saveClient (Postgres):', err.message);
      throw err;
    }
  }
  let clients = readJsonFile('clients.json', mockClients);
  if (!Array.isArray(clients)) clients = [...mockClients];
  const newClient = {
    ...c,
    id: Date.now(),
    cedula_rif: cedula,
    nombre: nombre,
    limite_credito: limiteCred,
    credito_disponible: creditoDisp,
    saldo_pendiente: Math.max(0, limiteCred - creditoDisp),
    aplica_precio_costo: !!c.aplica_precio_costo
  };
  clients.push(newClient);
  writeJsonFile('clients.json', clients);
  return newClient;
}

export async function saveClientsBulk(clientsArray, mode = 'update') {
  if (!Array.isArray(clientsArray) || clientsArray.length === 0) return [];

  if (usePostgres) {
    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const results = [];
      for (const c of clientsArray) {
        const doc = c.cedula_rif?.trim() || 'V-00000000';
        const name = c.nombre?.trim() || 'CLIENTE S/N';
        const phone = c.telefono?.trim() || '';
        const address = c.direccion?.trim() || '';
        const limit = parseFloat(c.limite_credito || 0);
        const debt = parseFloat(c.saldo_pendiente || 0);
        const avail = Math.max(0, limit - debt);
        const desc = parseFloat(c.porcentaje_descuento || 0);
        const status = c.estado || 'Activo';
        const costo = !!c.aplica_precio_costo;

        const checkRes = await client.query('SELECT id FROM Clientes WHERE LOWER(cedula_rif) = LOWER($1)', [doc]);
        if (checkRes.rowCount > 0) {
          if (mode === 'update') {
            const existingId = checkRes.rows[0].id;
            await client.query(
              `UPDATE Clientes 
               SET nombre = $1, telefono = $2, direccion = $3, limite_credito = $4, credito_disponible = $5, porcentaje_descuento = $6, estado = $7, aplica_precio_costo = $8
               WHERE id = $9`,
              [name, phone, address, limit, avail, desc, status, costo, existingId]
            );
            results.push({ id: existingId, cedula_rif: doc, nombre: name, telefono: phone, direccion: address, limite_credito: limit, credito_disponible: avail, saldo_pendiente: debt, porcentaje_descuento: desc, estado: status, aplica_precio_costo: costo });
          }
        } else {
          const insertRes = await client.query(
            `INSERT INTO Clientes (cedula_rif, nombre, telefono, direccion, limite_credito, credito_disponible, porcentaje_descuento, estado, aplica_precio_costo)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
            [doc, name, phone, address, limit, avail, desc, status, costo]
          );
          results.push({ id: insertRes.rows[0].id, cedula_rif: doc, nombre: name, telefono: phone, direccion: address, limite_credito: limit, credito_disponible: avail, saldo_pendiente: debt, porcentaje_descuento: desc, estado: status, aplica_precio_costo: costo });
        }
      }
      await client.query('COMMIT');
      return results;
    } catch (err) {
      if (client) {
        try { await client.query('ROLLBACK'); } catch (_) { }
      }
      console.error('Error en saveClientsBulk (Postgres):', err.message);
      throw err;
    } finally {
      if (client) client.release();
    }
  }

  // JSON Fallback Storage
  const clients = readJsonFile('clients.json', mockClients);
  const results = [];
  for (const c of clientsArray) {
    const doc = c.cedula_rif?.trim() || 'V-00000000';
    const name = c.nombre?.trim() || 'CLIENTE S/N';
    const phone = c.telefono?.trim() || '';
    const address = c.direccion?.trim() || '';
    const limit = parseFloat(c.limite_credito || 0);
    const debt = parseFloat(c.saldo_pendiente || 0);
    const avail = Math.max(0, limit - debt);
    const desc = parseFloat(c.porcentaje_descuento || 0);
    const status = c.estado || 'Activo';
    const costo = !!c.aplica_precio_costo;

    const idx = clients.findIndex(x => x.cedula_rif?.toLowerCase() === doc.toLowerCase());
    if (idx !== -1) {
      if (mode === 'update') {
        clients[idx] = {
          ...clients[idx],
          nombre: name,
          telefono: phone,
          direccion: address,
          limite_credito: limit,
          credito_disponible: avail,
          saldo_pendiente: debt,
          porcentaje_descuento: desc,
          estado: status,
          aplica_precio_costo: costo
        };
        results.push(clients[idx]);
      }
    } else {
      const newObj = {
        id: Date.now() + Math.floor(Math.random() * 1000),
        cedula_rif: doc,
        nombre: name,
        telefono: phone,
        direccion: address,
        limite_credito: limit,
        credito_disponible: avail,
        saldo_pendiente: debt,
        porcentaje_descuento: desc,
        estado: status,
        aplica_precio_costo: costo
      };
      clients.push(newObj);
      results.push(newObj);
    }
  }
  writeJsonFile('clients.json', clients);
  return results;
}



export async function getAbonos() {
  if (usePostgres) {
    try {
      const res = await pool.query(`
        SELECT a.id, a.cliente_id, a.monto_usd, a.monto_ves, a.metodo_pago, a.banco_emisor, a.numero_referencia as referencia, a.observacion, a.fecha, c.nombre, c.cedula_rif
        FROM Abonos a
        LEFT JOIN Clientes c ON a.cliente_id = c.id
        ORDER BY a.id DESC
      `);
      if (res.rows.length > 0) {
        let fallbackTasa = 36.30;
        try {
          const tRes = await pool.query("SELECT tasa_cobro FROM Tasas_Cambio ORDER BY id DESC LIMIT 1");
          if (tRes.rowCount > 0 && parseFloat(tRes.rows[0].tasa_cobro || '0') > 0) {
            fallbackTasa = parseFloat(tRes.rows[0].tasa_cobro);
          }
        } catch (_) {}

        return res.rows.map(r => {
          let mUsd = parseFloat(r.monto_usd || '0');
          const mVes = parseFloat(r.monto_ves || '0');
          if (mUsd <= 0.0001 && mVes > 0) {
            mUsd = parseFloat((mVes / fallbackTasa).toFixed(2));
          }
          return {
            ...r,
            monto: mUsd,
            monto_usd: mUsd,
            monto_ves: mVes,
            metodo_pago: r.metodo_pago || 'Efectivo$',
            fecha: r.fecha ? getLocalISODateString(r.fecha) : getLocalISODateString()
          };
        });
      }
    } catch (err) {
      console.error('Error en getAbonos (Postgres):', err.message);
    }
  }
  return readJsonFile('abonos.json', []);
}

export async function registerAbono(clientId, montoUsd, montoVes, metodoPago = 'Efectivo$', referencia = '', observacion = '', usuarioId = null, options = {}) {
  const { client_uuid: incomingUuid = null, terminal = null, _fromWalFlush = false } = options || {};
  const clientUuid = (incomingUuid && String(incomingUuid).trim()) || crypto.randomUUID();
  let clientNombre = '';
  let clientDoc = '';
  const parsedId = parseInt(clientId) || 0;
  const numUsd = parseFloat(montoUsd || '0');
  const numVes = parseFloat(montoVes || '0');

  if (usePostgres && pgHealth.connected && pool) {
    try {
      // Idempotencia: si este abono ya fue procesado anteriormente por WAL, no duplicar
      if (incomingUuid) {
        const dupRes = await pool.query('SELECT id FROM Abonos WHERE client_uuid = $1 LIMIT 1', [clientUuid]);
        if (dupRes.rowCount > 0) {
          console.log(`🛡️ [Abonos] Abono idempotente ya registrado (${clientUuid}).`);
          return true;
        }
      }

      const res = await pool.query(
        'SELECT id, nombre, cedula_rif, limite_credito, credito_disponible FROM Clientes WHERE id = $1 OR CAST(id AS TEXT) = $2 OR cedula_rif = $2 LIMIT 1',
        [parsedId, String(clientId)]
      );
      if (res.rowCount > 0) {
        const client = res.rows[0];
        const realClientId = client.id;
        clientNombre = client.nombre;
        clientDoc = client.cedula_rif;

        // Calculate USD equivalency for credit availability if paid in VES
        let amountUSD = numUsd;
        if (amountUSD <= 0 && numVes > 0) {
          const tasaRes = await pool.query("SELECT tasa_cobro FROM Tasas_Cambio ORDER BY id DESC LIMIT 1");
          const tasa = (tasaRes.rowCount > 0 && parseFloat(tasaRes.rows[0].tasa_cobro || '0') > 0) ? parseFloat(tasaRes.rows[0].tasa_cobro) : 36.30;
          amountUSD = parseFloat((numVes / tasa).toFixed(2));
        }

        if (amountUSD > 0) {
          const nextCredito = Math.min(parseFloat(client.limite_credito || '0'), parseFloat(client.credito_disponible || '0') + amountUSD);
          await pool.query('UPDATE Clientes SET credito_disponible = $1 WHERE id = $2', [nextCredito, realClientId]);
        }

        // Determine active caja_id for this abono strictly for this user
        let abonoCajaId = null;
        try {
          if (usuarioId && usuarioId > 0) {
            const sysConfig = await getCompanyConfig();
            const compartirApertura = sysConfig.compartir_apertura_caja !== false;
            let abonoCajaRes;
            if (compartirApertura) {
              abonoCajaRes = await pool.query(
                "SELECT id FROM Cajas_Apertura_Cierre WHERE estatus = 'Abierta' AND usuario_id = $1 ORDER BY id DESC LIMIT 1",
                [usuarioId]
              );
            } else {
              abonoCajaRes = await pool.query(
                "SELECT id FROM Cajas_Apertura_Cierre WHERE estatus = 'Abierta' AND usuario_id = $1 AND (estacion_nombre = $2 OR $2 IS NULL) ORDER BY id DESC LIMIT 1",
                [usuarioId, terminal || null]
              );
            }
            if (abonoCajaRes && abonoCajaRes.rowCount > 0) abonoCajaId = abonoCajaRes.rows[0].id;
          }
        } catch (_) { }

        try {
          await pool.query(
            `INSERT INTO Abonos (cliente_id, usuario_id, caja_id, monto_usd, monto_ves, metodo_pago, numero_referencia, observacion, client_uuid, fecha)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CURRENT_TIMESTAMP)`,
            [realClientId, usuarioId || null, abonoCajaId, amountUSD, numVes, metodoPago, referencia || null, observacion || null, clientUuid]
          );
          console.log(`✅ [Abonos] Abono registrado en PostgreSQL — Cliente: ${clientNombre} (ID ${realClientId}) | $${amountUSD} / Bs ${numVes} | Método: ${metodoPago}`);
        } catch (dbErr) {
          if (isPgConnectionError(dbErr)) throw dbErr;
          console.error('❌ Error al insertar abono en tabla Abonos:', dbErr.message);
        }

        try {
          if (abonoCajaId) {
            await pool.query(
              `INSERT INTO Movimientos_Caja (caja_id, tipo, descripcion, monto_usd, monto_ves, fecha)
               VALUES ($1, 'Entrada', $2, $3, $4, CURRENT_TIMESTAMP)`,
              [abonoCajaId, `Abono de Crédito Cliente: ${clientNombre} (${metodoPago})`, numUsd, numVes]
            );
          }
        } catch (movErr) {
          console.error('⚠️ Error al registrar movimiento de abono:', movErr.message);
        }

        // Sync to JSON store
        const abonos = readJsonFile('abonos.json', []);
        abonos.push({
          id: Date.now(),
          cliente_id: realClientId,
          nombre: clientNombre,
          cedula_rif: clientDoc,
          monto: montoUsd || 0,
          monto_ves: montoVes || 0,
          metodo_pago: metodoPago,
          referencia: referencia || undefined,
          observacion: observacion || undefined,
          fecha: getLocalISODateString()
        });
        writeJsonFile('abonos.json', abonos);
        return true;
      } else {
        console.warn(`⚠️ [Abonos] Cliente no encontrado en PostgreSQL con ID/Cédula: ${clientId}`);
        return false;
      }
    } catch (err) {
      if (isPgConnectionError(err)) {
        markPostgresDegraded(err);
        if (_fromWalFlush) throw err;
        return enqueuePendingTx('abono', {
          clientId, montoUsd: numUsd, montoVes: numVes, metodoPago,
          referencia, observacion, usuarioId, terminal, client_uuid: clientUuid
        });
      }
      console.error('Error en registerAbono (Postgres):', err.message);
      return false;
    }
  }

  // PostgreSQL temporalmente desconectado -> resguardar abono en cola WAL para subida automática
  if (!_fromWalFlush && isPostgresConfigured) {
    return enqueuePendingTx('abono', {
      clientId, montoUsd: numUsd, montoVes: numVes, metodoPago,
      referencia, observacion, usuarioId, terminal, client_uuid: clientUuid
    });
  }
  if (_fromWalFlush) {
    throw new Error('PostgreSQL no conectado durante drenado WAL de abono');
  }
  return false;
}

export async function updateClient(id, c) {
  if (usePostgres) {
    try {
      const currentRes = await pool.query('SELECT limite_credito, credito_disponible FROM Clientes WHERE id = $1', [id]);
      let newCredito = parseFloat(c.limite_credito);
      if (currentRes.rowCount > 0) {
        const current = currentRes.rows[0];
        const oldLimit = parseFloat(current.limite_credito);
        const oldAvail = parseFloat(current.credito_disponible);
        const debt = oldLimit - oldAvail;
        newCredito = Math.max(0, parseFloat(c.limite_credito) - debt);
      }

      const res = await pool.query(
        `UPDATE Clientes SET 
          cedula_rif = $1, 
          nombre = $2, 
          telefono = $3, 
          direccion = $4, 
          limite_credito = $5, 
          credito_disponible = $6, 
          porcentaje_descuento = $7, 
          estado = $8,
          aplica_precio_costo = $9
         WHERE id = $10 RETURNING *`,
        [c.cedula_rif, c.nombre, c.telefono, c.direccion, parseFloat(c.limite_credito), newCredito, parseFloat(c.porcentaje_descuento), c.estado || 'Activo', !!c.aplica_precio_costo, id]
      );

      if (res.rowCount > 0) {
        const r = res.rows[0];
        return {
          id: r.id,
          cedula_rif: r.cedula_rif,
          nombre: r.nombre,
          telefono: r.telefono || '',
          direccion: r.direccion || '',
          limite_credito: parseFloat(r.limite_credito),
          credito_disponible: parseFloat(r.credito_disponible),
          porcentaje_descuento: parseFloat(r.porcentaje_descuento),
          estado: r.estado,
          aplica_precio_costo: !!r.aplica_precio_costo,
          saldo_pendiente: parseFloat(r.limite_credito) - parseFloat(r.credito_disponible)
        };
      }
    } catch (err) {
      console.error('Error en updateClient (Postgres):', err.message);
      throw err;
    }
  }

  const clients = readJsonFile('clients.json', mockClients);
  const idx = clients.findIndex(client => client.id === parseInt(id) || client.id === id);
  if (idx !== -1) {
    const current = clients[idx];
    const debt = current.saldo_pendiente || 0;
    const newLimit = parseFloat(c.limite_credito);
    const newAvail = Math.max(0, newLimit - debt);

    clients[idx] = {
      ...current,
      cedula_rif: c.cedula_rif,
      nombre: c.nombre,
      telefono: c.telefono || '',
      direccion: c.direccion || '',
      limite_credito: newLimit,
      credito_disponible: newAvail,
      porcentaje_descuento: parseFloat(c.porcentaje_descuento),
      estado: c.estado || 'Activo',
      aplica_precio_costo: !!c.aplica_precio_costo,
      saldo_pendiente: debt
    };
    writeJsonFile('clients.json', clients);
    return clients[idx];
  }
  return null;
}

export async function deleteClient(id) {
  if (usePostgres) {
    try {
      const currentRes = await pool.query('SELECT limite_credito, credito_disponible FROM Clientes WHERE id = $1', [id]);
      if (currentRes.rowCount > 0) {
        const current = currentRes.rows[0];
        const debt = parseFloat(current.limite_credito) - parseFloat(current.credito_disponible);
        if (debt > 0.01) {
          throw new Error('No se puede eliminar un cliente con deuda pendiente.');
        }
      }

      // Update any Ventas that refer to this client to reference the generic client
      const genericRes = await pool.query("SELECT id FROM Clientes WHERE cedula_rif = 'V-00000000' LIMIT 1");
      if (genericRes.rowCount > 0) {
        const genericId = genericRes.rows[0].id;
        await pool.query('UPDATE Ventas SET cliente_id = $1 WHERE cliente_id = $2', [genericId, id]);
      }

      const res = await pool.query('DELETE FROM Clientes WHERE id = $1 RETURNING id', [id]);
      return res.rowCount > 0;
    } catch (err) {
      console.error('Error en deleteClient (Postgres):', err.message);
      throw err;
    }
  }

  const clients = readJsonFile('clients.json', mockClients);
  const idx = clients.findIndex(client => client.id === parseInt(id) || client.id === id);
  if (idx !== -1) {
    const current = clients[idx];
    const debt = current.saldo_pendiente || 0;
    if (debt > 0.01) {
      throw new Error('No se puede eliminar un cliente con deuda pendiente.');
    }
    clients.splice(idx, 1);
    writeJsonFile('clients.json', clients);
    return true;
  }
  return false;
}


// --- USER & ROLE CRUD & DATABASE MANAGEMENT FUNCTIONS ---

const FULL_ADMIN_PERMISSIONS = {
  caja: { ver: true, crear: true, editar: true, eliminar: true, admin: true, emitir_no_fiscal: true },
  inventario: { ver: true, crear: true, editar: true, eliminar: true, admin: true, ver_costos: true },
  ventas: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
  clientes: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
  proveedores: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
  inversiones: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
  documentos: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
  tasa: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
  config: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
  movil: { ver: true, crear: true, editar: true, eliminar: true, admin: true }
};

export async function saveUser(u) {
  if (u.rol?.toLowerCase() === 'administrador' || u.usuario?.toLowerCase() === 'admin') {
    const existingUsers = await getUsers();
    const hasAdmin = existingUsers.some(x => x.usuario?.toLowerCase() === 'admin');
    if (hasAdmin) {
      throw new Error('El rol ADMINISTRADOR es exclusivo del usuario principal "admin". No se pueden registrar administradores adicionales.');
    }
    u.permisos = FULL_ADMIN_PERMISSIONS;
  }
  const permsStr = JSON.stringify(u.permisos || {});
  let huellasList = Array.isArray(u.huellas) ? u.huellas : [];
  if (huellasList.length === 0 && u.huella_template) {
    huellasList = [{
      dedo: u.huella_dedo || 'Índice Derecho',
      template: u.huella_template,
      fecha: u.huella_fecha || new Date().toISOString()
    }];
  }
  const primaryPrint = huellasList[0] || null;
  const primaryTemplate = u.huella_template || primaryPrint?.template || null;
  const primaryDedo = u.huella_dedo || primaryPrint?.dedo || null;
  const primaryFecha = u.huella_fecha || primaryPrint?.fecha || null;

  if (usePostgres) {
    try {
      await pool.query("SELECT setval(pg_get_serial_sequence('Usuarios', 'id'), COALESCE((SELECT MAX(id) FROM Usuarios), 1))");
      const res = await pool.query(
        'INSERT INTO Usuarios (usuario, nombre, rol, estado, clave, permisos, huella_template, huella_dedo, huella_fecha, huellas) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb) RETURNING *',
        [u.usuario, u.nombre, u.rol, u.estado || 'Activo', u.clave || '', permsStr, primaryTemplate, primaryDedo, primaryFecha, JSON.stringify(huellasList)]
      );
      if (res.rowCount > 0) {
        const r = res.rows[0];
        let resHuellas = [];
        if (Array.isArray(r.huellas)) resHuellas = r.huellas;
        else if (typeof r.huellas === 'string') {
          try { resHuellas = JSON.parse(r.huellas); } catch (_) { resHuellas = []; }
        }
        return {
          id: r.id,
          usuario: r.usuario,
          nombre: r.nombre,
          rol: r.rol,
          estado: r.estado,
          clave: r.clave,
          huella_template: r.huella_template || null,
          huella_dedo: r.huella_dedo || null,
          huella_fecha: r.huella_fecha || null,
          huellas: resHuellas,
          permisos: r.permisos ? (typeof r.permisos === 'string' ? JSON.parse(r.permisos) : r.permisos) : null
        };
      }
    } catch (err) {
      console.error('Error en saveUser (Postgres):', err.message);
      throw err;
    }
  }
  let users = readJsonFile('users.json', mockUsers);
  if (!Array.isArray(users)) users = [...mockUsers];
  const newUser = {
    id: Date.now(),
    usuario: u.usuario,
    nombre: u.nombre,
    rol: u.rol,
    estado: u.estado || 'Activo',
    clave: u.clave || 'admin*',
    huella_template: primaryTemplate,
    huella_dedo: primaryDedo,
    huella_fecha: primaryFecha,
    huellas: huellasList,
    permisos: u.permisos
  };
  users.push(newUser);
  writeJsonFile('users.json', users);
  return newUser;
}

export async function updateUser(id, u) {
  if (u.usuario?.toLowerCase() === 'admin' || u.rol?.toLowerCase() === 'administrador') {
    u.permisos = FULL_ADMIN_PERMISSIONS;
  }
  const permsStr = JSON.stringify(u.permisos || {});

  let huellasToUpdate = null;
  let primaryTemplate = u.huella_template;
  let primaryDedo = u.huella_dedo;
  let primaryFecha = u.huella_fecha;

  if (u.huellas !== undefined) {
    huellasToUpdate = Array.isArray(u.huellas) ? u.huellas : [];
    if (huellasToUpdate.length > 0) {
      if (primaryTemplate === undefined) primaryTemplate = huellasToUpdate[0].template;
      if (primaryDedo === undefined) primaryDedo = huellasToUpdate[0].dedo;
      if (primaryFecha === undefined) primaryFecha = huellasToUpdate[0].fecha;
    } else {
      if (primaryTemplate === undefined) primaryTemplate = null;
      if (primaryDedo === undefined) primaryDedo = null;
      if (primaryFecha === undefined) primaryFecha = null;
    }
  }

  if (usePostgres) {
    try {
      const res = await pool.query(
        `UPDATE Usuarios SET 
           usuario = $1, 
           nombre = $2, 
           rol = $3, 
           estado = $4, 
           clave = $5, 
           permisos = $6, 
           huella_template = (CASE WHEN $7::text = '__CLEAR__' THEN NULL WHEN $7::text IS NOT NULL THEN $7 ELSE huella_template END), 
           huella_dedo = (CASE WHEN $8::text = '__CLEAR__' THEN NULL WHEN $8::text IS NOT NULL THEN $8 ELSE huella_dedo END), 
           huella_fecha = (CASE WHEN $9::text = '__CLEAR__' THEN NULL WHEN $9::text IS NOT NULL THEN $9 ELSE huella_fecha END),
           huellas = (CASE WHEN $10::text IS NOT NULL THEN $10::jsonb ELSE huellas END)
         WHERE id = $11 RETURNING *`,
        [
          u.usuario,
          u.nombre,
          u.rol,
          u.estado,
          u.clave,
          permsStr,
          primaryTemplate === null ? '__CLEAR__' : (primaryTemplate || null),
          primaryDedo === null ? '__CLEAR__' : (primaryDedo || null),
          primaryFecha === null ? '__CLEAR__' : (primaryFecha || null),
          huellasToUpdate !== null ? JSON.stringify(huellasToUpdate) : null,
          id
        ]
      );
      if (res.rowCount > 0) {
        const r = res.rows[0];
        let resHuellas = [];
        if (Array.isArray(r.huellas)) resHuellas = r.huellas;
        else if (typeof r.huellas === 'string') {
          try { resHuellas = JSON.parse(r.huellas); } catch (_) { resHuellas = []; }
        }
        return {
          id: r.id,
          usuario: r.usuario,
          nombre: r.nombre,
          rol: r.rol,
          estado: r.estado,
          clave: r.clave,
          huella_template: r.huella_template || null,
          huella_dedo: r.huella_dedo || null,
          huella_fecha: r.huella_fecha || null,
          huellas: resHuellas,
          permisos: r.permisos ? (typeof r.permisos === 'string' ? JSON.parse(r.permisos) : r.permisos) : null
        };
      }
    } catch (err) {
      console.error('Error en updateUser (Postgres):', err.message);
      throw err;
    }
  }
  const users = readJsonFile('users.json', mockUsers);
  const idx = users.findIndex(user => user.id === parseInt(id) || user.id === id);
  if (idx !== -1) {
    users[idx] = {
      ...users[idx],
      usuario: u.usuario,
      nombre: u.nombre,
      rol: u.rol,
      estado: u.estado,
      clave: u.clave,
      huella_template: primaryTemplate !== undefined ? primaryTemplate : users[idx].huella_template,
      huella_dedo: primaryDedo !== undefined ? primaryDedo : users[idx].huella_dedo,
      huella_fecha: primaryFecha !== undefined ? primaryFecha : users[idx].huella_fecha,
      huellas: huellasToUpdate !== null ? huellasToUpdate : (users[idx].huellas || []),
      permisos: u.permisos
    };
    writeJsonFile('users.json', users);
    return users[idx];
  }
  return null;
}

export async function deleteUser(id) {
  if (usePostgres) {
    try {
      const checkRes = await pool.query('SELECT usuario, rol FROM Usuarios WHERE id = $1', [id]);
      if (checkRes.rows.length > 0 && ((checkRes.rows[0].usuario || '').toLowerCase() === 'admin' || (checkRes.rows[0].rol || '').toLowerCase() === 'administrador')) {
        throw new Error('El usuario Administrador está protegido por el sistema contra eliminación.');
      }
      const res = await pool.query('DELETE FROM Usuarios WHERE id = $1 AND LOWER(usuario) <> \'admin\' AND LOWER(rol) <> \'administrador\' RETURNING id', [id]);
      return res.rowCount > 0;
    } catch (err) {
      console.error('Error en deleteUser (Postgres):', err.message);
      throw err;
    }
  }
  const users = readJsonFile('users.json', mockUsers);
  const idx = users.findIndex(user => user.id === parseInt(id) || user.id === id);
  if (idx !== -1) {
    if ((users[idx].usuario || '').toLowerCase() === 'admin' || (users[idx].rol || '').toLowerCase() === 'administrador') {
      throw new Error('El usuario Administrador está protegido por el sistema contra eliminación.');
    }
    users.splice(idx, 1);
    writeJsonFile('users.json', users);
    return true;
  }
  return false;
}

export async function getRoles() {
  const defaultRoles = [
    {
      id: 1,
      nombre: "Administrador",
      permisos: {
        caja: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        inventario: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        ventas: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        clientes: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        proveedores: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        inversiones: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        documentos: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        tasa: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        config: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        movil: { ver: true, crear: true, editar: true, eliminar: true, admin: true }
      }
    },
    {
      id: 2,
      nombre: "Cajero / Vendedor",
      permisos: {
        caja: { ver: true, crear: true, editar: true, eliminar: false, admin: false },
        inventario: { ver: true, crear: false, editar: false, eliminar: false, admin: false },
        ventas: { ver: true, crear: false, editar: false, eliminar: false, admin: false },
        clientes: { ver: true, crear: true, editar: true, eliminar: false, admin: false },
        tasa: { ver: true, crear: false, editar: false, eliminar: false, admin: false },
        config: { ver: false, crear: false, editar: false, eliminar: false, admin: false }
      }
    }
  ];
  if (usePostgres) {
    try {
      const res = await pool.query('SELECT id, nombre, permisos FROM Roles ORDER BY id ASC');
      if (res.rowCount > 0) {
        return res.rows.map(r => ({
          id: r.id,
          nombre: r.nombre,
          permisos: r.permisos ? (typeof r.permisos === 'string' ? JSON.parse(r.permisos) : r.permisos) : {}
        }));
      } else {
        // Seed default admin role only if Roles table is completely empty
        const adminRole = defaultRoles[0];
        await pool.query(
          'INSERT INTO Roles (nombre, permisos) VALUES ($1, $2)',
          [adminRole.nombre, JSON.stringify(adminRole.permisos)]
        );
        const res2 = await pool.query('SELECT id, nombre, permisos FROM Roles ORDER BY id ASC');
        return res2.rows.map(r => ({
          id: r.id,
          nombre: r.nombre,
          permisos: r.permisos ? (typeof r.permisos === 'string' ? JSON.parse(r.permisos) : r.permisos) : {}
        }));
      }
    } catch (err) {
      console.error('Error en getRoles (Postgres):', err.message);
    }
  }
  const localRoles = readJsonFile('roles.json', null);
  if (!localRoles || localRoles.length === 0) return [defaultRoles[0]];
  return localRoles;
}

export async function saveRole(r) {
  if (r.nombre?.trim().toLowerCase() === 'administrador') {
    const existingRoles = await getRoles();
    const hasAdminRole = existingRoles.some(x => x.nombre?.trim().toLowerCase() === 'administrador');
    if (hasAdminRole) {
      throw new Error('El perfil de rol ADMINISTRADOR es único en el sistema y ya se encuentra registrado.');
    }
    r.permisos = FULL_ADMIN_PERMISSIONS;
  }
  const permsStr = JSON.stringify(r.permisos || {});
  if (usePostgres) {
    try {
      await pool.query("SELECT setval(pg_get_serial_sequence('Roles', 'id'), COALESCE((SELECT MAX(id) FROM Roles), 1))");
      const res = await pool.query(
        'INSERT INTO Roles (nombre, permisos) VALUES ($1, $2) RETURNING *',
        [r.nombre, permsStr]
      );
      if (res.rowCount > 0) {
        const row = res.rows[0];
        return { id: row.id, nombre: row.nombre, permisos: row.permisos ? (typeof row.permisos === 'string' ? JSON.parse(row.permisos) : row.permisos) : {} };
      }
    } catch (err) {
      console.error('Error en saveRole (Postgres):', err.message);
      throw err;
    }
  }
  const roles = await getRoles();
  const newRole = {
    id: Date.now(),
    nombre: r.nombre,
    permisos: r.permisos
  };
  roles.push(newRole);
  writeJsonFile('roles.json', roles);
  return newRole;
}

export async function updateRole(id, r) {
  if (r.nombre?.toLowerCase() === 'administrador') {
    r.permisos = FULL_ADMIN_PERMISSIONS;
  }
  const permsStr = JSON.stringify(r.permisos || {});
  if (usePostgres) {
    try {
      const res = await pool.query(
        'UPDATE Roles SET nombre = $1, permisos = $2 WHERE id = $3 RETURNING *',
        [r.nombre, permsStr, id]
      );
      if (res.rowCount > 0) {
        const row = res.rows[0];
        return { id: row.id, nombre: row.nombre, permisos: row.permisos ? (typeof row.permisos === 'string' ? JSON.parse(row.permisos) : row.permisos) : {} };
      }
    } catch (err) {
      console.error('Error en updateRole (Postgres):', err.message);
      throw err;
    }
  }
  const roles = await getRoles();
  const idx = roles.findIndex(role => role.id === parseInt(id) || role.id === id);
  if (idx !== -1) {
    roles[idx] = {
      ...roles[idx],
      nombre: r.nombre,
      permisos: r.permisos
    };
    writeJsonFile('roles.json', roles);
    return roles[idx];
  }
  return null;
}


export async function deleteRole(id) {
  if (usePostgres) {
    try {
      const res = await pool.query('DELETE FROM Roles WHERE id = $1 RETURNING id', [id]);
      return res.rowCount > 0;
    } catch (err) {
      console.error('Error en deleteRole (Postgres):', err.message);
      throw err;
    }
  }
  const roles = await getRoles();
  const idx = roles.findIndex(role => role.id === parseInt(id) || role.id === id);
  if (idx !== -1) {
    roles.splice(idx, 1);
    writeJsonFile('roles.json', roles);
    return true;
  }
  return false;
}

export async function wipeDatabase(options) {
  const isFullWipe = options.mode === 'all' || (options.wipeInventory && options.wipeSales && options.wipeClients);
  console.log('[DB Wipe] Ejecutando wipeDatabase. Opciones:', options, 'isFullWipe:', isFullWipe, 'usePostgres:', usePostgres);

  if (usePostgres) {
    if (isFullWipe) {
      const fullTables = [
        'Ventas_Detalle',
        'Pagos_Venta',
        'Ventas',
        'Movimientos_Caja',
        'Cajas_Apertura_Cierre',
        'Movimientos_Inventario',
        'Historial_Precios',
        'Productos',
        'Abonos',
        'Accionistas',
        'Inversiones_Accionistas',
        'Tasas_Cambio'
      ];
      for (const t of fullTables) {
        try {
          await pool.query(`TRUNCATE TABLE ${t} RESTART IDENTITY CASCADE`);
          console.log(`[DB Wipe Postgres] Tabla ${t} vaciada exitosamente.`);
        } catch (errT) {
          console.warn(`[DB Wipe Postgres Warning] No se pudo truncar ${t}:`, errT.message);
        }
      }

      try {
        await pool.query("DELETE FROM Clientes WHERE LOWER(cedula_rif) <> 'v-00000000'");
        await pool.query("UPDATE Clientes SET limite_credito = 0, credito_disponible = 0, porcentaje_descuento = 0");
      } catch (errC) { console.warn('[DB Wipe Postgres Warning] Clientes:', errC.message); }

      try {
        await pool.query("DELETE FROM Usuarios WHERE LOWER(usuario) <> 'admin'");
      } catch (errU) { console.warn('[DB Wipe Postgres Warning] Usuarios:', errU.message); }

      try {
        await pool.query("DELETE FROM Roles WHERE LOWER(nombre) <> 'administrador'");
      } catch (errR) { console.warn('[DB Wipe Postgres Warning] Roles:', errR.message); }

      try {
        await pool.query('TRUNCATE TABLE Proveedores, Compras, Compras_Detalle, Pagos_Proveedores, Cotizaciones_Proveedores RESTART IDENTITY CASCADE');
      } catch (errProv) { console.warn('[DB Wipe Postgres Warning] Proveedores:', errProv.message); }

      try {
        await pool.query(`UPDATE Configuracion_Empresa SET 
          rif = '', nombre_comercio = '', direccion = '', telefono = '', 
          correo = '', mensaje_pie_ticket = '', logo_url = '', metodos_pago_activos = '[]'::jsonb`);
      } catch (errCfg) { console.warn('[DB Wipe Postgres Warning] Configuracion_Empresa:', errCfg.message); }

      // Clear JSON files
      writeJsonFile('products.json', []);
      writeJsonFile('movements.json', []);
      writeJsonFile('price-history.json', []);
      writeJsonFile('price_history.json', []);
      writeJsonFile('sales.json', []);
      writeJsonFile('abonos.json', []);
      writeJsonFile('cierres.json', []);
      writeJsonFile('caja_activa.json', { abierta: false, id: null, monto_usd: 0, monto_ves: 0 });
      writeJsonFile('caja_estado.json', { abierta: false, id: null, monto_usd: 0, monto_ves: 0 });
      writeJsonFile('tasa_history.json', []);
      writeJsonFile('tasas.json', []);
      writeJsonFile('accionistas.json', []);
      writeJsonFile('inversiones.json', []);
      writeJsonFile('proveedores.json', []);
      writeJsonFile('compras.json', []);
      writeJsonFile('pagos_proveedores.json', []);
      writeJsonFile('cotizaciones_proveedores.json', []);
      return true;
    }

    if (options.wipeInventory) {
      try { await pool.query('TRUNCATE TABLE Productos, Movimientos_Inventario, Historial_Precios RESTART IDENTITY CASCADE'); } catch (e) { }
      writeJsonFile('products.json', []);
      writeJsonFile('movements.json', []);
      writeJsonFile('price-history.json', []);
      writeJsonFile('price_history.json', []);
    }
    if (options.wipeStock) {
      try {
        await pool.query('UPDATE Productos SET stock_actual = 0');
        await pool.query('TRUNCATE TABLE Movimientos_Inventario RESTART IDENTITY CASCADE');
      } catch (e) { }
      const products = readJsonFile('products.json', []);
      writeJsonFile('products.json', products.map(p => ({ ...p, stock_actual: 0 })));
      writeJsonFile('movements.json', []);
    }
    if (options.wipeSales) {
      try { await pool.query('TRUNCATE TABLE Ventas, Ventas_Detalle, Pagos_Venta, Cajas_Apertura_Cierre, Movimientos_Caja RESTART IDENTITY CASCADE'); } catch (e) { }
      writeJsonFile('sales.json', []);
      writeJsonFile('abonos.json', []);
      writeJsonFile('cierres.json', []);
      writeJsonFile('caja_activa.json', { abierta: false, id: null, monto_usd: 0, monto_ves: 0 });
    }
    if (options.wipeClients) {
      try {
        await pool.query("DELETE FROM Clientes WHERE LOWER(cedula_rif) <> 'v-00000000'");
        await pool.query("UPDATE Clientes SET limite_credito = 0, credito_disponible = 0, porcentaje_descuento = 0");
      } catch (e) { }
      writeJsonFile('clients.json', [{ id: 1, cedula_rif: 'V-00000000', nombre: 'Consumidor Final', limite_credito: 0, credito_disponible: 0, porcentaje_descuento: 0, estado: 'Activo' }]);
    }
    if (options.wipeClientBalancesOnly) {
      try {
        await pool.query("TRUNCATE TABLE Abonos RESTART IDENTITY CASCADE");
        await pool.query("UPDATE Clientes SET credito_disponible = limite_credito");
      } catch (e) { }
      writeJsonFile('abonos.json', []);
    }
    if (options.wipeAccionistas) {
      try { await pool.query('TRUNCATE TABLE Accionistas, Inversiones_Accionistas RESTART IDENTITY CASCADE'); } catch (e) { }
      writeJsonFile('accionistas.json', []);
      writeJsonFile('inversiones.json', []);
    }
    if (options.wipeRatesHistory) {
      try { await pool.query('TRUNCATE TABLE Tasas_Cambio RESTART IDENTITY CASCADE'); } catch (e) { }
      writeJsonFile('tasa_history.json', []);
      writeJsonFile('tasas.json', []);
    }
    return true;
  }

  // JSON Mode
  if (options.wipeInventory || isFullWipe) {
    writeJsonFile('products.json', []);
    writeJsonFile('movements.json', []);
    writeJsonFile('price-history.json', []);
    writeJsonFile('price_history.json', []);
  }
  if (options.wipeStock) {
    const products = readJsonFile('products.json', []);
    const updatedProducts = products.map(p => ({ ...p, stock_actual: 0 }));
    writeJsonFile('products.json', updatedProducts);
    writeJsonFile('movements.json', []);
  }
  if (options.wipeSales || isFullWipe) {
    writeJsonFile('sales.json', []);
    writeJsonFile('abonos.json', []);
    writeJsonFile('cierres.json', []);
    writeJsonFile('movements.json', []);
    writeJsonFile('price-history.json', []);
    writeJsonFile('price_history.json', []);
    writeJsonFile('caja_activa.json', { abierta: false, id: null, monto_usd: 0, monto_ves: 0 });
    writeJsonFile('caja_estado.json', { abierta: false, id: null, monto_usd: 0, monto_ves: 0 });
  }
  if (options.wipeClients || isFullWipe) {
    const genericClient = { id: 1, cedula_rif: 'V-00000000', nombre: 'Consumidor Final', limite_credito: 0, credito_disponible: 0, porcentaje_descuento: 0, estado: 'Activo' };
    writeJsonFile('clients.json', [genericClient]);
  }
  if (options.wipeClientBalancesOnly) {
    writeJsonFile('abonos.json', []);
    const clients = readJsonFile('clients.json', []);
    const updatedClients = clients.map(c => ({
      ...c,
      saldo_pendiente: 0,
      credito_disponible: c.limite_credito || 0
    }));
    writeJsonFile('clients.json', updatedClients);
  }
  if (options.wipeRatesHistory || isFullWipe) {
    writeJsonFile('tasa_history.json', []);
    writeJsonFile('tasas.json', []);
  }
  if (options.wipeAccionistas || isFullWipe) {
    writeJsonFile('accionistas.json', []);
    writeJsonFile('inversiones.json', []);
  }
  if (isFullWipe) {
    // Clear users except admin
    const defaultAdminUser = {
      id: 1,
      usuario: 'admin',
      nombre: 'Administrador',
      rol: 'ADMINISTRADOR',
      estado: 'Activo',
      clave: 'admin*',
      permisos: {
        caja: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        inventario: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        ventas: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        clientes: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        proveedores: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        inversiones: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        documentos: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        tasa: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        config: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        movil: { ver: true, crear: true, editar: true, eliminar: true, admin: true }
      }
    };
    writeJsonFile('users.json', [defaultAdminUser]);

    // Clear perfiles/roles except Administrador
    const defaultAdminRole = {
      id: 1,
      nombre: "Administrador",
      permisos: {
        caja: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        inventario: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        ventas: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        clientes: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        tasa: { ver: true, crear: true, editar: true, eliminar: true, admin: true },
        config: { ver: true, crear: true, editar: true, eliminar: true, admin: true }
      }
    };
    writeJsonFile('roles.json', [defaultAdminRole]);

    // Clear basic and fiscal data
    writeJsonFile('config.json', {
      rif: '',
      nombre_comercio: '',
      direccion: '',
      telefono: '',
      correo: '',
      moneda_base: 'USD',
      mensaje_pie_ticket: '',
      metodos_pago_activos: []
    });
  }
  return true;
}

export async function backupDatabase() {
  const data = {
    config: await getCompanyConfig(),
    users: await getUsers(),
    roles: await getRoles(),
    products: await getProducts(),
    clients: await getClients(),
    sales: await getSales(),
    abonos: await getAbonos(),
    movements: await getMovements(),
    tasas: await getTasaHistory(),
    cierres: await getCierres(),
    priceHistory: await getPriceHistory(),
    accionistas: await getAccionistas(),
    inversiones: await getInversiones(),
    proveedores: await getProveedores(),
    compras: await getCompras(),
    pagosProveedores: await getPagosProveedores(),
    cotizacionesProveedores: await getCotizacionesProveedores(),
    timestamp: new Date().toISOString()
  };

  // Sync disk JSON files so fallback files always match Postgres exactly
  try {
    if (data.config) writeJsonFile('config.json', data.config);
    if (data.users) writeJsonFile('users.json', data.users);
    if (data.roles) writeJsonFile('roles.json', data.roles);
    if (data.products) writeJsonFile('products.json', data.products);
    if (data.clients) writeJsonFile('clients.json', data.clients);
    if (data.sales) writeJsonFile('sales.json', data.sales);
    if (data.abonos) writeJsonFile('abonos.json', data.abonos);
    if (data.movements) writeJsonFile('movements.json', data.movements);
    if (data.tasas) writeJsonFile('tasas.json', data.tasas);
    if (data.cierres) writeJsonFile('cierres.json', data.cierres);
    if (data.priceHistory) writeJsonFile('price_history.json', data.priceHistory);
    if (data.accionistas) writeJsonFile('accionistas.json', data.accionistas);
    if (data.inversiones) writeJsonFile('inversiones.json', data.inversiones);
    if (data.proveedores) writeJsonFile('proveedores.json', data.proveedores);
    if (data.compras) writeJsonFile('compras.json', data.compras);
    if (data.pagosProveedores || data.pagos_proveedores) writeJsonFile('pagos_proveedores.json', data.pagosProveedores || data.pagos_proveedores);
    if (data.cotizacionesProveedores || data.cotizaciones_proveedores) writeJsonFile('cotizaciones_proveedores.json', data.cotizacionesProveedores || data.cotizaciones_proveedores);
  } catch (syncErr) {
    console.warn('⚠️ Error al sincronizar archivos JSON locales durante backup:', syncErr.message);
  }

  return data;
}

export async function restoreCierresToPostgres(cierres) {
  if (!usePostgres || !Array.isArray(cierres) || cierres.length === 0) return;
  try {
    const uRes = await pool.query('SELECT id, nombre, usuario FROM Usuarios');
    const userMap = new Map();
    uRes.rows.forEach(u => {
      if (u.nombre) userMap.set(u.nombre.toLowerCase().trim(), u.id);
      if (u.usuario) userMap.set(u.usuario.toLowerCase().trim(), u.id);
    });
    const defaultUserId = uRes.rows[0]?.id || 1;

    for (const c of cierres) {
      const cId = parseInt(c.id, 10);
      if (isNaN(cId)) continue;
      const uName = (c.usuario || '').toLowerCase().trim();
      const uId = userMap.get(uName) || defaultUserId;
      const fApertura = c.fechaApertura || c.fecha || getLocalISODateString();
      const fCierre = c.fechaCierre || (c.status === 'Cerrada' ? (c.fecha || fApertura) : null);
      const estatus = c.status === 'Abierta' ? 'Abierta' : 'Cerrada';
      const termName = c.terminal || 'CAJA_PRINCIPAL';
      const detalles = typeof c === 'object' ? JSON.stringify(c) : '{}';

      await pool.query(
        `INSERT INTO Cajas_Apertura_Cierre (
          id, usuario_id, estacion_nombre, monto_apertura_usd, monto_apertura_ves,
          fecha_apertura, fecha_cierre, monto_cierre_real_usd, monto_cierre_real_ves,
          monto_cierre_esperado_usd, monto_cierre_esperado_ves, venta_total_usd, utilidad_usd,
          estatus, detalles_json, vuelto_entregado_usd, vuelto_entregado_ves,
          ventas_efectivo_usd, ventas_efectivo_ves, abono_clientes_usd, abono_clientes_ves
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
        ON CONFLICT (id) DO UPDATE SET
          usuario_id = EXCLUDED.usuario_id,
          estacion_nombre = EXCLUDED.estacion_nombre,
          fecha_apertura = EXCLUDED.fecha_apertura,
          fecha_cierre = EXCLUDED.fecha_cierre,
          monto_cierre_real_usd = EXCLUDED.monto_cierre_real_usd,
          monto_cierre_real_ves = EXCLUDED.monto_cierre_real_ves,
          monto_cierre_esperado_usd = EXCLUDED.monto_cierre_esperado_usd,
          monto_cierre_esperado_ves = EXCLUDED.monto_cierre_esperado_ves,
          venta_total_usd = EXCLUDED.venta_total_usd,
          utilidad_usd = EXCLUDED.utilidad_usd,
          estatus = EXCLUDED.estatus,
          detalles_json = EXCLUDED.detalles_json`,
        [
          cId, uId, termName,
          parseFloat(c.aperturaUsd || c.monto_apertura_usd || 0),
          parseFloat(c.aperturaVes || c.monto_apertura_ves || 0),
          fApertura, fCierre,
          parseFloat(c.realUsd || c.monto_cierre_real_usd || 0),
          parseFloat(c.realVes || c.monto_cierre_real_ves || 0),
          parseFloat(c.expectedUsd || c.monto_cierre_esperado_usd || 0),
          parseFloat(c.expectedVes || c.monto_cierre_esperado_ves || 0),
          parseFloat(c.ventaTotalUsd || c.venta_total_usd || 0),
          parseFloat(c.utilidadUsd || c.utilidad_usd || 0),
          estatus, detalles,
          parseFloat(c.vueltosEntregadosUsd || c.vuelto_entregado_usd || 0),
          parseFloat(c.vueltosEntregadosVes || c.vuelto_entregado_ves || 0),
          parseFloat(c.ventasEfectivoUsd || c.ventas_efectivo_usd || 0),
          parseFloat(c.ventasEfectivoVes || c.ventas_efectivo_ves || 0),
          parseFloat(c.abonoClientesUsd || c.abono_clientes_usd || 0),
          parseFloat(c.abonoClientesVes || c.abono_clientes_ves || 0)
        ]
      );
    }
    await pool.query("SELECT setval(pg_get_serial_sequence('Cajas_Apertura_Cierre', 'id'), COALESCE((SELECT MAX(id) FROM Cajas_Apertura_Cierre), 1))");
    console.log(`✅ [Restore] ${cierres.length} cierres de caja restaurados en PostgreSQL.`);
  } catch (err) {
    console.error('Error restaurando cierres en Postgres:', err.message);
  }
}

export async function restoreSalesToPostgres(sales) {
  if (!usePostgres || !Array.isArray(sales) || sales.length === 0) return;
  try {
    const [cRes, uRes, pRes] = await Promise.all([
      pool.query('SELECT id, cedula_rif FROM Clientes'),
      pool.query('SELECT id, nombre, usuario FROM Usuarios'),
      pool.query('SELECT id, codigo_barras_clave FROM Productos')
    ]);

    const clientMap = new Map();
    const clientMapById = new Map();
    cRes.rows.forEach(c => {
      if (c.cedula_rif) clientMap.set(c.cedula_rif.trim().toUpperCase(), c.id);
      clientMapById.set(Number(c.id), c.id);
    });
    const defaultClientId = cRes.rows[0]?.id || 1;

    const userMap = new Map();
    uRes.rows.forEach(u => {
      if (u.nombre) userMap.set(u.nombre.toLowerCase().trim(), u.id);
      if (u.usuario) userMap.set(u.usuario.toLowerCase().trim(), u.id);
    });
    const defaultUserId = uRes.rows[0]?.id || 1;

    const prodMap = new Map();
    pRes.rows.forEach(p => {
      if (p.codigo_barras_clave) prodMap.set(p.codigo_barras_clave.trim(), p.id);
    });
    const defaultProdId = pRes.rows[0]?.id || 1;

    await pool.query('ALTER TABLE IF EXISTS Ventas ALTER COLUMN caja_id DROP NOT NULL').catch(() => { });

    const cajaRes = await pool.query('SELECT id FROM Cajas_Apertura_Cierre');
    const cajaSet = new Set(cajaRes.rows.map(r => Number(r.id)));
    const defaultCajaId = cajaRes.rows[0]?.id ? Number(cajaRes.rows[0].id) : null;

    // Clean existing sales tables for clean restore
    await pool.query('TRUNCATE TABLE Ventas, Ventas_Detalle, Pagos_Venta RESTART IDENTITY CASCADE');

    for (const s of sales) {
      try {
        const sId = parseInt(s.id, 10);
        if (isNaN(sId)) continue;

        const cDoc = (s.client?.cedula_rif || s.clientDoc || '').trim().toUpperCase();
        const rawClientId = parseInt(s.client?.id || s.cliente_id || s.clienteId, 10);
        let clientId = clientMap.get(cDoc);
        if (!clientId && !isNaN(rawClientId) && clientMapById.has(rawClientId)) {
          clientId = clientMapById.get(rawClientId);
        }
        if (!clientId) {
          clientId = defaultClientId;
        }

        const uName = (s.usuario || '').toLowerCase().trim();
        const userId = userMap.get(uName) || defaultUserId;

        const rawCajaId = parseInt(s.caja_id || s.cajaId, 10);
        const cajaId = (!isNaN(rawCajaId) && cajaSet.has(rawCajaId)) ? rawCajaId : defaultCajaId;

        const facturaNro = s.factura_nro || `FAC-${String(sId).padStart(6, '0')}`;
        const tipoDoc = s.tipo_documento || (s.nro_fiscal ? 'FACTURA_FISCAL' : 'NOTA_ENTREGA');
        const estatusFiscal = s.estatus_fiscal || (s.nro_fiscal ? 'EMITIDA' : 'NO_APLICA');
        const fecha = s.fecha || getLocalISODateString();
        const terminal = s.terminal || 'CAJA_PRINCIPAL';

        const subtotal = parseFloat(s.subtotal || s.subtotal_usd || 0) || 0;
        const descuento = parseFloat(s.descuento || s.descuento_usd || 0) || 0;
        const totalUSD = parseFloat(s.totalUSD || s.total_usd || 0) || 0;
        const totalVES = parseFloat(s.totalVES || s.total_ves || 0) || 0;
        const tasaVal = parseFloat(s.tasa_cambio || (totalVES && totalUSD ? totalVES / totalUSD : 1)) || 1.00;

        const vRes = await pool.query(
          `INSERT INTO Ventas (
            id, factura_nro, cliente_id, usuario_id, caja_id, subtotal_usd, descuento_usd,
            total_usd, total_ves, tasa_cambio, con_ticket, fecha, estacion_nombre,
            vuelto_usd, vuelto_ves, tipo_documento, nro_fiscal, serial_fiscal, nro_z,
            estatus_fiscal, base_imponible_usd, iva_usd, exento_usd, igtf_usd, estatus
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
            $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25
          ) ON CONFLICT (id) DO UPDATE SET
            factura_nro = EXCLUDED.factura_nro,
            fecha = EXCLUDED.fecha,
            total_usd = EXCLUDED.total_usd,
            total_ves = EXCLUDED.total_ves
          RETURNING id`,
          [
            sId, facturaNro, clientId, userId, cajaId, subtotal, descuento,
            totalUSD, totalVES, tasaVal, s.con_ticket !== false, fecha, terminal,
            parseFloat(s.vueltoUSD || s.vuelto_usd || 0) || 0, parseFloat(s.vueltoVES || s.vuelto_ves || 0) || 0,
            tipoDoc, s.nro_fiscal || null, s.serial_fiscal || null, s.nro_z || null,
            estatusFiscal,
            parseFloat(s.base_imponible_usd || s.baseImponible || 0) || 0,
            parseFloat(s.iva_usd || s.iva || 0) || 0,
            parseFloat(s.exento_usd || s.exento || 0) || 0,
            parseFloat(s.igtf_usd || s.igtf || 0) || 0,
            s.estatus || 'Procesada'
          ]
        );

        const insertedVentaId = vRes.rows[0].id;

        if (Array.isArray(s.items)) {
          for (const it of s.items) {
            const barcode = (it.product?.barcode || it.product?.codigo_barras_clave || '').trim();
            let prodId = prodMap.get(barcode);
            if (!prodId && it.product?.id) {
              prodId = parseInt(it.product.id, 10);
            }
            if (!prodId) prodId = defaultProdId;

            const qty = Math.abs(parseFloat(it.qty || 1)) || 1;
            const priceUSD = parseFloat(it.precio_unitario_usd || it.priceUSD || 0) || 0;
            const totalUSDItem = parseFloat(it.total_fila_usd || it.totalUSD || (qty * priceUSD)) || 0;

            await pool.query(
              `INSERT INTO Ventas_Detalle (
                venta_id, producto_id, cantidad, precio_unitario_usd, tipo_precio, total_fila_usd
              ) VALUES ($1, $2, $3, $4, $5, $6)`,
              [insertedVentaId, prodId, qty, priceUSD, it.tipo_precio || 'Detal', totalUSDItem]
            );
          }
        }

        if (Array.isArray(s.pagos)) {
          for (const p of s.pagos) {
            await pool.query(
              `INSERT INTO Pagos_Venta (
                venta_id, metodo_pago, monto_entregado_usd, monto_entregado_ves, banco_emisor, numero_referencia
              ) VALUES ($1, $2, $3, $4, $5, $6)`,
              [
                insertedVentaId,
                p.metodo || p.metodo_pago || 'Efectivo$',
                parseFloat(p.monto || p.monto_entregado_usd || 0) || 0,
                parseFloat(p.montoVES || p.monto_entregado_ves || 0) || 0,
                p.banco || p.banco_emisor || '',
                p.referencia || p.numero_referencia || ''
              ]
            );
          }
        }
      } catch (saleErr) {
        console.warn(`⚠️ Error en venta ${s.id || s.factura_nro}:`, saleErr.message);
      }
    }

    await pool.query("SELECT setval(pg_get_serial_sequence('Ventas', 'id'), COALESCE((SELECT MAX(id) FROM Ventas), 1))");
    await pool.query("SELECT setval(pg_get_serial_sequence('Ventas_Detalle', 'id'), COALESCE((SELECT MAX(id) FROM Ventas_Detalle), 1))");
    await pool.query("SELECT setval(pg_get_serial_sequence('Pagos_Venta', 'id'), COALESCE((SELECT MAX(id) FROM Pagos_Venta), 1))");
    await pool.query("SELECT setval('seq_factura', COALESCE((SELECT MAX(CAST(NULLIF(regexp_replace(factura_nro, '\\D', '', 'g'), '') AS INTEGER)) FROM Ventas WHERE factura_nro LIKE 'FAC-%'), 1))");
    console.log(`✅ [Restore] ${sales.length} ventas y transacciones restauradas en PostgreSQL.`);
  } catch (err) {
    console.error('Error restaurando ventas en Postgres:', err.message);
  }
}

export async function restoreAbonosToPostgres(abonos) {
  if (!usePostgres || !Array.isArray(abonos) || abonos.length === 0) return;
  try {
    const cRes = await pool.query('SELECT id, cedula_rif FROM Clientes');
    const clientMap = new Map();
    cRes.rows.forEach(c => {
      if (c.cedula_rif) clientMap.set(c.cedula_rif.trim().toUpperCase(), c.id);
    });
    const defaultClientId = cRes.rows[0]?.id || 1;

    await pool.query('TRUNCATE TABLE Abonos RESTART IDENTITY CASCADE');

    for (const ab of abonos) {
      const aId = parseInt(ab.id, 10);
      if (isNaN(aId)) continue;
      const cDoc = (ab.cedula_rif || '').trim().toUpperCase();
      const clientId = clientMap.get(cDoc) || parseInt(ab.cliente_id, 10) || defaultClientId;

      await pool.query(
        `INSERT INTO Abonos (
          id, cliente_id, usuario_id, monto_usd, monto_ves, metodo_pago,
          banco_emisor, numero_referencia, observacion, fecha
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          aId, clientId, 1,
          parseFloat(ab.monto || ab.monto_usd || 0),
          parseFloat(ab.monto_ves || 0),
          ab.metodo_pago || 'Efectivo$',
          ab.banco_emisor || null,
          ab.referencia || ab.numero_referencia || null,
          ab.observacion || '',
          ab.fecha || getLocalISODateString()
        ]
      );
    }
    await pool.query("SELECT setval(pg_get_serial_sequence('Abonos', 'id'), COALESCE((SELECT MAX(id) FROM Abonos), 1))");
    console.log(`✅ [Restore] ${abonos.length} abonos restaurados en PostgreSQL.`);
  } catch (err) {
    console.error('Error restaurando abonos en Postgres:', err.message);
  }
}

export async function restoreTasasToPostgres(tasas) {
  if (!usePostgres || !Array.isArray(tasas) || tasas.length === 0) return;
  try {
    await pool.query('TRUNCATE TABLE Tasas_Cambio RESTART IDENTITY CASCADE');
    for (const t of tasas) {
      const tId = parseInt(t.id, 10);
      if (isNaN(tId)) continue;
      await pool.query(
        `INSERT INTO Tasas_Cambio (id, tasa_cobro, tasa_vuelto, fecha_actualizacion, usuario_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [tId, parseFloat(t.tasa_cobro || 0), parseFloat(t.tasa_vuelto || 0), t.fecha_actualizacion || '', 1]
      );
    }
    await pool.query("SELECT setval(pg_get_serial_sequence('Tasas_Cambio', 'id'), COALESCE((SELECT MAX(id) FROM Tasas_Cambio), 1))");
    console.log(`✅ [Restore] ${tasas.length} tasas de cambio restauradas en PostgreSQL.`);
  } catch (err) {
    console.error('Error restaurando tasas en Postgres:', err.message);
  }
}

export async function restoreMovementsToPostgres(movements) {
  if (!usePostgres || !Array.isArray(movements) || movements.length === 0) return;
  try {
    const [pRes, uRes] = await Promise.all([
      pool.query('SELECT id, codigo_barras_clave, descripcion FROM Productos'),
      pool.query('SELECT id, nombre, usuario FROM Usuarios')
    ]);

    const prodMapByBarcode = new Map();
    const prodMapByDesc = new Map();
    const prodMapById = new Map();
    pRes.rows.forEach(p => {
      if (p.codigo_barras_clave) prodMapByBarcode.set(p.codigo_barras_clave.trim().toUpperCase(), p.id);
      if (p.descripcion) prodMapByDesc.set(p.descripcion.trim().toUpperCase(), p.id);
      prodMapById.set(Number(p.id), p.id);
    });
    const defaultProdId = pRes.rows[0]?.id || 1;

    const userMap = new Map();
    uRes.rows.forEach(u => {
      if (u.nombre) userMap.set(u.nombre.toLowerCase().trim(), u.id);
      if (u.usuario) userMap.set(u.usuario.toLowerCase().trim(), u.id);
    });
    const defaultUserId = uRes.rows[0]?.id || 1;

    // Clean existing movements table for clean restore
    await pool.query('TRUNCATE TABLE Movimientos_Inventario RESTART IDENTITY CASCADE');

    const validTipos = new Set(['Entrada', 'Salida', 'Merma', 'Venta', 'Devolucion', 'Entrada Rápida']);

    for (const m of movements) {
      try {
        const mId = parseInt(m.id, 10);

        // Resolve Product ID
        let prodId = null;
        const rawProdId = parseInt(m.productId || m.producto_id || m.productoId, 10);
        if (!isNaN(rawProdId) && prodMapById.has(rawProdId)) {
          prodId = prodMapById.get(rawProdId);
        }
        if (!prodId && m.productCode) {
          prodId = prodMapByBarcode.get(String(m.productCode).trim().toUpperCase());
        }
        if (!prodId && m.productDescription) {
          prodId = prodMapByDesc.get(String(m.productDescription).trim().toUpperCase());
        }
        if (!prodId) prodId = defaultProdId;

        // Resolve User ID
        const rawUserId = parseInt(m.usuario_id || m.usuarioId, 10);
        const uName = (m.usuario || '').toLowerCase().trim();
        let userId = (!isNaN(rawUserId)) ? rawUserId : (userMap.get(uName) || defaultUserId);

        // Resolve Quantity
        let qty = parseFloat(m.qty || m.cantidad || 0);
        if (qty === 0) {
          qty = (parseFloat(m.stock_posterior) || 0) - (parseFloat(m.stock_anterior) || 0);
        }
        if (qty === 0) qty = 0.001; // Avoid CHECK (cantidad <> 0) constraint

        // Resolve Tipo (ensure exact enum match)
        let tipo = m.type || m.tipo || (qty >= 0 ? 'Entrada' : 'Salida');
        if (tipo === 'Devolución') tipo = 'Devolucion';
        if (tipo === 'Entrada Rapida' || tipo === 'Entrada Rápida') tipo = 'Entrada Rápida';
        if (!validTipos.has(tipo)) {
          const tLower = String(tipo).toLowerCase();
          if (tLower.includes('merma')) tipo = 'Merma';
          else if (tLower.includes('salida')) tipo = 'Salida';
          else if (tLower.includes('devoluc')) tipo = 'Devolucion';
          else if (tLower.includes('venta')) tipo = 'Venta';
          else tipo = qty >= 0 ? 'Entrada' : 'Salida';
        }

        const stockAnt = parseFloat(m.stock_anterior || 0);
        const stockPost = parseFloat(m.stock_posterior || 0);
        const motivo = (m.motivo || 'Movimiento de Inventario').substring(0, 255);
        const fecha = m.date || m.fecha || getLocalISODateString();

        try {
          if (!isNaN(mId)) {
            await pool.query(
              `INSERT INTO Movimientos_Inventario (
                id, producto_id, usuario_id, tipo, cantidad, stock_anterior, stock_posterior, motivo, fecha
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
              ON CONFLICT (id) DO UPDATE SET
                producto_id = EXCLUDED.producto_id,
                cantidad = EXCLUDED.cantidad,
                stock_anterior = EXCLUDED.stock_anterior,
                stock_posterior = EXCLUDED.stock_posterior,
                motivo = EXCLUDED.motivo,
                fecha = EXCLUDED.fecha`,
              [mId, prodId, userId, tipo, qty, stockAnt, stockPost, motivo, fecha]
            );
          } else {
            await pool.query(
              `INSERT INTO Movimientos_Inventario (
                producto_id, usuario_id, tipo, cantidad, stock_anterior, stock_posterior, motivo, fecha
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
              [prodId, userId, tipo, qty, stockAnt, stockPost, motivo, fecha]
            );
          }
        } catch (insertErr) {
          // If custom enum is rejected, fallback to 'Entrada' or 'Salida'
          const fallbackType = qty >= 0 ? 'Entrada' : 'Salida';
          if (!isNaN(mId)) {
            await pool.query(
              `INSERT INTO Movimientos_Inventario (
                id, producto_id, usuario_id, tipo, cantidad, stock_anterior, stock_posterior, motivo, fecha
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
              ON CONFLICT (id) DO UPDATE SET
                producto_id = EXCLUDED.producto_id,
                cantidad = EXCLUDED.cantidad,
                stock_anterior = EXCLUDED.stock_anterior,
                stock_posterior = EXCLUDED.stock_posterior,
                motivo = EXCLUDED.motivo,
                fecha = EXCLUDED.fecha`,
              [mId, prodId, userId, fallbackType, qty, stockAnt, stockPost, motivo, fecha]
            );
          } else {
            await pool.query(
              `INSERT INTO Movimientos_Inventario (
                producto_id, usuario_id, tipo, cantidad, stock_anterior, stock_posterior, motivo, fecha
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
              [prodId, userId, fallbackType, qty, stockAnt, stockPost, motivo, fecha]
            );
          }
        }
      } catch (movErr) {
        console.warn(`⚠️ Error insertando movimiento Kardex (${m.id}):`, movErr.message);
      }
    }

    await pool.query("SELECT setval(pg_get_serial_sequence('Movimientos_Inventario', 'id'), COALESCE((SELECT MAX(id) FROM Movimientos_Inventario), 1))");
    console.log(`✅ [Restore] ${movements.length} movimientos de Kardex restaurados en PostgreSQL.`);
  } catch (err) {
    console.error('Error restaurando movimientos en Postgres:', err.message);
  }
}

export async function syncJsonBackupsToPostgresIfEmpty() {
  if (!usePostgres) return;
  try {
    const vCheck = await pool.query('SELECT COUNT(*) as count FROM Ventas');
    const count = parseInt(vCheck.rows[0].count, 10);
    if (count === 0) {
      const existingSales = readJsonFile('sales.json', []);
      const existingCierres = readJsonFile('cierres.json', []);
      const existingAbonos = readJsonFile('abonos.json', []);
      const existingTasas = readJsonFile('tasas.json', []);
      const existingMovements = readJsonFile('movements.json', []);

      if (existingCierres.length > 0) {
        console.log(`📥 Importando automáticamente ${existingCierres.length} cierres de caja a PostgreSQL...`);
        await restoreCierresToPostgres(existingCierres);
      }
      if (existingSales.length > 0) {
        console.log(`📥 Importando automáticamente ${existingSales.length} ventas y transacciones a PostgreSQL...`);
        await restoreSalesToPostgres(existingSales);
      }
      if (existingAbonos.length > 0) {
        await restoreAbonosToPostgres(existingAbonos);
      }
      if (existingTasas.length > 0) {
        await restoreTasasToPostgres(existingTasas);
      }
      if (existingMovements.length > 0) {
        console.log(`📥 Importando automáticamente ${existingMovements.length} movimientos de Kardex a PostgreSQL...`);
        await restoreMovementsToPostgres(existingMovements);
      }
    } else {
      // Incluso si ya hay ventas, verificar si Movimientos_Inventario está vacío y movements.json tiene datos
      const mCheck = await pool.query('SELECT COUNT(*) as count FROM Movimientos_Inventario');
      if (parseInt(mCheck.rows[0].count, 10) === 0) {
        const existingMovements = readJsonFile('movements.json', []);
        if (existingMovements.length > 0) {
          console.log(`📥 Importando automáticamente ${existingMovements.length} movimientos de Kardex a PostgreSQL...`);
          await restoreMovementsToPostgres(existingMovements);
        }
      }
    }
  } catch (syncErr) {
    console.error('Error auto-sincronizando ventas a Postgres:', syncErr.message);
  }
}

export async function restoreDatabase(data) {
  if (usePostgres) {
    // 1. Roles
    if (Array.isArray(data.roles)) {
      try {
        await pool.query('TRUNCATE TABLE Roles RESTART IDENTITY CASCADE');
        for (const r of data.roles) {
          await pool.query(
            'INSERT INTO Roles (id, nombre, permisos) VALUES ($1, $2, $3) ON CONFLICT (id) DO UPDATE SET nombre = EXCLUDED.nombre, permisos = EXCLUDED.permisos',
            [r.id, r.nombre, typeof r.permisos === 'string' ? r.permisos : JSON.stringify(r.permisos)]
          );
        }
        await pool.query("SELECT setval(pg_get_serial_sequence('Roles', 'id'), COALESCE((SELECT MAX(id) FROM Roles), 1))");
      } catch (err) {
        console.error('Error restaurando Roles en Postgres:', err.message);
      }
    }

    // 2. Users
    if (Array.isArray(data.users)) {
      try {
        await pool.query('TRUNCATE TABLE Usuarios RESTART IDENTITY CASCADE');
        for (const u of data.users) {
          await pool.query(
            'INSERT INTO Usuarios (id, usuario, nombre, rol, estado, clave, permisos) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (id) DO UPDATE SET usuario = EXCLUDED.usuario, nombre = EXCLUDED.nombre',
            [u.id, u.usuario, u.nombre, u.rol, u.estado || 'Activo', u.clave || 'admin', typeof u.permisos === 'string' ? u.permisos : JSON.stringify(u.permisos)]
          );
        }
        await pool.query("SELECT setval(pg_get_serial_sequence('Usuarios', 'id'), COALESCE((SELECT MAX(id) FROM Usuarios), 1))");
      } catch (err) {
        console.error('Error restaurando Usuarios en Postgres:', err.message);
      }
    }

    // 3. Products
    if (Array.isArray(data.products)) {
      try {
        await pool.query('TRUNCATE TABLE Productos RESTART IDENTITY CASCADE');
        for (const p of data.products) {
          await pool.query(
            `INSERT INTO Productos (id, codigo_barras_clave, descripcion, categoria, stock_actual, stock_minimo, 
             precio_costo_usd, precio_detalle_usd, precio_mayor_usd, precio_bulto_usd, cantidad_mayorista, cant_bulto, ganancia_detalle, ganancia_mayor, ganancia_bulto, fijar_margen, exento_impuesto, imagen_url, 
             estado, a_granel, fecha_vencimiento, porcentaje_impuesto) 
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)
             ON CONFLICT (id) DO UPDATE SET codigo_barras_clave = EXCLUDED.codigo_barras_clave, descripcion = EXCLUDED.descripcion`,
            [p.id, p.barcode || p.codigo_barras_clave, p.description || p.descripcion, p.category || p.categoria, p.stock_actual, p.stock_minimo,
            p.precio_costo_usd, p.precio_detalle_usd, p.precio_mayor_usd, p.precio_bulto_usd || 0, p.cantidad_mayorista || 12, p.cant_bulto || 0, parseFloat(p.ganancia_detalle) || 0, parseFloat(p.ganancia_mayor) || 0, parseFloat(p.ganancia_bulto) || 0, !!p.fijar_margen, p.exento_impuesto, p.imagen_url || '',
            p.estado || 'Activo', p.a_granel || false, p.fecha_vencimiento || null, p.porcentaje_impuesto || 0]
          );
        }
        await pool.query("SELECT setval(pg_get_serial_sequence('Productos', 'id'), COALESCE((SELECT MAX(id) FROM Productos), 1))");
      } catch (err) {
        console.error('Error restaurando Productos en Postgres:', err.message);
      }
    }

    // 4. Clients
    if (Array.isArray(data.clients)) {
      try {
        await pool.query('TRUNCATE TABLE Clientes RESTART IDENTITY CASCADE');
        for (const c of data.clients) {
          const cId = parseInt(c.id, 10);
          if (isNaN(cId)) continue;
          const cDoc = (c.cedula_rif || c.cedula || c.rif || `V-${String(cId).padStart(8, '0')}`).trim().toUpperCase();
          const cNombre = c.nombre || 'CLIENTE REGISTRADO';
          await pool.query(
            `INSERT INTO Clientes (id, cedula_rif, nombre, telefono, direccion, limite_credito, credito_disponible, porcentaje_descuento, estado, aplica_precio_costo) 
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             ON CONFLICT (id) DO UPDATE SET
               cedula_rif = EXCLUDED.cedula_rif,
               nombre = EXCLUDED.nombre,
               telefono = EXCLUDED.telefono,
               direccion = EXCLUDED.direccion,
               limite_credito = EXCLUDED.limite_credito,
               credito_disponible = EXCLUDED.credito_disponible,
               porcentaje_descuento = EXCLUDED.porcentaje_descuento,
               estado = EXCLUDED.estado,
               aplica_precio_costo = EXCLUDED.aplica_precio_costo`,
            [cId, cDoc, cNombre, c.telefono || '', c.direccion || '', parseFloat(c.limite_credito || 0), parseFloat(c.credito_disponible || 0), parseFloat(c.porcentaje_descuento || 0), c.estado || 'Activo', !!c.aplica_precio_costo]
          );
        }
        await pool.query("SELECT setval(pg_get_serial_sequence('Clientes', 'id'), COALESCE((SELECT MAX(id) FROM Clientes), 1))");
      } catch (err) {
        console.error('Error restaurando Clientes en Postgres:', err.message);
      }
    }

    // Ensure Consumidor Final (ID 1) is guaranteed
    try {
      const genCheck = await pool.query("SELECT id FROM Clientes WHERE id = 1 OR cedula_rif = 'V-00000000' LIMIT 1");
      if (genCheck.rowCount === 0) {
        await pool.query(`
          INSERT INTO Clientes (id, cedula_rif, nombre, telefono, direccion, limite_credito, credito_disponible, porcentaje_descuento, estado, aplica_precio_costo)
          VALUES (1, 'V-00000000', 'CONSUMIDOR FINAL', '', 'LOCAL', 0, 0, 0, 'Activo', false) ON CONFLICT (id) DO NOTHING
        `);
      }
    } catch (_) { }

    // 5. Accionistas
    if (Array.isArray(data.accionistas)) {
      try {
        await pool.query('TRUNCATE TABLE Accionistas RESTART IDENTITY CASCADE');
        for (const a of data.accionistas) {
          await pool.query(
            'INSERT INTO Accionistas (id, nombre, cedula_rif, telefono, estado) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO UPDATE SET nombre = EXCLUDED.nombre',
            [a.id, a.nombre, a.cedula_rif || '', a.telefono || '', a.estado || 'Activo']
          );
        }
        await pool.query("SELECT setval(pg_get_serial_sequence('Accionistas', 'id'), COALESCE((SELECT MAX(id) FROM Accionistas), 1))");
      } catch (err) {
        console.error('Error restaurando Accionistas en Postgres:', err.message);
      }
    }

    // 6. Inversiones
    if (Array.isArray(data.inversiones)) {
      try {
        await pool.query('TRUNCATE TABLE Inversiones_Accionistas RESTART IDENTITY CASCADE');
        for (const inv of data.inversiones) {
          await pool.query(
            'INSERT INTO Inversiones_Accionistas (id, accionista_id, fecha, monto_usd, observacion) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING',
            [inv.id, inv.accionista_id, inv.fecha, inv.monto_usd, inv.observacion || '']
          );
        }
        await pool.query("SELECT setval(pg_get_serial_sequence('Inversiones_Accionistas', 'id'), COALESCE((SELECT MAX(id) FROM Inversiones_Accionistas), 1))");
      } catch (err) {
        console.error('Error restaurando Inversiones en Postgres:', err.message);
      }
    }

    // 7. Proveedores
    if (Array.isArray(data.proveedores)) {
      try {
        await pool.query('TRUNCATE TABLE Proveedores RESTART IDENTITY CASCADE');
        for (const p of data.proveedores) {
          await pool.query(
            `INSERT INTO Proveedores (id, rif, razon_social, contacto_nombre, telefono, correo, direccion, dias_credito, limite_credito_usd, saldo_pendiente_usd, estado)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (id) DO UPDATE SET razon_social = EXCLUDED.razon_social`,
            [p.id, p.rif, p.razon_social, p.contacto_nombre || '', p.telefono || '', p.correo || '', p.direccion || '', p.dias_credito || 0, p.limite_credito_usd || 0, p.saldo_pendiente_usd || 0, p.estado || 'Activo']
          );
        }
        await pool.query("SELECT setval(pg_get_serial_sequence('Proveedores', 'id'), COALESCE((SELECT MAX(id) FROM Proveedores), 1))");
      } catch (err) {
        console.error('Error restaurando Proveedores en Postgres:', err.message);
      }
    }

    // 8. Compras
    if (Array.isArray(data.compras)) {
      try {
        await pool.query('TRUNCATE TABLE Compras, Compras_Detalle RESTART IDENTITY CASCADE');
        for (const c of data.compras) {
          await pool.query(
            `INSERT INTO Compras (id, numero_factura, proveedor_id, usuario_id, fecha_emision, fecha_vencimiento, condicion_pago, subtotal_usd, impuesto_usd, descuento_usd, total_usd, total_ves, saldo_pendiente_usd, estatus, observaciones)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) ON CONFLICT (id) DO UPDATE SET numero_factura = EXCLUDED.numero_factura`,
            [c.id, c.numero_factura, c.proveedor_id, c.usuario_id || 1, c.fecha_emision, c.fecha_vencimiento || null, c.condicion_pago || 'Contado', c.subtotal_usd || 0, c.impuesto_usd || 0, c.descuento_usd || 0, c.total_usd || 0, c.total_ves || 0, c.saldo_pendiente_usd || 0, c.estatus || 'Pendiente', c.observaciones || '']
          );
          if (Array.isArray(c.items)) {
            for (const it of c.items) {
              await pool.query(
                `INSERT INTO Compras_Detalle (compra_id, producto_id, cantidad, costo_unitario_usd, total_usd)
                 VALUES ($1, $2, $3, $4, $5)`,
                [c.id, it.producto_id, it.cantidad, it.costo_unitario_usd, it.total_usd]
              );
            }
          }
        }
        await pool.query("SELECT setval(pg_get_serial_sequence('Compras', 'id'), COALESCE((SELECT MAX(id) FROM Compras), 1))");
        await pool.query("SELECT setval(pg_get_serial_sequence('Compras_Detalle', 'id'), COALESCE((SELECT MAX(id) FROM Compras_Detalle), 1))");
      } catch (err) {
        console.error('Error restaurando Compras en Postgres:', err.message);
      }
    }

    // 9. Config
    if (data.config) {
      try {
        await saveCompanyConfig(data.config);
      } catch (cfgErr) {
        console.error('Error restaurando Config en Postgres:', cfgErr.message);
      }
    }

    // 10. Restore Cierres, Ventas, Abonos, Tasas and Movements (Kardex) to PostgreSQL
    if (Array.isArray(data.cierres) && data.cierres.length > 0) {
      await restoreCierresToPostgres(data.cierres);
    }
    if (Array.isArray(data.sales) && data.sales.length > 0) {
      await restoreSalesToPostgres(data.sales);
    }
    if (Array.isArray(data.abonos) && data.abonos.length > 0) {
      await restoreAbonosToPostgres(data.abonos);
    }
    if (Array.isArray(data.tasas) && data.tasas.length > 0) {
      await restoreTasasToPostgres(data.tasas);
    }
    if (Array.isArray(data.movements) && data.movements.length > 0) {
      await restoreMovementsToPostgres(data.movements);
    }
  }

  // Backup restore write files
  if (data.config) writeJsonFile('config.json', data.config);
  if (data.users) writeJsonFile('users.json', data.users);
  if (data.roles) writeJsonFile('roles.json', data.roles);
  if (data.products) writeJsonFile('products.json', data.products);
  if (data.clients) writeJsonFile('clients.json', data.clients);
  if (data.sales) writeJsonFile('sales.json', data.sales);
  if (data.abonos) writeJsonFile('abonos.json', data.abonos);
  if (data.movements) writeJsonFile('movements.json', data.movements);
  if (data.tasas) writeJsonFile('tasas.json', data.tasas);
  if (data.cierres) writeJsonFile('cierres.json', data.cierres);
  if (data.priceHistory) {
    writeJsonFile('price-history.json', data.priceHistory);
    writeJsonFile('price_history.json', data.priceHistory);
  }
  if (data.accionistas) writeJsonFile('accionistas.json', data.accionistas);
  if (data.inversiones) writeJsonFile('inversiones.json', data.inversiones);
  if (data.proveedores) writeJsonFile('proveedores.json', data.proveedores);
  if (data.compras) writeJsonFile('compras.json', data.compras);
  if (data.pagosProveedores || data.pagos_proveedores) writeJsonFile('pagos_proveedores.json', data.pagosProveedores || data.pagos_proveedores);
  if (data.cotizacionesProveedores || data.cotizaciones_proveedores) writeJsonFile('cotizaciones_proveedores.json', data.cotizacionesProveedores || data.cotizaciones_proveedores);
  return true;
}

export async function getTasaHistory() {
  if (usePostgres) {
    try {
      const res = await pool.query(`
        SELECT t.id, t.tasa_cobro, t.tasa_vuelto, t.fecha_actualizacion, u.nombre as usuario 
        FROM Tasas_Cambio t 
        LEFT JOIN Usuarios u ON t.usuario_id = u.id 
        ORDER BY t.fecha_actualizacion ASC, t.id ASC
      `);
      const list = res.rows.map(r => ({
        id: r.id,
        tasa_cobro: parseFloat(r.tasa_cobro),
        tasa_vuelto: parseFloat(r.tasa_vuelto),
        fecha_actualizacion: getLocalISODateString(new Date(r.fecha_actualizacion)),
        usuario: r.usuario || 'SISTEMA'
      }));
      // Sort explicitly by date timestamp to guarantee latest rate is at array end
      return list.sort((a, b) => new Date(a.fecha_actualizacion).getTime() - new Date(b.fecha_actualizacion).getTime() || Number(a.id) - Number(b.id));
    } catch (err) {
      console.error('Error en getTasaHistory (Postgres):', err.message);
    }
  }
  return readJsonFile('tasa_history.json', []);
}

export async function saveTasa(t) {
  if (usePostgres) {
    try {
      let userId = parseInt(t.usuarioId || t.usuario_id);
      if (isNaN(userId) || userId <= 0) {
        if (t.usuario) {
          const uRes = await pool.query('SELECT id FROM Usuarios WHERE nombre = $1 OR usuario = $2 LIMIT 1', [t.usuario, t.usuario]);
          if (uRes.rowCount > 0) userId = uRes.rows[0].id;
        }
      }
      if (!isNaN(userId) && userId > 0) {
        const uCheck = await pool.query('SELECT id FROM Usuarios WHERE id = $1 LIMIT 1', [userId]);
        if (uCheck.rowCount === 0) userId = null;
      } else {
        userId = null;
      }

      const cleanRateNum = (val) => {
        if (typeof val === 'number') return isNaN(val) ? 0 : val;
        if (!val) return 0;
        let s = String(val).trim();
        if (s.includes('.') && s.includes(',')) {
          s = s.lastIndexOf('.') < s.lastIndexOf(',')
            ? s.replace(/\./g, '').replace(',', '.')
            : s.replace(/,/g, '');
        } else if (s.includes(',')) {
          s = s.replace(/,/g, '.');
        }
        const n = parseFloat(s);
        return isNaN(n) ? 0 : n;
      };
      const tasaCobro = cleanRateNum(t.tasa_cobro) || 0;
      const tasaVuelto = cleanRateNum(t.tasa_vuelto) || tasaCobro;
      const tasaOficial = parseFloat(t.tasa_oficial || t.tasa_cobro || 0);
      const difPorc = parseFloat(t.diferencial_porcentaje || 0);
      const nowStr = getLocalISODateString();

      const res = await pool.query(
        `INSERT INTO Tasas_Cambio (tasa_cobro, tasa_vuelto, tasa_oficial, diferencial_porcentaje, fecha_actualizacion, usuario_id)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, fecha_actualizacion`,
        [tasaCobro, tasaVuelto, tasaOficial, difPorc, nowStr, userId]
      );

      let opName = t.usuario || 'SISTEMA';
      if (userId) {
        const opRes = await pool.query('SELECT nombre FROM Usuarios WHERE id = $1', [userId]);
        if (opRes.rowCount > 0 && opRes.rows[0].nombre) opName = opRes.rows[0].nombre;
      }

      return {
        id: res.rows[0].id,
        tasa_cobro: tasaCobro,
        tasa_vuelto: tasaVuelto,
        tasa_oficial: tasaOficial,
        diferencial_porcentaje: difPorc,
        fecha_actualizacion: getLocalISODateString(res.rows[0].fecha_actualizacion),
        usuario: opName
      };
    } catch (err) {
      console.error('Error en saveTasa (Postgres):', err.message);
      throw err;
    }
  }
  const history = readJsonFile('tasa_history.json', []);
  const newItem = { ...t, id: Date.now(), fecha_actualizacion: getLocalISODateString() };
  history.push(newItem);
  writeJsonFile('tasa_history.json', history);
  return newItem;
}

export async function clearTasaHistory() {
  if (usePostgres) {
    try {
      await pool.query('TRUNCATE TABLE Tasas_Cambio RESTART IDENTITY');
      return true;
    } catch (err) {
      console.error('Error en clearTasaHistory (Postgres):', err.message);
      throw err;
    }
  }
  writeJsonFile('tasa_history.json', []);
  return true;
}


export async function getMovements() {
  if (usePostgres) {
    try {
      const res = await pool.query(`
        SELECT m.id, m.fecha as date, p.codigo_barras_clave as "productCode", p.descripcion as "productDescription",
               m.tipo, m.cantidad as qty, m.stock_anterior, m.stock_posterior, m.motivo, u.nombre as usuario
        FROM Movimientos_Inventario m
        LEFT JOIN Productos p ON m.producto_id = p.id
        LEFT JOIN Usuarios u ON m.usuario_id = u.id
        ORDER BY m.id DESC
      `);
      return res.rows.map(r => ({
        id: parseInt(r.id, 10),
        date: r.date ? getLocalISODateString(r.date) : getLocalISODateString(),
        productCode: r.productCode || '',
        productDescription: r.productDescription || '',
        type: r.tipo,
        qty: parseFloat(r.qty || 0),
        stock_anterior: parseFloat(r.stock_anterior || 0),
        stock_posterior: parseFloat(r.stock_posterior || 0),
        motivo: r.motivo || '',
        usuario: r.usuario || 'SISTEMA'
      }));
    } catch (err) {
      console.error('Error en getMovements (Postgres):', err.message);
    }
  }
  return readJsonFile('movements.json', []);
}

export async function saveMovement(m) {
  if (!m) return null;
  if (usePostgres) {
    try {
      // 1. Resolve product ID (by explicit productId, product_id, productCode, or description)
      let prodId = m.productId || m.producto_id || null;
      if (!prodId && m.productCode) {
        const prodRes = await pool.query(
          'SELECT id FROM Productos WHERE TRIM(UPPER(codigo_barras_clave)) = TRIM(UPPER($1)) OR id::text = $1 LIMIT 1',
          [String(m.productCode).trim()]
        );
        if (prodRes.rowCount > 0) prodId = prodRes.rows[0].id;
      }
      if (!prodId && m.productDescription) {
        const prodRes2 = await pool.query(
          'SELECT id FROM Productos WHERE TRIM(UPPER(descripcion)) = TRIM(UPPER($1)) LIMIT 1',
          [String(m.productDescription).trim()]
        );
        if (prodRes2.rowCount > 0) prodId = prodRes2.rows[0].id;
      }

      // 2. Resolve user ID (by explicit usuario_id, or name lookup)
      let userId = 1;
      if (m.usuario_id) {
        userId = parseInt(m.usuario_id, 10) || 1;
      } else if (m.usuario) {
        const uRes = await pool.query(
          'SELECT id FROM Usuarios WHERE TRIM(UPPER(nombre)) = TRIM(UPPER($1)) OR TRIM(UPPER(usuario)) = TRIM(UPPER($1)) LIMIT 1',
          [String(m.usuario).trim()]
        );
        if (uRes.rowCount > 0) {
          userId = uRes.rows[0].id;
        } else {
          const firstU = await pool.query('SELECT id FROM Usuarios LIMIT 1');
          if (firstU.rowCount > 0) userId = firstU.rows[0].id;
        }
      } else {
        const firstU = await pool.query('SELECT id FROM Usuarios LIMIT 1');
        if (firstU.rowCount > 0) userId = firstU.rows[0].id;
      }

      // 3. Normalize type to valid PostgreSQL enum
      let normType = m.type || 'Entrada';
      const validTypes = ['Entrada', 'Salida', 'Merma', 'Venta', 'Devolucion', 'Entrada Rápida', 'Ajuste'];
      if (!validTypes.includes(normType)) {
        if (normType.toLowerCase().includes('merma')) normType = 'Merma';
        else if (normType.toLowerCase().includes('salida')) normType = 'Salida';
        else if (normType.toLowerCase().includes('devoluc')) normType = 'Devolucion';
        else if (normType.toLowerCase().includes('venta')) normType = 'Venta';
        else if (normType.toLowerCase().includes('ajuste')) {
          normType = (parseFloat(m.stock_posterior) >= parseFloat(m.stock_anterior)) ? 'Entrada' : 'Salida';
        } else {
          normType = (parseFloat(m.qty) >= 0) ? 'Entrada' : 'Salida';
        }
      }

      // 4. Ensure non-zero qty and correct sign
      let cleanQty = parseFloat(m.qty) || 0;
      if (cleanQty === 0) {
        cleanQty = (parseFloat(m.stock_posterior) || 0) - (parseFloat(m.stock_anterior) || 0);
      }
      if (cleanQty === 0) {
        cleanQty = 0.001; // Avoid CHECK (cantidad <> 0) constraint
      }
      if ((normType === 'Salida' || normType === 'Merma' || normType === 'Venta') && cleanQty > 0) {
        cleanQty = -cleanQty;
      } else if ((normType === 'Entrada' || normType === 'Devolucion' || normType === 'Entrada Rápida') && cleanQty < 0) {
        cleanQty = Math.abs(cleanQty);
      }

      if (prodId) {
        const stockAnt = parseFloat(m.stock_anterior) || 0;
        const stockPost = parseFloat(m.stock_posterior) || 0;
        const motivoText = String(m.motivo || 'Ajuste de inventario').substring(0, 255);

        let res;
        try {
          res = await pool.query(
            `INSERT INTO Movimientos_Inventario (producto_id, usuario_id, tipo, cantidad, stock_anterior, stock_posterior, motivo)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, fecha`,
            [prodId, userId, normType, cleanQty, stockAnt, stockPost, motivoText]
          );
        } catch (insertErr) {
          // If custom enum like 'Ajuste' is rejected by Postgres enum, fallback to 'Entrada' or 'Salida'
          if (insertErr.message && insertErr.message.includes('tipo_movimiento_inv')) {
            const fallbackType = cleanQty >= 0 ? 'Entrada' : 'Salida';
            res = await pool.query(
              `INSERT INTO Movimientos_Inventario (producto_id, usuario_id, tipo, cantidad, stock_anterior, stock_posterior, motivo)
               VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, fecha`,
              [prodId, userId, fallbackType, cleanQty, stockAnt, stockPost, motivoText]
            );
            normType = fallbackType;
          } else {
            throw insertErr;
          }
        }

        return {
          ...m,
          id: res.rows[0].id,
          type: normType,
          qty: cleanQty,
          date: getLocalISODateString(new Date(res.rows[0].fecha))
        };
      }
    } catch (err) {
      console.error('Error en saveMovement (Postgres):', err.message);
    }
  }
  const movements = readJsonFile('movements.json', []);
  const newItem = { ...m, id: Date.now() };
  movements.push(newItem);
  writeJsonFile('movements.json', movements);
  return newItem;
}

export async function saveMovementsBulk(movementsList) {
  if (!Array.isArray(movementsList) || movementsList.length === 0) return [];
  if (usePostgres) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const userRes = await client.query('SELECT id FROM Usuarios LIMIT 1');
      const userId = userRes.rowCount > 0 ? userRes.rows[0].id : 1;
      const savedList = [];

      for (const m of movementsList) {
        const prodRes = await client.query('SELECT id FROM Productos WHERE codigo_barras_clave = $1', [m.productCode]);
        if (prodRes.rowCount > 0) {
          const prodId = prodRes.rows[0].id;
          const res = await client.query(
            `INSERT INTO Movimientos_Inventario (producto_id, usuario_id, tipo, cantidad, stock_anterior, stock_posterior, motivo)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, fecha`,
            [prodId, userId, m.type, m.qty, m.stock_anterior, m.stock_posterior, m.motivo]
          );
          savedList.push({
            ...m,
            id: res.rows[0].id,
            date: getLocalISODateString(new Date(res.rows[0].fecha))
          });
        }
      }
      await client.query('COMMIT');
      return savedList;
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('Error en saveMovementsBulk (Postgres):', err.message);
    } finally {
      client.release();
    }
  }
  const movements = readJsonFile('movements.json', []);
  const added = movementsList.map((m, idx) => ({ ...m, id: Date.now() + idx }));
  movements.push(...added);
  writeJsonFile('movements.json', movements);
  return added;
}

export async function getPriceHistory() {
  if (usePostgres) {
    try {
      const res = await pool.query(`
        SELECT h.id, p.codigo_barras_clave as "productCode", p.descripcion as "productDescription",
               h.tipo_precio as "priceType", h.precio_anterior as "oldPrice", h.precio_nuevo as "newPrice",
               h.motivo, h.fecha, u.nombre as usuario
        FROM Historial_Precios h
        LEFT JOIN Productos p ON h.producto_id = p.id
        LEFT JOIN Usuarios u ON h.usuario_id = u.id
        ORDER BY h.id DESC
      `);
      return res.rows.map(r => ({
        id: parseInt(r.id, 10),
        date: r.fecha ? getLocalISODateString(r.fecha) : getLocalISODateString(),
        productCode: r.productCode || '',
        productDescription: r.productDescription || '',
        priceType: r.priceType,
        oldPrice: parseFloat(r.oldPrice || 0),
        newPrice: parseFloat(r.newPrice || 0),
        motivo: r.motivo || '',
        usuario: r.usuario || 'SISTEMA'
      }));
    } catch (err) {
      console.error('Error en getPriceHistory (Postgres):', err.message);
    }
  }
  return readJsonFile('price_history.json', []);
}

export async function savePriceHistory(h) {
  const priceType = h.priceType || h.type || 'Costo';
  const oldPrice = parseFloat(h.oldPrice ?? h.precio_anterior ?? 0) || 0;
  const newPrice = parseFloat(h.newPrice ?? h.precio_nuevo ?? 0) || 0;
  const motivo = String(h.motivo || 'Ajuste de Precio').slice(0, 255);
  const usuarioName = String(h.usuario || '').trim();

  if (usePostgres) {
    try {
      let prodId = h.productId ? parseInt(h.productId, 10) : null;
      if (!prodId || isNaN(prodId)) {
        const prodRes = await pool.query(
          'SELECT id FROM Productos WHERE UPPER(TRIM(codigo_barras_clave)) = UPPER(TRIM($1)) LIMIT 1',
          [String(h.productCode || '')]
        );
        if (prodRes.rowCount > 0) prodId = prodRes.rows[0].id;
      }

      let userId = 1;
      if (usuarioName) {
        const uMatch = await pool.query(
          'SELECT id FROM Usuarios WHERE UPPER(TRIM(nombre)) = UPPER(TRIM($1)) OR UPPER(TRIM(usuario)) = UPPER(TRIM($1)) LIMIT 1',
          [usuarioName]
        );
        if (uMatch.rowCount > 0) {
          userId = uMatch.rows[0].id;
        } else {
          const uAny = await pool.query('SELECT id FROM Usuarios ORDER BY id ASC LIMIT 1');
          if (uAny.rowCount > 0) userId = uAny.rows[0].id;
        }
      } else {
        const uAny = await pool.query('SELECT id FROM Usuarios ORDER BY id ASC LIMIT 1');
        if (uAny.rowCount > 0) userId = uAny.rows[0].id;
      }

      if (prodId) {
        const res = await pool.query(
          `INSERT INTO Historial_Precios (producto_id, usuario_id, tipo_precio, precio_anterior, precio_nuevo, motivo)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, fecha`,
          [prodId, userId, priceType, oldPrice, newPrice, motivo]
        );
        return {
          ...h,
          type: priceType,
          priceType,
          precio_anterior: oldPrice,
          oldPrice,
          precio_nuevo: newPrice,
          newPrice,
          motivo,
          id: parseInt(res.rows[0].id, 10),
          date: getLocalISODateString(res.rows[0].fecha)
        };
      }
    } catch (err) {
      console.error('Error en savePriceHistory (Postgres):', err.message);
    }
  }
  const history = readJsonFile('price_history.json', []);
  const newItem = {
    ...h,
    type: priceType,
    priceType,
    precio_anterior: oldPrice,
    oldPrice,
    precio_nuevo: newPrice,
    newPrice,
    motivo,
    id: Date.now()
  };
  history.push(newItem);
  writeJsonFile('price_history.json', history);
  return newItem;
}

export async function getSales(limit = null, sinceId = null, excludeTerminal = null) {
  if (usePostgres) {
    try {
      const conditions = [];
      const params = [];

      if (sinceId && sinceId > 0) {
        params.push(sinceId);
        conditions.push(`v.id > $${params.length}`);
      }

      if (excludeTerminal) {
        params.push(excludeTerminal);
        conditions.push(`v.estacion_nombre <> $${params.length}`);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      let limitClause = '';
      if (limit && Number.isInteger(limit) && limit > 0) {
        params.push(limit);
        limitClause = `LIMIT $${params.length}`;
      }

      const salesRes = await pool.query(`
        SELECT v.id, v.caja_id, v.factura_nro, v.fecha, v.subtotal_usd, v.descuento_usd, v.total_usd, v.total_ves, v.con_ticket,
               v.vuelto_usd as "vueltoUSD", v.vuelto_ves as "vueltoVES",
               v.tipo_documento, v.nro_fiscal, v.serial_fiscal, v.nro_z, v.estatus_fiscal,
               v.base_imponible_usd, v.iva_usd, v.exento_usd, v.igtf_usd,
               v.tasa_cambio, v.nro_control, v.factura_afectada, v.fecha_factura_afectada, v.serial_maquina_afectada,
               v.comprobante_retencion_iva, v.monto_retencion_iva_ves,
               v.estacion_nombre as terminal, c.id as "clientId", c.cedula_rif as "clientDoc", c.nombre as "clientName", u.nombre as usuario,
               cac.estatus as caja_estatus,
               COALESCE((
                 SELECT json_agg(json_build_object(
                   'qty', vd.cantidad,
                   'precio_unitario_usd', vd.precio_unitario_usd,
                   'tipo_precio', vd.tipo_precio,
                   'total_fila_usd', vd.total_fila_usd,
                   'priceUSD', vd.precio_unitario_usd,
                   'totalUSD', vd.total_fila_usd,
                   'product', json_build_object(
                     'id', p.id,
                     'barcode', p.codigo_barras_clave,
                     'es_combo', p.es_combo,
                     'receta_items', (
                       SELECT COALESCE(json_agg(json_build_object(
                         'producto_hijo_id', cr.producto_hijo_id,
                         'cantidad', cr.cantidad,
                         'descripcion', ch.descripcion,
                         'barcode', ch.codigo_barras_clave
                       )), '[]'::json)
                       FROM Combos_Recetas cr
                       JOIN Productos ch ON cr.producto_hijo_id = ch.id
                       WHERE cr.producto_padre_id = p.id
                     ),
                     'description', p.descripcion,
                     'precio_costo_usd', p.precio_costo_usd,
                     'exento_impuesto', p.exento_impuesto,
                     'porcentaje_impuesto', p.porcentaje_impuesto
                   )
                 ))
                 FROM Ventas_Detalle vd
                 LEFT JOIN Productos p ON vd.producto_id = p.id
                 WHERE vd.venta_id = v.id
               ), '[]'::json) as items_json,
               COALESCE((
                 SELECT json_agg(json_build_object(
                   'metodo', pv.metodo_pago,
                   'monto', pv.monto_entregado_usd,
                   'montoVES', pv.monto_entregado_ves,
                   'banco', pv.banco_emisor,
                   'referencia', pv.numero_referencia
                 ))
                 FROM Pagos_Venta pv
                 WHERE pv.venta_id = v.id
               ), '[]'::json) as payments_json
        FROM Ventas v
        LEFT JOIN Clientes c ON v.cliente_id = c.id
        LEFT JOIN Usuarios u ON v.usuario_id = u.id
        LEFT JOIN Cajas_Apertura_Cierre cac ON v.caja_id = cac.id
        ${whereClause}
        ORDER BY v.id DESC
        ${limitClause}
      `, params);

      const pgSales = salesRes.rows.map(row => ({
        id: row.id,
        caja_id: row.caja_id,
        factura_nro: row.factura_nro,
        fecha: getLocalISODateString(new Date(row.fecha)),
        caja_estatus: row.caja_estatus || 'Cerrada',
        tipo_documento: row.tipo_documento || (row.nro_fiscal ? 'FACTURA_FISCAL' : 'NOTA_ENTREGA'),
        nro_fiscal: row.nro_fiscal || null,
        serial_fiscal: row.serial_fiscal || null,
        nro_z: row.nro_z || null,
        estatus_fiscal: row.estatus_fiscal || 'NO_APLICA',
        base_imponible_usd: parseFloat(row.base_imponible_usd || 0),
        iva_usd: parseFloat(row.iva_usd || 0),
        exento_usd: parseFloat(row.exento_usd || 0),
        igtf_usd: parseFloat(row.igtf_usd || 0),
        tasa_cambio: parseFloat(row.tasa_cambio || 1),
        nro_control: row.nro_control || '',
        factura_afectada: row.factura_afectada || '',
        fecha_factura_afectada: row.fecha_factura_afectada || '',
        serial_maquina_afectada: row.serial_maquina_afectada || '',
        comprobante_retencion_iva: row.comprobante_retencion_iva || '',
        monto_retencion_iva_ves: parseFloat(row.monto_retencion_iva_ves || 0),
        client: {
          id: row.clientId ? Number(row.clientId) : undefined,
          cedula_rif: row.clientDoc,
          nombre: row.clientName
        },
        items: (row.items_json || []).map(i => ({
          qty: parseFloat(i.qty || 0),
          precio_unitario_usd: parseFloat(i.precio_unitario_usd || 0),
          total_fila_usd: parseFloat(i.total_fila_usd || 0),
          priceUSD: parseFloat(i.priceUSD || i.precio_unitario_usd || 0),
          totalUSD: parseFloat(i.totalUSD || i.total_fila_usd || 0),
          product: {
            id: i.product?.id ? Number(i.product.id) : undefined,
            barcode: i.product?.barcode || '',
            description: i.product?.description || '',
            precio_costo_usd: parseFloat(i.product?.precio_costo_usd || 0),
            exento_impuesto: !!i.product?.exento_impuesto,
            porcentaje_impuesto: parseFloat(i.product?.porcentaje_impuesto || 0),
            es_combo: !!i.product?.es_combo,
            receta_items: Array.isArray(i.product?.receta_items) ? i.product.receta_items : []
          }
        })),
        subtotal: parseFloat(row.subtotal_usd || 0),
        descuento: parseFloat(row.descuento_usd || 0),
        totalUSD: parseFloat(row.total_usd || 0),
        totalVES: parseFloat(row.total_ves || 0),
        pagos: (row.payments_json || []).map(p => {
          const mUSD = parseFloat(p.monto || p.monto_entregado_usd || 0);
          const mVES = parseFloat(p.montoVES || p.monto_entregado_ves || 0);
          return {
            metodo: p.metodo,
            monto: mUSD,
            montoUSD: mUSD,
            montoVES: mVES,
            banco: p.banco || '',
            referencia: p.referencia || ''
          };
        }),
        vueltoUSD: parseFloat(row.vueltoUSD || 0),
        vueltoVES: parseFloat(row.vueltoVES || 0),
        usuario: row.usuario,
        terminal: row.terminal
      }));
      const walSales = readPendingTxEntries()
        .filter(e => e.type === 'sale' && e.responsePreview)
        .map(e => ({ ...e.responsePreview, offlineQueued: true, estatus: 'PENDIENTE_SYNC' }))
        .filter(ws => !pgSales.some(ps => (ws.client_uuid && ps.client_uuid === ws.client_uuid) || ps.factura_nro === ws.factura_nro));
      return walSales.length > 0 ? [...walSales.reverse(), ...pgSales] : pgSales;
    } catch (err) {
      if (isPgConnectionError(err)) markPostgresDegraded(err);
      console.error('Error en getSales (Postgres):', extractReadablePgError(err));
    }
  }
  const jsonSales = readJsonFile('sales.json', []);
  const walPendingSales = readPendingTxEntries()
    .filter(e => e.type === 'sale' && e.responsePreview)
    .map(e => ({ ...e.responsePreview, offlineQueued: true, estatus: 'PENDIENTE_SYNC' }))
    .filter(ws => !jsonSales.some(js => (ws.client_uuid && js.client_uuid === ws.client_uuid) || js.factura_nro === ws.factura_nro));
  const mergedFallback = walPendingSales.length > 0 ? [...walPendingSales.reverse(), ...jsonSales] : jsonSales;
  if (sinceId && sinceId > 0) {
    return mergedFallback.filter(sale => sale.id && sale.id > sinceId && (excludeTerminal ? sale.terminal !== excludeTerminal : true));
  }
  return mergedFallback;
}

export async function saveSale(s) {
  const clientUuid = (s && (s.client_uuid || s.clientUuid)) ? String(s.client_uuid || s.clientUuid).trim() : null;
  const fromWalFlush = Boolean(s && s._fromWalFlush);

  if (usePostgres && pgHealth.connected && pool) {
    let clientTarget = null;
    try {
      clientTarget = await pool.connect();
    } catch (connErr) {
      if (isPgConnectionError(connErr)) {
        markPostgresDegraded(connErr);
        if (fromWalFlush) throw connErr;
        return enqueuePendingTx('sale', { ...s, client_uuid: clientUuid || crypto.randomUUID() });
      }
      throw connErr;
    }

    try {
      await clientTarget.query('BEGIN');

      // 🛡️ IDEMPOTENCIA EN POSTGRESQL: si esta venta ya fue registrada con este client_uuid, devolverla sin duplicar ni descontar stock
      if (clientUuid) {
        const dupRes = await clientTarget.query('SELECT id, factura_nro, fecha FROM Ventas WHERE client_uuid = $1 LIMIT 1', [clientUuid]);
        if (dupRes.rowCount > 0) {
          await clientTarget.query('ROLLBACK');
          const ex = dupRes.rows[0];
          console.log(`🛡️ [Idempotencia PG] Venta ya registrada (${clientUuid}) -> retornando ${ex.factura_nro} sin duplicar.`);
          return {
            ...s,
            id: ex.id,
            factura_nro: ex.factura_nro,
            client_uuid: clientUuid,
            fecha: getLocalISODateString(new Date(ex.fecha)),
            deduplicated: true
          };
        }
      }

      // Resolve default fallback client dynamically from database
      let defaultClientRow = null;
      const defRes = await clientTarget.query(
        "SELECT id, cedula_rif, nombre, limite_credito, credito_disponible FROM Clientes WHERE cedula_rif = 'V-00000000' OR cedula_rif = '00000000' ORDER BY id ASC LIMIT 1"
      );
      if (defRes.rowCount > 0) {
        defaultClientRow = defRes.rows[0];
      } else {
        const firstRes = await clientTarget.query(
          "SELECT id, cedula_rif, nombre, limite_credito, credito_disponible FROM Clientes ORDER BY id ASC LIMIT 1"
        );
        if (firstRes.rowCount > 0) {
          defaultClientRow = firstRes.rows[0];
        }
      }
      const defaultClientId = defaultClientRow ? defaultClientRow.id : 1;

      // Get Client ID and Row
      let clientId = defaultClientId;
      let clientRow = null;
      if (s.client?.id && Number(s.client.id) > 0 && Number(s.client.id) < 1000000000) {
        const idRes = await clientTarget.query('SELECT id, cedula_rif, nombre, limite_credito, credito_disponible FROM Clientes WHERE id = $1', [Number(s.client.id)]);
        if (idRes.rowCount > 0) {
          clientId = idRes.rows[0].id;
          clientRow = idRes.rows[0];
        }
      }
      if (!clientRow) {
        const rawDoc = (s.client?.cedula_rif || s.client?.cedula || '').trim();
        if (rawDoc && rawDoc !== 'V-' && rawDoc !== 'V-00000000' && rawDoc !== '00000000') {
          const docRes = await clientTarget.query('SELECT id, cedula_rif, nombre, limite_credito, credito_disponible FROM Clientes WHERE cedula_rif = $1', [rawDoc]);
          if (docRes.rowCount > 0) {
            clientId = docRes.rows[0].id;
            clientRow = docRes.rows[0];
          }
        }
      }

      // If client is generic or was not found by doc/id, fallback to guaranteed default client
      if (!clientRow) {
        clientRow = defaultClientRow;
        clientId = defaultClientId;
      }

      // Validar si la venta utiliza Crédito de Cliente
      const totalCreditoUSD = (s.pagos || [])
        .filter(p => p.metodo === 'CreditoCliente')
        .reduce((sum, p) => sum + (parseFloat(p.montoUSD || p.monto) || 0), 0);

      if (totalCreditoUSD > 0) {
        const isGeneric = !clientRow || clientRow.id == defaultClientId || clientRow.cedula_rif === 'V-00000000' || clientRow.cedula_rif === '00000000';
        if (isGeneric) {
          throw new Error('No se puede otorgar crédito al cliente general o cliente no registrado en el sistema.');
        }
        const disponible = parseFloat(clientRow.credito_disponible || 0);
        if (disponible < (totalCreditoUSD - 0.001)) {
          throw new Error(`Crédito insuficiente para "${clientRow.nombre}". Disponible: $${disponible.toFixed(2)}, Requerido: $${totalCreditoUSD.toFixed(2)}.`);
        }
      }
      const myTerminal = s.terminal || s.estacion_nombre || 'CAJA_PRINCIPAL';

      let userId = 1;
      if (s.usuario) {
        const userLookup = await clientTarget.query('SELECT id FROM Usuarios WHERE nombre = $1 OR usuario = $2 LIMIT 1', [s.usuario, s.usuario]);
        if (userLookup.rowCount > 0) {
          userId = userLookup.rows[0].id;
        } else {
          const userRes = await clientTarget.query('SELECT id FROM Usuarios LIMIT 1');
          userId = userRes.rowCount > 0 ? userRes.rows[0].id : 1;
        }
      } else {
        const userRes = await clientTarget.query('SELECT id FROM Usuarios LIMIT 1');
        userId = userRes.rowCount > 0 ? userRes.rows[0].id : 1;
      }

      const sysConfig = await getCompanyConfig();
      const compartirApertura = sysConfig.compartir_apertura_caja !== false;

      let activeCaja;
      if (userId > 0) {
        if (compartirApertura) {
          activeCaja = await clientTarget.query(
            "SELECT id FROM Cajas_Apertura_Cierre WHERE estatus = 'Abierta' AND usuario_id = $1 ORDER BY (estacion_nombre = $2) DESC, id DESC LIMIT 1",
            [userId, myTerminal]
          );
        } else {
          activeCaja = await clientTarget.query(
            "SELECT id FROM Cajas_Apertura_Cierre WHERE estatus = 'Abierta' AND estacion_nombre = $1 AND usuario_id = $2 ORDER BY id DESC LIMIT 1",
            [myTerminal, userId]
          );
        }
      }

      let cajaId = null;
      if (activeCaja && activeCaja.rowCount > 0) {
        cajaId = activeCaja.rows[0].id;
      } else if (!userId || userId <= 0) {
        // Fallback únicamente si la llamada de venta no especificó usuario
        const termCaja = await clientTarget.query(
          "SELECT id FROM Cajas_Apertura_Cierre WHERE estatus = 'Abierta' AND estacion_nombre = $1 ORDER BY id DESC LIMIT 1",
          [myTerminal]
        );
        if (termCaja.rowCount > 0) cajaId = termCaja.rows[0].id;
      }

      // Safe sequence generator for invoice numbers (auto-creates seq_factura if missing)
      const fetchNextSeqFactura = async () => {
        try {
          const seqRes = await clientTarget.query("SELECT 'FAC-' || LPAD(nextval('seq_factura')::text, 6, '0') AS factura_nro");
          return seqRes.rows[0].factura_nro;
        } catch (seqErr) {
          if (seqErr.message.includes('seq_factura')) {
            await clientTarget.query("CREATE SEQUENCE IF NOT EXISTS seq_factura START WITH 1");
            await clientTarget.query("SELECT setval('seq_factura', COALESCE((SELECT MAX(CAST(NULLIF(regexp_replace(factura_nro, '\\D', '', 'g'), '') AS INTEGER)) FROM Ventas WHERE factura_nro LIKE 'FAC-%'), 1))");
            const seqRes = await clientTarget.query("SELECT 'FAC-' || LPAD(nextval('seq_factura')::text, 6, '0') AS factura_nro");
            return seqRes.rows[0].factura_nro;
          }
          throw seqErr;
        }
      };

      let factura_nro = s.factura_nro;
      if (!factura_nro || (!factura_nro.startsWith('DEV-') && !factura_nro.startsWith('FAC-'))) {
        factura_nro = await fetchNextSeqFactura();
      } else if (!factura_nro.startsWith('DEV-')) {
        factura_nro = await fetchNextSeqFactura();
      } else {
        // Safe check for DEV- return invoices: if it already exists in database, make it unique with a suffix
        const existsRes = await clientTarget.query('SELECT id FROM Ventas WHERE factura_nro = $1', [factura_nro]);
        if (existsRes.rowCount > 0) {
          const baseDev = factura_nro.split('-').slice(0, 2).join('-');
          const countRes = await clientTarget.query('SELECT COUNT(*) FROM Ventas WHERE factura_nro LIKE $1', [`${baseDev}%`]);
          const devSuffix = parseInt(countRes.rows[0].count, 10) + 1;
          factura_nro = `${baseDev}-${devSuffix}`;
        }
      }
      const tipoDoc = s.tipo_documento || (s.nro_fiscal ? 'FACTURA_FISCAL' : 'NOTA_ENTREGA');
      const nroFiscal = s.nro_fiscal || null;
      const serialFiscal = s.serial_fiscal || null;
      const nroZ = s.nro_z || null;
      const estatusFiscal = s.estatus_fiscal || (s.nro_fiscal ? 'EMITIDA' : 'NO_APLICA');
      const baseImp = s.base_imponible_usd || s.baseImponible || 0;
      const ivaVal = s.iva_usd || s.iva || 0;
      const exentoVal = s.exento_usd || s.montoExento || 0;
      const igtfVal = s.igtf_usd || s.igtf || 0;

      const tasaVal = parseFloat(s.tasa_cambio || s.tasa || (s.totalVES && s.totalUSD ? s.totalVES / s.totalUSD : 1)) || 1.00;
      const conTicketVal = s.con_ticket !== false;

      const nowStr = (s.fecha && /^\d{4}-\d{2}-\d{2}/.test(String(s.fecha)))
        ? getLocalISODateString(s.fecha)
        : getLocalISODateString();
      const saleRes = await clientTarget.query(
        `INSERT INTO Ventas (
          factura_nro, cliente_id, usuario_id, caja_id, subtotal_usd, descuento_usd, total_usd, total_ves, 
          tasa_cambio, con_ticket,
          estacion_nombre, vuelto_usd, vuelto_ves, tipo_documento, nro_fiscal, serial_fiscal, nro_z, 
          estatus_fiscal, base_imponible_usd, iva_usd, exento_usd, igtf_usd, fecha, client_uuid
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24) 
         RETURNING id, fecha`,
        [
          factura_nro, clientId, userId, cajaId, s.subtotal, s.descuento, s.totalUSD, s.totalVES,
          tasaVal, conTicketVal,
          s.terminal || 'CAJA_PRINCIPAL', s.vueltoUSD || 0, s.vueltoVES || 0,
          tipoDoc, nroFiscal, serialFiscal, nroZ, estatusFiscal, baseImp, ivaVal, exentoVal, igtfVal,
          nowStr, clientUuid
        ]
      );

      const saleId = saleRes.rows[0].id;
      const autoNroControl = s.nro_control || `00-${String(saleId).padStart(8, '0')}`;
      let facAfectada = s.factura_afectada || (factura_nro.startsWith('DEV-') ? factura_nro.replace(/^DEV-/, '').split('-').slice(0, 2).join('-') : '');
      let fechaFacAfectada = s.fecha_factura_afectada || '';
      let serialMaqAfectada = s.serial_maquina_afectada || serialFiscal || '';
      if (facAfectada && !fechaFacAfectada) {
        try {
          const origRes = await clientTarget.query('SELECT fecha, serial_fiscal, nro_control FROM Ventas WHERE factura_nro = $1 LIMIT 1', [facAfectada]);
          if (origRes.rowCount > 0) {
            fechaFacAfectada = String(origRes.rows[0].fecha || '').substring(0, 10);
            if (!serialMaqAfectada) serialMaqAfectada = origRes.rows[0].serial_fiscal || origRes.rows[0].nro_control || '';
          }
        } catch (_) {}
      }
      await clientTarget.query(
        `UPDATE Ventas SET
           nro_control = $1, factura_afectada = $2, fecha_factura_afectada = $3,
           serial_maquina_afectada = $4, comprobante_retencion_iva = $5, monto_retencion_iva_ves = $6
         WHERE id = $7`,
        [
          autoNroControl,
          facAfectada,
          fechaFacAfectada,
          serialMaqAfectada,
          s.comprobante_retencion_iva || '',
          parseFloat(s.monto_retencion_iva_ves || 0),
          saleId
        ]
      );
      try {
        const eventoFiscal = factura_nro.startsWith('DEV-') ? 'NOTA_CREDITO_EMITIDA' : 'FACTURA_EMITIDA';
        const hashSignature = `SNAT2026-${factura_nro}-${autoNroControl}-${Number(s.totalVES || 0).toFixed(2)}-${tasaVal.toFixed(4)}`;
        await clientTarget.query(
          `INSERT INTO Auditoria_Fiscal_Seniat (evento, documento_nro, nro_control, factura_afectada, monto_usd, monto_ves, tasa_bcv, usuario, terminal, hash_integridad)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [eventoFiscal, factura_nro, autoNroControl, facAfectada, s.totalUSD || 0, s.totalVES || 0, tasaVal, s.usuario || 'SISTEMA', s.terminal || 'CAJA_PRINCIPAL', hashSignature]
        );
      } catch (_) {}

      // Insert Items & adjust stock
      const isDevSale = factura_nro.startsWith('DEV-');
      for (const item of s.items) {
        const barcode = item.product?.barcode || item.product?.codigo_barras_clave || '';
        let prodRes = await clientTarget.query('SELECT id, stock_actual, precio_detalle_usd, a_granel, es_combo, descripcion FROM Productos WHERE codigo_barras_clave = $1', [barcode]);
        if (prodRes.rowCount === 0 && item.product?.id) {
          prodRes = await clientTarget.query('SELECT id, stock_actual, precio_detalle_usd, a_granel, es_combo, descripcion FROM Productos WHERE id = $1', [item.product.id]);
        }
        if (prodRes.rowCount > 0) {
          const prodId = prodRes.rows[0].id;
          const currentStock = parseFloat(prodRes.rows[0].stock_actual || 0);
          const isGranel = !!prodRes.rows[0].a_granel;

          const rawQty = Math.abs(item.qty);
          const cleanQty = isGranel ? rawQty : Math.round(rawQty);
          const stockDelta = isDevSale ? cleanQty : -cleanQty;
          let newStock = currentStock + stockDelta;
          if (!isGranel) {
            newStock = Math.round(newStock);
          }
          newStock = Math.max(0, newStock);

          // Insert details
          await clientTarget.query(
            `INSERT INTO Ventas_Detalle (venta_id, producto_id, cantidad, precio_unitario_usd, tipo_precio, total_fila_usd)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              saleId,
              prodId,
              cleanQty,
              item.precio_unitario_usd || item.priceUSD || item.product?.precio_detalle_usd || 0,
              item.tipo_precio || item.priceType || 'Detalle',
              item.total_fila_usd || item.totalUSD || (cleanQty * (item.priceUSD || item.product?.precio_detalle_usd || 0))
            ]
          );

          // Si el producto es un COMBO, descontar en cascada el stock de sus componentes de receta
          const isCombo = !!(prodRes.rows[0].es_combo || item.product?.es_combo);
          const prodDesc = prodRes.rows[0].descripcion || item.product?.description || 'Producto';

          if (isCombo) {
            const comboRes = await clientTarget.query(
              `SELECT c.producto_hijo_id, c.cantidad, p.stock_actual, p.a_granel, p.descripcion 
               FROM Combos_Recetas c 
               JOIN Productos p ON c.producto_hijo_id = p.id 
               WHERE c.producto_padre_id = $1`,
              [prodId]
            );

            for (const comp of comboRes.rows) {
              const compId = comp.producto_hijo_id;
              const compDesc = comp.descripcion || `Componente #${compId}`;
              const compCurrentStock = parseFloat(comp.stock_actual || 0);
              const compIsGranel = !!comp.a_granel;
              const compQtyPerCombo = parseFloat(comp.cantidad || 1);
              const totalCompQty = compQtyPerCombo * cleanQty;
              const compDelta = isDevSale ? totalCompQty : -totalCompQty;
              let compNewStock = compCurrentStock + compDelta;
              if (!compIsGranel) {
                compNewStock = Math.round(compNewStock);
              }
              compNewStock = Math.max(0, compNewStock);

              await clientTarget.query('UPDATE Productos SET stock_actual = $1 WHERE id = $2', [compNewStock, compId]);

              const motivoCombo = isDevSale 
                ? `Devolución Combo "${prodDesc}": ${factura_nro}` 
                : `Venta Combo "${prodDesc}": ${factura_nro}`;

              try {
                await clientTarget.query(
                  `INSERT INTO Movimientos_Inventario (producto_id, usuario_id, tipo, cantidad, stock_anterior, stock_posterior, motivo)
                   VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                  [compId, userId, isDevSale ? 'Devolucion' : 'Venta', compDelta, compCurrentStock, compNewStock, motivoCombo]
                );
              } catch (kardexErr) {
                const fallbackType = compDelta >= 0 ? 'Entrada' : 'Salida';
                await clientTarget.query(
                  `INSERT INTO Movimientos_Inventario (producto_id, usuario_id, tipo, cantidad, stock_anterior, stock_posterior, motivo)
                   VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                  [compId, userId, fallbackType, compDelta, compCurrentStock, compNewStock, motivoCombo]
                ).catch(() => {});
              }
            }

            // Recalcular y actualizar el stock virtual resultante del combo padre
            const recalcRes = await clientTarget.query(
              `SELECT MIN(FLOOR(p.stock_actual / c.cantidad)) AS virtual_stock
               FROM Combos_Recetas c
               JOIN Productos p ON c.producto_hijo_id = p.id
               WHERE c.producto_padre_id = $1 AND c.cantidad > 0`,
              [prodId]
            );
            const newVirtualStock = Math.max(0, parseFloat(recalcRes.rows[0]?.virtual_stock || 0));
            await clientTarget.query('UPDATE Productos SET stock_actual = $1 WHERE id = $2', [newVirtualStock, prodId]);

            // Registrar también el movimiento del combo padre en Kardex
            const motivoPadre = isDevSale 
              ? `Devolución Facturada: ${factura_nro} (Combo ${cleanQty} uds)` 
              : `Venta Facturada: ${factura_nro} (Combo ${cleanQty} uds)`;
            try {
              await clientTarget.query(
                `INSERT INTO Movimientos_Inventario (producto_id, usuario_id, tipo, cantidad, stock_anterior, stock_posterior, motivo)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [prodId, userId, isDevSale ? 'Devolucion' : 'Venta', isDevSale ? cleanQty : -cleanQty, currentStock, newVirtualStock, motivoPadre]
              );
            } catch (errPadre) {
              const fallbackType = isDevSale ? 'Entrada' : 'Salida';
              await clientTarget.query(
                `INSERT INTO Movimientos_Inventario (producto_id, usuario_id, tipo, cantidad, stock_anterior, stock_posterior, motivo)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [prodId, userId, fallbackType, isDevSale ? cleanQty : -cleanQty, currentStock, newVirtualStock, motivoPadre]
              ).catch(() => {});
            }
          } else {
            // Producto estándar no combo: descuento directo
            // Update Stock (increment for DEV-, decrement for FAC-)
            await clientTarget.query('UPDATE Productos SET stock_actual = $1 WHERE id = $2', [newStock, prodId]);

            // Log Kardex
            try {
              await clientTarget.query(
                `INSERT INTO Movimientos_Inventario (producto_id, usuario_id, tipo, cantidad, stock_anterior, stock_posterior, motivo)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [prodId, userId, isDevSale ? 'Devolucion' : 'Venta', stockDelta, currentStock, newStock, isDevSale ? `Devolución Facturada: ${factura_nro}` : `Venta Facturada: ${factura_nro}`]
              );
            } catch (kardexErr) {
              if (kardexErr.message && kardexErr.message.includes('tipo_movimiento_inv')) {
                const fallbackType = stockDelta >= 0 ? 'Entrada' : 'Salida';
                await clientTarget.query(
                  `INSERT INTO Movimientos_Inventario (producto_id, usuario_id, tipo, cantidad, stock_anterior, stock_posterior, motivo)
                   VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                  [prodId, userId, fallbackType, stockDelta, currentStock, newStock, isDevSale ? `Devolución Facturada: ${factura_nro}` : `Venta Facturada: ${factura_nro}`]
                );
              } else {
                console.warn('⚠️ No se pudo registrar Kardex en Postgres para la venta:', kardexErr.message);
              }
            }
          }
        }
      }

      // Insert Payments
      for (const p of s.pagos) {
        // Adjust client credit if Credit was used (positive for credit purchase, negative for credit return)
        if (p.metodo === 'CreditoCliente' && (p.monto || p.montoUSD)) {
          const mUSD = p.montoUSD || p.monto || 0;
          if (mUSD !== 0) {
            await clientTarget.query(
              'UPDATE Clientes SET credito_disponible = GREATEST(0, LEAST(limite_credito, credito_disponible - $1)) WHERE id = $2',
              [mUSD, clientId]
            );
          }
        }

        const saleRate = parseFloat(s.tasa_cambio || s.tasa || (s.totalVES && s.totalUSD ? s.totalVES / s.totalUSD : 1)) || 1.00;
        let payUSD = parseFloat(p.montoUSD || 0);
        let payVES = parseFloat(p.montoVES || 0);

        if (!payUSD && !payVES) {
          const rawMonto = parseFloat(p.monto || 0);
          const isBs = ['efectivobs', 'tarjetabs', 'pagomovil', 'biopago'].includes(String(p.metodo || '').toLowerCase());
          if (isBs) {
            payVES = rawMonto;
            payUSD = rawMonto / saleRate;
          } else {
            payUSD = rawMonto;
            payVES = rawMonto * saleRate;
          }
        } else if (!payUSD && payVES) {
          payUSD = payVES / saleRate;
        } else if (payUSD && !payVES) {
          payVES = payUSD * saleRate;
        }

        try {
          await clientTarget.query(
            `INSERT INTO Pagos_Venta (venta_id, metodo_pago, monto_entregado_usd, monto_entregado_ves, monto_vuelto_usd, monto_vuelto_ves, banco_emisor, numero_referencia)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [saleId, p.metodo, payUSD, payVES, s.vueltoUSD || 0, s.vueltoVES || 0, p.banco || '', p.referencia || '']
          );
        } catch (payErr) {
          if (payErr.message && payErr.message.includes('pagos_venta_metodo_pago_check')) {
            console.log('⚠️ Eliminando restricción legacy CHECK pagos_venta_metodo_pago_check en caliente...');
            await pool.query('ALTER TABLE Pagos_Venta DROP CONSTRAINT IF EXISTS pagos_venta_metodo_pago_check');
            await clientTarget.query(
              `INSERT INTO Pagos_Venta (venta_id, metodo_pago, monto_entregado_usd, monto_entregado_ves, monto_vuelto_usd, monto_vuelto_ves, banco_emisor, numero_referencia)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
              [saleId, p.metodo, p.monto, p.montoVES || 0, s.vueltoUSD || 0, s.vueltoVES || 0, p.banco || '', p.referencia || '']
            );
          } else {
            throw payErr;
          }
        }

        // Vincular automáticamente el movimiento bancario BDV a esta venta si tiene referencia
        const payRef = String(p.referencia || p.numero_referencia || '').trim().replace(/[^a-zA-Z0-9]/g, '');
        if (payRef && payRef.length >= 4) {
          try {
            await clientTarget.query(
              `UPDATE Movimientos_Bancarios_BDV 
               SET conciliado = TRUE, venta_id = $1 
               WHERE (referencia = $2 OR referencia LIKE $3 OR $2 LIKE ('%' || referencia))
                 AND (conciliado IS FALSE OR conciliado IS NULL)`,
              [saleId, payRef, `%${payRef}`]
            );
          } catch (_) {}
        }
      }

      await clientTarget.query('COMMIT');
      return {
        ...s,
        id: saleId,
        factura_nro,
        client_uuid: clientUuid || undefined,
        fecha: getLocalISODateString(new Date(saleRes.rows[0].fecha))
      };
    } catch (err) {
      await clientTarget.query('ROLLBACK').catch(() => {});
      // Carrera concurrente exacta con mismo client_uuid (PostgreSQL 23505 unique_violation)
      if (err && err.code === '23505' && clientUuid) {
        try {
          const existingRes = await pool.query('SELECT id, factura_nro, fecha FROM Ventas WHERE client_uuid = $1 LIMIT 1', [clientUuid]);
          if (existingRes.rowCount > 0) {
            const ex = existingRes.rows[0];
            return {
              ...s,
              id: ex.id,
              factura_nro: ex.factura_nro,
              client_uuid: clientUuid,
              fecha: getLocalISODateString(new Date(ex.fecha)),
              deduplicated: true
            };
          }
        } catch (_) {}
      }
      if (isPgConnectionError(err)) {
        markPostgresDegraded(err);
        if (fromWalFlush) throw err;
        console.warn('⚠️ [saveSale] PostgreSQL cayó durante el cobro. Guardando venta en cola WAL (pending_tx.jsonl):', err.message);
        return enqueuePendingTx('sale', { ...s, client_uuid: clientUuid || crypto.randomUUID() });
      }
      console.error('Error al registrar venta en Postgres:', err.message);
      throw err; // Errores de validación/negocio (ej: crédito insuficiente) sí se propagan al frontend
    } finally {
      if (clientTarget) {
        try { clientTarget.release(); } catch (_) {}
      }
    }
  }

  // PostgreSQL momentáneamente desconectado: resguardar en cola WAL (pending_tx.jsonl) para sincronización automática
  if (isPostgresConfigured) {
    if (fromWalFlush) {
      const e = new Error('PostgreSQL desconectado durante drenado WAL');
      e.code = 'ECONNREFUSED';
      throw e;
    }
    return enqueuePendingTx('sale', { ...s, client_uuid: clientUuid || crypto.randomUUID() });
  }

  // JSON fallback: generate a sequential invoice number based on current max in file
  const sales = readJsonFile('sales.json', []);
  let factura_nro_json = s.factura_nro;
  if (!factura_nro_json || !factura_nro_json.startsWith('DEV-')) {
    const numbers = sales
      .map(sale => { const m = sale.factura_nro?.match(/^FAC-(\d+)$/); return m ? parseInt(m[1], 10) : 0; })
      .filter(n => n > 0);
    const maxNum = numbers.length > 0 ? Math.max(...numbers) : 0;
    factura_nro_json = `FAC-${String(maxNum + 1).padStart(6, '0')}`;
  }
  // Adjust client credit in JSON fallback if Credit was used
  const creditPayment = (s.pagos || []).find(p => p.metodo === 'CreditoCliente');
  if (creditPayment) {
    const montoUsd = creditPayment.montoUSD || creditPayment.monto || 0;
    if (montoUsd !== 0) {
      const clients = readJsonFile('clients.json', mockClients);
      const cIdx = clients.findIndex(c => c.cedula_rif === s.client?.cedula_rif || c.id === s.client?.id);
      if (cIdx !== -1) {
        const lim = clients[cIdx].limite_credito || 0;
        clients[cIdx].credito_disponible = Math.min(lim, Math.max(0, (clients[cIdx].credito_disponible || 0) - montoUsd));
        clients[cIdx].saldo_pendiente = Math.max(0, lim - clients[cIdx].credito_disponible);
        writeJsonFile('clients.json', clients);
      }
    }
  }

  const newSale = {
    ...s,
    factura_nro: factura_nro_json,
    id: Date.now(),
    fecha: getLocalISODateString()
  };
  sales.push(newSale);
  writeJsonFile('sales.json', sales);
  return newSale;
}

export async function getCierres() {
  if (usePostgres) {
    try {
      const res = await pool.query(`
        SELECT c.id, c.usuario_id, c.fecha_apertura, c.fecha_cierre, c.monto_apertura_usd, c.monto_apertura_ves,
               c.monto_cierre_real_usd, c.monto_cierre_real_ves, c.monto_cierre_esperado_usd, c.monto_cierre_esperado_ves,
               c.venta_total_usd, c.utilidad_usd, c.detalles_json,
               c.vuelto_entregado_usd, c.vuelto_entregado_ves,
               c.ventas_efectivo_usd, c.ventas_efectivo_ves,
               c.abono_clientes_usd, c.abono_clientes_ves,
               c.entrada_efectivo_usd, c.entrada_efectivo_ves,
               c.salida_efectivo_usd, c.salida_efectivo_ves,
               c.devolucion_efectivo_usd, c.devolucion_efectivo_ves,
               u.nombre as usuario, c.estatus, c.estacion_nombre as terminal
        FROM Cajas_Apertura_Cierre c
        LEFT JOIN Usuarios u ON c.usuario_id = u.id
        ORDER BY c.id DESC
      `);
      // Pre-calculate live metrics for any open box (estatus = 'Abierta')
      const liveDataByCajaId = {};
      const openBoxes = res.rows.filter(r => r.estatus === 'Abierta');
      for (const openR of openBoxes) {
        try {
          // 1. Live sales and change for this open box
          const liveSalesRes = await pool.query(`
            SELECT 
              COALESCE(SUM(CASE WHEN v.factura_nro LIKE 'DEV-%' THEN -v.total_usd ELSE v.total_usd END), 0) as venta_total_usd,
              COALESCE(SUM(CASE WHEN v.factura_nro LIKE 'DEV-%' THEN -v.total_ves ELSE v.total_ves END), 0) as venta_total_ves,
              COALESCE(SUM(v.vuelto_usd), 0) as vuelto_usd,
              COALESCE(SUM(v.vuelto_ves), 0) as vuelto_ves,
              COALESCE(SUM(v.descuento_usd), 0) as descuentos_usd
            FROM Ventas v
            WHERE v.caja_id = $1 OR (v.caja_id IS NULL AND v.fecha >= $2 AND v.usuario_id = $3)
          `, [openR.id, openR.fecha_apertura, openR.usuario_id]);

          const sRow = liveSalesRes.rows[0] || {};
          const liveVentaTotal = parseFloat(sRow.venta_total_usd || 0);
          const liveVentaTotalVes = parseFloat(sRow.venta_total_ves || 0);
          const liveVueltosUsd = parseFloat(sRow.vuelto_usd || 0);
          const liveVueltosVes = parseFloat(sRow.vuelto_ves || 0);
          const liveDescuentosUsd = parseFloat(sRow.descuentos_usd || 0);

          // 2. Payments breakdown for this open box
          const livePaymentsRes = await pool.query(`
            SELECT 
              LOWER(pv.metodo_pago) as metodo,
              COALESCE(SUM(pv.monto_entregado_usd), 0) as total_usd,
              COALESCE(SUM(pv.monto_entregado_ves), 0) as total_ves
            FROM Pagos_Venta pv
            JOIN Ventas v ON pv.venta_id = v.id
            WHERE v.caja_id = $1 OR (v.caja_id IS NULL AND v.fecha >= $2 AND v.usuario_id = $3)
            GROUP BY LOWER(pv.metodo_pago)
          `, [openR.id, openR.fecha_apertura, openR.usuario_id]);

          let liveVentasEfectivoUsd = 0;
          let liveVentasEfectivoVes = 0;
          let livePagosPagoMovilVes = 0;
          let livePagosPuntoVes = 0;
          let livePagosBiopagoVes = 0;
          let livePagosTransferenciaVes = 0;
          let livePagosTarjetaUsd = 0;
          let livePagosZelleUsd = 0;
          let livePagosBinanceUsd = 0;
          let livePagosPayPalUsd = 0;
          let livePagosCreditoUsd = 0;
          let livePagosCasheaUsd = 0;

          for (const p of livePaymentsRes.rows) {
            const m = (p.metodo || '').toLowerCase().trim();
            const valUsd = parseFloat(p.total_usd || 0);
            const valVes = parseFloat(p.total_ves || 0);
            if (m === 'efectivo$' || m.includes('efectivo$') || m.includes('efectivousd') || m.includes('efectivo_usd') || m.includes('dolares') || (m.includes('efectivo') && !m.includes('bs'))) {
              liveVentasEfectivoUsd += valUsd;
            } else if (m === 'efectivobs' || m.includes('efectivobs') || m.includes('efectivo_ves') || m.includes('bolivares') || (m.includes('efectivo') && m.includes('bs'))) {
              liveVentasEfectivoVes += valVes;
            } else if (m.includes('pagomovil')) {
              livePagosPagoMovilVes += valVes;
            } else if (m.includes('punto') || m.includes('tarjetabs') || m.includes('tarjeta')) {
              livePagosPuntoVes += valVes;
            } else if (m.includes('biopago')) {
              livePagosBiopagoVes += valVes;
            } else if (m.includes('transferencia')) {
              livePagosTransferenciaVes += valVes;
            } else if (m.includes('zelle')) {
              livePagosZelleUsd += valUsd;
            } else if (m.includes('binance')) {
              livePagosBinanceUsd += valUsd;
            } else if (m.includes('paypal')) {
              livePagosPayPalUsd += valUsd;
            } else if (m.includes('credito')) {
              livePagosCreditoUsd += valUsd;
            } else if (m.includes('cashea')) {
              livePagosCasheaUsd += valUsd;
            }
          }

          // Fallback: if liveVentaTotal > 0 and no electronic payments were recorded, all non-BS is cash USD
          if (liveVentasEfectivoUsd === 0 && liveVentaTotal > 0 && livePagosZelleUsd === 0 && livePagosBinanceUsd === 0 && livePagosPayPalUsd === 0 && livePagosCreditoUsd === 0 && livePagosCasheaUsd === 0 && livePagosPagoMovilVes === 0 && livePagosPuntoVes === 0 && livePagosBiopagoVes === 0 && liveVentasEfectivoVes === 0) {
            liveVentasEfectivoUsd = liveVentaTotal;
          }

          // 3. Movements (entradas / salidas)
          const liveMovsRes = await pool.query(`
            SELECT tipo, COALESCE(SUM(monto_usd), 0) as total_usd, COALESCE(SUM(monto_ves), 0) as total_ves
            FROM Movimientos_Caja
            WHERE caja_id = $1 OR (caja_id IS NULL AND fecha >= $2 AND usuario_id = $3)
            GROUP BY tipo
          `, [openR.id, openR.fecha_apertura, openR.usuario_id]).catch(() => ({ rows: [] }));

          let liveEntradaUsd = 0, liveEntradaVes = 0, liveSalidaUsd = 0, liveSalidaVes = 0;
          for (const mov of (liveMovsRes.rows || [])) {
            if (mov.tipo === 'ENTRADA') {
              liveEntradaUsd += parseFloat(mov.total_usd || 0);
              liveEntradaVes += parseFloat(mov.total_ves || 0);
            } else if (mov.tipo === 'SALIDA') {
              liveSalidaUsd += parseFloat(mov.total_usd || 0);
              liveSalidaVes += parseFloat(mov.total_ves || 0);
            }
          }

          // 4. Live profit from sold items
          const liveProfitRes = await pool.query(`
            SELECT 
              COALESCE(SUM(
                CASE WHEN v.factura_nro LIKE 'DEV-%' THEN -1 ELSE 1 END * (
                  (vd.cantidad * vd.precio_unitario_usd) - (vd.cantidad * COALESCE(p.precio_costo_usd, 0))
                )
              ), 0) as utilidad_bruta,
              COALESCE(SUM(vd.cantidad * COALESCE(p.precio_costo_usd, 0)), 0) as costo_total
            FROM Ventas_Detalle vd
            JOIN Ventas v ON vd.venta_id = v.id
            LEFT JOIN Productos p ON vd.producto_id = p.id
            WHERE v.caja_id = $1 OR (v.caja_id IS NULL AND v.fecha >= $2 AND v.usuario_id = $3)
          `, [openR.id, openR.fecha_apertura, openR.usuario_id]).catch(() => ({ rows: [{ utilidad_bruta: 0, costo_total: 0 }] }));

          const profitRow = liveProfitRes.rows[0] || {};
          const liveUtilidad = parseFloat(profitRow.utilidad_bruta || 0);
          const liveCosto = parseFloat(profitRow.costo_total || 0);

          const apUsd = parseFloat(openR.monto_apertura_usd || 0);
          const apVes = parseFloat(openR.monto_apertura_ves || 0);
          const liveExpectedUsd = Math.max(0, apUsd + liveVentasEfectivoUsd + liveEntradaUsd - liveSalidaUsd);
          const liveExpectedVes = Math.max(0, apVes + liveVentasEfectivoVes + liveEntradaVes - liveSalidaVes);

          liveDataByCajaId[openR.id] = {
            ventaTotalUsd: liveVentaTotal,
            ventasTotalesUsd: liveVentaTotal,
            ventaTotalVes: liveVentaTotalVes,
            ventaBrutaUsd: liveVentaTotal + liveDescuentosUsd,
            descuentosUsd: liveDescuentosUsd,
            utilidadUsd: liveUtilidad,
            costoTotalUsd: liveCosto,
            expectedUsd: liveExpectedUsd,
            expectedVes: liveExpectedVes,
            dineroEnCajaExpected: liveExpectedUsd,
            realUsd: liveExpectedUsd,
            realVes: liveExpectedVes,
            ventasEfectivoUsd: liveVentasEfectivoUsd,
            ventasEfectivoVes: liveVentasEfectivoVes,
            vueltosEntregadosUsd: liveVueltosUsd,
            vueltosEntregadosVes: liveVueltosVes,
            entradaEfectivoUsd: liveEntradaUsd,
            entradaEfectivoVes: liveEntradaVes,
            salidaEfectivoUsd: liveSalidaUsd,
            salidaEfectivoVes: liveSalidaVes,
            pagosEfectivoUsd: liveVentasEfectivoUsd,
            pagosEfectivoBsVes: liveVentasEfectivoVes,
            pagosPagoMovilVes: livePagosPagoMovilVes,
            pagosPuntoVes: livePagosPuntoVes,
            pagosBiopagoVes: livePagosBiopagoVes,
            pagosTransferenciaVes: livePagosTransferenciaVes,
            pagosTarjetaUsd: livePagosTarjetaUsd,
            pagosZelleUsd: livePagosZelleUsd,
            pagosBinanceUsd: livePagosBinanceUsd,
            pagosPayPalUsd: livePagosPayPalUsd,
            pagosCreditoUsd: livePagosCreditoUsd,
            pagosCasheaUsd: livePagosCasheaUsd,
          };
        } catch (liveErr) {
          console.error('Error calculando live data para caja abierta', openR.id, liveErr.message);
        }
      }

      return res.rows.map(r => {
        let parsedDetails = {};
        if (r.detalles_json) {
          try {
            parsedDetails = JSON.parse(r.detalles_json);
          } catch (e) {
            console.error('Error parsing detalles_json', e);
          }
        }
        const isOpenShift = r.estatus === 'Abierta';
        const live = isOpenShift ? (liveDataByCajaId[r.id] || {}) : {};

        const fApertura = r.fecha_apertura ? getLocalISODateString(r.fecha_apertura) : getLocalISODateString();
        const fCierre = isOpenShift || !r.fecha_cierre ? null : getLocalISODateString(r.fecha_cierre);

        const cajeroName = parsedDetails.usuario || r.usuario || 'SISTEMA';

        const sqlVueltosUsd = parseFloat(r.vuelto_entregado_usd || '0');
        const sqlVueltosVes = parseFloat(r.vuelto_entregado_ves || '0');

        const finalVueltosUsd = isOpenShift ? (live.vueltosEntregadosUsd ?? 0) : (sqlVueltosUsd > 0 ? sqlVueltosUsd : (parsedDetails.vueltosEntregadosUsd ?? parsedDetails.vueltosUsd ?? parsedDetails.vueltosEntregadosUSD ?? parsedDetails.vueltoUSD ?? 0));
        const finalVueltosVes = isOpenShift ? (live.vueltosEntregadosVes ?? 0) : (sqlVueltosVes > 0 ? sqlVueltosVes : (parsedDetails.vueltosEntregadosVes ?? parsedDetails.vueltosVes ?? parsedDetails.vueltosEntregadosVES ?? parsedDetails.vueltoVES ?? 0));

        const sqlVentasUsd = parseFloat(r.ventas_efectivo_usd || '0');
        const sqlVentasVes = parseFloat(r.ventas_efectivo_ves || '0');
        const finalVentasEfectivoUsd = isOpenShift ? (live.ventasEfectivoUsd ?? 0) : (sqlVentasUsd > 0 ? sqlVentasUsd : (parsedDetails.ventasEfectivoUsd ?? 0));
        const finalVentasEfectivoVes = isOpenShift ? (live.ventasEfectivoVes ?? 0) : (sqlVentasVes > 0 ? sqlVentasVes : (parsedDetails.ventasEfectivoVes ?? 0));

        const sqlAbonosUsd = parseFloat(r.abono_clientes_usd || '0');
        const sqlAbonosVes = parseFloat(r.abono_clientes_ves || '0');
        const finalAbonosUsd = sqlAbonosUsd > 0 ? sqlAbonosUsd : (parsedDetails.abonoClientesUsd ?? parsedDetails.abonosUsd ?? 0);
        const finalAbonosVes = sqlAbonosVes > 0 ? sqlAbonosVes : (parsedDetails.abonoClientesVes ?? parsedDetails.abonosVes ?? 0);

        const sqlEntradasUsd = parseFloat(r.entrada_efectivo_usd || '0');
        const sqlEntradasVes = parseFloat(r.entrada_efectivo_ves || '0');
        const finalEntradasUsd = isOpenShift ? (live.entradaEfectivoUsd ?? 0) : (sqlEntradasUsd > 0 ? sqlEntradasUsd : (parsedDetails.entradaEfectivoUsd ?? 0));
        const finalEntradasVes = isOpenShift ? (live.entradaEfectivoVes ?? 0) : (sqlEntradasVes > 0 ? sqlEntradasVes : (parsedDetails.entradaEfectivoVes ?? 0));

        const sqlSalidasUsd = parseFloat(r.salida_efectivo_usd || '0');
        const sqlSalidasVes = parseFloat(r.salida_efectivo_ves || '0');
        const finalSalidasUsd = isOpenShift ? (live.salidaEfectivoUsd ?? 0) : (sqlSalidasUsd > 0 ? sqlSalidasUsd : (parsedDetails.salidaEfectivoUsd ?? 0));
        const finalSalidasVes = isOpenShift ? (live.salidaEfectivoVes ?? 0) : (sqlSalidasVes > 0 ? sqlSalidasVes : (parsedDetails.salidaEfectivoVes ?? 0));

        const sqlDevUsd = parseFloat(r.devolucion_efectivo_usd || '0');
        const sqlDevVes = parseFloat(r.devolucion_efectivo_ves || '0');
        const finalDevUsd = sqlDevUsd > 0 ? sqlDevUsd : (parsedDetails.devolucionEfectivoUsd ?? 0);
        const finalDevVes = sqlDevVes > 0 ? sqlDevVes : (parsedDetails.devolucionEfectivoVes ?? 0);

        const aperturaUsdVal = parseFloat(r.monto_apertura_usd || 0);
        const aperturaVesVal = parseFloat(r.monto_apertura_ves || 0);

        const ventaTotalUsdVal = isOpenShift ? (live.ventaTotalUsd ?? 0) : (r.venta_total_usd ? parseFloat(r.venta_total_usd) : (parsedDetails.ventaTotalUsd ?? 0));
        const utilidadUsdVal = isOpenShift ? (live.utilidadUsd ?? 0) : (r.utilidad_usd ? parseFloat(r.utilidad_usd) : (parsedDetails.utilidadUsd ?? 0));

        const calcClosedExpectedUsd = Math.max(0, aperturaUsdVal + finalVentasEfectivoUsd + finalAbonosUsd + finalEntradasUsd - finalSalidasUsd - finalDevUsd - finalVueltosUsd);
        const calcClosedExpectedVes = Math.max(0, aperturaVesVal + finalVentasEfectivoVes + finalAbonosVes + finalEntradasVes - finalSalidasVes - finalDevVes - finalVueltosVes);

        const expectedUsdVal = isOpenShift 
          ? (live.expectedUsd ?? aperturaUsdVal) 
          : (r.monto_cierre_esperado_usd && parseFloat(r.monto_cierre_esperado_usd) > 0 
              ? parseFloat(r.monto_cierre_esperado_usd) 
              : (parsedDetails.dineroEnCajaExpected && parsedDetails.dineroEnCajaExpected > 0 
                  ? parsedDetails.dineroEnCajaExpected 
                  : calcClosedExpectedUsd));

        const expectedVesVal = isOpenShift 
          ? (live.expectedVes ?? aperturaVesVal) 
          : (r.monto_cierre_esperado_ves && parseFloat(r.monto_cierre_esperado_ves) > 0 
              ? parseFloat(r.monto_cierre_esperado_ves) 
              : (parsedDetails.expectedVes && parsedDetails.expectedVes > 0 
                  ? parsedDetails.expectedVes 
                  : calcClosedExpectedVes));

        const realUsdVal = isOpenShift 
          ? expectedUsdVal 
          : (r.monto_cierre_real_usd && parseFloat(r.monto_cierre_real_usd) > 0 
              ? parseFloat(r.monto_cierre_real_usd) 
              : (parsedDetails.realUsd && parsedDetails.realUsd > 0 
                  ? parsedDetails.realUsd 
                  : (r.monto_cierre_real_usd !== null && r.monto_cierre_real_usd !== undefined && r.monto_cierre_esperado_usd && parseFloat(r.monto_cierre_esperado_usd) > 0 
                      ? parseFloat(r.monto_cierre_real_usd) 
                      : expectedUsdVal)));

        const realVesVal = isOpenShift 
          ? expectedVesVal 
          : (r.monto_cierre_real_ves && parseFloat(r.monto_cierre_real_ves) > 0 
              ? parseFloat(r.monto_cierre_real_ves) 
              : (parsedDetails.realVes && parsedDetails.realVes > 0 
                  ? parsedDetails.realVes 
                  : (r.monto_cierre_real_ves !== null && r.monto_cierre_real_ves !== undefined && r.monto_cierre_esperado_ves && parseFloat(r.monto_cierre_esperado_ves) > 0 
                      ? parseFloat(r.monto_cierre_real_ves) 
                      : expectedVesVal)));

        return {
          ...parsedDetails,
          ...live,
          id: r.id,
          usuarioId: r.usuario_id || parsedDetails.usuarioId,
          timestamp: (parsedDetails.id && typeof parsedDetails.id === 'number' && parsedDetails.id > 1000000000000) ? parsedDetails.id : undefined,
          fechaApertura: fApertura,
          fechaCierre: fCierre,
          fecha: fCierre || fApertura,
          aperturaUsd: aperturaUsdVal,
          aperturaVes: aperturaVesVal,
          realUsd: realUsdVal,
          realVes: realVesVal,
          expectedUsd: expectedUsdVal,
          expectedVes: expectedVesVal,
          dineroEnCajaExpected: expectedUsdVal,
          ventaTotalUsd: ventaTotalUsdVal,
          ventasTotalesUsd: ventaTotalUsdVal,
          utilidadUsd: utilidadUsdVal,
          vueltosEntregadosUsd: finalVueltosUsd,
          vueltosEntregadosVes: finalVueltosVes,
          ventasEfectivoUsd: finalVentasEfectivoUsd,
          ventasEfectivoVes: finalVentasEfectivoVes,
          pagosEfectivoUsd: parsedDetails.pagosEfectivoUsd ?? (live.pagosEfectivoUsd ?? finalVentasEfectivoUsd),
          pagosEfectivoBsVes: parsedDetails.pagosEfectivoBsVes ?? (live.pagosEfectivoBsVes ?? finalVentasEfectivoVes),
          pagosPuntoVes: parsedDetails.pagosPuntoVes ?? (live.pagosPuntoVes ?? 0),
          pagosPagoMovilVes: parsedDetails.pagosPagoMovilVes ?? (live.pagosPagoMovilVes ?? 0),
          pagosBiopagoVes: parsedDetails.pagosBiopagoVes ?? (live.pagosBiopagoVes ?? 0),
          pagosTransferenciaVes: parsedDetails.pagosTransferenciaVes ?? (live.pagosTransferenciaVes ?? 0),
          pagosTarjetaUsd: parsedDetails.pagosTarjetaUsd ?? (live.pagosTarjetaUsd ?? 0),
          pagosZelleUsd: parsedDetails.pagosZelleUsd ?? (live.pagosZelleUsd ?? 0),
          pagosBinanceUsd: parsedDetails.pagosBinanceUsd ?? (live.pagosBinanceUsd ?? 0),
          pagosPayPalUsd: parsedDetails.pagosPayPalUsd ?? (live.pagosPayPalUsd ?? 0),
          pagosCreditoUsd: parsedDetails.pagosCreditoUsd ?? (live.pagosCreditoUsd ?? 0),
          pagosCasheaUsd: parsedDetails.pagosCasheaUsd ?? (live.pagosCasheaUsd ?? 0),
          ventaBrutaUsd: parsedDetails.ventaBrutaUsd ?? (ventaTotalUsdVal + (parsedDetails.descuentosUsd || 0)),
          descuentosUsd: parsedDetails.descuentosUsd ?? 0,
          abonoClientesUsd: finalAbonosUsd,
          abonoClientesVes: finalAbonosVes,
          entradaEfectivoUsd: finalEntradasUsd,
          entradaEfectivoVes: finalEntradasVes,
          salidaEfectivoUsd: finalSalidasUsd,
          salidaEfectivoVes: finalSalidasVes,
          devolucionEfectivoUsd: finalDevUsd,
          devolucionEfectivoVes: finalDevVes,
          usuario: cajeroName,
          terminal: r.terminal || parsedDetails.terminal || 'CAJA_PRINCIPAL',
          status: isOpenShift ? 'Abierta' : 'Cerrada',
        };
      });
    } catch (err) {
      console.error('Error en getCierres (Postgres):', err.message);
    }
  }
  return readJsonFile('cierres.json', []);
}

export async function abrirCaja(usd, ves, usuarioId, terminal, usuarioNombre) {
  if (usePostgres) {
    try {
      let userId = parseInt(usuarioId);
      if (isNaN(userId) || userId <= 0) {
        if (usuarioNombre) {
          const uRes = await pool.query('SELECT id FROM Usuarios WHERE LOWER(nombre) = LOWER($1) OR LOWER(usuario) = LOWER($1) LIMIT 1', [usuarioNombre]);
          if (uRes.rowCount > 0) userId = uRes.rows[0].id;
        }
      }
      if (isNaN(userId) || userId <= 0) {
        const anyUser = await pool.query('SELECT id FROM Usuarios ORDER BY id ASC LIMIT 1');
        userId = anyUser.rowCount > 0 ? anyUser.rows[0].id : 1;
      }

      const termName = terminal || 'CAJA_01';
      const nowStr = getLocalISODateString();

      const sysConfig = await getCompanyConfig();
      const compartirApertura = sysConfig.compartir_apertura_caja !== false;

      // Cerrar únicamente cualquier apertura previa sin cerrar de ESTE MISMO usuario
      if (compartirApertura) {
        await pool.query(
          "UPDATE Cajas_Apertura_Cierre SET estatus = 'Cerrada', fecha_cierre = $2 WHERE usuario_id = $1 AND estatus = 'Abierta'",
          [userId, nowStr]
        ).catch(() => { });
      } else {
        await pool.query(
          "UPDATE Cajas_Apertura_Cierre SET estatus = 'Cerrada', fecha_cierre = $3 WHERE usuario_id = $1 AND estacion_nombre = $2 AND estatus = 'Abierta'",
          [userId, termName, nowStr]
        ).catch(() => { });
      }

      const res = await pool.query(
        `INSERT INTO Cajas_Apertura_Cierre (usuario_id, estacion_nombre, monto_apertura_usd, monto_apertura_ves, estatus, fecha_apertura)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [userId, termName, usd, ves, 'Abierta', nowStr]
      );
      return res.rows[0].id;
    } catch (err) {
      console.error('Error en abrirCaja (Postgres):', err.message);
      throw err;
    }
  }

  const activeCheck = readJsonFile('caja_activa.json', { abierta: false });

  activeCheck.abierta = true;
  activeCheck.aperturaUsd = usd;
  activeCheck.aperturaVes = ves;
  activeCheck.ventasUsd = 0;
  activeCheck.ventasVes = 0;
  activeCheck.movimientosUsd = 0;
  activeCheck.movimientosVes = 0;
  activeCheck.movimientos = [];
  activeCheck.fechaApertura = getLocalISODateString();
  writeJsonFile('caja_activa.json', activeCheck);
  return Date.now();
}

export async function cerrarCaja(cierre) {
  if (usePostgres) {
    try {
      const termName = cierre.terminal || cierre.estacion_nombre || 'CAJA_01';
      let userId = parseInt(cierre.usuarioId || cierre.usuario_id);
      if (isNaN(userId) || userId <= 0) {
        if (cierre.usuario) {
          const uRes = await pool.query('SELECT id FROM Usuarios WHERE LOWER(nombre) = LOWER($1) OR LOWER(usuario) = LOWER($1) LIMIT 1', [cierre.usuario]);
          if (uRes.rowCount > 0) userId = uRes.rows[0].id;
        }
      }

      let activeCaja;
      if (!isNaN(userId) && userId > 0) {
        // 1. Buscar si tiene caja abierta en esta terminal específica
        activeCaja = await pool.query(
          "SELECT id FROM Cajas_Apertura_Cierre WHERE estatus = 'Abierta' AND estacion_nombre = $1 AND usuario_id = $2 ORDER BY id DESC LIMIT 1",
          [termName, userId]
        );
        // 2. Si no tiene en esta terminal (caja compartida en red), buscar cualquier caja abierta de ESTE MISMO usuario
        if (activeCaja.rowCount === 0) {
          const sysConfig = await getCompanyConfig();
          if (sysConfig.compartir_apertura_caja !== false) {
            activeCaja = await pool.query(
              "SELECT id FROM Cajas_Apertura_Cierre WHERE estatus = 'Abierta' AND usuario_id = $1 ORDER BY id DESC LIMIT 1",
              [userId]
            );
          }
        }
      } else {
        // Si no se proporcionó usuario, buscar por terminal
        activeCaja = await pool.query(
          "SELECT id FROM Cajas_Apertura_Cierre WHERE estatus = 'Abierta' AND estacion_nombre = $1 ORDER BY id DESC LIMIT 1",
          [termName]
        );
      }
      if (activeCaja.rowCount > 0) {
        const cajaId = activeCaja.rows[0].id;

        const ventaTotalUsd = cierre.ventaTotalUsd ?? cierre.total_ventas_usd ?? cierre.venta_total_usd ?? 0;
        const utilidadUsd = cierre.utilidadUsd ?? 0;
        const detallesJson = JSON.stringify(cierre);
        const nowStr = getLocalISODateString();

        await pool.query(
          `UPDATE Cajas_Apertura_Cierre SET 
            fecha_cierre = $9, 
            monto_cierre_esperado_usd = $1, 
            monto_cierre_esperado_ves = $2, 
            monto_cierre_real_usd = $3, 
            monto_cierre_real_ves = $4, 
            estatus = 'Cerrada',
            venta_total_usd = $5,
            utilidad_usd = $6,
            detalles_json = $7,
            vuelto_entregado_usd = $10,
            vuelto_entregado_ves = $11,
            ventas_efectivo_usd = $12,
            ventas_efectivo_ves = $13,
            abono_clientes_usd = $14,
            abono_clientes_ves = $15,
            entrada_efectivo_usd = $16,
            entrada_efectivo_ves = $17,
            salida_efectivo_usd = $18,
            salida_efectivo_ves = $19,
            devolucion_efectivo_usd = $20,
            devolucion_efectivo_ves = $21
           WHERE id = $8`,
          [
            cierre.expectedUsd ?? cierre.dineroEnCajaExpected ?? cierre.total_esperado_usd ?? cierre.monto_cierre_esperado_usd ?? 0, 
            cierre.expectedVes ?? cierre.total_esperado_ves ?? cierre.monto_cierre_esperado_ves ?? 0, 
            cierre.realUsd ?? cierre.total_real_usd ?? cierre.monto_cierre_real_usd ?? 0, 
            cierre.realVes ?? cierre.total_real_ves ?? cierre.monto_cierre_real_ves ?? 0, 
            ventaTotalUsd, 
            utilidadUsd, 
            detallesJson,
            cajaId,
            nowStr,
            cierre.vueltosEntregadosUsd ?? cierre.vueltosUsd ?? 0,
            cierre.vueltosEntregadosVes ?? cierre.vueltosVes ?? 0,
            cierre.ventasEfectivoUsd ?? cierre.total_ventas_usd ?? 0,
            cierre.ventasEfectivoVes ?? cierre.total_ventas_ves ?? 0,
            cierre.abonoClientesUsd ?? cierre.abonosUsd ?? 0,
            cierre.abonoClientesVes ?? cierre.abonosVes ?? 0,
            cierre.entradaEfectivoUsd ?? 0,
            cierre.entradaEfectivoVes ?? 0,
            cierre.salidaEfectivoUsd ?? 0,
            cierre.salidaEfectivoVes ?? 0,
            cierre.devolucionEfectivoUsd ?? 0,
            cierre.devolucionEfectivoVes ?? 0
          ]
        );

        // Si este mismo usuario tenía cajas abiertas en otras terminales, cerrarlas todas para este usuario
        if (!isNaN(userId) && userId > 0) {
          await pool.query(
            "UPDATE Cajas_Apertura_Cierre SET estatus = 'Cerrada', fecha_cierre = $2 WHERE usuario_id = $1 AND estatus = 'Abierta' AND id != $3",
            [userId, nowStr, cajaId]
          ).catch((e) => {
            console.warn('[cerrarCaja] Aviso cerrando otras cajas del mismo usuario:', e.message);
          });
        }

        return true;
      }
    } catch (err) {
      if (isPgConnectionError(err)) {
        markPostgresDegraded(err);
        if (cierre && cierre._fromWalFlush) throw err;
        enqueuePendingTx('cierre', cierre);
        return true;
      }
      console.error('Error en cerrarCaja (Postgres):', err.message);
      throw err;
    }
  }

  if (isPostgresConfigured && (!usePostgres || !pgHealth.connected)) {
    if (cierre && cierre._fromWalFlush) {
      const e = new Error('PostgreSQL desconectado durante drenado WAL (cierre)');
      e.code = 'ECONNREFUSED';
      throw e;
    }
    enqueuePendingTx('cierre', cierre);
    return true;
  }

  const cierres = readJsonFile('cierres.json', []);
  const activeCheck = readJsonFile('caja_activa.json', { abierta: false });

  const newCierreObj = {
    ...cierre,
    id: cierre.id || Date.now(),
    fechaApertura: activeCheck.fechaApertura || cierre.fechaApertura || getLocalISODateString(),
    fechaCierre: getLocalISODateString(),
    aperturaUsd: activeCheck.aperturaUsd ?? cierre.aperturaUsd ?? 0,
    aperturaVes: activeCheck.aperturaVes ?? cierre.aperturaVes ?? 0,
    expectedUsd: cierre.expectedUsd ?? (cierre.dineroEnCajaExpected ?? 0),
    expectedVes: cierre.expectedVes ?? (cierre.expectedVes ?? 0),
    realUsd: cierre.realUsd ?? 0,
    realVes: cierre.realVes ?? 0,
    usuario: cierre.usuario || 'Anderson Laguna',
    status: 'Cerrada'
  };

  cierres.push(newCierreObj);
  writeJsonFile('cierres.json', cierres);

  activeCheck.abierta = false;
  writeJsonFile('caja_activa.json', activeCheck);
  return true;
}

export async function updateCierre(id, updated) {
  if (usePostgres) {
    try {
      const cierreId = parseInt(id);
      const detallesJson = JSON.stringify(updated);
      await pool.query(
        `UPDATE Cajas_Apertura_Cierre SET 
          monto_apertura_usd = $1, 
          monto_apertura_ves = $2, 
          monto_cierre_real_usd = $3, 
          monto_cierre_real_ves = $4,
          monto_cierre_esperado_usd = $5,
          monto_cierre_esperado_ves = $6,
          venta_total_usd = $7,
          utilidad_usd = $8,
          detalles_json = $9
         WHERE id = $10`,
        [
          updated.aperturaUsd,
          updated.aperturaVes,
          updated.realUsd,
          updated.realVes,
          updated.expectedUsd || updated.dineroEnCajaExpected,
          updated.expectedVes || 0,
          updated.ventaTotalUsd || 0,
          updated.utilidadUsd || 0,
          detallesJson,
          cierreId
        ]
      );
      return true;
    } catch (err) {
      console.error('Error en updateCierre (Postgres):', err.message);
      throw err;
    }
  }
  const cierres = readJsonFile('cierres.json', []);
  const idx = cierres.findIndex(c => String(c.id) === String(id));
  if (idx !== -1) {
    cierres[idx] = {
      ...cierres[idx],
      ...updated,
      id: cierres[idx].id
    };
    writeJsonFile('cierres.json', cierres);
    return cierres[idx];
  }
  return null;
}

export async function deleteCierre(id) {
  if (usePostgres) {
    try {
      const cierreId = parseInt(id);
      await pool.query('DELETE FROM Cajas_Apertura_Cierre WHERE id = $1', [cierreId]);
      return true;
    } catch (err) {
      console.error('Error en deleteCierre (Postgres):', err.message);
      throw err;
    }
  }
  const cierres = readJsonFile('cierres.json', []);
  const initialLength = cierres.length;
  const filtered = cierres.filter(c => String(c.id) !== String(id));
  if (filtered.length !== initialLength) {
    writeJsonFile('cierres.json', filtered);
    return true;
  }
  return false;
}

export async function getCajaEstado(terminal, usuarioId, usuarioNombre) {
  if (usePostgres) {
    try {
      const myTerminal = terminal || 'CAJA_01';
      let userId = parseInt(usuarioId);
      if (isNaN(userId) || userId <= 0) {
        if (usuarioNombre) {
          const uRes = await pool.query('SELECT id FROM Usuarios WHERE LOWER(nombre) = LOWER($1) OR LOWER(usuario) = LOWER($1) LIMIT 1', [usuarioNombre]);
          if (uRes.rowCount > 0) userId = uRes.rows[0].id;
        }
      }

      const sysConfig = await getCompanyConfig();
      const compartirApertura = sysConfig.compartir_apertura_caja !== false;

      let activeRes;
      if (!isNaN(userId) && userId > 0) {
        // 1. Prioridad: Caja abierta de este usuario específico en esta terminal
        activeRes = await pool.query(
          "SELECT * FROM Cajas_Apertura_Cierre WHERE estatus = 'Abierta' AND estacion_nombre = $1 AND usuario_id = $2 ORDER BY id DESC LIMIT 1",
          [myTerminal, userId]
        );

        // 2. Si no tiene en esta terminal específica:
        if (activeRes.rowCount === 0) {
          if (compartirApertura) {
            // Modo compartido: buscar cualquier caja abierta del MISMO usuario en otra terminal
            activeRes = await pool.query(
              "SELECT * FROM Cajas_Apertura_Cierre WHERE estatus = 'Abierta' AND usuario_id = $1 ORDER BY (estacion_nombre = $2) DESC, id DESC LIMIT 1",
              [userId, myTerminal]
            );
          }
        }
      } else {
        // Sin usuario específico, consultar estrictamente por terminal
        activeRes = await pool.query(
          "SELECT * FROM Cajas_Apertura_Cierre WHERE estatus = 'Abierta' AND estacion_nombre = $1 ORDER BY id DESC LIMIT 1",
          [myTerminal]
        );
      }
      if (!activeRes || activeRes.rowCount === 0) {
        return { abierta: false };
      }
      const caja = activeRes.rows[0];
      const cajaId = caja.id;

      const salesRes = await pool.query(`
        SELECT v.id, v.factura_nro, v.fecha, v.subtotal_usd, v.descuento_usd, v.total_usd, v.total_ves, v.con_ticket,
               v.vuelto_usd, v.vuelto_ves,
               v.estacion_nombre as terminal, c.cedula_rif as "clientDoc", c.nombre as "clientName", u.nombre as usuario,
               COALESCE((
                 SELECT json_agg(json_build_object(
                   'qty', vd.cantidad,
                   'precio_unitario_usd', vd.precio_unitario_usd,
                   'total_fila_usd', vd.total_fila_usd,
                   'product', json_build_object(
                     'barcode', p.codigo_barras_clave,
                     'description', p.descripcion,
                     'precio_costo_usd', p.precio_costo_usd,
                     'exento_impuesto', p.exento_impuesto,
                     'porcentaje_impuesto', p.porcentaje_impuesto
                   )
                 ))
                 FROM Ventas_Detalle vd
                 LEFT JOIN Productos p ON vd.producto_id = p.id
                 WHERE vd.venta_id = v.id
               ), '[]'::json) as items_json,
               COALESCE((
                 SELECT json_agg(json_build_object(
                   'metodo', pv.metodo_pago,
                   'monto', pv.monto_entregado_usd,
                   'montoVES', pv.monto_entregado_ves,
                   'vueltoUSD', pv.monto_vuelto_usd,
                   'vueltoVES', pv.monto_vuelto_ves
                 ))
                 FROM Pagos_Venta pv
                 WHERE pv.venta_id = v.id
               ), '[]'::json) as payments_json
        FROM Ventas v
        LEFT JOIN Clientes c ON v.cliente_id = c.id
        LEFT JOIN Usuarios u ON v.usuario_id = u.id
        WHERE v.caja_id = $1
        ORDER BY v.id ASC
      `, [cajaId]);

      const shiftSalesList = [];
      let salesCashUsd = 0;
      let salesCashVes = 0;

      for (const row of salesRes.rows) {
        let cashUsd = 0;
        let cashVes = 0;
        const pagos = (row.payments_json || []).map(p => {
          const m = parseFloat(p.monto || '0');
          const mVES = parseFloat(p.montoVES || '0');
          if (p.metodo === 'Efectivo$') cashUsd += m;
          if (p.metodo === 'EfectivoBs') cashVes += mVES;
          return {
            metodo: p.metodo,
            monto: m,
            montoVES: mVES
          };
        });

        let vUSD = parseFloat(row.vuelto_usd || '0');
        let vVES = parseFloat(row.vuelto_ves || '0');
        if (vUSD === 0 && row.payments_json && row.payments_json.length > 0) {
          vUSD = parseFloat(row.payments_json[0]?.vueltoUSD || '0');
        }
        if (vVES === 0 && row.payments_json && row.payments_json.length > 0) {
          vVES = parseFloat(row.payments_json[0]?.vueltoVES || '0');
        }
        salesCashUsd += (cashUsd - vUSD);
        salesCashVes += (cashVes - vVES);

        shiftSalesList.push({
          id: row.id,
          factura_nro: row.factura_nro,
          fecha: getLocalISODateString(new Date(row.fecha)),
          client: {
            cedula_rif: row.clientDoc,
            nombre: row.clientName
          },
          items: (row.items_json || []).map(i => ({
            qty: parseFloat(i.qty || 0),
            precio_unitario_usd: parseFloat(i.precio_unitario_usd || 0),
            total_fila_usd: parseFloat(i.total_fila_usd || 0),
            product: {
              barcode: i.product?.barcode || '',
              description: i.product?.description || '',
              precio_costo_usd: parseFloat(i.product?.precio_costo_usd || '0'),
              exento_impuesto: !!i.product?.exento_impuesto,
              porcentaje_impuesto: parseFloat(i.product?.porcentaje_impuesto || 0)
            }
          })),
          subtotal: parseFloat(row.subtotal_usd || 0),
          descuento: parseFloat(row.descuento_usd || 0),
          totalUSD: parseFloat(row.total_usd || 0),
          totalVES: parseFloat(row.total_ves || 0),
          pagos,
          vueltoUSD: vUSD,
          vueltoVES: vVES,
          usuario: row.usuario,
          terminal: row.terminal
        });
      }

      const movsRes = await pool.query("SELECT * FROM Movimientos_Caja WHERE caja_id = $1", [cajaId]);
      let totalMovUsd = 0;
      let totalMovVes = 0;
      let shiftAbonosUsd = 0;
      let shiftAbonosVes = 0;
      let shiftEntradasUsd = 0;
      let shiftEntradasVes = 0;
      let shiftSalidasUsd = 0;
      let shiftSalidasVes = 0;
      let shiftDevolucionesUsd = 0;
      let shiftDevolucionesVes = 0;

      let shiftPuntoVesMovs = 0;
      let shiftBiopagoVesMovs = 0;
      let shiftPagoMovilVesMovs = 0;
      let shiftTransferenciaVesMovs = 0;

      for (const m of movsRes.rows) {
        const mUsd = parseFloat(m.monto_usd || '0');
        const mVes = parseFloat(m.monto_ves || '0');
        const tipo = m.tipo;
        const desc = m.descripcion || '';
        const descUpper = desc.toUpperCase();
        const mPago = String(m.metodo_pago || 'EFECTIVO').toUpperCase();

        const isPunto = mPago === 'PUNTO' || mPago.includes('TARJETA') || descUpper.includes('PUNTO');
        const isBiopago = mPago === 'BIOPAGO' || descUpper.includes('BIOPAGO');
        const isPagoMovil = mPago === 'PAGO_MOVIL' || mPago === 'PAGOMOVIL' || descUpper.includes('PAGO MÓVIL') || descUpper.includes('PAGO_MOVIL');
        const isTransferencia = mPago === 'TRANSFERENCIA' || descUpper.includes('TRANSFERENCIA');

        const isDigitalAdvance = (descUpper.includes('VENTA EFECTIVO') || descUpper.includes('AVANCE')) && (isPunto || isBiopago || isPagoMovil || isTransferencia || descUpper.includes('COBRO DIGITAL')) || (mPago !== 'EFECTIVO' && mPago !== 'EFECTIVO$' && mPago !== 'EFECTIVOBS');

        if (tipo === 'Entrada' && isDigitalAdvance) {
          if (isPunto) shiftPuntoVesMovs += mVes;
          else if (isBiopago) shiftBiopagoVesMovs += mVes;
          else if (isPagoMovil) shiftPagoMovilVesMovs += mVes;
          else if (isTransferencia) shiftTransferenciaVesMovs += mVes;
        }

        if (tipo === 'Entrada') {
          totalMovUsd += mUsd;
          totalMovVes += mVes;
          if (desc.startsWith('Abono')) {
            shiftAbonosUsd += mUsd;
            shiftAbonosVes += mVes;
          } else if (!isDigitalAdvance) {
            shiftEntradasUsd += mUsd;
            shiftEntradasVes += mVes;
          }
        } else if (tipo === 'Devolucion') {
          totalMovUsd -= mUsd;
          totalMovVes -= mVes;
          shiftDevolucionesUsd += mUsd;
          shiftDevolucionesVes += mVes;
        } else {
          totalMovUsd -= mUsd;
          totalMovVes -= mVes;
          shiftSalidasUsd += mUsd;
          shiftSalidasVes += mVes;
        }
      }

      // Query Abonos strictly by caja_id for this exact session
      const abonosRes = await pool.query(`
        SELECT a.id, a.cliente_id, a.monto_usd as monto, a.monto_ves, a.metodo_pago, a.banco_emisor, a.numero_referencia as referencia, a.observacion, a.fecha, c.nombre, c.cedula_rif
        FROM Abonos a
        LEFT JOIN Clientes c ON a.cliente_id = c.id
        WHERE a.caja_id = $1
        ORDER BY a.id ASC
      `, [cajaId]);

      const shiftAbonosList = abonosRes.rows.map(r => ({
        ...r,
        monto: parseFloat(r.monto_usd || r.monto || '0'),
        monto_ves: parseFloat(r.monto_ves || '0'),
        metodo_pago: r.metodo_pago || 'Efectivo$',
        fecha: r.fecha ? getLocalISODateString(r.fecha) : getLocalISODateString()
      }));

      if (shiftAbonosList.length > 0) {
        let sqlAbonosUsd = 0;
        let sqlAbonosVes = 0;
        shiftAbonosList.forEach(a => {
          const m = String(a.metodo_pago || '');
          if (m === 'Efectivo$' || m === 'USD') sqlAbonosUsd += a.monto;
          if (m === 'EfectivoBs' || m === 'Biopago' || m === 'PagoMovil' || m === 'TarjetaBs') sqlAbonosVes += (a.monto_ves || 0);
        });
        if (sqlAbonosUsd > shiftAbonosUsd) shiftAbonosUsd = sqlAbonosUsd;
        if (sqlAbonosVes > shiftAbonosVes) shiftAbonosVes = sqlAbonosVes;
      }

      return {
        abierta: true,
        aperturaUsd: parseFloat(caja.monto_apertura_usd || 0),
        aperturaVes: parseFloat(caja.monto_apertura_ves || 0),
        fechaApertura: getLocalISODateString(caja.fecha_apertura),
        ventasUsd: salesCashUsd,
        ventasVes: salesCashVes,
        movimientosUsd: totalMovUsd,
        movimientosVes: totalMovVes,
        shiftSales: shiftSalesList,
        shiftAbonosList,
        shiftMovimientosList: movsRes.rows,
        shiftPuntoVesMovs,
        shiftBiopagoVesMovs,
        shiftPagoMovilVesMovs,
        shiftTransferenciaVesMovs,
        shiftAbonosUsd,
        shiftAbonosVes,
        shiftEntradasUsd,
        shiftEntradasVes,
        shiftSalidasUsd,
        shiftSalidasVes,
        shiftDevolucionesUsd,
        shiftDevolucionesVes
      };
    } catch (err) {
      console.error('Error en getCajaEstado (Postgres):', err.message);
      if (isPgConnectionError(err)) {
        markPostgresDegraded(err);
        return { error: 'DB_OFFLINE', dbOffline: true };
      }
      return { error: err.message || 'DB_ERROR' };
    }
  }

  if (isPostgresConfigured && (!usePostgres || !pgHealth.connected)) {
    return { error: 'DB_OFFLINE', dbOffline: true };
  }

  const activeCheck = readJsonFile('caja_activa.json', { abierta: false });
  if (!activeCheck.abierta) {
    return { abierta: false };
  }

  const sales = readJsonFile('sales.json', []);
  const activeSales = sales.filter(s => s.fecha >= activeCheck.fechaApertura);

  let salesCashUsd = 0;
  let salesCashVes = 0;
  activeSales.forEach(s => {
    let cashUsd = 0;
    let cashVes = 0;
    s.pagos.forEach(p => {
      if (p.metodo === 'Efectivo$') cashUsd += p.monto;
      if (p.metodo === 'EfectivoBs') cashVes += p.monto;
    });
    salesCashUsd += (cashUsd - (s.vueltoUSD || 0));
    salesCashVes += (cashVes - (s.vueltoVES || 0));
  });

  const movimientos = activeCheck.movimientos || [];
  let shiftAbonosUsd = 0;
  let shiftEntradasUsd = 0;
  let shiftSalidasUsd = 0;
  let totalMovUsd = 0;
  let totalMovVes = 0;

  movimientos.forEach(m => {
    if (m.tipo === 'Entrada') {
      totalMovUsd += m.usd;
      totalMovVes += m.ves;
      if (m.descripcion.startsWith('Abono')) {
        shiftAbonosUsd += m.usd;
      } else {
        shiftEntradasUsd += m.usd;
      }
    } else {
      totalMovUsd -= m.usd;
      totalMovVes -= m.ves;
      shiftSalidasUsd += m.usd;
    }
  });

  return {
    abierta: true,
    aperturaUsd: activeCheck.aperturaUsd,
    aperturaVes: activeCheck.aperturaVes,
    fechaApertura: activeCheck.fechaApertura,
    ventasUsd: salesCashUsd,
    ventasVes: salesCashVes,
    movimientosUsd: totalMovUsd,
    movimientosVes: totalMovVes,
    shiftSales: activeSales,
    shiftAbonosUsd,
    shiftEntradasUsd,
    shiftSalidasUsd
  };
}

export async function getOpenCajas() {
  if (usePostgres) {
    try {
      const res = await pool.query(`
        SELECT c.id, c.usuario_id, c.estacion_nombre as terminal, 
               c.monto_apertura_usd, c.monto_apertura_ves, c.fecha_apertura, c.estatus,
               u.usuario, u.nombre as "usuario_nombre", u.rol
        FROM Cajas_Apertura_Cierre c
        LEFT JOIN Usuarios u ON c.usuario_id = u.id
        WHERE c.estatus = 'Abierta'
        ORDER BY c.id DESC
      `);
      return res.rows.map(r => ({
        id: r.id,
        usuarioId: r.usuario_id,
        terminal: r.terminal || 'CAJA_PRINCIPAL',
        montoAperturaUsd: parseFloat(r.monto_apertura_usd || 0),
        montoAperturaVes: parseFloat(r.monto_apertura_ves || 0),
        monto_apertura_usd: parseFloat(r.monto_apertura_usd || 0),
        monto_apertura_ves: parseFloat(r.monto_apertura_ves || 0),
        fechaApertura: getLocalISODateString(r.fecha_apertura),
        fecha_apertura: getLocalISODateString(r.fecha_apertura),
        usuario: r.usuario || 'Desconocido',
        usuarioNombre: r.usuario_nombre || r.usuario || 'Desconocido',
        usuario_nombre: r.usuario_nombre || r.usuario || 'Desconocido',
        rol: r.rol || 'Cajero'
      }));
    } catch (err) {
      console.error('Error en getOpenCajas (Postgres):', err.message);
      return [];
    }
  }
  const activeCheck = readJsonFile('caja_activa.json', { abierta: false });
  if (activeCheck && activeCheck.abierta) {
    return [{
      id: 1,
      usuarioId: activeCheck.usuarioId || 1,
      terminal: activeCheck.terminal || 'CAJA_01',
      montoAperturaUsd: activeCheck.aperturaUsd || 0,
      montoAperturaVes: activeCheck.aperturaVes || 0,
      monto_apertura_usd: activeCheck.aperturaUsd || 0,
      monto_apertura_ves: activeCheck.aperturaVes || 0,
      fechaApertura: activeCheck.fechaApertura || getLocalISODateString(),
      fecha_apertura: activeCheck.fechaApertura || getLocalISODateString(),
      usuario: activeCheck.usuario || 'Usuario',
      usuarioNombre: activeCheck.usuarioNombre || 'Usuario',
      usuario_nombre: activeCheck.usuarioNombre || 'Usuario',
      rol: 'Cajero'
    }];
  }
  return [];
}

export async function getMovimientosCajaByCajaId(cajaId) {
  if (usePostgres) {
    try {
      const res = await pool.query("SELECT * FROM Movimientos_Caja WHERE caja_id = $1 ORDER BY id ASC", [cajaId]);
      return res.rows;
    } catch (e) {
      console.error('Error en getMovimientosCajaByCajaId:', e.message);
      return [];
    }
  }
  const all = readJsonFile('movimientos_caja.json', []);
  return all.filter(m => String(m.caja_id) === String(cajaId));
}

export async function forceCloseCaja(cajaId, adminName = 'ADMINISTRADOR') {
  if (usePostgres) {
    try {
      const id = parseInt(cajaId);
      const cajaRes = await pool.query('SELECT * FROM Cajas_Apertura_Cierre WHERE id = $1', [id]);
      if (cajaRes.rowCount === 0) return { success: false, message: 'Caja no encontrada.' };

      const caja = cajaRes.rows[0];
      const nowStr = getLocalISODateString();

      // Calculate sales under this caja
      const salesRes = await pool.query('SELECT COALESCE(SUM(total_usd), 0) as total FROM Ventas WHERE caja_id = $1', [id]);
      const ventaTotal = parseFloat(salesRes.rows[0]?.total || 0);

      await pool.query(`
        UPDATE Cajas_Apertura_Cierre SET
          estatus = 'Cerrada',
          fecha_cierre = $1,
          monto_cierre_real_usd = monto_apertura_usd,
          monto_cierre_real_ves = monto_apertura_ves,
          monto_cierre_esperado_usd = monto_apertura_usd,
          monto_cierre_esperado_ves = monto_apertura_ves,
          venta_total_usd = $2,
          detalles_json = $3
        WHERE id = $4
      `, [
        nowStr,
        ventaTotal,
        JSON.stringify({
          motivo: `Cierre Forzado por Administrador (${adminName})`,
          fechaCierre: nowStr,
          forzadoPorAdmin: true,
          admin: adminName
        }),
        id
      ]);

      return {
        success: true,
        usuarioId: caja.usuario_id,
        terminal: caja.estacion_nombre
      };
    } catch (err) {
      console.error('Error en forceCloseCaja (Postgres):', err.message);
      throw err;
    }
  }

  const activeCheck = readJsonFile('caja_activa.json', { abierta: false });
  activeCheck.abierta = false;
  writeJsonFile('caja_activa.json', activeCheck);
  return { success: true };
}

export async function registrarCajaMovimiento(tipo, descripcion, usd, ves, terminal, usuarioId, usuarioNombre, metodoPago = 'EFECTIVO', comisionVes = 0, comisionUsd = 0, opts = {}) {
  if (usePostgres && pgHealth.connected && pool) {
    try {
      const termName = terminal || 'CAJA_PRINCIPAL';
      const sysConfig = await getCompanyConfig();
      const compartirApertura = sysConfig.compartir_apertura_caja !== false;

      let userId = parseInt(usuarioId);
      if (isNaN(userId) || userId <= 0) {
        if (usuarioNombre) {
          const uRes = await pool.query('SELECT id FROM Usuarios WHERE nombre = $1 OR usuario = $2 LIMIT 1', [usuarioNombre, usuarioNombre]);
          if (uRes.rowCount > 0) userId = uRes.rows[0].id;
        }
      }

      let activeCaja;
      if (!isNaN(userId) && userId > 0) {
        if (compartirApertura) {
          activeCaja = await pool.query(
            "SELECT id FROM Cajas_Apertura_Cierre WHERE estatus = 'Abierta' AND usuario_id = $1 ORDER BY (estacion_nombre = $2) DESC, id DESC LIMIT 1",
            [userId, termName]
          );
        } else {
          activeCaja = await pool.query(
            "SELECT id FROM Cajas_Apertura_Cierre WHERE estatus = 'Abierta' AND estacion_nombre = $1 AND usuario_id = $2 ORDER BY id DESC LIMIT 1",
            [termName, userId]
          );
        }
      } else {
        activeCaja = await pool.query(
          "SELECT id FROM Cajas_Apertura_Cierre WHERE estatus = 'Abierta' AND estacion_nombre = $1 ORDER BY id DESC LIMIT 1",
          [termName]
        );
      }

      if (activeCaja.rowCount > 0) {
        const cajaId = activeCaja.rows[0].id;
        // In Postgres we allow 'Devolucion' check constraint
        const typeDb = (tipo === 'Entrada' || tipo === 'Salida' || tipo === 'Devolucion') ? tipo : 'Salida';
        await pool.query(
          `INSERT INTO Movimientos_Caja (caja_id, tipo, descripcion, monto_usd, monto_ves, estacion_nombre, metodo_pago, comision_ves, comision_usd)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [cajaId, typeDb, descripcion, usd, ves, termName, metodoPago || 'EFECTIVO', comisionVes || 0, comisionUsd || 0]
        );
        return true;
      }
    } catch (err) {
      if (isPgConnectionError(err)) {
        markPostgresDegraded(err);
        if (opts && opts._fromWalFlush) throw err;
        enqueuePendingTx('caja_mov', { tipo, descripcion, usd, ves, terminal, usuarioId, usuarioNombre, metodoPago, comisionVes, comisionUsd });
        return true;
      }
      console.error('Error en registrarCajaMovimiento (Postgres):', err.message);
      throw err;
    }
  }
  if (isPostgresConfigured && (!usePostgres || !pgHealth.connected)) {
    if (opts && opts._fromWalFlush) {
      const e = new Error('PostgreSQL desconectado durante drenado WAL (caja_mov)');
      e.code = 'ECONNREFUSED';
      throw e;
    }
    enqueuePendingTx('caja_mov', { tipo, descripcion, usd, ves, terminal, usuarioId, usuarioNombre, metodoPago, comisionVes, comisionUsd });
    return true;
  }
  const activeCheck = readJsonFile('caja_activa.json', { abierta: false });
  if (activeCheck.abierta) {
    if (!activeCheck.movimientos) {
      activeCheck.movimientos = [];
    }
    activeCheck.movimientos.push({ tipo, descripcion, usd, ves, terminal, metodo_pago: metodoPago || 'EFECTIVO', comision_ves: comisionVes || 0, comision_usd: comisionUsd || 0 });
    const mult = tipo === 'Entrada' ? 1 : -1;
    activeCheck.movimientosUsd += usd * mult;
    activeCheck.movimientosVes += ves * mult;
    writeJsonFile('caja_activa.json', activeCheck);
    return true;
  }
  return false;
}

export async function deleteProduct(id) {
  if (usePostgres) {
    try {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const res = await client.query('SELECT stock_actual, descripcion FROM Productos WHERE id = $1', [id]);
        if (res.rowCount === 0) {
          await client.query('ROLLBACK');
          return false;
        }
        if (parseFloat(res.rows[0].stock_actual || 0) > 0) {
          throw new Error('No se puede eliminar un producto con existencia mayor a 0. Ajuste el stock a cero primero.');
        }

        // Verificar si el producto tiene historial en Ventas_Detalle o Compras_Detalle
        const historyCheck = await client.query(`
          SELECT 
            EXISTS(SELECT 1 FROM Ventas_Detalle WHERE producto_id = $1) as has_sales,
            EXISTS(SELECT 1 FROM Compras_Detalle WHERE producto_id = $1) as has_purchases
        `, [id]);

        const hasSales = historyCheck.rows[0]?.has_sales;
        const hasPurchases = historyCheck.rows[0]?.has_purchases;

        if (hasSales || hasPurchases) {
          // Inactivación lógica (Soft Delete) para preservar la integridad contable y fiscal
          await client.query("UPDATE Productos SET estado = 'Inactivo' WHERE id = $1", [id]);
          await client.query('COMMIT');
          return {
            success: true,
            action: 'inactivated',
            message: 'El producto posee historial contable (ventas o compras registradas). Ha sido archivado e inactivado del catálogo para preservar los reportes y facturas anteriores.'
          };
        }

        // Intento de borrado físico (para productos sin historial de ventas ni compras)
        try {
          await client.query('DELETE FROM Productos WHERE id = $1', [id]);
          await client.query('COMMIT');
          return {
            success: true,
            action: 'deleted',
            message: 'Producto eliminado permanentemente de la base de datos.'
          };
        } catch (deleteErr) {
          // Si surge una restricción de clave foránea no prevista (código 23503), respaldar con inactivación
          if (deleteErr.code === '23503') {
            await client.query("UPDATE Productos SET estado = 'Inactivo' WHERE id = $1", [id]);
            await client.query('COMMIT');
            return {
              success: true,
              action: 'inactivated',
              message: 'El producto posee registros asociados en el sistema. Ha sido archivado e inactivado para proteger la integridad contable.'
            };
          }
          throw deleteErr;
        }
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    } catch (err) {
      console.error('Error en deleteProduct (Postgres):', err.message);
      throw err;
    }
  }

  // JSON Fallback
  let products = readJsonFile('products.json', []);
  const initialLen = products.length;
  const prod = products.find(p => p.id == id);
  if (prod && parseFloat(prod.stock_actual || 0) > 0) {
    throw new Error('No se puede eliminar un producto con existencia mayor a 0. Ajuste el stock a cero primero.');
  }

  const sales = readJsonFile('sales.json', []);
  const hasSales = sales.some(s => Array.isArray(s.items) && s.items.some(i => (i.product && i.product.id == id) || i.id == id));
  if (hasSales && prod) {
    prod.estado = 'Inactivo';
    writeJsonFile('products.json', products);
    return {
      success: true,
      action: 'inactivated',
      message: 'El producto posee historial contable. Ha sido archivado e inactivado del catálogo.'
    };
  }

  products = products.filter(p => p.id != id);
  if (products.length < initialLen) {
    writeJsonFile('products.json', products);
    return { success: true, action: 'deleted', message: 'Producto eliminado permanentemente.' };
  }
  return false;
}

export async function saveProductsBulk(products) {
  if (usePostgres) {
    try {
      const savedList = [];
      for (const p of products) {
        const isGranel = !!p.a_granel;
        const stockActual = isGranel ? (p.stock_actual || 0) : Math.round(p.stock_actual || 0);
        const stockMinimo = isGranel ? (p.stock_minimo || 0) : Math.round(p.stock_minimo || 0);

        const res = await pool.query(
          `INSERT INTO Productos (codigo_barras_clave, descripcion, categoria, stock_actual, stock_minimo, precio_costo_usd, precio_detalle_usd, precio_mayor_usd, precio_bulto_usd, cantidad_mayorista, cant_bulto, ganancia_detalle, ganancia_mayor, ganancia_bulto, fijar_margen, exento_impuesto, imagen_url, estado, a_granel, fecha_vencimiento, porcentaje_impuesto)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
           ON CONFLICT (codigo_barras_clave) 
           DO UPDATE SET 
             descripcion = EXCLUDED.descripcion,
             categoria = EXCLUDED.categoria,
             stock_actual = EXCLUDED.stock_actual,
             stock_minimo = EXCLUDED.stock_minimo,
             precio_costo_usd = EXCLUDED.precio_costo_usd,
             precio_detalle_usd = EXCLUDED.precio_detalle_usd,
             precio_mayor_usd = EXCLUDED.precio_mayor_usd,
             precio_bulto_usd = EXCLUDED.precio_bulto_usd,
             cantidad_mayorista = EXCLUDED.cantidad_mayorista,
             cant_bulto = EXCLUDED.cant_bulto,
             ganancia_detalle = EXCLUDED.ganancia_detalle,
             ganancia_mayor = EXCLUDED.ganancia_mayor,
             ganancia_bulto = EXCLUDED.ganancia_bulto,
             fijar_margen = EXCLUDED.fijar_margen,
             exento_impuesto = EXCLUDED.exento_impuesto,
             estado = EXCLUDED.estado,
             a_granel = EXCLUDED.a_granel,
             fecha_vencimiento = EXCLUDED.fecha_vencimiento,
             porcentaje_impuesto = EXCLUDED.porcentaje_impuesto
           RETURNING id`,
          [p.barcode, p.description, p.category || '', stockActual, stockMinimo, p.precio_costo_usd || 0, p.precio_detalle_usd || 0, p.precio_mayor_usd || 0, p.precio_bulto_usd || 0, p.cantidad_mayorista || 12, p.cant_bulto || 0, parseFloat(p.ganancia_detalle) || 0, parseFloat(p.ganancia_mayor) || 0, parseFloat(p.ganancia_bulto) || 0, !!p.fijar_margen, p.exento_impuesto || false, p.imagen_url || '', p.estado || 'Activo', p.a_granel || false, p.fecha_vencimiento || null, p.porcentaje_impuesto || 0]
        );
        savedList.push({ ...p, id: res.rows[0].id, stock_actual: stockActual, stock_minimo: stockMinimo });
      }
      return savedList;
    } catch (err) {
      console.error('Error en saveProductsBulk (Postgres):', err.message);
      throw err;
    }
  }

  // JSON fallback
  const allProducts = readJsonFile('products.json', mockProducts);
  const savedList = [];
  for (const p of products) {
    const isGranel = !!p.a_granel;
    const stockActual = isGranel ? (p.stock_actual || 0) : Math.round(p.stock_actual || 0);
    const stockMinimo = isGranel ? (p.stock_minimo || 0) : Math.round(p.stock_minimo || 0);

    const cleanedP = {
      ...p,
      stock_actual: stockActual,
      stock_minimo: stockMinimo
    };

    const idx = allProducts.findIndex(item => item.barcode === cleanedP.barcode);
    if (idx !== -1) {
      const updated = { ...allProducts[idx], ...cleanedP };
      allProducts[idx] = updated;
      savedList.push(updated);
    } else {
      const newProduct = { ...cleanedP, id: Date.now() + Math.floor(Math.random() * 1000) };
      allProducts.push(newProduct);
      savedList.push(newProduct);
    }
  }
  writeJsonFile('products.json', allProducts);
  return savedList;
}

// ==========================================
// MASTER PASS & INVERSIONES DE ACCIONISTAS
// ==========================================

let cachedMasterPass = null;

export async function getMasterPass() {
  if (usePostgres && pgHealth.connected && pool && !isSimulatedDbOutageActive()) {
    try {
      // Get current master_pass from DB; if NULL set default '1234'
      const res = await pool.query('SELECT id, master_pass FROM Configuracion_Empresa ORDER BY id DESC LIMIT 1');
      if (res.rowCount > 0) {
        const row = res.rows[0];
        if (!row.master_pass) {
          // First time: set default
          await pool.query('UPDATE Configuracion_Empresa SET master_pass = $1 WHERE id = $2', ['1234', row.id]);
          cachedMasterPass = '1234';
          return '1234';
        }
        cachedMasterPass = String(row.master_pass);
        return cachedMasterPass;
      }
      // If no config row at all, insert initial row
      let initName = 'Mi Comercio C.A.';
      try {
        const licPath = path.join(path.resolve('.'), 'license.lic');
        if (fs.existsSync(licPath)) {
          const licData = JSON.parse(fs.readFileSync(licPath, 'utf8'));
          if (licData?.payload?.cliente) initName = licData.payload.cliente;
        }
      } catch (_) { }
      await pool.query("INSERT INTO Configuracion_Empresa (nombre_comercio, master_pass) VALUES ($1, '1234')", [initName]);
      return '1234';
    } catch (err) {
      console.error('Error al obtener master_pass (Postgres):', err.message);
      throw err;
    }
  }
  // JSON fallback (only if PG not connected)
  const config = readJsonFile('config.json', mockConfig);
  return String(config.master_pass || '1234');
}

export async function saveMasterPass(newPass) {
  const passStr = String(newPass || '').trim();
  if (usePostgres) {
    try {
      const existing = await pool.query('SELECT id FROM Configuracion_Empresa ORDER BY id DESC LIMIT 1');
      if (existing.rowCount > 0) {
        await pool.query('UPDATE Configuracion_Empresa SET master_pass = $1 WHERE id = $2', [passStr, existing.rows[0].id]);
        console.log(`✅ Master Pass actualizado en PostgreSQL.`);
        return true;
      }
      let initName = 'Mi Comercio C.A.';
      try {
        const licPath = path.join(path.resolve('.'), 'license.lic');
        if (fs.existsSync(licPath)) {
          const licData = JSON.parse(fs.readFileSync(licPath, 'utf8'));
          if (licData?.payload?.cliente) initName = licData.payload.cliente;
        }
      } catch (_) { }
      await pool.query("INSERT INTO Configuracion_Empresa (nombre_comercio, master_pass) VALUES ($1, $2)", [initName, passStr]);
      console.log(`✅ Master Pass creado en PostgreSQL.`);
      return true;
    } catch (err) {
      console.error('Error al guardar master_pass (Postgres):', err.message);
      throw err;
    }
  }
  // JSON fallback (only if PG not connected)
  const config = readJsonFile('config.json', mockConfig);
  config.master_pass = passStr;
  writeJsonFile('config.json', config);
  return true;
}

export async function verifyMasterPass(enteredPass) {
  const currentPass = await getMasterPass();
  const entered = String(enteredPass || '').trim();
  if (entered === String(currentPass || '').trim()) return true;
  if (cachedMasterPass && entered === String(cachedMasterPass).trim()) return true;
  return false;
}

export async function getAccionistas() {
  if (usePostgres) {
    try {
      const res = await pool.query('SELECT * FROM Accionistas ORDER BY id ASC');
      return res.rows.map(r => ({
        ...r,
        id: Number(r.id)
      }));
    } catch (err) {
      console.error('Error en getAccionistas (Postgres):', err.message);
    }
  }

  return readJsonFile('accionistas.json', []);
}

export async function saveAccionista(data) {
  if (usePostgres) {
    try {
      if (data.id) {
        const res = await pool.query(
          'UPDATE Accionistas SET nombre = $1, cedula_rif = $2, telefono = $3, estado = $4 WHERE id = $5 RETURNING *',
          [data.nombre, data.cedula_rif || '', data.telefono || '', data.estado || 'Activo', data.id]
        );
        return { ...res.rows[0], id: Number(res.rows[0].id) };
      } else {
        const res = await pool.query(
          'INSERT INTO Accionistas (nombre, cedula_rif, telefono, estado) VALUES ($1, $2, $3, $4) RETURNING *',
          [data.nombre, data.cedula_rif || '', data.telefono || '', data.estado || 'Activo']
        );
        return { ...res.rows[0], id: Number(res.rows[0].id) };
      }
    } catch (err) {
      console.error('Error en saveAccionista (Postgres):', err.message);
      throw err;
    }
  }

  const list = await getAccionistas();
  if (data.id) {
    const idx = list.findIndex(a => a.id === Number(data.id));
    if (idx !== -1) {
      list[idx] = { ...list[idx], ...data, id: Number(data.id) };
    }
  } else {
    const newItem = {
      id: Date.now(),
      nombre: data.nombre,
      cedula_rif: data.cedula_rif || '',
      telefono: data.telefono || '',
      estado: data.estado || 'Activo'
    };
    list.push(newItem);
    data = newItem;
  }
  writeJsonFile('accionistas.json', list);
  return data;
}

export async function deleteAccionista(id) {
  if (usePostgres) {
    try {
      await pool.query('DELETE FROM Inversiones_Accionistas WHERE accionista_id = $1', [id]);
      await pool.query('DELETE FROM Accionistas WHERE id = $1', [id]);
      return true;
    } catch (err) {
      console.error('Error en deleteAccionista (Postgres):', err.message);
      throw err;
    }
  }
  const list = await getAccionistas();
  const updated = list.filter(a => a.id !== Number(id));
  writeJsonFile('accionistas.json', updated);
  return true;
}

export async function getInversiones() {
  if (usePostgres) {
    try {
      const res = await pool.query('SELECT * FROM Inversiones_Accionistas ORDER BY fecha ASC, id ASC');
      return res.rows.map(r => ({
        ...r,
        id: Number(r.id),
        accionista_id: Number(r.accionista_id),
        monto_usd: parseFloat(r.monto_usd)
      }));
    } catch (err) {
      console.error('Error en getInversiones (Postgres):', err.message);
    }
  }

  return readJsonFile('inversiones.json', []);
}

export async function saveInversion(data) {
  if (usePostgres) {
    try {
      if (data.id) {
        const res = await pool.query(
          'UPDATE Inversiones_Accionistas SET accionista_id = $1, fecha = $2, monto_usd = $3, observacion = $4 WHERE id = $5 RETURNING *',
          [data.accionista_id, data.fecha, data.monto_usd, data.observacion || '', data.id]
        );
        return {
          ...res.rows[0],
          id: Number(res.rows[0].id),
          accionista_id: Number(res.rows[0].accionista_id),
          monto_usd: parseFloat(res.rows[0].monto_usd)
        };
      } else {
        const res = await pool.query(
          'INSERT INTO Inversiones_Accionistas (accionista_id, fecha, monto_usd, observacion) VALUES ($1, $2, $3, $4) RETURNING *',
          [data.accionista_id, data.fecha, data.monto_usd, data.observacion || '']
        );
        return {
          ...res.rows[0],
          id: Number(res.rows[0].id),
          accionista_id: Number(res.rows[0].accionista_id),
          monto_usd: parseFloat(res.rows[0].monto_usd)
        };
      }
    } catch (err) {
      console.error('Error en saveInversion (Postgres):', err.message);
      throw err;
    }
  }

  const list = await getInversiones();
  if (data.id) {
    const idx = list.findIndex(i => i.id === Number(data.id));
    if (idx !== -1) {
      list[idx] = {
        ...list[idx],
        accionista_id: Number(data.accionista_id),
        fecha: data.fecha,
        monto_usd: parseFloat(data.monto_usd),
        observacion: data.observacion || ''
      };
      data = list[idx];
    }
  } else {
    const newItem = {
      id: Date.now(),
      accionista_id: Number(data.accionista_id),
      fecha: data.fecha,
      monto_usd: parseFloat(data.monto_usd),
      observacion: data.observacion || ''
    };
    list.push(newItem);
    data = newItem;
  }
  writeJsonFile('inversiones.json', list);
  return data;
}

export async function deleteInversion(id) {
  if (usePostgres) {
    try {
      await pool.query('DELETE FROM Inversiones_Accionistas WHERE id = $1', [id]);
      return true;
    } catch (err) {
      console.error('Error en deleteInversion (Postgres):', err.message);
      throw err;
    }
  }
  const list = await getInversiones();
  const updated = list.filter(i => i.id !== Number(id));
  writeJsonFile('inversiones.json', updated);
  return true;
}

export async function getGastosOperativos() {
  if (usePostgres) {
    try {
      const res = await pool.query('SELECT * FROM Gastos_Operativos ORDER BY id DESC');
      return res.rows.map(r => ({
        id: Number(r.id),
        concepto: r.concepto,
        monto_usd: parseFloat(r.monto_usd || 0),
        fecha: r.fecha ? String(r.fecha).replace('T', ' ').substring(0, 16) : getLocalISODateString(),
        observacion: r.observacion || ''
      }));
    } catch (err) {
      console.error('Error en getGastosOperativos (Postgres):', err.message);
    }
  }
  return readJsonFile('gastos.json', []);
}

export async function saveGastoOperativo(data) {
  if (usePostgres) {
    try {
      if (data.id) {
        const res = await pool.query(
          'UPDATE Gastos_Operativos SET concepto = $1, monto_usd = $2, fecha = $3, observacion = $4 WHERE id = $5 RETURNING *',
          [data.concepto, data.monto_usd, data.fecha || getLocalISODateString(), data.observacion || '', data.id]
        );
        return {
          ...res.rows[0],
          id: Number(res.rows[0].id),
          monto_usd: parseFloat(res.rows[0].monto_usd)
        };
      } else {
        const res = await pool.query(
          'INSERT INTO Gastos_Operativos (concepto, monto_usd, fecha, observacion) VALUES ($1, $2, $3, $4) RETURNING *',
          [data.concepto, data.monto_usd, data.fecha || getLocalISODateString(), data.observacion || '']
        );
        return {
          ...res.rows[0],
          id: Number(res.rows[0].id),
          monto_usd: parseFloat(res.rows[0].monto_usd)
        };
      }
    } catch (err) {
      console.error('Error en saveGastoOperativo (Postgres):', err.message);
      throw err;
    }
  }

  const list = readJsonFile('gastos.json', []);
  if (data.id) {
    const idx = list.findIndex(g => g.id === Number(data.id));
    if (idx !== -1) {
      list[idx] = {
        ...list[idx],
        concepto: data.concepto,
        monto_usd: parseFloat(data.monto_usd),
        fecha: data.fecha,
        observacion: data.observacion || ''
      };
      data = list[idx];
    }
  } else {
    const newItem = {
      id: Date.now(),
      concepto: data.concepto,
      monto_usd: parseFloat(data.monto_usd),
      fecha: data.fecha || getLocalISODateString(),
      observacion: data.observacion || ''
    };
    list.unshift(newItem);
    data = newItem;
  }
  writeJsonFile('gastos.json', list);
  return data;
}

export async function deleteGastoOperativo(id) {
  if (usePostgres) {
    try {
      await pool.query('DELETE FROM Gastos_Operativos WHERE id = $1', [id]);
      return true;
    } catch (err) {
      console.error('Error en deleteGastoOperativo (Postgres):', err.message);
      throw err;
    }
  }
  const list = readJsonFile('gastos.json', []);
  const updated = list.filter(g => g.id !== Number(id));
  writeJsonFile('gastos.json', updated);
  return true;
}

// --- PROVEEDORES CRUD ---
export async function getProveedores() {
  if (usePostgres) {
    try {
      const res = await pool.query('SELECT * FROM Proveedores ORDER BY razon_social ASC');
      return res.rows.map(r => ({
        id: Number(r.id),
        rif: r.rif,
        razon_social: r.razon_social,
        contacto_nombre: r.contacto_nombre || '',
        telefono: r.telefono || '',
        correo: r.correo || '',
        direccion: r.direccion || '',
        dias_credito: Number(r.dias_credito || 0),
        limite_credito_usd: parseFloat(r.limite_credito_usd || 0),
        saldo_pendiente_usd: parseFloat(r.saldo_pendiente_usd || 0),
        estado: r.estado || 'Activo',
        created_at: r.created_at ? String(r.created_at).replace('T', ' ').substring(0, 16) : ''
      }));
    } catch (err) {
      console.error('Error en getProveedores (Postgres):', err.message);
    }
  }
  return readJsonFile('proveedores.json', []);
}

export async function saveProveedor(p) {
  if (usePostgres) {
    try {
      if (p.id) {
        const res = await pool.query(
          `UPDATE Proveedores
           SET rif = $1, razon_social = $2, contacto_nombre = $3, telefono = $4, correo = $5, direccion = $6, dias_credito = $7, limite_credito_usd = $8, estado = $9
           WHERE id = $10 RETURNING *`,
          [p.rif?.trim(), p.razon_social?.trim(), p.contacto_nombre?.trim() || '', p.telefono?.trim() || '', p.correo?.trim() || '', p.direccion?.trim() || '', Number(p.dias_credito || 0), parseFloat(p.limite_credito_usd || 0), p.estado || 'Activo', p.id]
        );
        const r = res.rows[0];
        return {
          id: Number(r.id),
          rif: r.rif,
          razon_social: r.razon_social,
          contacto_nombre: r.contacto_nombre,
          telefono: r.telefono,
          correo: r.correo,
          direccion: r.direccion,
          dias_credito: Number(r.dias_credito || 0),
          limite_credito_usd: parseFloat(r.limite_credito_usd || 0),
          saldo_pendiente_usd: parseFloat(r.saldo_pendiente_usd || 0),
          estado: r.estado
        };
      } else {
        const res = await pool.query(
          `INSERT INTO Proveedores (rif, razon_social, contacto_nombre, telefono, correo, direccion, dias_credito, limite_credito_usd, saldo_pendiente_usd, estado)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
          [p.rif?.trim(), p.razon_social?.trim(), p.contacto_nombre?.trim() || '', p.telefono?.trim() || '', p.correo?.trim() || '', p.direccion?.trim() || '', Number(p.dias_credito || 0), parseFloat(p.limite_credito_usd || 0), 0, p.estado || 'Activo']
        );
        const r = res.rows[0];
        return {
          id: Number(r.id),
          rif: r.rif,
          razon_social: r.razon_social,
          contacto_nombre: r.contacto_nombre,
          telefono: r.telefono,
          correo: r.correo,
          direccion: r.direccion,
          dias_credito: Number(r.dias_credito || 0),
          limite_credito_usd: parseFloat(r.limite_credito_usd || 0),
          saldo_pendiente_usd: 0,
          estado: r.estado
        };
      }
    } catch (err) {
      console.error('Error en saveProveedor (Postgres):', err.message);
      throw err;
    }
  }

  const list = readJsonFile('proveedores.json', []);
  if (p.id) {
    const idx = list.findIndex(item => item.id === Number(p.id));
    if (idx !== -1) {
      list[idx] = {
        ...list[idx],
        rif: p.rif?.trim(),
        razon_social: p.razon_social?.trim(),
        contacto_nombre: p.contacto_nombre || '',
        telefono: p.telefono || '',
        correo: p.correo || '',
        direccion: p.direccion || '',
        dias_credito: Number(p.dias_credito || 0),
        limite_credito_usd: parseFloat(p.limite_credito_usd || 0),
        estado: p.estado || 'Activo'
      };
      p = list[idx];
    }
  } else {
    const newItem = {
      id: Date.now(),
      rif: p.rif?.trim(),
      razon_social: p.razon_social?.trim(),
      contacto_nombre: p.contacto_nombre || '',
      telefono: p.telefono || '',
      correo: p.correo || '',
      direccion: p.direccion || '',
      dias_credito: Number(p.dias_credito || 0),
      limite_credito_usd: parseFloat(p.limite_credito_usd || 0),
      saldo_pendiente_usd: 0,
      estado: p.estado || 'Activo',
      created_at: getLocalISODateString()
    };
    list.push(newItem);
    p = newItem;
  }
  writeJsonFile('proveedores.json', list);
  return p;
}

export async function deleteProveedor(id) {
  if (usePostgres) {
    try {
      const checkDebt = await pool.query('SELECT saldo_pendiente_usd FROM Proveedores WHERE id = $1', [id]);
      if (checkDebt.rowCount > 0 && parseFloat(checkDebt.rows[0].saldo_pendiente_usd || 0) > 0.01) {
        throw new Error('No se puede eliminar un proveedor con saldo deudor pendiente.');
      }
      await pool.query('DELETE FROM Proveedores WHERE id = $1', [id]);
      return true;
    } catch (err) {
      console.error('Error en deleteProveedor (Postgres):', err.message);
      throw err;
    }
  }

  const list = readJsonFile('proveedores.json', []);
  const idx = list.findIndex(p => p.id === Number(id));
  if (idx !== -1) {
    if ((list[idx].saldo_pendiente_usd || 0) > 0.01) {
      throw new Error('No se puede eliminar un proveedor con saldo deudor pendiente.');
    }
    list.splice(idx, 1);
    writeJsonFile('proveedores.json', list);
    return true;
  }
  return false;
}

// --- COMPRAS CRUD & INVENTORY INCREMENTS ---
export async function getCompras() {
  if (usePostgres) {
    try {
      const res = await pool.query(`
        SELECT c.*, 
               p.razon_social AS proveedor_nombre, 
               p.rif AS proveedor_rif, 
               u.nombre AS usuario_nombre,
               COALESCE(
                 json_agg(
                   json_build_object(
                     'id', d.id,
                     'producto_id', d.producto_id,
                     'cantidad', d.cantidad,
                     'costo_unitario_usd', d.costo_unitario_usd,
                     'total_usd', d.total_usd,
                     'descripcion', pr.descripcion,
                     'codigo_barras_clave', pr.codigo_barras_clave
                   )
                 ) FILTER (WHERE d.id IS NOT NULL), '[]'
               ) AS items
        FROM Compras c
        LEFT JOIN Proveedores p ON c.proveedor_id = p.id
        LEFT JOIN Usuarios u ON c.usuario_id = u.id
        LEFT JOIN Compras_Detalle d ON c.id = d.compra_id
        LEFT JOIN Productos pr ON d.producto_id = pr.id
        GROUP BY c.id, p.razon_social, p.rif, u.nombre
        ORDER BY c.id DESC
      `);
      return res.rows.map(r => ({
        id: Number(r.id),
        numero_factura: r.numero_factura,
        proveedor_id: Number(r.proveedor_id),
        proveedor_nombre: r.proveedor_nombre || '',
        proveedor_rif: r.proveedor_rif || '',
        usuario_id: Number(r.usuario_id),
        usuario_nombre: r.usuario_nombre || '',
        fecha_emision: r.fecha_emision ? String(r.fecha_emision).replace('T', ' ').substring(0, 16) : getLocalISODateString(),
        fecha_vencimiento: r.fecha_vencimiento ? String(r.fecha_vencimiento).replace('T', ' ').substring(0, 10) : '',
        condicion_pago: r.condicion_pago || 'Contado',
        subtotal_usd: parseFloat(r.subtotal_usd || 0),
        impuesto_usd: parseFloat(r.impuesto_usd || 0),
        descuento_usd: parseFloat(r.descuento_usd || 0),
        total_usd: parseFloat(r.total_usd || 0),
        total_ves: parseFloat(r.total_ves || 0),
        saldo_pendiente_usd: parseFloat(r.saldo_pendiente_usd || 0),
        estatus: r.estatus || 'Pendiente',
        observaciones: r.observaciones || '',
        numero_control: r.numero_control || '',
        tasa_cambio: parseFloat(r.tasa_cambio || 1),
        monto_exento_usd: parseFloat(r.monto_exento_usd || 0),
        base_imponible_usd: parseFloat(r.base_imponible_usd || r.subtotal_usd || 0),
        alicuota_iva_pct: parseFloat(r.alicuota_iva_pct ?? 16),
        retencion_iva_pct: parseFloat(r.retencion_iva_pct || 0),
        monto_retencion_iva_usd: parseFloat(r.monto_retencion_iva_usd || 0),
        nro_comprobante_ret_iva: r.nro_comprobante_ret_iva || '',
        retencion_islr_pct: parseFloat(r.retencion_islr_pct || 0),
        concepto_islr_codigo: r.concepto_islr_codigo || '',
        monto_retencion_islr_usd: parseFloat(r.monto_retencion_islr_usd || 0),
        nro_comprobante_ret_islr: r.nro_comprobante_ret_islr || '',
        items: r.items || []
      }));
    } catch (err) {
      console.error('Error en getCompras (Postgres):', err.message);
    }
  }
  return readJsonFile('compras.json', []);
}

export async function saveCompra(compraData) {
  const {
    numero_factura,
    proveedor_id,
    usuario_id,
    fecha_emision = getLocalISODateString(),
    fecha_vencimiento = '',
    condicion_pago = 'Contado',
    subtotal_usd = 0,
    impuesto_usd = 0,
    descuento_usd = 0,
    total_usd = 0,
    total_ves = 0,
    observaciones = '',
    items = [],
    metodo_pago_contado = 'Efectivo$',
    afecto_caja_efectivo = false,
    caja_id = null,
    tasa_cambio = 1
  } = compraData;

  const isCredit = condicion_pago === 'Credito';
  const initialSaldoPendiente = isCredit ? parseFloat(total_usd) : 0;
  const initialStatus = isCredit ? 'Pendiente' : 'Pagada';

  if (usePostgres) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const provId = parseInt(String(proveedor_id || 1), 10) || 1;
      let cleanNum = numero_factura?.trim().toUpperCase() || `FAC-${Date.now()}`;

      // Si es Proveedor Ocasional (ID 1), anteponer prefijo OCASIONAL- para diferenciar de compras formales
      if (provId === 1) {
        if (!cleanNum.startsWith('OCASIONAL-') && !cleanNum.startsWith('FAC-OCASIONAL-')) {
          cleanNum = `OCASIONAL-${cleanNum.replace(/^(FAC-)/, '')}`;
        }
      } else {
        if (!cleanNum.startsWith('FAC-') && !cleanNum.startsWith('OCASIONAL-')) {
          cleanNum = `FAC-${cleanNum}`;
        }
      }

      // Check for duplicate invoice number for the same provider
      const dupCheck = await client.query(
        `SELECT c.id, p.razon_social 
         FROM Compras c 
         LEFT JOIN Proveedores p ON c.proveedor_id = p.id 
         WHERE UPPER(TRIM(c.numero_factura)) = UPPER(TRIM($1)) AND c.proveedor_id = $2
         LIMIT 1`,
        [cleanNum, provId]
      );

      if (dupCheck.rowCount > 0) {
        const provName = dupCheck.rows[0].razon_social || 'el proveedor seleccionado';
        throw new Error(`La factura "${cleanNum}" ya se encuentra registrada para ${provName}.`);
      }

      // 1. Insert into Compras
      const compraRes = await client.query(
        `INSERT INTO Compras (
           numero_factura, proveedor_id, usuario_id, fecha_emision, fecha_vencimiento,
           condicion_pago, subtotal_usd, impuesto_usd, descuento_usd, total_usd, total_ves,
           saldo_pendiente_usd, estatus, observaciones
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         RETURNING id`,
        [
          cleanNum,
          provId,
          usuario_id,
          fecha_emision,
          fecha_vencimiento || null,
          condicion_pago,
          subtotal_usd,
          impuesto_usd,
          descuento_usd,
          total_usd,
          total_ves,
          initialSaldoPendiente,
          initialStatus,
          observaciones || ''
        ]
      );
      const newCompraId = compraRes.rows[0].id;
      await client.query(
        `UPDATE Compras SET
           numero_control = $1, tasa_cambio = $2, monto_exento_usd = $3, base_imponible_usd = $4,
           alicuota_iva_pct = $5, retencion_iva_pct = $6, monto_retencion_iva_usd = $7, nro_comprobante_ret_iva = $8,
           retencion_islr_pct = $9, concepto_islr_codigo = $10, monto_retencion_islr_usd = $11, nro_comprobante_ret_islr = $12
         WHERE id = $13`,
        [
          compraData.numero_control || '',
          parseFloat(tasa_cambio || 1),
          parseFloat(compraData.monto_exento_usd || 0),
          parseFloat(compraData.base_imponible_usd ?? subtotal_usd ?? 0),
          parseFloat(compraData.alicuota_iva_pct ?? 16),
          parseFloat(compraData.retencion_iva_pct || 0),
          parseFloat(compraData.monto_retencion_iva_usd || 0),
          compraData.nro_comprobante_ret_iva || '',
          parseFloat(compraData.retencion_islr_pct || 0),
          compraData.concepto_islr_codigo || '',
          parseFloat(compraData.monto_retencion_islr_usd || 0),
          compraData.nro_comprobante_ret_islr || '',
          newCompraId
        ]
      );

      // 2. Insert items and update inventory stock & costs
      for (const item of items) {
        const prodId = item.producto_id || item.product?.id || item.id;
        const qty = parseFloat(item.cantidad || item.qty || 0);
        const unitCost = parseFloat(item.costo_unitario_usd || item.priceUSD || item.precio_costo_usd || 0);
        const itemTotal = parseFloat(item.total_usd || (qty * unitCost));

        if (prodId && qty > 0) {
          // Insert detail
          await client.query(
            `INSERT INTO Compras_Detalle (compra_id, producto_id, cantidad, costo_unitario_usd, total_usd)
             VALUES ($1, $2, $3, $4, $5)`,
            [newCompraId, prodId, qty, unitCost, itemTotal]
          );

          // Get previous stock
          const prodCheck = await client.query('SELECT stock_actual, precio_costo_usd FROM Productos WHERE id = $1', [prodId]);
          if (prodCheck.rowCount > 0) {
            const prevStock = parseFloat(prodCheck.rows[0].stock_actual || 0);
            const nextStock = prevStock + qty;

            const precioDetalle = parseFloat(item.precio_detalle_usd || item.precio_detalle || 0);
            const precioMayor = parseFloat(item.precio_mayor_usd || item.precio_mayor || 0);

            // Update product stock and costs (explicit NUMERIC cast for PostgreSQL)
            await client.query(
              `UPDATE Productos 
               SET stock_actual = $1, 
                   precio_costo_usd = CASE WHEN CAST($2 AS NUMERIC) > 0 THEN CAST($2 AS NUMERIC) ELSE precio_costo_usd END,
                   precio_detalle_usd = CASE WHEN CAST($4 AS NUMERIC) > 0 THEN CAST($4 AS NUMERIC) ELSE precio_detalle_usd END,
                   precio_mayor_usd = CASE WHEN CAST($5 AS NUMERIC) > 0 THEN CAST($5 AS NUMERIC) ELSE precio_mayor_usd END
               WHERE id = $3`,
              [nextStock, unitCost, prodId, precioDetalle, precioMayor]
            );

            // Log Inventory Movement
            await client.query(
              `INSERT INTO Movimientos_Inventario (producto_id, usuario_id, tipo, cantidad, stock_anterior, stock_posterior, motivo)
               VALUES ($1, $2, 'Entrada', $3, $4, $5, $6)`,
              [prodId, usuario_id || 1, qty, prevStock, nextStock, `Compra Factura ${numero_factura}`]
            );
          }
        }
      }

      // 3. If credit, increase supplier pending debt. If cash, register immediate payment and cash out if toggled.
      if (isCredit) {
        await client.query(
          `UPDATE Proveedores 
           SET saldo_pendiente_usd = COALESCE(saldo_pendiente_usd, 0) + $1 
           WHERE id = $2`,
          [total_usd, proveedor_id]
        );
      } else {
        // Cash payment registration
        await client.query(
          `INSERT INTO Pagos_Proveedores (
             compra_id, proveedor_id, usuario_id, caja_id, monto_usd, monto_ves,
             tasa_cambio, metodo_pago, afecto_caja_efectivo, observacion
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            newCompraId,
            proveedor_id,
            usuario_id || 1,
            caja_id || null,
            total_usd,
            total_ves,
            tasa_cambio || 1,
            metodo_pago_contado || 'Efectivo$',
            !!afecto_caja_efectivo,
            `Pago de Contado Factura Compra #${numero_factura}`
          ]
        );

        // If cash out from active cashier station is requested
        if (afecto_caja_efectivo) {
          let targetCajaId = caja_id;
          if (!targetCajaId && usuario_id) {
            const openCajaRes = await client.query(
              "SELECT id FROM Cajas_Apertura_Cierre WHERE estatus = 'Abierta' AND usuario_id = $1 ORDER BY id DESC LIMIT 1",
              [usuario_id]
            );
            if (openCajaRes.rowCount > 0) {
              targetCajaId = openCajaRes.rows[0].id;
            }
          }

          if (targetCajaId) {
            const provData = await client.query('SELECT razon_social FROM Proveedores WHERE id = $1', [proveedor_id]);
            const provName = provData.rowCount > 0 ? provData.rows[0].razon_social : 'PROVEEDOR';
            await client.query(
              `INSERT INTO Movimientos_Caja (caja_id, tipo, descripcion, monto_usd, monto_ves, metodo_pago)
               VALUES ($1, 'Salida', $2, $3, $4, $5)`,
              [
                targetCajaId,
                `Egreso de Caja: Pago Contado a Proveedor - ${provName} (Factura #${numero_factura})`,
                total_usd,
                total_ves,
                metodo_pago_contado || 'Efectivo$'
              ]
            );
          }
        }
      }

      await client.query('COMMIT');
      return { id: Number(newCompraId), ...compraData, estatus: initialStatus, saldo_pendiente_usd: initialSaldoPendiente };
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('Error en saveCompra (Postgres):', err.message);
      throw err;
    } finally {
      client.release();
    }
  }

  // JSON fallback
  const compras = readJsonFile('compras.json', []);
  const newCompra = {
    id: Date.now(),
    ...compraData,
    saldo_pendiente_usd: initialSaldoPendiente,
    estatus: initialStatus,
    created_at: getLocalISODateString()
  };
  compras.unshift(newCompra);
  writeJsonFile('compras.json', compras);

  // Update products stock & costs in JSON mode
  const jsonProducts = readJsonFile('products.json', mockProducts);
  const jsonMovements = readJsonFile('movements.json', []);

  for (const item of items) {
    const prodId = item.producto_id || item.product?.id || item.id;
    const qty = parseFloat(item.cantidad || item.qty || 0);
    const unitCost = parseFloat(item.costo_unitario_usd || item.priceUSD || item.precio_costo_usd || 0);
    const pIdx = jsonProducts.findIndex(p => p.id === Number(prodId) || String(p.id) === String(prodId));
    if (pIdx !== -1 && qty > 0) {
      const prevStock = parseFloat(jsonProducts[pIdx].stock_actual || 0);
      const nextStock = prevStock + qty;
      jsonProducts[pIdx].stock_actual = nextStock;
      if (unitCost > 0) jsonProducts[pIdx].precio_costo_usd = unitCost;

      jsonMovements.unshift({
        id: Date.now() + Math.random(),
        date: getLocalISODateString(),
        productCode: jsonProducts[pIdx].barcode || jsonProducts[pIdx].codigo_barras_clave,
        productDescription: jsonProducts[pIdx].description || jsonProducts[pIdx].descripcion,
        type: 'Entrada',
        qty: qty,
        stock_anterior: prevStock,
        stock_posterior: nextStock,
        motivo: `Compra Factura ${numero_factura}`,
        usuario: usuario_id || 'SISTEMA'
      });
    }
  }
  writeJsonFile('products.json', jsonProducts);
  writeJsonFile('movements.json', jsonMovements);

  // Update supplier debt in JSON
  if (isCredit) {
    const proveedores = readJsonFile('proveedores.json', []);
    const pIdx = proveedores.findIndex(p => p.id === Number(proveedor_id));
    if (pIdx !== -1) {
      proveedores[pIdx].saldo_pendiente_usd = (proveedores[pIdx].saldo_pendiente_usd || 0) + parseFloat(total_usd);
      writeJsonFile('proveedores.json', proveedores);
    }
  }

  // Update caja movement in JSON
  if (!isCredit && afecto_caja_efectivo) {
    const jsonMovsCaja = readJsonFile('movimientos_caja.json', []);
    jsonMovsCaja.unshift({
      id: Date.now() + Math.random(),
      caja_id: caja_id || 'LOCAL',
      tipo: 'Salida',
      descripcion: `Egreso de Caja: Pago Contado a Proveedor (Factura #${numero_factura})`,
      monto_usd: parseFloat(total_usd || 0),
      monto_ves: parseFloat(total_ves || 0),
      metodo_pago: metodo_pago_contado || 'Efectivo$',
      fecha: getLocalISODateString()
    });
    writeJsonFile('movimientos_caja.json', jsonMovsCaja);
  }

  return newCompra;
}

// --- PAGOS Y ABONOS A PROVEEDORES (CXP) ---
export async function getPagosProveedores(proveedorId = null) {
  if (usePostgres) {
    try {
      let query = `
        SELECT p.*, prov.razon_social as proveedor_nombre, prov.rif as proveedor_rif,
               c.numero_factura as compra_factura, u.nombre as usuario_nombre
        FROM Pagos_Proveedores p
        LEFT JOIN Proveedores prov ON p.proveedor_id = prov.id
        LEFT JOIN Compras c ON p.compra_id = c.id
        LEFT JOIN Usuarios u ON p.usuario_id = u.id
      `;
      const params = [];
      if (proveedorId) {
        query += ' WHERE p.proveedor_id = $1';
        params.push(proveedorId);
      }
      query += ' ORDER BY p.id DESC';

      const result = await pool.query(query, params);
      return result.rows.map(r => ({
        ...r,
        monto_usd: parseFloat(r.monto_usd || 0),
        monto_ves: parseFloat(r.monto_ves || 0),
        tasa_cambio: parseFloat(r.tasa_cambio || 1),
        fecha: r.fecha ? getLocalISODateString(r.fecha) : getLocalISODateString()
      }));
    } catch (err) {
      console.error('Error al obtener pagos a proveedores (Postgres):', err.message);
      return [];
    }
  }

  const list = readJsonFile('pagos_proveedores.json', []);
  if (proveedorId) return list.filter(p => p.proveedor_id === Number(proveedorId));
  return list;
}

export async function savePagoProveedor(pagoData) {
  const {
    compra_id = null,
    proveedor_id,
    usuario_id,
    caja_id = null,
    monto_usd = 0,
    monto_ves = 0,
    tasa_cambio = 1,
    metodo_pago = 'Efectivo$',
    banco_origen = '',
    numero_referencia = '',
    afecto_caja_efectivo = false,
    observacion = '',
    fecha = getLocalISODateString()
  } = pagoData;

  const pagoAmountUSD = parseFloat(monto_usd || 0);

  if (usePostgres) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // 1. Insert into Pagos_Proveedores
      const res = await client.query(
        `INSERT INTO Pagos_Proveedores (
           compra_id, proveedor_id, usuario_id, caja_id, monto_usd, monto_ves,
           tasa_cambio, metodo_pago, banco_origen, numero_referencia, afecto_caja_efectivo, observacion, fecha
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         RETURNING id`,
        [
          compra_id || null,
          proveedor_id,
          usuario_id,
          caja_id || null,
          pagoAmountUSD,
          parseFloat(monto_ves || 0),
          parseFloat(tasa_cambio || 1),
          metodo_pago,
          banco_origen || '',
          numero_referencia || '',
          !!afecto_caja_efectivo,
          observacion || '',
          fecha
        ]
      );
      const newPagoId = res.rows[0].id;

      // 2. Reduce debt in Compras if specific purchase is targeted
      if (compra_id) {
        const compraCheck = await client.query('SELECT saldo_pendiente_usd FROM Compras WHERE id = $1', [compra_id]);
        if (compraCheck.rowCount > 0) {
          const currentDebt = parseFloat(compraCheck.rows[0].saldo_pendiente_usd || 0);
          const newDebt = Math.max(0, currentDebt - pagoAmountUSD);
          const newStatus = newDebt <= 0.005 ? 'Pagada' : 'Parcial';
          await client.query(
            'UPDATE Compras SET saldo_pendiente_usd = $1, estatus = $2 WHERE id = $3',
            [newDebt, newStatus, compra_id]
          );
        }
      } else {
        // Auto-settle oldest pending purchases of this supplier
        const pendingPurchases = await client.query(
          "SELECT id, saldo_pendiente_usd FROM Compras WHERE proveedor_id = $1 AND estatus IN ('Pendiente', 'Parcial') AND saldo_pendiente_usd > 0 ORDER BY id ASC",
          [proveedor_id]
        );
        let remainingToApply = pagoAmountUSD;
        for (const row of pendingPurchases.rows) {
          if (remainingToApply <= 0) break;
          const pDebt = parseFloat(row.saldo_pendiente_usd || 0);
          const apply = Math.min(remainingToApply, pDebt);
          const nextDebt = pDebt - apply;
          const status = nextDebt <= 0.005 ? 'Pagada' : 'Parcial';
          await client.query(
            'UPDATE Compras SET saldo_pendiente_usd = $1, estatus = $2 WHERE id = $3',
            [nextDebt, status, row.id]
          );
          remainingToApply -= apply;
        }
      }

      // 3. Reduce supplier global debt
      await client.query(
        'UPDATE Proveedores SET saldo_pendiente_usd = GREATEST(0, COALESCE(saldo_pendiente_usd, 0) - $1) WHERE id = $2',
        [pagoAmountUSD, proveedor_id]
      );

      // 4. If cash out from active cashier station is requested
      if (afecto_caja_efectivo) {
        let targetCajaId = caja_id;
        if (!targetCajaId && usuario_id) {
          const openCajaRes = await client.query(
            "SELECT id FROM Cajas_Apertura_Cierre WHERE estatus = 'Abierta' AND usuario_id = $1 ORDER BY id DESC LIMIT 1",
            [usuario_id]
          );
          if (openCajaRes.rowCount > 0) {
            targetCajaId = openCajaRes.rows[0].id;
          }
        }

        if (targetCajaId) {
          const provData = await client.query('SELECT razon_social FROM Proveedores WHERE id = $1', [proveedor_id]);
          const provName = provData.rowCount > 0 ? provData.rows[0].razon_social : 'PROVEEDOR';
          let factInfo = '';
          if (compra_id) {
            const cRes = await client.query('SELECT numero_factura FROM Compras WHERE id = $1', [compra_id]);
            if (cRes.rowCount > 0) factInfo = `(Factura #${cRes.rows[0].numero_factura})`;
          }
          await client.query(
            `INSERT INTO Movimientos_Caja (caja_id, tipo, descripcion, monto_usd, monto_ves, metodo_pago)
             VALUES ($1, 'Salida', $2, $3, $4, $5)`,
            [
              targetCajaId,
              `Egreso de Caja: Pago a Proveedor - ${provName} ${factInfo} ${observacion ? '[' + observacion + ']' : ''}`.trim(),
              pagoAmountUSD,
              parseFloat(monto_ves || 0),
              metodo_pago || 'Efectivo$'
            ]
          );
        }
      }

      await client.query('COMMIT');
      return { id: Number(newPagoId), ...pagoData };
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('Error en savePagoProveedor (Postgres):', err.message);
      throw err;
    } finally {
      client.release();
    }
  }

  // JSON Fallback
  const list = readJsonFile('pagos_proveedores.json', []);
  const newItem = { id: Date.now(), ...pagoData };
  list.unshift(newItem);
  writeJsonFile('pagos_proveedores.json', list);

  // Update supplier in JSON
  const proveedores = readJsonFile('proveedores.json', []);
  const pIdx = proveedores.findIndex(p => p.id === Number(proveedor_id));
  if (pIdx !== -1) {
    proveedores[pIdx].saldo_pendiente_usd = Math.max(0, (proveedores[pIdx].saldo_pendiente_usd || 0) - pagoAmountUSD);
    writeJsonFile('proveedores.json', proveedores);
  }

  // Update caja movement in JSON
  if (afecto_caja_efectivo) {
    const jsonMovsCaja = readJsonFile('movimientos_caja.json', []);
    jsonMovsCaja.unshift({
      id: Date.now() + Math.random(),
      caja_id: caja_id || 'LOCAL',
      tipo: 'Salida',
      descripcion: `Egreso de Caja: Pago a Proveedor (${metodo_pago})`,
      monto_usd: pagoAmountUSD,
      monto_ves: parseFloat(monto_ves || 0),
      metodo_pago: metodo_pago || 'Efectivo$',
      fecha: getLocalISODateString()
    });
    writeJsonFile('movimientos_caja.json', jsonMovsCaja);
  }

  return newItem;
}

// --- COTIZACIONES DE PROVEEDORES CRUD ---
export async function getCotizacionesProveedores() {
  if (usePostgres) {
    try {
      const res = await pool.query(`
        SELECT c.*, p.razon_social AS proveedor_nombre, p.rif AS proveedor_rif, u.nombre AS usuario_nombre
        FROM Cotizaciones_Proveedores c
        LEFT JOIN Proveedores p ON c.proveedor_id = p.id
        LEFT JOIN Usuarios u ON c.usuario_id = u.id
        ORDER BY c.id DESC
      `);
      return res.rows.map(r => ({
        id: Number(r.id),
        numero_cotizacion: r.numero_cotizacion || '',
        proveedor_id: Number(r.proveedor_id),
        proveedor_nombre: r.proveedor_nombre || '',
        proveedor_rif: r.proveedor_rif || '',
        usuario_id: Number(r.usuario_id),
        usuario_nombre: r.usuario_nombre || '',
        fecha: r.fecha ? String(r.fecha).replace('T', ' ').substring(0, 16) : getLocalISODateString(),
        fecha_vigencia: r.fecha_vigencia ? String(r.fecha_vigencia).replace('T', ' ').substring(0, 10) : '',
        total_usd: parseFloat(r.total_usd || 0),
        total_ves: parseFloat(r.total_ves || 0),
        estatus: r.estatus || 'Pendiente',
        detalles_json: typeof r.detalles_json === 'string' ? JSON.parse(r.detalles_json) : (r.detalles_json || {})
      }));
    } catch (err) {
      console.error('Error en getCotizacionesProveedores (Postgres):', err.message);
    }
  }
  return readJsonFile('cotizaciones_proveedores.json', []);
}

export async function saveCotizacionProveedor(data) {
  const detallesObj = data.detalles_json || data.items || {};
  const detallesStr = typeof detallesObj === 'string' ? detallesObj : JSON.stringify(detallesObj);
  if (usePostgres) {
    try {
      let savedId;
      if (data.id) {
        const res = await pool.query(
          `UPDATE Cotizaciones_Proveedores 
           SET numero_cotizacion = $1, proveedor_id = $2, fecha = $3, fecha_vigencia = $4, total_usd = $5, total_ves = $6, detalles_json = $7, estatus = $8
           WHERE id = $9 RETURNING id`,
          [
            data.numero_cotizacion || '',
            data.proveedor_id,
            data.fecha || getLocalISODateString(),
            data.fecha_vigencia || null,
            parseFloat(data.total_usd || 0),
            parseFloat(data.total_ves || 0),
            detallesStr,
            data.estatus || 'Pendiente',
            data.id
          ]
        );
        savedId = res.rows[0].id;
      } else {
        const res = await pool.query(
          `INSERT INTO Cotizaciones_Proveedores (
             numero_cotizacion, proveedor_id, usuario_id, fecha, fecha_vigencia, total_usd, total_ves, detalles_json, estatus
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
          [
            data.numero_cotizacion || `COT-${Date.now().toString().slice(-6)}`,
            data.proveedor_id,
            data.usuario_id || 1,
            data.fecha || getLocalISODateString(),
            data.fecha_vigencia || null,
            parseFloat(data.total_usd || 0),
            parseFloat(data.total_ves || 0),
            detallesStr,
            data.estatus || 'Pendiente'
          ]
        );
        savedId = res.rows[0].id;
      }

      // Fetch unified joined record with provider name
      const fullRes = await pool.query(`
        SELECT c.*, p.razon_social AS proveedor_nombre, p.rif AS proveedor_rif, u.nombre AS usuario_nombre
        FROM Cotizaciones_Proveedores c
        LEFT JOIN Proveedores p ON c.proveedor_id = p.id
        LEFT JOIN Usuarios u ON c.usuario_id = u.id
        WHERE c.id = $1
      `, [savedId]);

      if (fullRes.rowCount > 0) {
        const r = fullRes.rows[0];
        return {
          id: Number(r.id),
          numero_cotizacion: r.numero_cotizacion || '',
          proveedor_id: Number(r.proveedor_id),
          proveedor_nombre: r.proveedor_nombre || '',
          proveedor_rif: r.proveedor_rif || '',
          usuario_id: Number(r.usuario_id),
          usuario_nombre: r.usuario_nombre || '',
          fecha: r.fecha ? String(r.fecha).replace('T', ' ').substring(0, 16) : getLocalISODateString(),
          fecha_vigencia: r.fecha_vigencia ? String(r.fecha_vigencia).replace('T', ' ').substring(0, 10) : '',
          total_usd: parseFloat(r.total_usd || 0),
          total_ves: parseFloat(r.total_ves || 0),
          estatus: r.estatus || 'Pendiente',
          detalles_json: typeof r.detalles_json === 'string' ? JSON.parse(r.detalles_json) : (r.detalles_json || {})
        };
      }
      return { id: Number(savedId), ...data, total_usd: parseFloat(data.total_usd || 0), total_ves: parseFloat(data.total_ves || 0) };
    } catch (err) {
      console.error('Error en saveCotizacionProveedor (Postgres):', err.message);
      throw err;
    }
  }

  const list = readJsonFile('cotizaciones_proveedores.json', []);
  if (data.id) {
    const idx = list.findIndex(c => c.id === Number(data.id));
    if (idx !== -1) {
      list[idx] = { ...list[idx], ...data, total_usd: parseFloat(data.total_usd || 0), total_ves: parseFloat(data.total_ves || 0) };
      data = list[idx];
    }
  } else {
    const newItem = {
      id: Date.now(),
      ...data,
      total_usd: parseFloat(data.total_usd || 0),
      total_ves: parseFloat(data.total_ves || 0),
      created_at: getLocalISODateString()
    };
    list.unshift(newItem);
    data = newItem;
  }
  writeJsonFile('cotizaciones_proveedores.json', list);
  return data;
}

export async function deleteCotizacionProveedor(id) {
  if (usePostgres) {
    try {
      await pool.query('DELETE FROM Cotizaciones_Proveedores WHERE id = $1', [id]);
      return true;
    } catch (err) {
      console.error('Error en deleteCotizacionProveedor (Postgres):', err.message);
      throw err;
    }
  }
  const list = readJsonFile('cotizaciones_proveedores.json', []);
  const updated = list.filter(c => c.id !== Number(id));
  writeJsonFile('cotizaciones_proveedores.json', updated);
  return true;
}

// =============================================================
// SALIDA DE INVENTARIO (MERMAS, USO INTERNO, ERROR, REVERSIÓN)
// =============================================================
export async function saveSalidaInventario(salidaData) {
  const {
    usuario_id = 1,
    usuario_nombre = 'ADMINISTRADOR',
    motivo = 'Merma / Daño / Vencimiento',
    origen = 'manual',
    factura_id = null,
    numero_factura = '',
    observaciones = '',
    items = [],
    anular_factura_completa = false
  } = salidaData;

  const resultItems = [];

  if (usePostgres) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      for (const item of items) {
        const prodId = item.producto_id || item.id;
        const qty = Math.abs(parseFloat(item.cantidad_sacar || item.cantidad || item.qty || 0));
        const itemMotivo = item.motivo_especifico || motivo;

        if (prodId && qty > 0) {
          const prodRes = await client.query('SELECT id, codigo_barras_clave, descripcion, stock_actual, precio_costo_usd FROM Productos WHERE id = $1', [prodId]);
          if (prodRes.rowCount > 0) {
            const p = prodRes.rows[0];
            const prevStock = parseFloat(p.stock_actual || 0);
            const nextStock = Math.max(0, prevStock - qty);

            await client.query('UPDATE Productos SET stock_actual = $1 WHERE id = $2', [nextStock, prodId]);

            let fullMotivo = `Salida [${itemMotivo}]`;
            if (numero_factura) {
              fullMotivo += ` (Ref Factura #${numero_factura})`;
            }
            if (observaciones) {
              fullMotivo += `: ${observaciones}`;
            }

            const movRes = await client.query(
              `INSERT INTO Movimientos_Inventario (producto_id, usuario_id, tipo, cantidad, stock_anterior, stock_posterior, motivo)
               VALUES ($1, $2, 'Salida', $3, $4, $5, $6) RETURNING id, fecha`,
              [prodId, usuario_id, qty, prevStock, nextStock, fullMotivo]
            );

            resultItems.push({
              producto_id: prodId,
              codigo: p.codigo_barras_clave,
              descripcion: p.descripcion,
              stock_anterior: prevStock,
              stock_posterior: nextStock,
              cantidad_sacada: qty,
              movimiento_id: movRes.rows[0].id
            });
          }
        }
      }

      if (anular_factura_completa && factura_id) {
        await client.query(
          `UPDATE Compras SET estatus = 'Anulada', observaciones = COALESCE(observaciones, '') || ' [ANULADA POR SALIDA TOTAL DE INVENTARIO]' WHERE id = $1`,
          [factura_id]
        );
      }

      await client.query('COMMIT');
      return { success: true, count: resultItems.length, items: resultItems };
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('Error en saveSalidaInventario (Postgres):', err.message);
      throw err;
    } finally {
      client.release();
    }
  }

  // JSON fallback
  const products = readJsonFile('products.json', mockProducts);
  const jsonMovements = readJsonFile('movements.json', []);

  for (const item of items) {
    const prodId = item.producto_id || item.id;
    const qty = Math.abs(parseFloat(item.cantidad_sacar || item.cantidad || item.qty || 0));
    const itemMotivo = item.motivo_especifico || motivo;

    const pIdx = products.findIndex(p => String(p.id) === String(prodId));
    if (pIdx !== -1 && qty > 0) {
      const prevStock = parseFloat(products[pIdx].stock_actual || 0);
      const nextStock = Math.max(0, prevStock - qty);
      products[pIdx].stock_actual = nextStock;

      let fullMotivo = `Salida [${itemMotivo}]`;
      if (numero_factura) fullMotivo += ` (Ref Factura #${numero_factura})`;
      if (observaciones) fullMotivo += `: ${observaciones}`;

      const newMov = {
        id: Date.now() + Math.floor(Math.random() * 1000),
        productCode: products[pIdx].codigo_barras_clave,
        productDescription: products[pIdx].descripcion,
        type: 'Salida',
        qty: qty,
        stock_anterior: prevStock,
        stock_posterior: nextStock,
        motivo: fullMotivo,
        date: getLocalISODateString()
      };
      jsonMovements.unshift(newMov);

      resultItems.push({
        producto_id: prodId,
        codigo: products[pIdx].codigo_barras_clave,
        descripcion: products[pIdx].descripcion,
        stock_anterior: prevStock,
        stock_posterior: nextStock,
        cantidad_sacada: qty
      });
    }
  }

  writeJsonFile('products.json', products);
  writeJsonFile('movements.json', jsonMovements);

  if (anular_factura_completa && factura_id) {
    const compras = readJsonFile('compras.json', []);
    const cIdx = compras.findIndex(c => String(c.id) === String(factura_id));
    if (cIdx !== -1) {
      compras[cIdx].estatus = 'Anulada - Salida Inventario';
      writeJsonFile('compras.json', compras);
    }
  }

  return { success: true, count: resultItems.length, items: resultItems };
}

export async function getSalidasPausadas() {
  if (usePostgres) {
    try {
      const res = await pool.query('SELECT * FROM Salidas_Pausadas ORDER BY id DESC');
      return res.rows.map(r => ({
        id: r.id,
        usuario_id: r.usuario_id,
        motivo: r.motivo,
        origen: r.origen,
        factura_id: r.factura_id,
        numero_factura: r.numero_factura,
        observaciones: r.observaciones,
        items: r.items || [],
        fecha: getLocalISODateString(r.created_at)
      }));
    } catch (err) {
      console.error('Error en getSalidasPausadas (Postgres):', err.message);
    }
  }
  return readJsonFile('salidas_pausadas.json', []);
}

export async function saveSalidasPausadas(salidasPausadas) {
  const list = Array.isArray(salidasPausadas) ? salidasPausadas : [];
  if (usePostgres) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM Salidas_Pausadas');
      for (const s of list) {
        await client.query(
          `INSERT INTO Salidas_Pausadas (id, usuario_id, motivo, origen, factura_id, numero_factura, observaciones, items)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            String(s.id || `PAUSE-${Date.now()}`),
            s.usuario_id || 1,
            s.motivo || 'Salida Pausada',
            s.origen || 'manual',
            s.factura_id || null,
            s.numero_factura || '',
            s.observaciones || '',
            JSON.stringify(s.items || [])
          ]
        );
      }
      await client.query('COMMIT');
      return list;
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('Error en saveSalidasPausadas (Postgres):', err.message);
    } finally {
      client.release();
    }
  }
  writeJsonFile('salidas_pausadas.json', list);
  return list;
}

// ==========================================
// REPOSITORIO DE DOCUMENTOS DE LA EMPRESA
// ==========================================

export async function getDocumentosEmpresa() {
  if (usePostgres) {
    try {
      const res = await pool.query('SELECT * FROM Documentos_Empresa ORDER BY id DESC');
      return res.rows.map(r => ({
        id: r.id,
        categoria: r.categoria,
        titulo: r.titulo,
        descripcion: r.descripcion || '',
        nombre_archivo: r.nombre_archivo,
        ruta_archivo: r.ruta_archivo,
        mime_type: r.mime_type,
        tamano_bytes: Number(r.tamano_bytes || 0),
        fecha_emision: r.fecha_emision ? String(r.fecha_emision).substring(0, 10) : null,
        fecha_vencimiento: r.fecha_vencimiento ? String(r.fecha_vencimiento).substring(0, 10) : null,
        estatus: r.estatus || 'Vigente',
        es_historico: Boolean(r.es_historico),
        requisito_key: r.requisito_key || null,
        created_by: r.created_by || 'Admin',
        created_at: getLocalISODateString(r.created_at)
      }));
    } catch (err) {
      console.error('Error en getDocumentosEmpresa (Postgres):', err.message);
    }
  }
  return readJsonFile('documentos_empresa.json', []);
}

export async function saveDocumentoEmpresa(docData) {
  if (usePostgres) {
    try {
      const query = `
        INSERT INTO Documentos_Empresa (
          categoria, titulo, descripcion, nombre_archivo, ruta_archivo,
          mime_type, tamano_bytes, fecha_emision, fecha_vencimiento, estatus, es_historico, requisito_key, created_by
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
        RETURNING *;
      `;
      const values = [
        docData.categoria || 'OTROS',
        docData.titulo,
        docData.descripcion || '',
        docData.nombre_archivo,
        docData.ruta_archivo,
        docData.mime_type || 'application/octet-stream',
        docData.tamano_bytes || 0,
        docData.fecha_emision || null,
        docData.fecha_vencimiento || null,
        docData.estatus || 'Vigente',
        Boolean(docData.es_historico),
        docData.requisito_key || null,
        docData.created_by || 'Admin'
      ];
      const res = await pool.query(query, values);
      const r = res.rows[0];
      return {
        id: r.id,
        categoria: r.categoria,
        titulo: r.titulo,
        descripcion: r.descripcion,
        nombre_archivo: r.nombre_archivo,
        ruta_archivo: r.ruta_archivo,
        mime_type: r.mime_type,
        tamano_bytes: Number(r.tamano_bytes || 0),
        fecha_emision: r.fecha_emision ? String(r.fecha_emision).substring(0, 10) : null,
        fecha_vencimiento: r.fecha_vencimiento ? String(r.fecha_vencimiento).substring(0, 10) : null,
        estatus: r.estatus,
        es_historico: Boolean(r.es_historico),
        requisito_key: r.requisito_key || null,
        created_by: r.created_by,
        created_at: getLocalISODateString(r.created_at)
      };
    } catch (err) {
      console.error('Error en saveDocumentoEmpresa (Postgres):', err.message);
    }
  }

  const docs = readJsonFile('documentos_empresa.json', []);
  const newDoc = {
    id: Date.now(),
    categoria: docData.categoria || 'OTROS',
    titulo: docData.titulo,
    descripcion: docData.descripcion || '',
    nombre_archivo: docData.nombre_archivo,
    ruta_archivo: docData.ruta_archivo,
    mime_type: docData.mime_type || 'application/octet-stream',
    tamano_bytes: docData.tamano_bytes || 0,
    fecha_emision: docData.fecha_emision || null,
    fecha_vencimiento: docData.fecha_vencimiento || null,
    estatus: docData.estatus || 'Vigente',
    es_historico: Boolean(docData.es_historico),
    requisito_key: docData.requisito_key || null,
    created_by: docData.created_by || 'Admin',
    created_at: getLocalISODateString()
  };
  docs.unshift(newDoc);
  writeJsonFile('documentos_empresa.json', docs);
  return newDoc;
}

export async function updateDocumentoEmpresa(id, updateData) {
  if (usePostgres) {
    try {
      const hoy = new Date().toISOString().substring(0, 10);
      let estatus = updateData.estatus;
      if (!estatus) {
        estatus = updateData.fecha_vencimiento && updateData.fecha_vencimiento < hoy ? 'Vencido' : 'Vigente';
      }
      if (updateData.es_historico) estatus = 'Historico';

      const query = `
        UPDATE Documentos_Empresa 
        SET titulo = $1, categoria = $2, descripcion = $3, fecha_emision = $4, fecha_vencimiento = $5, estatus = $6, es_historico = $7, requisito_key = $8
        WHERE id = $9
        RETURNING *;
      `;
      const values = [
        updateData.titulo,
        updateData.categoria,
        updateData.descripcion || '',
        updateData.fecha_emision || null,
        updateData.fecha_vencimiento || null,
        estatus,
        Boolean(updateData.es_historico),
        updateData.requisito_key || null,
        id
      ];
      const res = await pool.query(query, values);
      if (res.rows.length > 0) {
        const r = res.rows[0];
        return {
          id: r.id,
          categoria: r.categoria,
          titulo: r.titulo,
          descripcion: r.descripcion,
          nombre_archivo: r.nombre_archivo,
          ruta_archivo: r.ruta_archivo,
          mime_type: r.mime_type,
          tamano_bytes: Number(r.tamano_bytes || 0),
          fecha_emision: r.fecha_emision ? String(r.fecha_emision).substring(0, 10) : null,
          fecha_vencimiento: r.fecha_vencimiento ? String(r.fecha_vencimiento).substring(0, 10) : null,
          estatus: r.estatus,
          es_historico: Boolean(r.es_historico),
          requisito_key: r.requisito_key || null,
          created_by: r.created_by,
          created_at: getLocalISODateString(r.created_at)
        };
      }
    } catch (err) {
      console.error('Error en updateDocumentoEmpresa (Postgres):', err.message);
    }
  }

  const docs = readJsonFile('documentos_empresa.json', []);
  const idx = docs.findIndex(d => String(d.id) === String(id));
  if (idx !== -1) {
    const hoy = new Date().toISOString().substring(0, 10);
    let estatus = updateData.estatus;
    if (!estatus) {
      estatus = updateData.fecha_vencimiento && updateData.fecha_vencimiento < hoy ? 'Vencido' : 'Vigente';
    }
    if (updateData.es_historico) estatus = 'Historico';

    docs[idx] = {
      ...docs[idx],
      titulo: updateData.titulo,
      categoria: updateData.categoria,
      descripcion: updateData.descripcion || '',
      fecha_emision: updateData.fecha_emision || null,
      fecha_vencimiento: updateData.fecha_vencimiento || null,
      estatus: estatus,
      es_historico: Boolean(updateData.es_historico),
      requisito_key: updateData.requisito_key || null
    };
    writeJsonFile('documentos_empresa.json', docs);
    return docs[idx];
  }
  return null;
}

export async function deleteDocumentoEmpresa(id) {
  if (usePostgres) {
    try {
      const res = await pool.query('DELETE FROM Documentos_Empresa WHERE id = $1 RETURNING *', [id]);
      if (res.rows.length > 0) {
        return res.rows[0];
      }
    } catch (err) {
      console.error('Error en deleteDocumentoEmpresa (Postgres):', err.message);
    }
  }

  let docs = readJsonFile('documentos_empresa.json', []);
  const docToDelete = docs.find(d => String(d.id) === String(id));
  docs = docs.filter(d => String(d.id) !== String(id));
  writeJsonFile('documentos_empresa.json', docs);
  return docToDelete || null;
}

// ============================================================
// CONCILIACIÓN DE PAGO MÓVIL Y MOVIMIENTOS BANCARIOS BDV
// ============================================================

function parseDateSafeBdv(dateStr) {
  if (!dateStr) return new Date();
  if (dateStr instanceof Date) return isNaN(dateStr.getTime()) ? new Date() : dateStr;
  const s = String(dateStr).trim();
  const iso = s.match(/^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})/);
  if (iso) {
    const y = iso[1];
    const mo = iso[2].padStart(2, '0');
    const d = iso[3].padStart(2, '0');
    return new Date(`${y}-${mo}-${d}T12:00:00`);
  }
  const m = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})/);
  if (m) {
    const d = m[1].padStart(2, '0');
    const mo = m[2].padStart(2, '0');
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return new Date(`${y}-${mo}-${d}T12:00:00`);
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? new Date() : d;
}

export async function saveBdvMovements(movements = []) {
  if (!Array.isArray(movements) || movements.length === 0) {
    return { success: true, inserted: 0, total: 0 };
  }

  let insertedCount = 0;
  if (usePostgres) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const m of movements) {
        const ref = String(m.referencia || '').trim();
        const amt = parseFloat(m.monto_ves || m.monto || 0);
        if (!ref || amt <= 0) continue;

        // Check if movement already exists
        const exists = await client.query(
          `SELECT id FROM Movimientos_Bancarios_BDV 
           WHERE referencia = $1 AND ABS(monto_ves - $2) <= 0.05 LIMIT 1`,
          [ref, amt]
        );

        if (exists.rowCount === 0) {
          await client.query(
            `INSERT INTO Movimientos_Bancarios_BDV 
             (fecha, referencia, monto_ves, telefono_origen, titular_origen, banco_origen, descripcion, caja_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              parseDateSafeBdv(m.fecha),
              ref,
              amt,
              m.telefono_origen || '',
              m.titular_origen || '',
              m.banco_origen || 'Banco de Venezuela',
              m.descripcion || 'PAGO MOVIL BDV',
              m.caja_id || null
            ]
          );
          insertedCount++;
        }
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('Error guardando movimientos BDV:', err.message);
      throw err;
    } finally {
      client.release();
    }
  } else {
    const current = readJsonFile('movimientos_bancarios_bdv.json', []);
    for (const m of movements) {
      const ref = String(m.referencia || '').trim();
      const amt = parseFloat(m.monto_ves || m.monto || 0);
      if (!ref || amt <= 0) continue;

      const dup = current.find(x => x.referencia === ref && Math.abs(x.monto_ves - amt) <= 0.05);
      if (!dup) {
        current.push({
          id: Date.now() + Math.floor(Math.random() * 1000),
          fecha: m.fecha || new Date().toISOString(),
          referencia: ref,
          monto_ves: amt,
          telefono_origen: m.telefono_origen || '',
          titular_origen: m.titular_origen || '',
          banco_origen: m.banco_origen || 'Banco de Venezuela',
          descripcion: m.descripcion || 'PAGO MOVIL BDV',
          conciliado: false,
          created_at: new Date().toISOString()
        });
        insertedCount++;
      }
    }
    writeJsonFile('movimientos_bancarios_bdv.json', current);
  }

  return { success: true, inserted: insertedCount, total: movements.length };
}

export async function getBdvMovements(limit = 100, dateFilter = null, search = '') {
  if (usePostgres) {
    try {
      let query = `
        SELECT m.*, v.factura_nro 
        FROM Movimientos_Bancarios_BDV m
        LEFT JOIN Ventas v ON v.id = m.venta_id
        WHERE 1=1
      `;
      const params = [];

      if (dateFilter) {
        params.push(dateFilter);
        query += ` AND (m.fecha::text LIKE $${params.length} || '%' OR m.created_at::date = $${params.length}::date)`;
      }

      if (search && search.trim()) {
        params.push(`%${search.trim()}%`);
        query += ` AND (m.referencia ILIKE $${params.length} OR m.descripcion ILIKE $${params.length} OR m.titular_origen ILIKE $${params.length} OR m.telefono_origen ILIKE $${params.length})`;
      }

      params.push(limit);
      query += ` ORDER BY m.id DESC, m.fecha DESC LIMIT $${params.length}`;

      const res = await pool.query(query, params);
      return res.rows;
    } catch (err) {
      console.error('Error obteniendo movimientos BDV:', err.message);
      return [];
    }
  }
  let movs = readJsonFile('movimientos_bancarios_bdv.json', []);
  if (dateFilter) {
    movs = movs.filter(m => String(m.fecha).startsWith(dateFilter) || (m.created_at && m.created_at.startsWith(dateFilter)));
  }
  if (search && search.trim()) {
    const s = search.toLowerCase();
    movs = movs.filter(m => (m.referencia && m.referencia.toLowerCase().includes(s)) || (m.descripcion && m.descripcion.toLowerCase().includes(s)));
  }
  return movs.slice(0, limit);
}

export async function validateBdvPayment(reference, amountVES) {
  const cleanRef = String(reference || '').trim().replace(/[^a-zA-Z0-9]/g, '');
  const amt = parseFloat(amountVES || 0);

  if (!cleanRef || amt <= 0) {
    return { verified: false, message: 'Referencia o monto inválido' };
  }

  if (usePostgres) {
    try {
      // Find matching bank movement by exact reference or suffix match (e.g. 4 digits)
      const res = await pool.query(
        `SELECT m.*, v.factura_nro 
         FROM Movimientos_Bancarios_BDV m
         LEFT JOIN Ventas v ON v.id = m.venta_id
         WHERE ABS(m.monto_ves - $1) <= 0.05
           AND (m.referencia = $2 OR m.referencia LIKE $3 OR $2 LIKE ('%' || m.referencia))
         ORDER BY m.fecha DESC LIMIT 1`,
        [amt, cleanRef, `%${cleanRef}`]
      );

      if (res.rowCount > 0) {
        const mov = res.rows[0];
        return {
          verified: true,
          movement: mov,
          alreadyUsed: !!mov.conciliado,
          usedInFactura: mov.factura_nro || null,
          message: mov.conciliado 
            ? `⚠️ Pago encontrado pero ya fue conciliado con la Factura: ${mov.factura_nro || mov.venta_id}` 
            : '✅ Pago verificado y acreditado en Banco de Venezuela'
        };
      }
    } catch (err) {
      console.error('Error validando pago BDV:', err.message);
    }
  } else {
    const current = readJsonFile('movimientos_bancarios_bdv.json', []);
    const mov = current.find(x => 
      Math.abs(x.monto_ves - amt) <= 0.05 && 
      (x.referencia === cleanRef || x.referencia.endsWith(cleanRef) || cleanRef.endsWith(x.referencia))
    );
    if (mov) {
      return {
        verified: true,
        movement: mov,
        alreadyUsed: !!mov.conciliado,
        message: '✅ Pago verificado en Banco de Venezuela'
      };
    }
  }

  return {
    verified: false,
    message: '❌ Pago no encontrado en los movimientos de Banco de Venezuela registrados'
  };
}

export async function reconcileShiftPagoMovilDb(cajaId) {
  if (!usePostgres) return { success: false, error: 'Requiere base de datos PostgreSQL' };

  try {
    // 1. Get all Pago Movil payments in this shift or today
    let query = `
      SELECT pv.id as pago_id, pv.venta_id, pv.monto_entregado_ves, pv.numero_referencia, pv.banco_emisor,
             v.factura_nro, v.fecha, v.total_usd, v.total_ves, c.nombre as cliente_nombre
      FROM Pagos_Venta pv
      JOIN Ventas v ON v.id = pv.venta_id
      LEFT JOIN Clientes c ON c.id = v.cliente_id
      WHERE LOWER(pv.metodo_pago) = 'pagomovil'
    `;
    const params = [];
    if (cajaId && Number(cajaId) > 0) {
      params.push(Number(cajaId));
      query += ` AND v.caja_id = $1`;
    } else {
      query += ` AND v.fecha >= CURRENT_DATE`;
    }
    query += ` ORDER BY v.fecha DESC`;

    const salesRes = await pool.query(query, params);
    const payments = salesRes.rows;

    // 2. Cross with Movimientos_Bancarios_BDV
    const results = [];
    let conciliadasQty = 0;
    let conciliadasMontoVES = 0;
    let pendientesQty = 0;
    let pendientesMontoVES = 0;

    for (const p of payments) {
      const ref = String(p.numero_referencia || '').trim();
      const amt = parseFloat(p.monto_entregado_ves || 0);

      const matchRes = await pool.query(
        `SELECT id, fecha, referencia, monto_ves, descripcion, conciliado
         FROM Movimientos_Bancarios_BDV
         WHERE ABS(monto_ves - $1) <= 0.05
           AND (referencia = $2 OR referencia LIKE $3 OR $2 LIKE ('%' || referencia))
         LIMIT 1`,
        [amt, ref, `%${ref}`]
      );

      const isMatch = matchRes.rowCount > 0;
      if (isMatch) {
        conciliadasQty++;
        conciliadasMontoVES += amt;
        const mov = matchRes.rows[0];

        // Link movement to sale
        await pool.query(
          `UPDATE Movimientos_Bancarios_BDV SET conciliado = TRUE, venta_id = $1 WHERE id = $2`,
          [p.venta_id, mov.id]
        );

        results.push({
          ...p,
          status: 'CONCILIADA',
          banco_movimiento: mov
        });
      } else {
        pendientesQty++;
        pendientesMontoVES += amt;
        results.push({
          ...p,
          status: 'PENDIENTE',
          banco_movimiento: null
        });
      }
    }

    return {
      success: true,
      totalPagos: payments.length,
      totalVES: conciliadasMontoVES + pendientesMontoVES,
      conciliadasQty,
      conciliadasMontoVES,
      pendientesQty,
      pendientesMontoVES,
      items: results
    };
  } catch (err) {
    console.error('Error conciliando turno BDV:', err.message);
    return { success: false, error: err.message };
  }
}

// ==========================================
// 23. COMBOS Y DESGLOSE BULTO ↔ DETAL (ACID ATOMIC & KARDEX)
// ==========================================

export async function unpackBultoToDetal(detalId, bultoId, cantidadBultos = 1, usuarioName = 'SISTEMA') {
  if (!usePostgres) throw new Error('El desempaque de bultos requiere base de datos PostgreSQL');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Lock Bulto Padre row with FOR UPDATE
    const bultoRes = await client.query(
      `SELECT id, codigo_barras_clave, descripcion, stock_actual, precio_costo_usd 
       FROM Productos WHERE id = $1 FOR UPDATE`,
      [Number(bultoId)]
    );
    if (bultoRes.rowCount === 0) {
      throw new Error('No se encontró el Producto Bulto en la base de datos.');
    }
    const bulto = bultoRes.rows[0];
    const bultoStock = parseFloat(bulto.stock_actual || 0);
    const cantBultosToUnpack = Math.abs(parseFloat(cantidadBultos || 1));

    if (bultoStock < cantBultosToUnpack) {
      throw new Error(`Stock insuficiente en Bulto "${bulto.descripcion}". Disponible: ${bultoStock}, Requerido: ${cantBultosToUnpack}`);
    }

    // 2. Lock Detal Hito row with FOR UPDATE
    const detalRes = await client.query(
      `SELECT id, codigo_barras_clave, descripcion, stock_actual, precio_costo_usd, factor_conversion_bulto 
       FROM Productos WHERE id = $1 FOR UPDATE`,
      [Number(detalId)]
    );
    if (detalRes.rowCount === 0) {
      throw new Error('No se encontró el Producto al Detal en la base de datos.');
    }
    const detal = detalRes.rows[0];
    const detalStock = parseFloat(detal.stock_actual || 0);
    const factor = parseFloat(detal.factor_conversion_bulto || 1);
    if (factor <= 0) {
      throw new Error('El factor de conversión del bulto debe ser mayor a 0.');
    }

    // 3. Calculate Prorated Costs & New Stock Quantities (Pilar #4)
    const bultoCost = parseFloat(bulto.precio_costo_usd || 0);
    const unitCostNew = factor > 0 ? (bultoCost / factor) : (parseFloat(detal.precio_costo_usd || 0));
    const detalQtyAdded = cantBultosToUnpack * factor;

    const bultoNewStock = bultoStock - cantBultosToUnpack;
    const detalNewStock = detalStock + detalQtyAdded;

    // 4. Update Stock in DB
    await client.query(
      `UPDATE Productos SET stock_actual = $1 WHERE id = $2`,
      [bultoNewStock, bulto.id]
    );
    await client.query(
      `UPDATE Productos SET stock_actual = $1, precio_costo_usd = $2 WHERE id = $3`,
      [detalNewStock, unitCostNew, detal.id]
    );

    // 5. Get User ID for Kardex
    const uRes = await client.query(
      `SELECT id FROM Usuarios WHERE TRIM(UPPER(nombre)) = TRIM(UPPER($1)) OR TRIM(UPPER(usuario)) = TRIM(UPPER($1)) LIMIT 1`,
      [String(usuarioName).trim()]
    );
    const userId = uRes.rowCount > 0 ? uRes.rows[0].id : 1;

    // 6. Insert Kardex Audit Entries (Salida Bulto, Entrada Detal)
    const motivoBulto = `Salida por Desglose/Desempaque de ${cantBultosToUnpack} bulto(s) hacia detal: ${detal.descripcion}`;
    const motivoDetal = `Entrada por Desglose/Desempaque de ${cantBultosToUnpack} bulto(s) (${detalQtyAdded} uds) desde: ${bulto.descripcion}`;

    await client.query(
      `INSERT INTO Movimientos_Inventario (producto_id, usuario_id, tipo, cantidad, stock_anterior, stock_posterior, motivo)
       VALUES ($1, $2, 'Salida', $3, $4, $5, $6)`,
      [bulto.id, userId, -cantBultosToUnpack, bultoStock, bultoNewStock, motivoBulto]
    );

    await client.query(
      `INSERT INTO Movimientos_Inventario (producto_id, usuario_id, tipo, cantidad, stock_anterior, stock_posterior, motivo)
       VALUES ($1, $2, 'Entrada', $3, $4, $5, $6)`,
      [detal.id, userId, detalQtyAdded, detalStock, detalNewStock, motivoDetal]
    );

    await client.query('COMMIT');
    console.log(`✅ [Desglose Bulto] ${cantBultosToUnpack} Bulto(s) desempacados exitosamente (${detalQtyAdded} unidades agregadas a ${detal.descripcion}).`);

    return {
      success: true,
      bultoId: bulto.id,
      bultoNewStock,
      detalId: detal.id,
      detalNewStock,
      detalQtyAdded,
      unitCostNew
    };
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error desempacando bulto (ACID Rollback):', err.message);
    throw err;
  } finally {
    client.release();
  }
}

export async function getCombos(padreId) {
  if (!usePostgres) return [];
  try {
    let query = `SELECT c.id, c.producto_padre_id, c.producto_hijo_id, c.cantidad,
            p.codigo_barras_clave as barcode, p.descripcion, p.stock_actual, p.precio_costo_usd, p.precio_detalle_usd, p.a_granel, p.es_combo, p.producto_bulto_padre_id, p.factor_conversion_bulto
     FROM Combos_Recetas c
     JOIN Productos p ON c.producto_hijo_id = p.id`;
    const params = [];
    if (padreId && String(padreId).toLowerCase() !== 'all') {
      query += ` WHERE c.producto_padre_id = $1`;
      params.push(Number(padreId));
    }
    query += ` ORDER BY c.id ASC`;
    const res = await pool.query(query, params);
    return res.rows.map(r => ({
      id: r.id,
      producto_padre_id: r.producto_padre_id,
      producto_hijo_id: r.producto_hijo_id,
      cantidad: parseFloat(r.cantidad || 1),
      barcode: r.barcode || '',
      descripcion: r.descripcion || '',
      stock_actual: parseFloat(r.stock_actual || 0),
      precio_costo_usd: parseFloat(r.precio_costo_usd || 0),
      precio_detalle_usd: parseFloat(r.precio_detalle_usd || 0),
      a_granel: !!r.a_granel,
      es_combo: !!r.es_combo,
      producto_bulto_padre_id: r.producto_bulto_padre_id,
      factor_conversion_bulto: parseFloat(r.factor_conversion_bulto || 1)
    }));
  } catch (err) {
    console.error('Error en getCombos:', err.message);
    return [];
  }
}

export async function saveCombo(padreId, items = [], options = {}) {
  if (!usePostgres) throw new Error('La gestión de combos requiere base de datos PostgreSQL');
  if (!padreId && !options.barcode) throw new Error('Se requiere el ID o código del producto principal del combo.');

  const { pvpUSD, updateCost = true, barcode } = options;

  let actualPadreId = Number(padreId) || 0;
  let padreRes = await pool.query('SELECT id, codigo_barras_clave, descripcion, es_combo FROM Productos WHERE id = $1', [actualPadreId]);

  if (padreRes.rowCount === 0 && barcode) {
    const byCode = await pool.query(
      'SELECT id, codigo_barras_clave, descripcion, es_combo FROM Productos WHERE UPPER(TRIM(codigo_barras_clave)) = UPPER(TRIM($1)) LIMIT 1',
      [String(barcode).trim()]
    );
    if (byCode.rowCount > 0) {
      actualPadreId = Number(byCode.rows[0].id);
      padreRes = byCode;
    }
  }

  if (padreRes.rowCount === 0 && (barcode || options.parentProduct)) {
    const pData = options.parentProduct || {};
    const code = (barcode || pData.barcode || '').trim().toUpperCase();
    const desc = (pData.description || 'PRODUCTO COMBO').trim().toUpperCase();
    const cat = (pData.category || 'COMBOS').trim().toUpperCase();
    if (code) {
      const insRes = await pool.query(
        `INSERT INTO Productos (codigo_barras_clave, descripcion, categoria, stock_actual, stock_minimo, precio_costo_usd, precio_detalle_usd, precio_mayor_usd, precio_bulto_usd, cantidad_mayorista, cant_bulto, ganancia_detalle, ganancia_mayor, ganancia_bulto, fijar_margen, exento_impuesto, imagen_url, estado, a_granel, fecha_vencimiento, porcentaje_impuesto, es_combo)
         VALUES ($1, $2, $3, 0, 0, 0, $4, 0, 0, 0, 0, 0, 0, 0, false, false, '', 'Activo', false, null, 16, true) RETURNING *`,
        [code, desc, cat, parseFloat(pvpUSD) || 0]
      );
      actualPadreId = Number(insRes.rows[0].id);
      padreRes = insRes;
      console.log(`[saveCombo] Auto-registrado producto combo padre '${code}' (${desc}) con ID ${actualPadreId}`);
    }
  }

  if (padreRes.rowCount === 0) {
    throw new Error(`El producto principal del combo (${barcode ? `Código: "${barcode}"` : `ID: ${padreId}`}) no se encuentra registrado en el maestro de productos.`);
  }

  // Pilar #3: Prohibir anidación de combos
  for (const it of items) {
    const hijoId = Number(it.producto_hijo_id || it.hijo_id);
    if (hijoId === actualPadreId) {
      throw new Error('Un combo no puede contenerse a sí mismo.');
    }
    const checkRes = await pool.query('SELECT es_combo, descripcion FROM Productos WHERE id = $1', [hijoId]);
    if (checkRes.rowCount > 0 && checkRes.rows[0].es_combo) {
      throw new Error(`No se permite anidar combos. El producto "${checkRes.rows[0].descripcion}" ya es un Combo.`);
    }
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Remove previous combo recipe
    await client.query('DELETE FROM Combos_Recetas WHERE producto_padre_id = $1', [actualPadreId]);

    let totalCostoReceta = 0;
    // 2. Insert new components & calculate recipe total cost
    for (const it of items) {
      const hijoId = Number(it.producto_hijo_id || it.hijo_id);
      const qty = Math.abs(parseFloat(it.cantidad || 1));
      if (qty <= 0) continue;

      const hijoRes = await client.query('SELECT precio_costo_usd FROM Productos WHERE id = $1', [hijoId]);
      if (hijoRes.rowCount > 0) {
        const cCost = parseFloat(hijoRes.rows[0].precio_costo_usd || 0);
        totalCostoReceta += (cCost * qty);
      }

      await client.query(
        `INSERT INTO Combos_Recetas (producto_padre_id, producto_hijo_id, cantidad)
         VALUES ($1, $2, $3)
         ON CONFLICT (producto_padre_id, producto_hijo_id) DO UPDATE SET cantidad = EXCLUDED.cantidad`,
        [actualPadreId, hijoId, qty]
      );
    }

    // 3. Mark parent product as es_combo = TRUE, update cost and PVP if provided
    const hasItems = items.length > 0;
    let queryFields = ['es_combo = $1'];
    let params = [hasItems];
    let pIdx = 2;

    if (updateCost && hasItems) {
      queryFields.push(`precio_costo_usd = $${pIdx++}`);
      params.push(Math.round(totalCostoReceta * 1000) / 1000);
    }

    const cleanPvp = parseFloat(pvpUSD);
    if (!isNaN(cleanPvp) && cleanPvp > 0) {
      queryFields.push(`precio_detalle_usd = $${pIdx++}`);
      params.push(Math.round(cleanPvp * 100) / 100);
    }

    params.push(actualPadreId);
    await client.query(
      `UPDATE Productos SET ${queryFields.join(', ')} WHERE id = $${pIdx}`,
      params
    );

    // Fetch updated product with virtual stock for combos
    const updatedRes = await client.query('SELECT * FROM Productos WHERE id = $1', [actualPadreId]);
    let virtualStock = 0;
    let cleanRecipeItems = [];
    if (hasItems) {
      const vRes = await client.query(
        `SELECT MIN(FLOOR(p.stock_actual / GREATEST(c.cantidad, 0.001))) as max_combos
         FROM Combos_Recetas c
         JOIN Productos p ON c.producto_hijo_id = p.id
         WHERE c.producto_padre_id = $1`,
        [actualPadreId]
      );
      if (vRes.rowCount > 0 && vRes.rows[0].max_combos !== null) {
        virtualStock = Math.max(0, parseInt(vRes.rows[0].max_combos, 10));
      }

      const recRes = await client.query(
        `SELECT c.producto_hijo_id, c.cantidad, p.descripcion, p.codigo_barras_clave as barcode, p.stock_actual
         FROM Combos_Recetas c
         JOIN Productos p ON c.producto_hijo_id = p.id
         WHERE c.producto_padre_id = $1
         ORDER BY c.id ASC`,
        [actualPadreId]
      );
      cleanRecipeItems = recRes.rows.map(r => ({
        producto_hijo_id: parseInt(r.producto_hijo_id, 10),
        cantidad: parseFloat(r.cantidad || 1),
        descripcion: r.descripcion || '',
        barcode: r.barcode || '',
        stock_actual: parseFloat(r.stock_actual || 0)
      }));
    }

    const cleanUpdatedProd = updatedRes.rows[0] ? {
      ...updatedRes.rows[0],
      barcode: updatedRes.rows[0].codigo_barras_clave || '',
      description: updatedRes.rows[0].descripcion || '',
      category: updatedRes.rows[0].categoria || '',
      stock_actual: virtualStock,
      precio_costo_usd: parseFloat(updatedRes.rows[0].precio_costo_usd || 0),
      precio_detalle_usd: parseFloat(updatedRes.rows[0].precio_detalle_usd || 0),
      es_combo: true,
      receta_items: cleanRecipeItems,
      receta_resumen: cleanRecipeItems.map(c => `${c.cantidad}x ${c.descripcion}`).join(' + ')
    } : null;

    await client.query('COMMIT');
    return { 
      success: true, 
      count: items.length, 
      totalCostoReceta,
      updatedProduct: cleanUpdatedProd
    };
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error guardando combo (ACID Rollback):', err.message);
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteCombo(padreId, barcode) {
  if (!usePostgres) return { success: false };
  try {
    let actualPadreId = Number(padreId) || 0;
    if (actualPadreId <= 0 && barcode) {
      const byCode = await pool.query('SELECT id FROM Productos WHERE UPPER(TRIM(codigo_barras_clave)) = UPPER(TRIM($1))', [String(barcode).trim()]);
      if (byCode.rowCount > 0) actualPadreId = Number(byCode.rows[0].id);
    }
    await pool.query('DELETE FROM Combos_Recetas WHERE producto_padre_id = $1', [actualPadreId]);
    await pool.query('UPDATE Productos SET es_combo = FALSE WHERE id = $1', [actualPadreId]);
    return { success: true };
  } catch (err) {
    console.error('Error eliminando combo:', err.message);
    throw err;
  }
}

export async function saveBultoVinculo(detalId, bultoId, factorConversion = 1) {
  if (!usePostgres) throw new Error('Requiere base de datos PostgreSQL');
  try {
    const bId = bultoId ? Number(bultoId) : null;
    const factor = Math.abs(parseFloat(factorConversion || 1)) || 1;

    await pool.query(
      `UPDATE Productos SET producto_bulto_padre_id = $1, factor_conversion_bulto = $2 WHERE id = $3`,
      [bId, factor, Number(detalId)]
    );
    return { success: true, detalId, bultoId: bId, factor };
  } catch (err) {
    console.error('Error guardando vínculo bulto-detal:', err.message);
    throw err;
  }
}

// ==========================================
// 24. REPORTE ABC DE INVENTARIO (REGLA PARETO 80/20 & MULTIVARIABLE)
// ==========================================

export async function getInventoryAbcReport(days = 90, metric = 'sales') {
  if (!usePostgres) return { items: [], summary: {} };

  try {
    const daysNum = Math.max(1, parseInt(days, 10) || 90);
    const res = await pool.query(
      `SELECT 
         p.id,
         p.codigo_barras_clave as barcode,
         p.descripcion as description,
         COALESCE(p.categoria, 'SIN CATEGORIA') as category,
         COALESCE(p.stock_actual, 0) as stock_actual,
         COALESCE(p.stock_minimo, 0) as stock_minimo,
         COALESCE(p.precio_costo_usd, 0) as precio_costo_usd,
         COALESCE(p.precio_detalle_usd, 0) as precio_detalle_usd,
         COALESCE(p.es_combo, false) as es_combo,
         COALESCE(p.a_granel, false) as a_granel,
         COALESCE(SUM(CASE WHEN v.id IS NOT NULL THEN vd.cantidad ELSE 0 END), 0) as total_qty_sold,
         COALESCE(SUM(CASE WHEN v.id IS NOT NULL THEN vd.total_fila_usd ELSE 0 END), 0) as total_sales_usd,
         COALESCE(SUM(CASE WHEN v.id IS NOT NULL THEN (vd.cantidad * p.precio_costo_usd) ELSE 0 END), 0) as total_cogs_usd
       FROM Productos p
       LEFT JOIN Ventas_Detalle vd ON vd.producto_id = p.id
       LEFT JOIN Ventas v ON v.id = vd.venta_id 
         AND v.fecha >= (CURRENT_DATE - (INTERVAL '1 day' * $1::integer)) 
         AND (v.estatus IS NULL OR v.estatus != 'Anulada')
       GROUP BY p.id, p.codigo_barras_clave, p.descripcion, p.categoria, p.stock_actual, p.stock_minimo, p.precio_costo_usd, p.precio_detalle_usd, p.es_combo, p.a_granel
       ORDER BY p.id ASC`,
      [daysNum]
    );

    const rawRows = res.rows.map(r => {
      const stock = parseFloat(r.stock_actual || 0);
      const cost = parseFloat(r.precio_costo_usd || 0);
      const price = parseFloat(r.precio_detalle_usd || 0);
      const qtySold = parseFloat(r.total_qty_sold || 0);
      const salesUsd = parseFloat(r.total_sales_usd || 0);
      const cogsUsd = parseFloat(r.total_cogs_usd || 0);
      const profitUsd = salesUsd - cogsUsd;

      return {
        id: r.id,
        barcode: r.barcode || '',
        description: r.description || 'Producto',
        category: r.category,
        stock_actual: stock,
        stock_minimo: parseFloat(r.stock_minimo || 0),
        precio_costo_usd: cost,
        precio_detalle_usd: price,
        stock_value_cost_usd: stock * cost,
        stock_value_detail_usd: stock * price,
        es_combo: !!r.es_combo,
        a_granel: !!r.a_granel,
        total_qty_sold: qtySold,
        total_sales_usd: salesUsd,
        total_cogs_usd: cogsUsd,
        total_profit_usd: profitUsd
      };
    });

    // Calculate total sums across company
    const grandTotalSalesUSD = rawRows.reduce((acc, r) => acc + r.total_sales_usd, 0);
    const grandTotalProfitUSD = rawRows.reduce((acc, r) => acc + r.total_profit_usd, 0);
    const grandTotalQtySold = rawRows.reduce((acc, r) => acc + r.total_qty_sold, 0);

    // Sort according to metric ('sales', 'profit', 'qty')
    rawRows.sort((a, b) => {
      if (metric === 'profit') return b.total_profit_usd - a.total_profit_usd;
      if (metric === 'qty') return b.total_qty_sold - a.total_qty_sold;
      return b.total_sales_usd - a.total_sales_usd;
    });

    // Pareto Cumulative % Classification (Pilar #5)
    let accumVal = 0;
    const targetGrandTotal = metric === 'profit' ? Math.max(0.001, grandTotalProfitUSD) : (metric === 'qty' ? Math.max(0.001, grandTotalQtySold) : Math.max(0.001, grandTotalSalesUSD));

    let countA = 0, countB = 0, countC = 0;
    let valA = 0, valB = 0, valC = 0;
    let capitalFrozenC = 0;

    const items = rawRows.map(r => {
      const metricVal = metric === 'profit' ? Math.max(0, r.total_profit_usd) : (metric === 'qty' ? Math.max(0, r.total_qty_sold) : Math.max(0, r.total_sales_usd));
      accumVal += metricVal;
      const accumPct = Math.min(100, (accumVal / targetGrandTotal) * 100);

      let abcClass = 'C';
      if (r.total_sales_usd > 0 && accumPct <= 80) {
        abcClass = 'A';
        countA++;
        valA += r.total_sales_usd;
      } else if (r.total_sales_usd > 0 && accumPct <= 95) {
        abcClass = 'B';
        countB++;
        valB += r.total_sales_usd;
      } else {
        abcClass = 'C';
        countC++;
        valC += r.total_sales_usd;
        capitalFrozenC += r.stock_value_cost_usd;
      }

      return {
        ...r,
        abc_class: abcClass,
        accumulated_pct: parseFloat(accumPct.toFixed(2))
      };
    });

    return {
      success: true,
      periodDays: daysNum,
      metric,
      summary: {
        totalProductsCount: items.length,
        grandTotalSalesUSD,
        grandTotalProfitUSD,
        grandTotalQtySold,
        classA: {
          count: countA,
          salesUSD: valA,
          pctOfTotal: grandTotalSalesUSD > 0 ? parseFloat(((valA / grandTotalSalesUSD) * 100).toFixed(1)) : 0
        },
        classB: {
          count: countB,
          salesUSD: valB,
          pctOfTotal: grandTotalSalesUSD > 0 ? parseFloat(((valB / grandTotalSalesUSD) * 100).toFixed(1)) : 0
        },
        classC: {
          count: countC,
          salesUSD: valC,
          pctOfTotal: grandTotalSalesUSD > 0 ? parseFloat(((valC / grandTotalSalesUSD) * 100).toFixed(1)) : 0,
          capitalFrozenCostUSD: capitalFrozenC
        }
      },
      items
    };
  } catch (err) {
    console.error('Error generando reporte ABC de inventario:', err.message);
    throw err;
  }
}






// =========================================================================
// POLÍTICAS Y EXCEPCIONES DE MÁRGENES POR CATEGORÍA (MULTI-COMERCIO)
// =========================================================================
export const DEFAULT_CATEGORY_MARGIN_TEMPLATE = [
  { categoria: 'ALIMENTOS', detalle_min: 20, detalle_sugerido: 25, detalle_max: 30, mayor_min: 12, mayor_sugerido: 15, mayor_max: 20, bulto_min: 6, bulto_sugerido: 8, bulto_max: 12, criterio_observaciones: 'Alimentos generales de consumo diario.', activo: true },
  { categoria: 'ALIMENTOS / VIVERES', detalle_min: 20, detalle_sugerido: 25, detalle_max: 30, mayor_min: 12, mayor_sugerido: 15, mayor_max: 20, bulto_min: 6, bulto_sugerido: 8, bulto_max: 12, criterio_observaciones: 'Alta rotación (aceite, arroz, harina, pasta). Revisar excepciones de marcas reguladas o de altísima rotación.', activo: true },
  { categoria: 'BEBIDAS', detalle_min: 15, detalle_sugerido: 25, detalle_max: 30, mayor_min: 10, mayor_sugerido: 15, mayor_max: 20, bulto_min: 5, bulto_sugerido: 8, bulto_max: 12, criterio_observaciones: 'Refrescos, aguas y bebidas. Revisar excepciones de líneas de alta rotación.', activo: true },
  { categoria: 'CARNICERIA / PESCADERIA', detalle_min: 25, detalle_sugerido: 30, detalle_max: 35, mayor_min: 15, mayor_sugerido: 20, mayor_max: 25, bulto_min: 10, bulto_sugerido: 12, bulto_max: 16, criterio_observaciones: 'Ayuda a cubrir merma por peso/refrigeración y costo de frío.', activo: true },
  { categoria: 'CHARCUTERIA / REFRIGERADOS', detalle_min: 25, detalle_sugerido: 30, detalle_max: 35, mayor_min: 15, mayor_sugerido: 20, mayor_max: 25, bulto_min: 10, bulto_sugerido: 12, bulto_max: 16, criterio_observaciones: 'Quesos, jamones y lácteos (alto costo de cadena de frío y posible merma).', activo: true },
  { categoria: 'CHUCHERIAS / CONFITERIA', detalle_min: 40, detalle_sugerido: 55, detalle_max: 80, mayor_min: 25, mayor_sugerido: 35, mayor_max: 50, bulto_min: 15, bulto_sugerido: 20, bulto_max: 30, criterio_observaciones: 'Compra impulsiva de bajo ticket.', activo: true },
  { categoria: 'CUIDADO PERSONAL', detalle_min: 30, detalle_sugerido: 38, detalle_max: 45, mayor_min: 18, mayor_sugerido: 22, mayor_max: 28, bulto_min: 10, bulto_sugerido: 14, bulto_max: 18, criterio_observaciones: 'Champú, desodorante, cremas, jabones. Rotación media.', activo: true },
  { categoria: 'FARMACIA / SALUD', detalle_min: 35, detalle_sugerido: 42, detalle_max: 50, mayor_min: 20, mayor_sugerido: 25, mayor_max: 32, bulto_min: 12, bulto_sugerido: 16, bulto_max: 22, criterio_observaciones: 'Analgésicos, primeros auxilios y productos de conveniencia rápida.', activo: true },
  { categoria: 'FERRETERIA', detalle_min: 40, detalle_sugerido: 55, detalle_max: 70, mayor_min: 25, mayor_sugerido: 35, mayor_max: 45, bulto_min: 15, bulto_sugerido: 22, bulto_max: 30, criterio_observaciones: 'Baja rotación (abrazaderas, tornillería, bombillos, cables); compensa el tiempo en estante.', activo: true },
  { categoria: 'GENERAL', detalle_min: 30, detalle_sugerido: 35, detalle_max: 45, mayor_min: 18, mayor_sugerido: 22, mayor_max: 28, bulto_min: 10, bulto_sugerido: 14, bulto_max: 18, criterio_observaciones: 'Rango base para artículos mixtos que no encajen en otra categoría.', activo: true },
  { categoria: 'HELADOS', detalle_min: 30, detalle_sugerido: 38, detalle_max: 45, mayor_min: 18, mayor_sugerido: 22, mayor_max: 28, bulto_min: 10, bulto_sugerido: 15, bulto_max: 20, criterio_observaciones: 'Compensación por consumo eléctrico del congelador.', activo: true },
  { categoria: 'HOGAR', detalle_min: 30, detalle_sugerido: 40, detalle_max: 50, mayor_min: 18, mayor_sugerido: 25, mayor_max: 32, bulto_min: 10, bulto_sugerido: 15, bulto_max: 22, criterio_observaciones: 'Plásticos, desechables, utensilios y artículos para la casa.', activo: true },
  { categoria: 'LIBRERIA / PAPELERIA', detalle_min: 30, detalle_sugerido: 45, detalle_max: 60, mayor_min: 20, mayor_sugerido: 28, mayor_max: 38, bulto_min: 12, bulto_sugerido: 18, bulto_max: 25, criterio_observaciones: 'Según producto (papel/resmas más cerca del 30%; marcadores y útiles al 50%–60%).', activo: true },
  { categoria: 'LIMPIEZA', detalle_min: 25, detalle_sugerido: 30, detalle_max: 35, mayor_min: 15, mayor_sugerido: 18, mayor_max: 24, bulto_min: 8, bulto_sugerido: 12, bulto_max: 16, criterio_observaciones: 'Detergentes, cloro, desinfectantes y esponjas.', activo: true },
  { categoria: 'MANICERIA / ESPECIES', detalle_min: 45, detalle_sugerido: 55, detalle_max: 70, mayor_min: 28, mayor_sugerido: 35, mayor_max: 45, bulto_min: 15, bulto_sugerido: 22, bulto_max: 30, criterio_observaciones: 'Condimentos y frutos secos (sobre todo si se fraccionan o detallan).', activo: true },
  { categoria: 'PANADERIA / PASTELERIA', detalle_min: 30, detalle_sugerido: 40, detalle_max: 50, mayor_min: 18, mayor_sugerido: 25, mayor_max: 32, bulto_min: 10, bulto_sugerido: 15, bulto_max: 20, criterio_observaciones: 'Productos de vencimiento corto; permite cubrir posibles pérdidas.', activo: true },
  { categoria: 'QUINCALLERIA / VARIEDADES', detalle_min: 40, detalle_sugerido: 55, detalle_max: 70, mayor_min: 25, mayor_sugerido: 35, mayor_max: 45, bulto_min: 15, bulto_sugerido: 22, bulto_max: 30, criterio_observaciones: 'Accesorios, pilas, bolsas de regalo y artículos de rotación lenta.', activo: true }
];

export const DEFAULT_MARGIN_EXCEPTIONS_TEMPLATE = [
  {
    nombre: 'Productos Polar (Víveres y Bebidas)',
    palabras_clave: 'POLAR, HARINA PAN, P.A.N, MAZEITE, MALTIN, POLARCITA, RIKESA, TODDY, PRIMOR, MAVES, MIGURT, PEPSI',
    categorias_aplicables: 'ALIMENTOS, ALIMENTOS / VIVERES, BEBIDAS',
    detalle_min: 10, detalle_sugerido: 12, detalle_max: 15,
    mayor_min: 7, mayor_sugerido: 9, mayor_max: 12,
    bulto_min: 4, bulto_sugerido: 6, bulto_max: 8,
    criterio_observaciones: 'Excepción de alta rotación (10%–15% sobre costo). Editable o eliminable por cada comercio.',
    activo: true
  }
];

function normalizeMarginPolicyRow(r) {
  return {
    id: r.id ? parseInt(r.id, 10) : undefined,
    categoria: String(r.categoria || '').trim().toUpperCase(),
    detalle_min: Number(r.detalle_min ?? 20),
    detalle_sugerido: Number(r.detalle_sugerido ?? 30),
    detalle_max: Number(r.detalle_max ?? 40),
    mayor_min: Number(r.mayor_min ?? 12),
    mayor_sugerido: Number(r.mayor_sugerido ?? 15),
    mayor_max: Number(r.mayor_max ?? 22),
    bulto_min: Number(r.bulto_min ?? 6),
    bulto_sugerido: Number(r.bulto_sugerido ?? 8),
    bulto_max: Number(r.bulto_max ?? 14),
    criterio_observaciones: String(r.criterio_observaciones || ''),
    activo: r.activo !== false,
    updated_at: r.updated_at || new Date().toISOString()
  };
}

function normalizeMarginExceptionRow(r) {
  return {
    id: r.id ? parseInt(r.id, 10) : undefined,
    nombre: String(r.nombre || '').trim(),
    palabras_clave: String(r.palabras_clave || '').trim(),
    categorias_aplicables: String(r.categorias_aplicables || '').trim(),
    detalle_min: Number(r.detalle_min ?? 10),
    detalle_sugerido: Number(r.detalle_sugerido ?? 12),
    detalle_max: Number(r.detalle_max ?? 15),
    mayor_min: Number(r.mayor_min ?? 6),
    mayor_sugerido: Number(r.mayor_sugerido ?? 9),
    mayor_max: Number(r.mayor_max ?? 12),
    bulto_min: Number(r.bulto_min ?? 4),
    bulto_sugerido: Number(r.bulto_sugerido ?? 6),
    bulto_max: Number(r.bulto_max ?? 8),
    criterio_observaciones: String(r.criterio_observaciones || ''),
    activo: r.activo !== false,
    updated_at: r.updated_at || new Date().toISOString()
  };
}

export async function getMarginPoliciesDb() {
  if (usePostgres) {
    try {
      const [polRes, excRes] = await Promise.all([
        pool.query('SELECT * FROM Politicas_Margen_Categoria ORDER BY categoria ASC'),
        pool.query('SELECT * FROM Excepciones_Margen ORDER BY id ASC')
      ]);
      return {
        policies: polRes.rows.map(normalizeMarginPolicyRow),
        exceptions: excRes.rows.map(normalizeMarginExceptionRow)
      };
    } catch (err) {
      console.error('Error en getMarginPoliciesDb (Postgres):', err.message);
    }
  }
  return {
    policies: readJsonFile('margin_policies.json', []).map(normalizeMarginPolicyRow),
    exceptions: readJsonFile('margin_exceptions.json', []).map(normalizeMarginExceptionRow)
  };
}

export async function saveMarginPolicyDb(policyInput) {
  const p = normalizeMarginPolicyRow(policyInput || {});
  if (!p.categoria) throw new Error('Debe indicar el nombre de la categoría.');

  if (usePostgres) {
    try {
      const res = await pool.query(
        `INSERT INTO Politicas_Margen_Categoria
          (categoria, detalle_min, detalle_sugerido, detalle_max, mayor_min, mayor_sugerido, mayor_max, bulto_min, bulto_sugerido, bulto_max, criterio_observaciones, activo, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,CURRENT_TIMESTAMP)
         ON CONFLICT (categoria) DO UPDATE SET
           detalle_min = EXCLUDED.detalle_min,
           detalle_sugerido = EXCLUDED.detalle_sugerido,
           detalle_max = EXCLUDED.detalle_max,
           mayor_min = EXCLUDED.mayor_min,
           mayor_sugerido = EXCLUDED.mayor_sugerido,
           mayor_max = EXCLUDED.mayor_max,
           bulto_min = EXCLUDED.bulto_min,
           bulto_sugerido = EXCLUDED.bulto_sugerido,
           bulto_max = EXCLUDED.bulto_max,
           criterio_observaciones = EXCLUDED.criterio_observaciones,
           activo = EXCLUDED.activo,
           updated_at = CURRENT_TIMESTAMP
         RETURNING *`,
        [p.categoria, p.detalle_min, p.detalle_sugerido, p.detalle_max, p.mayor_min, p.mayor_sugerido, p.mayor_max, p.bulto_min, p.bulto_sugerido, p.bulto_max, p.criterio_observaciones, p.activo]
      );
      const saved = normalizeMarginPolicyRow(res.rows[0]);
      // Sync JSON backup asynchronously
      try {
        const all = await pool.query('SELECT * FROM Politicas_Margen_Categoria ORDER BY categoria ASC');
        writeJsonFile('margin_policies.json', all.rows.map(normalizeMarginPolicyRow));
      } catch (_) {}
      return saved;
    } catch (err) {
      console.error('Error en saveMarginPolicyDb (Postgres):', err.message);
      throw err;
    }
  }

  const list = readJsonFile('margin_policies.json', []);
  const idx = list.findIndex(x => String(x.categoria || '').trim().toUpperCase() === p.categoria);
  const saved = { ...p, id: idx >= 0 ? (list[idx].id || idx + 1) : Date.now(), updated_at: new Date().toISOString() };
  if (idx >= 0) list[idx] = saved; else list.push(saved);
  writeJsonFile('margin_policies.json', list);
  return saved;
}

export async function saveMarginPoliciesBulkDb(policiesArray = []) {
  const savedList = [];
  for (const item of policiesArray) {
    if (!item || !String(item.categoria || '').trim()) continue;
    const saved = await saveMarginPolicyDb(item);
    savedList.push(saved);
  }
  return savedList;
}

export async function deleteMarginPolicyDb(idOrCat) {
  if (usePostgres) {
    try {
      const numId = parseInt(String(idOrCat), 10);
      if (!isNaN(numId) && String(numId) === String(idOrCat).trim()) {
        await pool.query('DELETE FROM Politicas_Margen_Categoria WHERE id = $1', [numId]);
      } else {
        await pool.query('DELETE FROM Politicas_Margen_Categoria WHERE UPPER(TRIM(categoria)) = UPPER(TRIM($1))', [String(idOrCat)]);
      }
      const all = await pool.query('SELECT * FROM Politicas_Margen_Categoria ORDER BY categoria ASC');
      writeJsonFile('margin_policies.json', all.rows.map(normalizeMarginPolicyRow));
      return true;
    } catch (err) {
      console.error('Error en deleteMarginPolicyDb (Postgres):', err.message);
      throw err;
    }
  }
  const list = readJsonFile('margin_policies.json', []);
  const next = list.filter(x => String(x.id) !== String(idOrCat) && String(x.categoria || '').toUpperCase() !== String(idOrCat).toUpperCase());
  writeJsonFile('margin_policies.json', next);
  return true;
}

export async function saveMarginExceptionDb(excInput) {
  const e = normalizeMarginExceptionRow(excInput || {});
  if (!e.nombre || !e.palabras_clave) throw new Error('Debe indicar nombre y palabras clave para la excepción.');

  if (usePostgres) {
    try {
      let res;
      if (e.id) {
        res = await pool.query(
          `UPDATE Excepciones_Margen SET
            nombre=$1, palabras_clave=$2, categorias_aplicables=$3,
            detalle_min=$4, detalle_sugerido=$5, detalle_max=$6,
            mayor_min=$7, mayor_sugerido=$8, mayor_max=$9,
            bulto_min=$10, bulto_sugerido=$11, bulto_max=$12,
            criterio_observaciones=$13, activo=$14, updated_at=CURRENT_TIMESTAMP
           WHERE id=$15 RETURNING *`,
          [e.nombre, e.palabras_clave, e.categorias_aplicables, e.detalle_min, e.detalle_sugerido, e.detalle_max, e.mayor_min, e.mayor_sugerido, e.mayor_max, e.bulto_min, e.bulto_sugerido, e.bulto_max, e.criterio_observaciones, e.activo, e.id]
        );
      } else {
        res = await pool.query(
          `INSERT INTO Excepciones_Margen
            (nombre, palabras_clave, categorias_aplicables, detalle_min, detalle_sugerido, detalle_max, mayor_min, mayor_sugerido, mayor_max, bulto_min, bulto_sugerido, bulto_max, criterio_observaciones, activo, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,CURRENT_TIMESTAMP) RETURNING *`,
          [e.nombre, e.palabras_clave, e.categorias_aplicables, e.detalle_min, e.detalle_sugerido, e.detalle_max, e.mayor_min, e.mayor_sugerido, e.mayor_max, e.bulto_min, e.bulto_sugerido, e.bulto_max, e.criterio_observaciones, e.activo]
        );
      }
      const saved = normalizeMarginExceptionRow(res.rows[0]);
      try {
        const all = await pool.query('SELECT * FROM Excepciones_Margen ORDER BY id ASC');
        writeJsonFile('margin_exceptions.json', all.rows.map(normalizeMarginExceptionRow));
      } catch (_) {}
      return saved;
    } catch (err) {
      console.error('Error en saveMarginExceptionDb (Postgres):', err.message);
      throw err;
    }
  }

  const list = readJsonFile('margin_exceptions.json', []);
  const idx = e.id ? list.findIndex(x => String(x.id) === String(e.id)) : -1;
  const saved = { ...e, id: idx >= 0 ? list[idx].id : Date.now(), updated_at: new Date().toISOString() };
  if (idx >= 0) list[idx] = saved; else list.push(saved);
  writeJsonFile('margin_exceptions.json', list);
  return saved;
}

export async function deleteMarginExceptionDb(id) {
  const numId = parseInt(String(id), 10);
  if (usePostgres && !isNaN(numId)) {
    try {
      await pool.query('DELETE FROM Excepciones_Margen WHERE id = $1', [numId]);
      const all = await pool.query('SELECT * FROM Excepciones_Margen ORDER BY id ASC');
      writeJsonFile('margin_exceptions.json', all.rows.map(normalizeMarginExceptionRow));
      return true;
    } catch (err) {
      console.error('Error en deleteMarginExceptionDb (Postgres):', err.message);
      throw err;
    }
  }
  const list = readJsonFile('margin_exceptions.json', []);
  writeJsonFile('margin_exceptions.json', list.filter(x => String(x.id) !== String(id)));
  return true;
}

export async function seedDefaultMarginPoliciesDb(options = {}) {
  const overwrite = !!options.overwrite;
  const includeExceptions = options.includeExceptions !== false;
  const current = await getMarginPoliciesDb();
  const existingCats = new Set((current.policies || []).map(p => String(p.categoria || '').toUpperCase()));
  let addedPolicies = 0;
  let addedExceptions = 0;

  for (const tpl of DEFAULT_CATEGORY_MARGIN_TEMPLATE) {
    if (overwrite || !existingCats.has(tpl.categoria)) {
      await saveMarginPolicyDb(tpl);
      addedPolicies++;
    }
  }

  if (includeExceptions) {
    const existingExcNames = new Set((current.exceptions || []).map(e => String(e.nombre || '').toUpperCase()));
    for (const exc of DEFAULT_MARGIN_EXCEPTIONS_TEMPLATE) {
      if (overwrite || !existingExcNames.has(exc.nombre.toUpperCase())) {
        if (overwrite) {
          const match = (current.exceptions || []).find(e => String(e.nombre || '').toUpperCase() === exc.nombre.toUpperCase());
          await saveMarginExceptionDb(match ? { ...exc, id: match.id } : exc);
        } else {
          await saveMarginExceptionDb(exc);
        }
        addedExceptions++;
      }
    }
  }

  const updated = await getMarginPoliciesDb();
  return { ...updated, addedPolicies, addedExceptions };
}
