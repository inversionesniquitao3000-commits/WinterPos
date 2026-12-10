import pg from 'pg';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { execSync, execFile } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config();

const { Client } = pg;

// Auto start PostgreSQL Windows Service if stopped (silent, zero CMD windows)
export function startPostgresWindowsService() {
  if (process.platform !== 'win32') {
    return { started: false, accessDenied: false, serviceName: null };
  }
  const isSecondary = (process.env.DB_HOST && process.env.DB_HOST !== 'localhost' && process.env.DB_HOST !== '127.0.0.1') || process.env.IS_SECONDARY_TERMINAL === 'true';
  if (isSecondary) {
    return { started: false, accessDenied: false, serviceName: null };
  }

  const services = [
    'postgresql-x64-19',
    'postgresql-x64-18',
    'postgresql-x64-17',
    'postgresql-x64-16',
    'postgresql-x64-15',
    'postgresql-x64-14',
    'postgresql-x64-13',
    'postgresql'
  ];

  let accessDenied = false;
  let detectedService = null;

  for (const svc of services) {
    try {
      const qOut = execSync(`sc query "${svc}"`, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 4000 }).toString();
      if (/SERVICE_NAME|NOMBRE_SERVICIO/i.test(qOut)) {
        detectedService = svc;
        if (qOut.includes('RUNNING')) {
          return { started: true, accessDenied: false, serviceName: svc };
        }
        try {
          execSync(`net start "${svc}"`, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 15000 });
          console.log(`✅ [Auto-Recuperación] Servicio Windows "${svc}" iniciado correctamente.`);
          return { started: true, accessDenied: false, serviceName: svc };
        } catch (startErr) {
          const outText = `${startErr.stderr || ''} ${startErr.stdout || ''} ${startErr.message || ''}`.toLowerCase();
          if (outText.includes('5') || outText.includes('acceso denegado') || outText.includes('access is denied')) {
            accessDenied = true;
          }
        }
        break;
      }
    } catch (_) {
      // Service does not exist with this name, try next version
    }
  }

  return { started: false, accessDenied, serviceName: detectedService };
}

// Non-blocking async version for runtime watchdog / auto-recovery (never freezes Node.js event loop)
export async function startPostgresWindowsServiceAsync() {
  if (process.platform !== 'win32') {
    return { started: false, accessDenied: false, serviceName: null, alreadyRunning: false };
  }
  const isSecondary = (process.env.DB_HOST && process.env.DB_HOST !== 'localhost' && process.env.DB_HOST !== '127.0.0.1') || process.env.IS_SECONDARY_TERMINAL === 'true';
  if (isSecondary) {
    return { started: false, accessDenied: false, serviceName: null, alreadyRunning: false };
  }

  const services = [
    'postgresql-x64-19',
    'postgresql-x64-18',
    'postgresql-x64-17',
    'postgresql-x64-16',
    'postgresql-x64-15',
    'postgresql-x64-14',
    'postgresql-x64-13',
    'postgresql'
  ];

  let accessDenied = false;
  let detectedService = null;

  for (const svc of services) {
    try {
      const { stdout } = await execFileAsync('sc.exe', ['query', svc], { windowsHide: true, timeout: 4000 });
      if (stdout && /SERVICE_NAME|NOMBRE_SERVICIO/i.test(stdout)) {
        detectedService = svc;
        if (stdout.includes('RUNNING')) {
          return { started: true, accessDenied: false, serviceName: svc, alreadyRunning: true };
        }
        try {
          await execFileAsync('net.exe', ['start', svc], { windowsHide: true, timeout: 15000 });
          console.log(`✅ [Auto-Recuperación Async] Servicio Windows "${svc}" iniciado correctamente.`);
          return { started: true, accessDenied: false, serviceName: svc, alreadyRunning: false };
        } catch (startErr) {
          const outText = `${startErr.stderr || ''} ${startErr.stdout || ''} ${startErr.message || ''}`.toLowerCase();
          if (outText.includes('5') || outText.includes('acceso denegado') || outText.includes('access is denied')) {
            accessDenied = true;
          } else if (outText.includes('ya se ha iniciado') || outText.includes('already been started')) {
            return { started: true, accessDenied: false, serviceName: svc, alreadyRunning: true };
          }
        }
        break;
      }
    } catch (_) {
      // Service does not exist with this name, try next version
    }
  }

  return { started: false, accessDenied, serviceName: detectedService, alreadyRunning: false };
}

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export async function initDatabase() {
  startPostgresWindowsService();

  const dbName = process.env.DB_DATABASE || 'Winter';
  const dbUser = process.env.DB_USER || 'postgres';
  const dbPassword = process.env.DB_PASSWORD || 'postgres';
  const dbHost = process.env.DB_HOST || 'localhost';
  const dbPort = parseInt(process.env.DB_PORT || '5432');

  console.log(`[Base de Datos] Conectando a PostgreSQL en ${dbHost}:${dbPort} (Usuario: ${dbUser})...`);

  const configPostgres = {
    user: dbUser,
    password: dbPassword,
    host: dbHost,
    port: dbPort,
    database: 'postgres',
    connectionTimeoutMillis: 6000
  };

  // Retry connecting to postgres DB up to 5 times (waiting 2 seconds between attempts)
  let clientPostgres = null;
  let connected = false;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      clientPostgres = new Client(configPostgres);
      await clientPostgres.connect();
      connected = true;
      console.log(`[Base de Datos] Conexión establecida con PostgreSQL (intento ${attempt}).`);
      break;
    } catch (err) {
      console.warn(`[Base de Datos] Intento ${attempt}/5 falló: ${err.message}`);
      if (attempt < 5) await sleep(2000);
    }
  }

  if (!connected || !clientPostgres) {
    console.error(`❌ ERROR CRÍTICO: No se pudo conectar a PostgreSQL en ${dbHost}:${dbPort}. Verifique que el servicio esté iniciado.`);
    return false;
  }

  // 1. Create target database if it doesn't exist
  try {
    const res = await clientPostgres.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [dbName]);
    if (res.rowCount === 0) {
      console.log(`[Base de Datos] Base de datos '${dbName}' no existe. Creándola...`);
      await clientPostgres.query(`CREATE DATABASE "${dbName}"`);
      console.log(`[Base de Datos] Base de datos '${dbName}' creada con éxito.`);
    } else {
      console.log(`[Base de Datos] Base de datos '${dbName}' verificada y lista.`);
    }
  } catch (err) {
    console.error('Error al verificar/crear la base de datos:', err.message);
  } finally {
    await clientPostgres.end();
  }

  // 2. Connect to target database and execute schema.sql if tables don't exist
  const configTarget = {
    user: dbUser,
    password: dbPassword,
    host: dbHost,
    port: dbPort,
    database: dbName,
    connectionTimeoutMillis: 6000
  };

  const clientTarget = new Client(configTarget);
  try {
    await clientTarget.connect();
    
    // Check if core table "usuarios" exists
    const tableCheck = await clientTarget.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.tables 
        WHERE table_schema = 'public' 
        AND table_name = 'usuarios'
      )
    `);
    
    if (!tableCheck.rows[0].exists) {
      console.log('[Base de Datos] Creando tablas e índices iniciales en PostgreSQL...');
      
      const candidateSchemaPaths = [
        path.resolve(__dirname, '../WinterPosAL/schema.sql'),
        path.resolve(__dirname, './schema.sql'),
        path.resolve(__dirname, '../schema.sql')
      ];

      let schemaSql = '';
      for (const p of candidateSchemaPaths) {
        if (fs.existsSync(p)) {
          schemaSql = fs.readFileSync(p, 'utf8');
          console.log(`[Base de Datos] Esquema SQL cargado desde: ${p}`);
          break;
        }
      }

      if (!schemaSql) {
        console.error('❌ Error: No se encontró el archivo schema.sql para inicializar la base de datos.');
        return false;
      }

      await clientTarget.query(schemaSql);
      console.log('✅ Esquema de tablas e índices creado exitosamente en PostgreSQL.');
    } else {
      console.log('✅ Base de datos PostgreSQL verificada. Tablas operativas.');
    }

    // Auto-migración incremental universal (ejecutada en instalaciones existentes y nuevas)
    await clientTarget.query(`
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
          estatus VARCHAR(20) DEFAULT 'Vigente',
          es_historico BOOLEAN DEFAULT FALSE,
          requisito_key VARCHAR(100),
          created_by VARCHAR(100),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      ALTER TABLE Documentos_Empresa ADD COLUMN IF NOT EXISTS es_historico BOOLEAN DEFAULT FALSE;
      ALTER TABLE Documentos_Empresa ADD COLUMN IF NOT EXISTS requisito_key VARCHAR(100);
      CREATE INDEX IF NOT EXISTS idx_documentos_categoria ON Documentos_Empresa(categoria);
      CREATE INDEX IF NOT EXISTS idx_documentos_vencimiento ON Documentos_Empresa(fecha_vencimiento);

      ALTER TABLE Productos ADD COLUMN IF NOT EXISTS precio_bulto_usd NUMERIC(12, 2) DEFAULT 0;
      ALTER TABLE Productos ADD COLUMN IF NOT EXISTS cant_bulto INT DEFAULT 0;
      ALTER TABLE Productos ADD COLUMN IF NOT EXISTS ganancia_detalle NUMERIC(8, 2) DEFAULT 0;
      ALTER TABLE Productos ADD COLUMN IF NOT EXISTS ganancia_mayor NUMERIC(8, 2) DEFAULT 0;
      ALTER TABLE Productos ADD COLUMN IF NOT EXISTS ganancia_bulto NUMERIC(8, 2) DEFAULT 0;
      ALTER TABLE Productos ADD COLUMN IF NOT EXISTS fijar_margen BOOLEAN DEFAULT FALSE;
      ALTER TABLE Productos ADD COLUMN IF NOT EXISTS porcentaje_impuesto NUMERIC(5, 2) DEFAULT 0;
      ALTER TABLE Productos ADD COLUMN IF NOT EXISTS a_granel BOOLEAN DEFAULT FALSE;
      ALTER TABLE Productos ADD COLUMN IF NOT EXISTS fecha_vencimiento VARCHAR(50);
      ALTER TABLE Productos ADD COLUMN IF NOT EXISTS estado VARCHAR(10) DEFAULT 'Activo';
      ALTER TABLE Productos ALTER COLUMN imagen_url TYPE TEXT;
      ALTER TABLE Productos ADD COLUMN IF NOT EXISTS es_combo BOOLEAN DEFAULT FALSE;
      ALTER TABLE Productos ADD COLUMN IF NOT EXISTS producto_bulto_padre_id BIGINT;
      ALTER TABLE Productos ADD COLUMN IF NOT EXISTS factor_conversion_bulto NUMERIC DEFAULT 1;
      ALTER TABLE Productos DROP CONSTRAINT IF EXISTS productos_cantidad_mayorista_check;
      ALTER TABLE Productos ADD CONSTRAINT productos_cantidad_mayorista_check CHECK (cantidad_mayorista >= 0);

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

      -- Migración estándar para Tasas_Cambio y Cajas
      ALTER TABLE Tasas_Cambio ADD COLUMN IF NOT EXISTS fecha_actualizacion VARCHAR(50);
      ALTER TABLE Tasas_Cambio ADD COLUMN IF NOT EXISTS tasa_vuelto NUMERIC(12, 4) DEFAULT 0;
      ALTER TABLE Tasas_Cambio ADD COLUMN IF NOT EXISTS tasa_oficial NUMERIC(12, 4) DEFAULT 0;
      ALTER TABLE Tasas_Cambio ALTER COLUMN tasa_oficial DROP NOT NULL;
      ALTER TABLE Tasas_Cambio ALTER COLUMN tasa_oficial SET DEFAULT 0;
      ALTER TABLE Tasas_Cambio ADD COLUMN IF NOT EXISTS diferencial_porcentaje NUMERIC(5, 2) DEFAULT 0;
      ALTER TABLE Tasas_Cambio ALTER COLUMN diferencial_porcentaje DROP NOT NULL;
      ALTER TABLE Tasas_Cambio ALTER COLUMN diferencial_porcentaje SET DEFAULT 0;
      ALTER TABLE Tasas_Cambio ALTER COLUMN usuario_id DROP NOT NULL;
      ALTER TABLE Tasas_Cambio ALTER COLUMN tasa_cobro TYPE NUMERIC(12, 4);
      ALTER TABLE Tasas_Cambio ALTER COLUMN tasa_vuelto TYPE NUMERIC(12, 4);
      DELETE FROM Tasas_Cambio WHERE tasa_cobro < 5 AND EXISTS (SELECT 1 FROM Tasas_Cambio WHERE tasa_cobro > 100);

      ALTER TABLE Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS monto_apertura_usd NUMERIC(12, 2) DEFAULT 0;
      ALTER TABLE Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS monto_apertura_ves NUMERIC(12, 2) DEFAULT 0;
      ALTER TABLE Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS monto_cierre_real_ves NUMERIC(12, 2) DEFAULT 0;
      ALTER TABLE Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS monto_cierre_esperado_ves NUMERIC(12, 2) DEFAULT 0;
      ALTER TABLE Cajas_Apertura_Cierre ADD COLUMN IF NOT EXISTS pagos_cashea_usd NUMERIC(12, 2) DEFAULT 0;
      ALTER TABLE Ventas ADD COLUMN IF NOT EXISTS con_ticket BOOLEAN DEFAULT TRUE;
      ALTER TABLE Configuracion_Empresa ADD COLUMN IF NOT EXISTS pago_movil_config TEXT;
      ALTER TABLE Configuracion_Empresa ADD COLUMN IF NOT EXISTS tipo_contribuyente VARCHAR(30) DEFAULT 'ORDINARIO';
      ALTER TABLE Configuracion_Empresa ADD COLUMN IF NOT EXISTS porcentaje_retencion_iva_default INT DEFAULT 75;
      ALTER TABLE Configuracion_Empresa ADD COLUMN IF NOT EXISTS imprenta_api_url TEXT DEFAULT '';
      ALTER TABLE Configuracion_Empresa ADD COLUMN IF NOT EXISTS imprenta_api_token TEXT DEFAULT '';
      ALTER TABLE Configuracion_Empresa ADD COLUMN IF NOT EXISTS ultimo_nro_control VARCHAR(50) DEFAULT '00-00000001';

      ALTER TABLE Ventas ADD COLUMN IF NOT EXISTS nro_control VARCHAR(50) DEFAULT '';
      ALTER TABLE Ventas ADD COLUMN IF NOT EXISTS factura_afectada VARCHAR(50) DEFAULT '';
      ALTER TABLE Ventas ADD COLUMN IF NOT EXISTS fecha_factura_afectada VARCHAR(50) DEFAULT '';
      ALTER TABLE Ventas ADD COLUMN IF NOT EXISTS serial_maquina_afectada VARCHAR(50) DEFAULT '';
      ALTER TABLE Ventas ADD COLUMN IF NOT EXISTS comprobante_retencion_iva VARCHAR(50) DEFAULT '';
      ALTER TABLE Ventas ADD COLUMN IF NOT EXISTS monto_retencion_iva_ves NUMERIC(12, 2) DEFAULT 0;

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

      -- Liberar restricción check de métodos de pago para admitir Cashea, PayPal, Binance, etc.
      ALTER TABLE Pagos_Venta DROP CONSTRAINT IF EXISTS pagos_venta_metodo_pago_check;

      -- Tabla de Movimientos Bancarios BDV para Conciliación de Pago Móvil
      CREATE TABLE IF NOT EXISTS Movimientos_Bancarios_BDV (
          id BIGSERIAL PRIMARY KEY,
          fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          referencia VARCHAR(50) NOT NULL,
          monto_ves NUMERIC(12, 2) NOT NULL,
          telefono_origen VARCHAR(30),
          titular_origen VARCHAR(150),
          banco_origen VARCHAR(100) DEFAULT 'Banco de Venezuela',
          descripcion TEXT,
          conciliado BOOLEAN DEFAULT FALSE,
          venta_id BIGINT REFERENCES Ventas(id) ON DELETE SET NULL,
          caja_id BIGINT REFERENCES Cajas_Apertura_Cierre(id) ON DELETE SET NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      -- ALTER TABLE para asegurar columnas individuales si la tabla ya existía en clientes previos
      ALTER TABLE Movimientos_Bancarios_BDV ADD COLUMN IF NOT EXISTS fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
      ALTER TABLE Movimientos_Bancarios_BDV ADD COLUMN IF NOT EXISTS referencia VARCHAR(50);
      ALTER TABLE Movimientos_Bancarios_BDV ADD COLUMN IF NOT EXISTS monto_ves NUMERIC(12, 2) DEFAULT 0;
      ALTER TABLE Movimientos_Bancarios_BDV ADD COLUMN IF NOT EXISTS telefono_origen VARCHAR(30);
      ALTER TABLE Movimientos_Bancarios_BDV ADD COLUMN IF NOT EXISTS titular_origen VARCHAR(150);
      ALTER TABLE Movimientos_Bancarios_BDV ADD COLUMN IF NOT EXISTS banco_origen VARCHAR(100) DEFAULT 'Banco de Venezuela';
      ALTER TABLE Movimientos_Bancarios_BDV ADD COLUMN IF NOT EXISTS descripcion TEXT;
      ALTER TABLE Movimientos_Bancarios_BDV ADD COLUMN IF NOT EXISTS conciliado BOOLEAN DEFAULT FALSE;
      ALTER TABLE Movimientos_Bancarios_BDV ADD COLUMN IF NOT EXISTS venta_id BIGINT;
      ALTER TABLE Movimientos_Bancarios_BDV ADD COLUMN IF NOT EXISTS caja_id BIGINT;
      ALTER TABLE Movimientos_Bancarios_BDV ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;

      CREATE INDEX IF NOT EXISTS idx_mov_bancarios_ref ON Movimientos_Bancarios_BDV(referencia);
      CREATE INDEX IF NOT EXISTS idx_mov_bancarios_fecha ON Movimientos_Bancarios_BDV(fecha);
      CREATE INDEX IF NOT EXISTS idx_mov_bancarios_conciliado ON Movimientos_Bancarios_BDV(conciliado);
    `).catch(err => console.warn('[Migration Documentos_Empresa / Productos / Tasas / Cajas / BDV]', err.message));
    return true;

  } catch (err) {
    console.error('Error al inicializar las tablas:', err.message);
    return false;
  } finally {
    await clientTarget.end();
  }
}

// Execute if run directly
if (process.argv[1] && process.argv[1].endsWith('init-db.js')) {
  initDatabase();
}
