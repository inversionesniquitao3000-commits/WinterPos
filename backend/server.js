import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
// WinterPos API Server - Margin & Profit Support Active v1.1.3
import os from 'os';
import {
  getCompanyConfig, saveCompanyConfig, getUsers, getProducts, saveProduct,
  updateProductStock, updateProductStockBulk, updateProductPrices, updateProductPricesBulk, getClients, saveClient, registerAbono,
  getTasaHistory, saveTasa, clearTasaHistory, getMovements, saveMovement, saveMovementsBulk, getPriceHistory, savePriceHistory,
  getSales, saveSale, getCierres, abrirCaja, cerrarCaja, getCajaEstado, registrarCajaMovimiento, updateCierre, deleteCierre,
  getOpenCajas, forceCloseCaja,
  updateClient, deleteClient, getAbonos, deleteProduct, updateProduct, saveProductsBulk, saveClientsBulk,
  saveUser, updateUser, deleteUser, getRoles, saveRole, updateRole, deleteRole, wipeDatabase, backupDatabase, restoreDatabase,
  restoreCierresToPostgres, restoreSalesToPostgres, restoreAbonosToPostgres, restoreTasasToPostgres, syncJsonBackupsToPostgresIfEmpty,
  readJsonFile, writeJsonFile, writeJsonFileAtomic, getAutoTasaConfigDb, saveAutoTasaConfigDb,
  getMasterPass, saveMasterPass, verifyMasterPass, getAccionistas, saveAccionista, deleteAccionista, getInversiones, saveInversion, deleteInversion,
  getGastosOperativos, saveGastoOperativo, deleteGastoOperativo,
  getProveedores, saveProveedor, deleteProveedor,
  getCompras, saveCompra,
  getPagosProveedores, savePagoProveedor,
  getCotizacionesProveedores, saveCotizacionProveedor, deleteCotizacionProveedor,
  saveSalidaInventario, getSalidasPausadas, saveSalidasPausadas,
  getLastInvoiceNumber, getSyncSummary,
  getDocumentosEmpresa, saveDocumentoEmpresa, updateDocumentoEmpresa, deleteDocumentoEmpresa,
  saveBdvMovements, getBdvMovements, validateBdvPayment, reconcileShiftPagoMovilDb,
  getPagoMovilConfigDb, savePagoMovilConfigDb,
  getCasheaConfigDb, saveCasheaConfigDb,
  unpackBultoToDetal, getCombos, saveCombo, deleteCombo, saveBultoVinculo, getInventoryAbcReport,
  getMarginPoliciesDb, saveMarginPolicyDb, saveMarginPoliciesBulkDb, deleteMarginPolicyDb,
  saveMarginExceptionDb, deleteMarginExceptionDb, seedDefaultMarginPoliciesDb,
  getDbResilienceStatus, forceReconnectPostgres, flushPendingTransactions,
  setSimulatedDbOutage, isSimulatedDbOutageActive, getPoolDiagnostics,
  getWalDetails, retryDeadLetterEntries, testDbLatencyAndInfo, getDataDirPath
} from './db-store.js';
import {
  getFullSystemDiagnostics,
  controlPostgresService,
  applyPower247,
  applyDefenderExclusions,
  applyFirewallRules,
  configureWindowsServicesAndRecovery,
  setDesktopShortcutRunAsAdmin,
  scheduleNodeBackendRestart,
  runFullAutoSetup,
  runIntegrityHealthTest,
  pushDiagnosticLog
} from './system-diagnostics-service.js';

import { 
  parseBdvStatementText, 
  parseBdvSmsNotification, 
  matchPaymentWithMovements,
  BANCOS_VENEZUELA,
  consultarBdvApi,
  consultarBdvApiMultiDestino,
  cleanBdvMessage
} from './bdv-conciliacion-service.js';
import {
  startPagoMovilTunnel,
  stopPagoMovilTunnel,
  getPagoMovilTunnelStatus,
  autoStartPagoMovilTunnelIfEnabled,
  syncPagoMovilTunnelConfigInMemory
} from './pago-movil-tunnel-service.js';

import {
  initWhatsAppClient, getWhatsAppStatus, saveWhatsAppConfig, sendCierreReport,
  sendDirectWhatsAppMessage, unlockWhatsAppSession, resetWhatsAppSession, logoutWhatsAppSession,
  sendDocumentVencimientoWhatsAppReport
} from './whatsapp-service.js';

import { verifyLicense, activateLicense, registerTerminalActivity } from './license-manager.js';
import { processFiscalSale, emitReporteX, emitReporteZ, checkFiscalStatus } from './fiscal-service.js';
import { getDriveConfig, saveDriveConfig, uploadBackupToGoogleDrive } from './gdrive-service.js';
import { getManagerKPIs, getManagerCajasLive, getManagerCajasResumen, getManagerInventoryAlerts, getManagerFinancialSummary, getManagerClientHistory } from './manager-service.js';
import { generateProductImage, saveUploadedImageBase64, searchProductImageCandidates, downloadAndSaveProductImage, IMAGES_DIR, getAllCandidateImageDirectories } from './ai-image-service.js';
import {
  CASHEA_LEVELS,
  DEFAULT_CASHEA_CONFIG,
  sanitizeCasheaConfigForClient,
  calculateCasheaBreakdown,
  buildCasheaCheckoutPayload,
  getCasheaOrderFromApi,
  confirmCasheaDownPaymentApi,
  cancelCasheaOrderApi,
  testCasheaConnection
} from './cashea-service.js';

import path from 'path';
import fs from 'fs';
import zlib from 'zlib';
import net from 'net';
import { execSync, execFile, execFileSync } from 'child_process';

import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config();
if (!process.env.DB_HOST && fs.existsSync(path.join(__dirname, '.env'))) {
  dotenv.config({ path: path.join(__dirname, '.env') });
}

const isSecondaryTerminal = (process.env.DB_HOST && process.env.DB_HOST !== 'localhost' && process.env.DB_HOST !== '127.0.0.1') || process.env.IS_SECONDARY_TERMINAL === 'true';
const centralServerHost = (process.env.DB_HOST && process.env.DB_HOST !== 'localhost' && process.env.DB_HOST !== '127.0.0.1')
  ? process.env.DB_HOST
  : (process.env.CENTRAL_SERVER_HOST || null);

function extractDatesFromPdfBuffer(buf) {
  let detectedVencimiento = null;
  let detectedEmision = null;

  try {
    const str = buf.toString('latin1');
    let fullText = str;

    const streamRegex = /stream[\r\n]*([\s\S]*?)[\r\n]*endstream/g;
    let m;
    while ((m = streamRegex.exec(str)) !== null) {
      try {
        let chunkBuf = Buffer.from(m[1], 'latin1');
        while (chunkBuf.length > 0 && (chunkBuf[0] === 0x0d || chunkBuf[0] === 0x0a)) {
          chunkBuf = chunkBuf.subarray(1);
        }
        const decomp = zlib.inflateSync(chunkBuf).toString('latin1');
        fullText += ' ' + decomp;
      } catch (e) {
        try {
          let chunkBuf = Buffer.from(m[1], 'latin1');
          while (chunkBuf.length > 0 && (chunkBuf[0] === 0x0d || chunkBuf[0] === 0x0a)) {
            chunkBuf = chunkBuf.subarray(1);
          }
          const decomp = zlib.inflateRawSync(chunkBuf).toString('latin1');
          fullText += ' ' + decomp;
        } catch (_) { }
      }
    }

    const cleanText = fullText.replace(/\x00/g, '').replace(/[\r\n\t]+/g, ' ');

    const venceMatch = cleanText.match(/FECHA\s*DE\s*VENCIMIENTO[\s\S]{0,150}?(\d{2}[-/\.]\d{2}[-/\.]\d{4})/i);
    if (venceMatch) {
      const parts = venceMatch[1].replace(/\./g, '/').replace(/-/g, '/').split('/');
      if (parts.length === 3) {
        const d = parts[0].padStart(2, '0');
        const m = parts[1].padStart(2, '0');
        const y = parts[2].length === 2 ? `20${parts[2]}` : parts[2];
        const yearNum = parseInt(y, 10);
        if (yearNum >= 2000 && yearNum <= 2050) {
          detectedVencimiento = `${y}-${m}-${d}`;
        }
      }
    }

    const emisionMatch = cleanText.match(/FECHA\s*DE\s*(?:ÚLTIMA\s*ACTUALIZACIÓN|ULTIMA\s*ACTUALIZACION|INSCRIPCIÓN|INSCRIPCION|EMISIÓN|EMISION)[\s\S]{0,150}?(\d{2}[-/\.]\d{2}[-/\.]\d{4})/i);
    if (emisionMatch) {
      const parts = emisionMatch[1].replace(/\./g, '/').replace(/-/g, '/').split('/');
      if (parts.length === 3) {
        const d = parts[0].padStart(2, '0');
        const m = parts[1].padStart(2, '0');
        const y = parts[2].length === 2 ? `20${parts[2]}` : parts[2];
        const yearNum = parseInt(y, 10);
        if (yearNum >= 2000 && yearNum <= 2050) {
          detectedEmision = `${y}-${m}-${d}`;
        }
      }
    }
  } catch (err) {
    console.warn('[PDF Extractor]', err.message);
  }

  return { detectedVencimiento, detectedEmision };
}

// Helper to get local LAN IP filtering virtual interfaces (VMware, VirtualBox, etc.)
export function getLocalIpAddress() {
  const interfaces = os.networkInterfaces();
  const virtualKeywords = ['vmware', 'vmnet', 'virtual', 'vbox', 'vethernet', 'tap', 'tun', 'docker', 'wsl', 'loopback', 'bluetooth', 'npcap'];

  let candidates = [];
  for (const name of Object.keys(interfaces)) {
    const isVirtual = virtualKeywords.some(k => name.toLowerCase().includes(k));
    for (const iface of interfaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal && iface.address !== '127.0.0.1') {
        if (!isVirtual) {
          const isWifiOrEth = /wi-?fi|ethernet|lan|inal[aá]mbrica|conexi[oó]n/i.test(name);
          candidates.push({ address: iface.address, priority: isWifiOrEth ? 1 : 2 });
        } else {
          candidates.push({ address: iface.address, priority: 3 });
        }
      }
    }
  }

  candidates.sort((a, b) => a.priority - b.priority);
  return candidates.length > 0 ? candidates[0].address : '127.0.0.1';
}

// Global crash guards for asynchronous library errors (e.g. WhatsApp LocalAuth EBUSY)
process.on('uncaughtException', (err) => {
  if (err?.code === 'EADDRINUSE' || err?.message?.includes('EADDRINUSE')) {
    console.log(`ℹ️ [WinterPos] El puerto 5000 ya está activo y atendiendo peticiones del sistema en segundo plano.`);
    return;
  }
  console.warn('⚠️ [Server] Excepción no capturada controlada:', err?.message || err);
});

process.on('unhandledRejection', (reason) => {
  console.warn('⚠️ [Server] Rechazo de promesa no capturado controlado:', reason?.message || reason);
});

const app = express();
const PORT = process.env.PORT || 5000;

// Global in-memory map tracking shift closure timestamps by user ID and username
const userShiftClosureEvents = new Map();

app.use((req, res, next) => {
  if (req.headers['access-control-request-private-network']) {
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
  next();
});
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Log incoming requests (skip frequent polling heartbeats to prevent Windows console blocking)
app.use((req, res, next) => {
  if (req.url.startsWith('/api/sync/poll') || req.url.startsWith('/api/users/heartbeat') || req.url.startsWith('/api/status') || req.url.startsWith('/api/license/status')) {
    return next();
  }
  console.log(`[${new Date().toLocaleTimeString()}] ${req.method} ${req.url}`);
  next();
});

// -------------------------------------------------------------
// LICENSE MANAGEMENT ENDPOINTS & MIDDLEWARE
// -------------------------------------------------------------
app.get('/api/license/status', (req, res) => {
  const terminalName = req.headers['x-terminal-id'] || req.query.terminal || 'LOCAL';
  registerTerminalActivity(terminalName);
  const statusInfo = verifyLicense();
  res.json(statusInfo);
});

app.post('/api/license/activate', (req, res) => {
  const { licenseContent, licenseText } = req.body || {};
  const input = licenseContent || licenseText;
  const result = activateLicense(input);
  res.json(result);
});

// -------------------------------------------------------------
// AI & WEB PRODUCT IMAGE ASSISTANT ENDPOINTS
// -------------------------------------------------------------
app.post('/api/ai/generate-product-image', async (req, res) => {
  try {
    const { description, category, barcode, saveLocal } = req.body || {};
    const result = await generateProductImage(description, category, barcode, saveLocal !== false);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/ai/search-candidates', async (req, res) => {
  try {
    const { description, category, barcode } = req.body || {};
    const candidates = await searchProductImageCandidates(description, category, barcode);
    res.json({ success: true, candidates });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/ai/save-candidate-image', async (req, res) => {
  try {
    const { remoteUrl, description } = req.body || {};
    const result = await downloadAndSaveProductImage(remoteUrl, description);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/ai/upload-manual-image', async (req, res) => {
  try {
    const { base64Data, filename } = req.body || {};
    const result = saveUploadedImageBase64(base64Data, filename);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// CASHEA FINANCING & BNPL ENDPOINTS (MULTI-MERCHANT CONFIGURABLE)
// -------------------------------------------------------------
app.get('/api/cashea/levels', (req, res) => {
  res.json({ success: true, levels: CASHEA_LEVELS });
});

app.get('/api/cashea/config', async (req, res) => {
  try {
    const [rawCfg, companyCfg] = await Promise.all([
      getCasheaConfigDb(),
      getCompanyConfig().catch(() => null)
    ]);
    const sanitized = sanitizeCasheaConfigForClient(rawCfg || DEFAULT_CASHEA_CONFIG);
    if (!sanitized.merchantName && companyCfg?.nombre_comercio) {
      sanitized.merchantName = companyCfg.nombre_comercio;
    }
    if (!sanitized.storeName && companyCfg?.nombre_comercio) {
      sanitized.storeName = companyCfg.nombre_comercio;
    }
    res.json({ success: true, config: sanitized, levels: CASHEA_LEVELS });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/cashea/config', async (req, res) => {
  try {
    const saved = await saveCasheaConfigDb(req.body || {});
    res.json({
      success: true,
      config: sanitizeCasheaConfigForClient(saved),
      message: 'Configuración de Cashea guardada correctamente.'
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/cashea/calcular', (req, res) => {
  try {
    const { totalUSD, tasaBCV, levelId, customPct } = req.body || {};
    const breakdown = calculateCasheaBreakdown(totalUSD, tasaBCV, levelId, customPct);
    res.json({ success: true, ...breakdown });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/cashea/build-checkout-payload', async (req, res) => {
  try {
    const [casheaCfg, companyCfg] = await Promise.all([
      getCasheaConfigDb(),
      getCompanyConfig().catch(() => null)
    ]);
    const { cartItems = [], customerIdNumber = '', redirectUrl = '', deliveryMethod = 'IN_STORE' } = req.body || {};
    const payload = buildCasheaCheckoutPayload({
      config: casheaCfg,
      companyConfig: companyCfg,
      cartItems,
      customerIdNumber,
      redirectUrl,
      deliveryMethod
    });
    res.json({
      success: true,
      publicApiKey: casheaCfg?.publicApiKey || '',
      environment: casheaCfg?.environment || 'production',
      payload
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/cashea/orders/:idNumber', async (req, res) => {
  try {
    const casheaCfg = await getCasheaConfigDb();
    const result = await getCasheaOrderFromApi(casheaCfg, req.params.idNumber);
    res.status(result.ok ? 200 : (result.status || 400)).json({ success: result.ok, ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/cashea/orders/:idNumber/down-payment', async (req, res) => {
  try {
    const casheaCfg = await getCasheaConfigDb();
    const { amount } = req.body || {};
    const result = await confirmCasheaDownPaymentApi(casheaCfg, req.params.idNumber, amount);
    res.status(result.ok ? 200 : (result.status || 400)).json({ success: result.ok, ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.delete('/api/cashea/orders/:idNumber', async (req, res) => {
  try {
    const casheaCfg = await getCasheaConfigDb();
    const result = await cancelCasheaOrderApi(casheaCfg, req.params.idNumber);
    res.status(result.ok ? 200 : (result.status || 400)).json({ success: result.ok, ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/cashea/test-connection', async (req, res) => {
  try {
    const stored = await getCasheaConfigDb();
    const overrides = req.body || {};
    const mergedForTest = {
      ...stored,
      ...overrides,
      privateApiKey: (typeof overrides.privateApiKey === 'string' && overrides.privateApiKey.trim())
        ? overrides.privateApiKey.trim()
        : (stored.privateApiKey || '')
    };
    const result = await testCasheaConnection(mergedForTest);
    res.json({ success: result.ok, ...result });
  } catch (err) {
    res.status(500).json({ success: false, ok: false, message: err.message });
  }
});

// -------------------------------------------------------------
// CONCILIACIÓN PAGO MÓVIL (BANCO DE VENEZUELA) ENDPOINTS
// -------------------------------------------------------------
app.post('/api/conciliacion/validar-referencia', async (req, res) => {
  try {
    const { referencia, monto_ves } = req.body || {};
    const result = await validateBdvPayment(referencia, monto_ves);
    res.json({
      success: true,
      ...result,
      alreadyReconciled: !!result.alreadyUsed,
      alreadyUsedInSale: !!result.alreadyUsed,
      message: cleanBdvMessage(result.message)
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET Configuración del API BDV oficial (Key, ambiente, teléfonos destino autorizados)
app.get('/api/conciliacion/bdv/config', async (req, res) => {
  try {
    const config = await getPagoMovilConfigDb();
    res.json({
      success: true,
      bdvApiKey: config.bdvApiKey || '',
      bdvAmbiente: config.bdvAmbiente || 'produccion',
      bdvTelefonosDestino: Array.isArray(config.bdvTelefonosDestino) ? config.bdvTelefonosDestino : [],
      bdvTelefonoDefault: config.bdvTelefonoDefault || '',
      bancos: BANCOS_VENEZUELA
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST Guardar Configuración del API BDV oficial
app.post('/api/conciliacion/bdv/config', async (req, res) => {
  try {
    const { bdvApiKey, bdvAmbiente, bdvTelefonosDestino, bdvTelefonoDefault } = req.body || {};
    const toSave = {};
    if (bdvApiKey !== undefined) toSave.bdvApiKey = String(bdvApiKey).trim();
    if (bdvAmbiente !== undefined) toSave.bdvAmbiente = bdvAmbiente === 'calidad' ? 'calidad' : 'produccion';
    if (bdvTelefonosDestino !== undefined) toSave.bdvTelefonosDestino = bdvTelefonosDestino;
    if (bdvTelefonoDefault !== undefined) toSave.bdvTelefonoDefault = String(bdvTelefonoDefault).trim();

    const updated = await savePagoMovilConfigDb(toSave);
    res.json({ success: true, config: updated });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST Probar Conectividad con API BDV
app.post('/api/conciliacion/bdv/probar-conexion', async (req, res) => {
  try {
    const storedConfig = await getPagoMovilConfigDb();
    const apiKey = (req.body?.apiKey || storedConfig.bdvApiKey || '').trim();
    const ambiente = req.body?.ambiente || storedConfig.bdvAmbiente || 'produccion';

    if (!apiKey) {
      return res.json({ success: false, message: 'No hay ninguna API Key de BDV configurada para probar.' });
    }

    const testResult = await consultarBdvApi({
      apiKey,
      ambiente,
      cedulaPagador: 'V10000000',
      telefonoPagador: '04120000000',
      telefonoDestino: '04120000000',
      referencia: '999999',
      fechaPago: new Date().toISOString().split('T')[0],
      importe: '1.00',
      bancoOrigen: '0102',
      timeoutMs: 5000
    });

    if (testResult.isNetworkError) {
      return res.json({
        success: false,
        isNetworkError: true,
        message: testResult.message,
        latencyMs: testResult.latencyMs
      });
    }

    // Código 1010 o 1000 del banco confirma que la API Key fue autenticada por BDV
    const isKeyValid = testResult.code === 1010 || testResult.code === 1000 || (testResult.message && String(testResult.message).includes('1010'));
    res.json({
      success: isKeyValid,
      code: testResult.code,
      latencyMs: testResult.latencyMs,
      message: isKeyValid
        ? `✅ Conexión con BDV establecida con éxito en ${testResult.latencyMs}ms. API Key y credenciales verificadas por el Banco.`
        : `⚠️ Respuesta de BDV (Código ${testResult.code}): ${testResult.message}`,
      ambiente
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST Validación antifraude de Pago Móvil en Vivo contra el Core BDV
app.post('/api/conciliacion/validar-bdv-api', async (req, res) => {
  try {
    const {
      cedulaPagador,
      telefonoPagador,
      telefonoDestino,
      referencia,
      fechaPago,
      importe,
      bancoOrigen,
      cajaId
    } = req.body || {};

    const cleanAmt = parseFloat(String(importe || 0).replace(',', '.'));
    const cleanRef = String(referencia || '').trim();

    // 1. Verificación previa en base de datos local: ¿Ya este pago fue utilizado en una venta previa?
    const preCheck = await validateBdvPayment(cleanRef, cleanAmt);
    if (preCheck && preCheck.verified && preCheck.alreadyUsed) {
      return res.json({
        success: true,
        verified: true,
        alreadyReconciled: true,
        alreadyUsedInSale: true,
        usedInFactura: preCheck.usedInFactura || null,
        message: cleanBdvMessage(`Este comprobante de Pago Móvil ya fue validado y utilizado previamente en la Factura #${preCheck.usedInFactura || 'anterior'}. No se puede reutilizar en otra venta para evitar pagos duplicados.`),
        data: {
          amount: cleanAmt,
          reference: cleanRef
        }
      });
    }

    const storedConfig = await getPagoMovilConfigDb();
    const apiKey = storedConfig.bdvApiKey || '';
    const ambiente = storedConfig.bdvAmbiente || 'produccion';

    if (!apiKey) {
      return res.json({
        success: false,
        verified: false,
        sinApiKey: true,
        message: 'No se ha configurado la API Key de BDV en la configuración del comercio.'
      });
    }

    // Determinar qué teléfonos destino probar
    let phonesToTest = [];
    if (telefonoDestino && telefonoDestino !== 'TODOS') {
      phonesToTest = [telefonoDestino];
    } else {
      const list = Array.isArray(storedConfig.bdvTelefonosDestino) ? storedConfig.bdvTelefonosDestino : [];
      phonesToTest = list.map(item => typeof item === 'object' ? item.telefono : item).filter(Boolean);
      if (phonesToTest.length === 0 && storedConfig.bdvTelefonoDefault) {
        phonesToTest = [storedConfig.bdvTelefonoDefault];
      }
    }

    if (phonesToTest.length === 0) {
      return res.json({
        success: false,
        verified: false,
        message: 'No hay ningún teléfono destino del comercio configurado para validar este pago.'
      });
    }

    const apiResult = await consultarBdvApiMultiDestino({
      apiKey,
      ambiente,
      cedulaPagador,
      telefonoPagador,
      telefonosDestino: phonesToTest,
      referencia: cleanRef,
      fechaPago,
      importe: cleanAmt,
      bancoOrigen: bancoOrigen || '0102',
      timeoutMs: 6000
    });

    if (apiResult.verified) {
      await saveBdvMovements([{
        fecha: fechaPago || new Date().toISOString().split('T')[0],
        referencia: cleanRef,
        monto_ves: cleanAmt,
        telefono_origen: telefonoPagador || '',
        titular_origen: cedulaPagador || '',
        banco_origen: bancoOrigen || '0102',
        descripcion: `VALIDADO BDV API (${apiResult.telefonoDestinoUsado || 'Comercio'})`,
        caja_id: cajaId || null
      }]);
    }

    // Comprobar si el movimiento guardado o existente está ya asociado a una venta previa
    const postCheck = await validateBdvPayment(cleanRef, cleanAmt);
    const isUsedInSale = !!(postCheck && postCheck.alreadyUsed);
    const usedFactura = postCheck?.usedInFactura || null;

    res.json({
      success: true,
      ...apiResult,
      alreadyReconciled: !!(apiResult.alreadyReconciled || isUsedInSale),
      alreadyUsedInSale: isUsedInSale,
      usedInFactura: usedFactura,
      message: cleanBdvMessage(apiResult.message)
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});


app.post('/api/conciliacion/importar-extracto-bdv', async (req, res) => {
  try {
    const { rawText, movements: providedMovs, cajaId } = req.body || {};
    let movsToSave = [];
    if (Array.isArray(providedMovs) && providedMovs.length > 0) {
      movsToSave = providedMovs;
    } else if (rawText) {
      movsToSave = parseBdvStatementText(rawText);
    }
    if (cajaId) {
      movsToSave = movsToSave.map(m => ({ ...m, caja_id: cajaId }));
    }
    if (movsToSave.length === 0) {
      return res.json({ success: false, message: 'No se encontraron movimientos válidos en el extracto proporcionado. Verifique el formato.' });
    }
    const saveRes = await saveBdvMovements(movsToSave);
    res.json({ success: true, count: movsToSave.length, inserted: saveRes.inserted, movements: movsToSave });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/conciliacion/movimientos-bdv', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit || '100');
    const date = req.query.date || null;
    const search = req.query.search || '';
    const movements = await getBdvMovements(limit, date, search);
    res.json({ success: true, movements });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/conciliacion/conciliar-turno', async (req, res) => {
  try {
    const { cajaId } = req.body || {};
    const summary = await reconcileShiftPagoMovilDb(cajaId);
    res.json(summary);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/conciliacion/webhook-info', (req, res) => {
  try {
    const ip = getLocalIpAddress();
    res.json({
      success: true,
      localIp: ip,
      webhookUrl: `http://${ip}:5000/api/conciliacion/sms-webhook`,
      port: 5000
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/conciliacion/sms-webhook', async (req, res) => {
  try {
    const { smsText, message, text, body, content, sms } = req.body || {};
    const rawContent = smsText || message || text || body || content || sms || (typeof req.body === 'string' ? req.body : '');
    const parsed = parseBdvSmsNotification(rawContent);
    if (parsed) {
      await saveBdvMovements([parsed]);
      return res.json({ success: true, parsed, saved: true });
    }
    res.json({ success: false, message: 'Texto no reconocido como notificación de Pago Móvil BDV' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// PAGO MÓVIL BACKGROUND TUNNEL ENDPOINTS (100% Silencioso sin ventana CMD)
app.get('/api/conciliacion/tunnel/status', async (req, res) => {
  try {
    const status = await getPagoMovilTunnelStatus();
    res.json({ success: true, ...status });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/conciliacion/tunnel/start', async (req, res) => {
  try {
    const result = await startPagoMovilTunnel();
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/conciliacion/tunnel/stop', async (req, res) => {
  try {
    const result = await stopPagoMovilTunnel();
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/conciliacion/tunnel/config', async (req, res) => {
  try {
    const rawToken = (req.body.tunnelToken || req.body.cloudflareTunnelToken || req.body.token || '').trim();
    const configData = {
      ...req.body,
      tunnelToken: rawToken,
      cloudflareTunnelToken: rawToken,
      token: rawToken
    };
    if (req.body.tunnelProvider !== undefined) {
      configData.tunnelProvider = req.body.tunnelProvider;
    }
    if (req.body.localtunnelSubdomain !== undefined) {
      configData.localtunnelSubdomain = (req.body.localtunnelSubdomain || '').trim();
    }
    if (req.body.ngrokAuthtoken !== undefined) {
      configData.ngrokAuthtoken = (req.body.ngrokAuthtoken || '').trim();
    }
    if (req.body.ngrokDomain !== undefined) {
      configData.ngrokDomain = (req.body.ngrokDomain || '').trim();
    }
    if (req.body.customDomain !== undefined) {
      configData.customDomain = (req.body.customDomain || '').trim();
    }
    const updated = await savePagoMovilConfigDb(configData);
    syncPagoMovilTunnelConfigInMemory(configData);
    const cur = await getPagoMovilTunnelStatus();
    if (req.body.restartTunnel && cur.hasActiveProcess) {
      await stopPagoMovilTunnel();
      await startPagoMovilTunnel();
    } else if (req.body.autoStartTunnel && !cur.hasActiveProcess) {
      await startPagoMovilTunnel();
    }
    res.json({ success: true, config: updated });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Serve product images publicly with CORS headers for all client terminals & browsers (multi-folder fallback)
app.use('/api/ai/images', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  next();
});

const candidateImageDirs = typeof getAllCandidateImageDirectories === 'function' ? getAllCandidateImageDirectories() : [IMAGES_DIR];
for (const cDir of candidateImageDirs) {
  try {
    if (!fs.existsSync(cDir)) fs.mkdirSync(cDir, { recursive: true });
  } catch (_) { }
  app.use('/api/ai/images', express.static(cDir));
}

// Enforce License Validation on all business APIs
app.use((req, res, next) => {
  if (
    req.path.startsWith('/api/license') ||
    req.path.startsWith('/api/ai') ||
    req.path.startsWith('/api/cashea') ||
    req.path.startsWith('/api/conciliacion') ||
    req.path === '/api/status' ||
    req.path === '/api/health' ||
    req.path === '/api/local-terminal-config' ||
    !req.path.startsWith('/api/')
  ) {
    return next();
  }

  const terminalName = req.headers['x-terminal-id'] || req.query.terminal || 'LOCAL';
  const license = verifyLicense();
  if (!license.isValid) {
    return res.status(403).json({
      error: 'LICENSE_INVALID',
      licenseStatus: license.status,
      hwid: license.hwid,
      message: license.message,
      payload: license.payload
    });
  }

  next();
});

app.get('/api/make-ico', (req, res) => {
  const icoTargetPath = path.resolve(__dirname, '../installer/app_icon.ico');
  const srcPngPath = 'C:\\Users\\NM29402.SC1_MZ1_JBTES\\.gemini\\antigravity-ide\\brain\\2dee14b5-c638-4898-be82-4522901e1212\\winterpos_al_icon_1786021999064.png';
  const fallbackPng = path.resolve(__dirname, '../WinterPosAL/public/cashier.png');

  let pngBuffer = null;
  if (fs.existsSync(srcPngPath)) {
    pngBuffer = fs.readFileSync(srcPngPath);
  } else if (fs.existsSync(fallbackPng)) {
    pngBuffer = fs.readFileSync(fallbackPng);
  }

  if (pngBuffer) {
    const header = Buffer.alloc(22);
    header.writeUInt16LE(0, 0);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(1, 4);
    header.writeUInt8(0, 6);
    header.writeUInt8(0, 7);
    header.writeUInt8(0, 8);
    header.writeUInt8(0, 9);
    header.writeUInt16LE(1, 10);
    header.writeUInt16LE(32, 12);
    header.writeUInt32LE(pngBuffer.length, 14);
    header.writeUInt32LE(22, 18);
    const icoBuffer = Buffer.concat([header, pngBuffer]);
    fs.writeFileSync(icoTargetPath, icoBuffer);
    console.log(`[Icon Build] Generated ${icoTargetPath} (${icoBuffer.length} bytes)`);
    return res.json({ success: true, message: `Created ${icoTargetPath}`, size: icoBuffer.length });
  }
  return res.status(500).json({ error: 'Source PNG not found' });
});

// Serve static frontend build if dist directory exists with optimized caching headers
const distPath = path.resolve(__dirname, '../WinterPosAL/dist');
if (fs.existsSync(distPath)) {
  console.log(`Serving static frontend build from: ${distPath}`);
  app.use(express.static(distPath, {
    etag: true,
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('index.html')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      } else {
        // Cache hashed JS/CSS assets to prevent white screens and unnecessary network load
        res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
      }
    }
  }));
}

// Endpoints
app.get('/api/status', (req, res) => {
  const dbHealth = getDbResilienceStatus();
  res.json({
    status: 'ok',
    serverTime: new Date().toISOString(),
    localIp: getLocalIpAddress(),
    ...dbHealth
  });
});

// Persistencia en disco de configuración LAN local de esta terminal (inmune a apagones / limpieza de navegador)
app.get('/api/local-terminal-config', (req, res) => {
  try {
    const cfgPath = path.join(getDataDirPath(), 'terminal_lan_config.json');
    if (fs.existsSync(cfgPath)) {
      const raw = fs.readFileSync(cfgPath, 'utf8');
      if (raw && raw.trim()) {
        const parsed = JSON.parse(raw);
        if (parsed && (parsed.dbMode === 'local' || parsed.dbMode === 'remote')) {
          return res.json({
            configured: true,
            source: 'file',
            dbMode: parsed.dbMode,
            serverIp: String(parsed.serverIp || '').trim(),
            serverPort: String(parsed.serverPort || '5000').trim() || '5000',
            terminalName: String(parsed.terminalName || '').trim().toUpperCase(),
            updatedAt: parsed.updatedAt || null
          });
        }
      }
    }
    if (isSecondaryTerminal && centralServerHost) {
      return res.json({
        configured: true,
        source: 'env',
        dbMode: 'remote',
        serverIp: String(centralServerHost).trim(),
        serverPort: String(process.env.CENTRAL_SERVER_PORT || process.env.PORT || '5000'),
        terminalName: String(process.env.DEFAULT_TERMINAL_NAME || 'CAJA_02').trim().toUpperCase(),
        updatedAt: null
      });
    }
    return res.json({ configured: false, isSecondaryTerminal });
  } catch (err) {
    console.error('Error en GET /api/local-terminal-config:', err.message);
    return res.json({ configured: false, isSecondaryTerminal });
  }
});

app.post('/api/local-terminal-config', (req, res) => {
  try {
    const body = req.body || {};
    const dbMode = body.dbMode === 'remote' ? 'remote' : 'local';
    const serverIp = String(body.serverIp || '').trim();
    const serverPort = String(body.serverPort || '5000').trim() || '5000';
    const terminalName = String(body.terminalName || '').trim().toUpperCase() || (dbMode === 'remote' ? 'CAJA_02' : 'CAJA_01');

    if (dbMode === 'remote') {
      const lowerIp = serverIp.toLowerCase();
      if (!serverIp || lowerIp === '127.0.0.1' || lowerIp === 'localhost' || lowerIp === '0.0.0.0') {
        return res.status(400).json({
          success: false,
          error: 'En modo Red LAN debe ingresar la IP de la computadora principal (ej: 192.168.x.x), no 127.0.0.1 ni localhost.'
        });
      }
    }

    const payload = {
      dbMode,
      serverIp: dbMode === 'remote' ? serverIp : '',
      serverPort,
      terminalName,
      updatedAt: new Date().toISOString()
    };

    const ok = writeJsonFileAtomic('terminal_lan_config.json', payload);
    if (!ok) {
      return res.status(500).json({ success: false, error: 'No se pudo guardar la configuración LAN en disco.' });
    }
    return res.json({ success: true, config: payload });
  } catch (err) {
    console.error('Error en POST /api/local-terminal-config:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/system/db-health', (req, res) => {
  res.json({
    success: true,
    serverTime: new Date().toISOString(),
    ...getDbResilienceStatus()
  });
});

app.post('/api/system/db-recover', async (req, res) => {
  try {
    const recovery = await forceReconnectPostgres();
    res.json({
      success: recovery.dbConnected,
      ...recovery
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: err.message,
      ...getDbResilienceStatus()
    });
  }
});

// =========================================================================
// CENTRO TÉCNICO Y DIAGNÓSTICO DE SISTEMA (SOLO ADMINISTRADOR + MASTER PASS)
// =========================================================================
const ADMIN_SESSION_TOKENS = new Map();
function issueAdminSessionToken() {
  const token = 'adm_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12);
  ADMIN_SESSION_TOKENS.set(token, Date.now() + 8 * 60 * 60 * 1000);
  return token;
}
function isValidAdminSessionToken(token) {
  if (!token || typeof token !== 'string') return false;
  const exp = ADMIN_SESSION_TOKENS.get(token.trim());
  if (!exp) return false;
  if (Date.now() > exp) {
    ADMIN_SESSION_TOKENS.delete(token.trim());
    return false;
  }
  return true;
}

async function requireAdminMasterPass(req, res, next) {
  try {
    const adminToken = req.headers['x-admin-token'] || req.body?.adminToken || '';
    if (isValidAdminSessionToken(String(adminToken))) {
      return next();
    }
    const entered = req.headers['x-master-pass'] || req.body?.masterPass || req.query?.masterPass || '';
    const ok = await verifyMasterPass(entered);
    if (!ok) {
      return res.status(401).json({ success: false, error: 'MASTER_PASS_INVALID', message: 'Clave Maestra inválida o requerida para operaciones técnicas.' });
    }
    next();
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
}

app.get('/api/admin/system/diagnostics', requireAdminMasterPass, async (req, res) => {
  try {
    const snapshot = await getFullSystemDiagnostics({
      poolDiag: getPoolDiagnostics(),
      dbHealth: getDbResilienceStatus(),
      walDetails: getWalDetails(),
      localIp: getLocalIpAddress(),
      testDbLatencyAndInfo
    });
    res.json({ success: true, ...snapshot });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/system/postgres', requireAdminMasterPass, async (req, res) => {
  try {
    const action = String(req.body?.action || '').toLowerCase();
    const result = await controlPostgresService(action);
    if (result.ok && (action === 'start' || action === 'restart')) {
      await new Promise(r => setTimeout(r, 1200));
      const recovery = await forceReconnectPostgres();
      return res.json({ success: true, ...result, recovery });
    }
    if (result.ok && action === 'stop') {
      await testDbLatencyAndInfo().catch(() => {});
    }
    res.json({ success: Boolean(result.ok), ...result, dbHealth: getDbResilienceStatus() });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/system/node/restart', requireAdminMasterPass, async (req, res) => {
  try {
    const result = await scheduleNodeBackendRestart();
    res.json({ success: Boolean(result.ok), ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/system/simulate-db-outage', requireAdminMasterPass, async (req, res) => {
  try {
    const enabled = Boolean(req.body?.enabled);
    const durationSeconds = Number(req.body?.durationSeconds || 300);
    const simState = setSimulatedDbOutage(enabled, durationSeconds);
    pushDiagnosticLog('warn', enabled ? `[QA] Simulación de caída de BD activada (${simState.remainingSeconds}s)` : '[QA] Simulación de caída de BD desactivada');
    let recovery = null;
    if (!enabled) {
      recovery = await forceReconnectPostgres();
    }
    res.json({
      success: true,
      simulatedOutage: simState,
      recovery,
      dbHealth: getDbResilienceStatus()
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/system/wal/flush', requireAdminMasterPass, async (req, res) => {
  try {
    if (isSimulatedDbOutageActive()) {
      return res.status(400).json({ success: false, message: 'Desactiva primero la Simulación de Caída de BD para sincronizar el WAL.' });
    }
    const recovery = await forceReconnectPostgres();
    res.json({ success: recovery.dbConnected, ...recovery, wal: getWalDetails() });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/system/wal/retry-deadletter', requireAdminMasterPass, async (req, res) => {
  try {
    const result = await retryDeadLetterEntries();
    res.json({ success: true, ...result, wal: getWalDetails() });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/system/health-test', requireAdminMasterPass, async (req, res) => {
  try {
    const report = await runIntegrityHealthTest({
      testDbLatencyAndInfo,
      dataDir: getDataDirPath(),
      walDetails: getWalDetails()
    });
    res.json({ success: true, ...report });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/system/setup/power', requireAdminMasterPass, async (req, res) => {
  try {
    const result = await applyPower247();
    res.json({ success: Boolean(result.ok), ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/system/setup/defender', requireAdminMasterPass, async (req, res) => {
  try {
    const liveDb = await testDbLatencyAndInfo().catch(() => ({}));
    const result = await applyDefenderExclusions(liveDb?.dataDirectory || null);
    res.json({ success: Boolean(result.ok), ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/system/setup/firewall', requireAdminMasterPass, async (req, res) => {
  try {
    const result = await applyFirewallRules();
    res.json({ success: Boolean(result.ok), ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/system/setup/services', requireAdminMasterPass, async (req, res) => {
  try {
    const result = await configureWindowsServicesAndRecovery();
    res.json({ success: Boolean(result.ok), ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/system/setup/shortcut-admin', requireAdminMasterPass, async (req, res) => {
  try {
    const enabled = Boolean(req.body?.enabled);
    const result = await setDesktopShortcutRunAsAdmin(enabled);
    res.json({ success: Boolean(result.ok), ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/system/setup/all', requireAdminMasterPass, async (req, res) => {
  try {
    const liveDb = await testDbLatencyAndInfo().catch(() => ({}));
    const result = await runFullAutoSetup(liveDb?.dataDirectory || null);
    res.json({ success: Boolean(result.ok), ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/config', async (req, res) => {
  const config = await getCompanyConfig();
  res.json(config);
});

app.post('/api/config', async (req, res) => {
  const saved = await saveCompanyConfig(req.body);
  res.json(saved);
});

app.put('/api/config', async (req, res) => {
  const saved = await saveCompanyConfig(req.body);
  res.json(saved);
});

app.get('/api/users', async (req, res) => {
  const users = await getUsers();
  res.json(users);
});

app.get('/api/productos', async (req, res) => {
  const products = await getProducts();
  res.json(products);
});

app.post('/api/productos', async (req, res) => {
  try {
    const saved = await saveProduct(req.body);
    res.json(saved);
  } catch (err) {
    console.error('Error en POST /api/productos:', err.message);
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/productos/bulk', async (req, res) => {
  try {
    const products = req.body;
    if (!Array.isArray(products)) {
      return res.status(400).json({ error: 'El cuerpo de la solicitud debe ser un arreglo de productos.' });
    }
    const saved = await saveProductsBulk(products);
    res.json({ success: true, count: saved.length, products: saved });
  } catch (err) {
    console.error('Error en /api/productos/bulk:', err.message);
    res.status(500).json({ error: 'Error interno al cargar productos de forma masiva.' });
  }
});

app.post('/api/productos/stock', async (req, res) => {
  const { id, stock_actual } = req.body;
  const success = await updateProductStock(id, stock_actual);
  res.json({ success });
});

app.post('/api/productos/stock/bulk', async (req, res) => {
  const updates = req.body;
  const success = await updateProductStockBulk(updates);
  res.json({ success });
});

app.post('/api/productos/precios', async (req, res) => {
  const { id, cost, detail, mayor, bulto } = req.body;
  const success = await updateProductPrices(id, { cost, detail, mayor, bulto });
  res.json({ success });
});

app.post('/api/productos/precios/bulk', async (req, res) => {
  const { updates, historyLogs } = req.body;
  const success = await updateProductPricesBulk(updates);
  if (success && historyLogs && historyLogs.length > 0) {
    for (const log of historyLogs) {
      await savePriceHistory(log);
    }
  }
  res.json({ success });
});

app.get('/api/price-history', async (req, res) => {
  const history = await getPriceHistory();
  res.json(history);
});

app.post('/api/price-history', async (req, res) => {
  const saved = await savePriceHistory(req.body);
  res.json({ success: saved });
});

app.put('/api/productos/:id', async (req, res) => {
  try {
    const prodData = { ...req.body, id: req.params.id || req.body.id };
    const updated = await updateProduct(prodData);
    if (updated) {
      res.json(updated);
    } else {
      res.status(404).json({ error: 'Producto no encontrado' });
    }
  } catch (err) {
    console.error('Error en PUT /api/productos/:id:', err.message);
    if (err.code === '23505') {
      return res.status(400).json({ error: 'Ya existe un producto con esa clave o código de barras.' });
    }
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/clientes', async (req, res) => {
  const clients = await getClients();
  res.json(clients);
});

app.post('/api/clientes', async (req, res) => {
  try {
    const saved = await saveClient(req.body);
    res.json(saved);
  } catch (err) {
    console.error('Error al guardar cliente:', err.message);
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/clientes/bulk', async (req, res) => {
  try {
    const { clients, mode } = req.body;
    if (!Array.isArray(clients)) {
      return res.status(400).json({ error: 'El cuerpo de la solicitud debe incluir un arreglo de clientes.' });
    }
    const saved = await saveClientsBulk(clients, mode || 'update');
    res.json({ success: true, count: saved.length, clients: saved });
  } catch (err) {
    console.error('Error en /api/clientes/bulk:', err.message);
    res.status(500).json({ error: 'Error interno al procesar la carga masiva de clientes.' });
  }
});

app.post('/api/clientes/abono', async (req, res) => {
  const { id, monto_usd, monto_ves, metodo_pago, referencia, observacion, usuario_id, client_uuid, terminal } = req.body || {};
  const result = await registerAbono(id, monto_usd || 0, monto_ves || 0, metodo_pago, referencia || '', observacion || '', usuario_id || null, { client_uuid, terminal });
  if (result && typeof result === 'object' && result.queued) {
    return res.status(202).json({ success: true, queued: true, offlineQueued: true, client_uuid: result.client_uuid });
  }
  res.json({ success: Boolean(result) });
});

app.get('/api/abonos', async (req, res) => {
  const abonos = await getAbonos();
  res.json(abonos);
});


app.put('/api/clientes/:id', async (req, res) => {
  try {
    const updated = await updateClient(req.params.id, req.body);
    if (updated) {
      res.json(updated);
    } else {
      res.status(404).json({ error: 'Cliente no encontrado' });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/clientes/:id', async (req, res) => {
  try {
    const success = await deleteClient(req.params.id);
    if (success) {
      res.json({ success: true });
    } else {
      res.status(404).json({ error: 'Cliente no encontrado o no pudo ser eliminado' });
    }
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/productos/:id', async (req, res) => {
  try {
    const result = await deleteProduct(req.params.id);
    if (result) {
      if (typeof result === 'object') {
        res.json(result);
      } else {
        res.json({ success: true, action: 'deleted' });
      }
    } else {
      res.status(404).json({ error: 'Producto no encontrado o no pudo ser eliminado' });
    }
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/tasas', async (req, res) => {
  try {
    const history = await getTasaHistory();
    res.json(history);
  } catch (err) {
    console.error('Error en GET /api/tasas:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/tasas', async (req, res) => {
  try {
    const saved = await saveTasa(req.body);
    res.json(saved);
  } catch (err) {
    console.error('Error en POST /api/tasas:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/tasas/clear', async (req, res) => {
  try {
    await clearTasaHistory();
    res.json({ success: true });
  } catch (err) {
    console.error('Error en DELETE /api/tasas/clear:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/tasas/auto-config', async (req, res) => {
  try {
    const cfg = await getAutoTasaConfigDb();
    res.json({ success: true, ...cfg });
  } catch (err) {
    console.error('Error en GET /api/tasas/auto-config:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/tasas/auto-config', async (req, res) => {
  try {
    const current = await getAutoTasaConfigDb();
    const merged = {
      mode: req.body?.mode ?? req.body?.auto_tasa_mode ?? current.mode,
      interval: req.body?.interval ?? req.body?.auto_tasa_interval ?? current.interval,
      fixedTime: req.body?.fixedTime ?? req.body?.auto_tasa_fixed_time ?? current.fixedTime
    };
    const saved = await saveAutoTasaConfigDb(merged);
    res.json({ success: true, ...saved });
  } catch (err) {
    console.error('Error en POST /api/tasas/auto-config:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/movements', async (req, res) => {
  const movements = await getMovements();
  res.json(movements);
});

app.post('/api/movements', async (req, res) => {
  const saved = await saveMovement(req.body);
  res.json(saved);
});

app.post('/api/movements/bulk', async (req, res) => {
  const saved = await saveMovementsBulk(req.body);
  res.json({ success: true, count: saved.length, movements: saved });
});

// -------------------------------------------------------------
// COMBOS, DESGLOSE BULTO ↔ DETAL Y REPORTE ABC
// -------------------------------------------------------------
app.get('/api/combos/:padreId?', async (req, res) => {
  try {
    const padreId = req.params.padreId || req.query.padreId;
    const list = await getCombos(padreId);
    res.json(list);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/combos', async (req, res) => {
  try {
    const { padreId, barcode, items, pvpUSD, updateCost, parentProduct } = req.body || {};
    const result = await saveCombo(padreId, items, { pvpUSD, updateCost, barcode, parentProduct });
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.delete('/api/combos/:padreId?', async (req, res) => {
  try {
    const padreId = req.params.padreId || req.query.padreId || req.body?.padreId;
    const barcode = req.query.barcode || req.body?.barcode;
    const result = await deleteCombo(padreId, barcode);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/inventory/unpack-bulto', async (req, res) => {
  try {
    const { detalId, bultoId, cantidadBultos, usuario } = req.body || {};
    const result = await unpackBultoToDetal(detalId, bultoId, cantidadBultos || 1, usuario || 'OPERADOR');
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/inventory/link-bulto', async (req, res) => {
  try {
    const { detalId, bultoId, factorConversion } = req.body || {};
    const result = await saveBultoVinculo(detalId, bultoId, factorConversion);
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// POLÍTICAS Y EXCEPCIONES DE MÁRGENES POR CATEGORÍA (MULTI-COMERCIO)
// -------------------------------------------------------------
app.get('/api/inventory/margin-policies', async (req, res) => {
  try {
    const data = await getMarginPoliciesDb();
    res.json({ success: true, ...data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/inventory/margin-policies', async (req, res) => {
  try {
    const body = req.body || {};
    if (Array.isArray(body.policies)) {
      const saved = await saveMarginPoliciesBulkDb(body.policies);
      const full = await getMarginPoliciesDb();
      return res.json({ success: true, savedCount: saved.length, ...full });
    }
    const saved = await saveMarginPolicyDb(body);
    const full = await getMarginPoliciesDb();
    res.json({ success: true, policy: saved, ...full });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.delete('/api/inventory/margin-policies/:id', async (req, res) => {
  try {
    await deleteMarginPolicyDb(req.params.id);
    const full = await getMarginPoliciesDb();
    res.json({ success: true, ...full });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/inventory/margin-exceptions', async (req, res) => {
  try {
    const saved = await saveMarginExceptionDb(req.body || {});
    const full = await getMarginPoliciesDb();
    res.json({ success: true, exception: saved, ...full });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.delete('/api/inventory/margin-exceptions/:id', async (req, res) => {
  try {
    await deleteMarginExceptionDb(req.params.id);
    const full = await getMarginPoliciesDb();
    res.json({ success: true, ...full });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/inventory/margin-policies/seed-template', async (req, res) => {
  try {
    const { overwrite = false, includeExceptions = true } = req.body || {};
    const result = await seedDefaultMarginPoliciesDb({ overwrite, includeExceptions });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/reports/inventory-abc', async (req, res) => {
  try {
    const days = parseInt(req.query.days || '90', 10);
    const metric = req.query.metric || 'sales';
    const report = await getInventoryAbcReport(days, metric);
    res.json(report);
  } catch (err) {
    console.error('Error en /api/reports/inventory-abc:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// SALIDA DE INVENTARIO (MERMAS, REVERSIÓN, USO INTERNO)
app.post('/api/inventario/salida', async (req, res) => {
  try {
    const result = await saveSalidaInventario(req.body);
    res.json(result);
  } catch (err) {
    console.error('Error procesando salida de inventario:', err.message);
    res.status(500).json({ success: false, message: err.message, error: err.message });
  }
});

app.get('/api/inventario/salidas-pausadas', async (req, res) => {
  try {
    const list = await getSalidasPausadas();
    res.json(list);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/inventario/salidas-pausadas', async (req, res) => {
  try {
    const list = await saveSalidasPausadas(req.body);
    res.json(list);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/price-history', async (req, res) => {
  const history = await getPriceHistory();
  res.json(history);
});

app.post('/api/price-history', async (req, res) => {
  const saved = await savePriceHistory(req.body);
  res.json(saved);
});

app.get('/api/sales', async (req, res) => {
  const sales = await getSales();
  res.json(sales);
});

// Returns the last confirmed FAC- invoice number stored in the database
// Used by terminals to show the operator the last sale and estimate the next correlative (instant indexed lookup)
app.get('/api/sales/last-invoice', async (req, res) => {
  try {
    const info = await getLastInvoiceNumber();
    res.json(info);
  } catch (err) {
    console.error('Error en /api/sales/last-invoice:', err.message);
    res.json({ last: null, next: 'FAC-000001' });
  }
});

// Unified ultra-fast sync/poll endpoint for multi-terminal real-time synchronization
// Uses database aggregation hashes/counters to return in < 1ms without full table scans
app.get('/api/sync/poll', async (req, res) => {
  try {
    const sinceId = parseInt(req.query.since_id) || 0;
    const terminal = req.query.terminal || null;
    const sessionSince = req.query.session_since || null;

    const usuario = req.query.usuario || null;
    const usuarioId = req.query.usuario_id || null;

    if (usuario && typeof activeSessions !== 'undefined') {
      if (typeof cleanExpiredSessions === 'function') cleanExpiredSessions();
      for (const [id, sess] of activeSessions.entries()) {
        if (sess.username && sess.username.toLowerCase() === String(usuario).toLowerCase()) {
          sess.lastHeartbeat = Date.now();
          if (terminal) sess.terminal = terminal;
          activeSessions.set(id, sess);
        }
      }
    }

    // Client sync parameters
    const clientTasaCobro = parseFloat(req.query.last_tasa_cobro) || 0;
    const clientTasaVuelto = parseFloat(req.query.last_tasa_vuelto) || 0;
    const clientTasasCount = parseInt(req.query.tasas_count) || 0;

    const clientCierreCount = parseInt(req.query.cierres_count) || 0;
    const clientLastCierreId = parseInt(req.query.last_cierre_id) || 0;
    const clientCierresSignature = parseFloat(req.query.cierres_signature) || 0;
    const roundedClientCierresSig = Math.round(clientCierresSignature * 100) / 100;

    const clientClientsCount = parseInt(req.query.clients_count) || 0;
    const clientClientsSig = parseFloat(req.query.clients_sig) || 0;
    const roundedClientClientsSig = Math.round(clientClientsSig * 100) / 100;

    const clientProductsCount = parseInt(req.query.products_count) || 0;
    const clientProductsSig = parseFloat(req.query.products_sig) || 0;
    const roundedClientProductsSig = Math.round(clientProductsSig * 100) / 100;

    const clientAbonosCount = parseInt(req.query.abonos_count) || 0;
    const clientAbonosSig = parseFloat(req.query.abonos_sig) || 0;
    const roundedClientAbonosSig = Math.round(clientAbonosSig * 100) / 100;

    const clientMovementsCount = parseInt(req.query.movements_count) || 0;
    const clientLastMovementId = parseInt(req.query.last_movement_id) || 0;

    const result = {
      sales: [],
      tasas: null,        // null = no changes; array = full updated list
      cierres: null,      // null = no changes; array = full updated list
      clients: null,      // null = no changes; array = full updated list
      products: null,     // null = no changes; array = full updated list
      abonos: null,
      movements: null,    // null = no changes; array = full updated list (Kardex)
      sessionClosed: false,
      serverTime: new Date().toISOString()
    };

    // Fast-path: single aggregated check across all database tables (executes in ~1ms)
    const summary = await getSyncSummary();

    if (summary) {
      // 1. Sales sync: only fetch if server has sales with ID > sinceId
      if (sinceId > 0 && summary.maxSaleId > sinceId) {
        result.sales = await getSales(50, sinceId, terminal);
      }

      // 2. Tasas sync: compare aggregate metrics
      if (summary.tasasCount !== clientTasasCount ||
        Math.abs(summary.lastTasaCobro - clientTasaCobro) > 0.0001 ||
        Math.abs(summary.lastTasaVuelto - clientTasaVuelto) > 0.0001) {
        result.tasas = await getTasaHistory();
      }

      // 3. Cierres sync: compare aggregate metrics
      if (summary.cierresCount !== clientCierreCount ||
        summary.lastCierreId !== clientLastCierreId ||
        Math.abs(summary.cierresSig - roundedClientCierresSig) > 0.01) {
        result.cierres = await getCierres();
      }

      // 4. Clients sync: compare count and checksum
      if (summary.clientsCount !== clientClientsCount ||
        Math.abs(summary.clientsSig - roundedClientClientsSig) > 0.01) {
        result.clients = await getClients();
      }

      // 5. Products sync: compare count and checksum
      if (summary.productsCount !== clientProductsCount ||
        Math.abs(summary.productsSig - roundedClientProductsSig) > 0.01) {
        result.products = await getProducts();
      }

      // 6. Abonos sync: compare count and checksum
      if (summary.abonosCount !== clientAbonosCount ||
        Math.abs(summary.abonosSig - roundedClientAbonosSig) > 0.01) {
        result.abonos = await getAbonos();
      }

      // 7. Movements / Kardex sync: only send if explicitly requested by Inventario view
      if (req.query.include_movements === 'true' && (summary.movementsCount !== clientMovementsCount || summary.lastMovementId !== clientLastMovementId)) {
        result.movements = await getMovements();
      }
    } else {
      // JSON / Fallback mode
      const allSales = await getSales();
      if (sinceId > 0) {
        result.sales = allSales.filter(s => {
          const hasHigherId = s.id && s.id > sinceId;
          const isOtherTerminal = terminal ? s.terminal !== terminal : true;
          return hasHigherId && isOtherTerminal;
        });
      }

      const tasas = await getTasaHistory();
      const serverTasasCount = tasas.length;
      const latestTasa = tasas.length > 0 ? tasas[tasas.length - 1] : null;
      if (serverTasasCount !== clientTasasCount || (latestTasa && (Math.abs(latestTasa.tasa_cobro - clientTasaCobro) > 0.0001 || Math.abs(latestTasa.tasa_vuelto - clientTasaVuelto) > 0.0001))) {
        result.tasas = tasas;
      }

      const cierres = await getCierres();
      const maxCierreId = cierres.length > 0 ? Math.max(...cierres.map(c => c.id || 0)) : 0;
      const serverCierresSignature = Math.round(cierres.reduce((acc, c) => acc + (c.realUsd || 0) + (c.realVes || 0), 0) * 100) / 100;
      if (cierres.length !== clientCierreCount || maxCierreId !== clientLastCierreId || serverCierresSignature !== roundedClientCierresSig) {
        result.cierres = cierres;
      }

      const clients = await getClients();
      const serverClientsSig = Math.round(clients.reduce((acc, c) => acc + (c.id || 0) + (c.limite_credito || 0) + (c.saldo_pendiente || 0), 0) * 100) / 100;
      if (clients.length !== clientClientsCount || serverClientsSig !== roundedClientClientsSig) {
        result.clients = clients;
      }

      const products = await getProducts();
      const serverProductsSig = Math.round(products.reduce((acc, p) => acc + (p.id || 0) + (p.precio_detalle_usd || 0) + (p.precio_costo_usd || 0), 0) * 100) / 100;
      if (products.length !== clientProductsCount || serverProductsSig !== roundedClientProductsSig) {
        result.products = products;
      }

      const abonosList = await getAbonos();
      const serverAbonosSig = Math.round(abonosList.reduce((acc, a) => acc + (a.id || 0) + (a.monto || 0) + (a.monto_ves || 0), 0) * 100) / 100;
      if (abonosList.length !== clientAbonosCount || serverAbonosSig !== roundedClientAbonosSig) {
        result.abonos = abonosList;
      }

      if (req.query.include_movements === 'true') {
        const movementsList = await getMovements();
        const maxMovId = movementsList.length > 0 ? Math.max(...movementsList.map(m => m.id || 0)) : 0;
        if (movementsList.length !== clientMovementsCount || maxMovId !== clientLastMovementId) {
          result.movements = movementsList;
        }
      }
    }

    // Company config sync: check in-memory cached company config
    const companyConfig = await getCompanyConfig();
    const clientConfigSig = req.query.config_sig || '';
    const serverConfigSig = `${companyConfig?.nombre_comercio || ''}_${companyConfig?.rif || ''}_${companyConfig?.tamano_foto_buscador_pos || 'mediana'}_${companyConfig?.mostrar_fotos_en_buscador_pos !== false}_${companyConfig?.limite_productos_buscador_pos || 5}_${companyConfig?.auto_tasa_mode || 'off'}_${companyConfig?.auto_tasa_interval || '10'}_${companyConfig?.auto_tasa_fixed_time || '17:00'}`;
    if (companyConfig && (clientConfigSig ? clientConfigSig !== serverConfigSig : (companyConfig.nombre_comercio !== req.query.config_name || companyConfig.rif !== req.query.config_rif))) {
      result.config = companyConfig;
    }

    // Session closure detection: Closes ALL terminals belonging to THIS user who closed shift,
    // while NEVER affecting other users, and passes the closing terminal name.
    if ((usuario || usuarioId) && sessionSince) {
      let sessionTimeMs = parseInt(sessionSince) || 0;
      const evId = usuarioId ? (userShiftClosureEvents.get(`user_${usuarioId}`) || userShiftClosureEvents.get(`id_${usuarioId}`) || userShiftClosureEvents.get(`user_${parseInt(usuarioId)}`)) : null;
      const evName = usuario ? userShiftClosureEvents.get(`name_${String(usuario).toLowerCase().trim()}`) : null;
      const activeEv = evId || evName;
      const evTime = activeEv ? (typeof activeEv === 'object' ? (activeEv.time || 0) : activeEv) : 0;
      const evTerm = activeEv && typeof activeEv === 'object' ? (activeEv.terminal || 'otra estación') : 'otra estación';

      if (sessionTimeMs > 0 && evTime > 0 && sessionTimeMs < evTime) {
        result.sessionClosed = true;
        result.closingTerminal = evTerm;
      }
    }

    result.dbHealth = getDbResilienceStatus();
    res.json(result);
  } catch (err) {
    console.error('Error en /api/sync/poll:', err.message);
    res.json({ sales: [], tasas: null, cierres: null, abonos: null, movements: null, sessionClosed: false, dbHealth: getDbResilienceStatus(), serverTime: new Date().toISOString() });
  }
});


import https from 'https';

// Cache for BCV rates with persistent local storage
let bcvCache = readJsonFile('bcv_cache.json', {
  success: true,
  usd: '794.9917',
  eur: '922.6912',
  fechaValor: 'Lunes, 31 Agosto 2026',
  fechaActualizacion: new Date().toISOString(),
  fuente: 'BCV Oficial Directo'
});

function fetchHttpsJson(urlStr, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    try {
      const u = new URL(urlStr);
      const req = https.get(
        {
          hostname: u.hostname,
          path: u.pathname + u.search,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': 'application/json, text/plain, */*'
          },
          rejectUnauthorized: false,
          timeout: timeoutMs
        },
        (res) => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return reject(new Error(`HTTP ${res.statusCode}`));
          }
          let body = '';
          res.on('data', chunk => { body += chunk; });
          res.on('end', () => {
            try {
              resolve(JSON.parse(body));
            } catch (e) {
              reject(e);
            }
          });
        }
      );
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Timeout'));
      });
    } catch (err) {
      reject(err);
    }
  });
}

let binanceCache = readJsonFile('binance_cache.json', {
  binance: '',
  binanceBuy: '',
  binanceSell: '',
  binanceFuente: '',
  binanceActualizacion: ''
});

async function fetchBinanceUsdtVesRate() {
  const fetchP2pSide = async (tradeType) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4500);
    try {
      const res = await fetch('https://p2p.binance.com/bapi/c2c/v2/friendly/c2c/adv/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        },
        body: JSON.stringify({
          asset: 'USDT',
          fiat: 'VES',
          merchantCheck: true,
          page: 1,
          rows: 10,
          tradeType
        }),
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (!res.ok) return 0;
      const json = await res.json();
      const prices = (json?.data || [])
        .map(item => parseFloat(item?.adv?.price || 0))
        .filter(n => Number.isFinite(n) && n > 10)
        .sort((a, b) => a - b);
      if (prices.length === 0) return 0;
      // Recortar extremos si hay suficientes anuncios verificados para evitar outliers
      const trimmed = prices.length >= 5 ? prices.slice(1, -1) : prices;
      return trimmed.reduce((acc, v) => acc + v, 0) / trimmed.length;
    } catch (_) {
      clearTimeout(timer);
      return 0;
    }
  };

  // PROVEEDOR 1: API oficial Binance P2P (Comerciantes verificados USDT/VES)
  try {
    const [buyAvg, sellAvg] = await Promise.all([
      fetchP2pSide('BUY'),
      fetchP2pSide('SELL')
    ]);
    const refVal = buyAvg > 0 && sellAvg > 0
      ? (buyAvg + sellAvg) / 2
      : (buyAvg || sellAvg);
    if (refVal > 10) {
      binanceCache = {
        binance: refVal.toFixed(4),
        binanceBuy: (buyAvg || refVal).toFixed(4),
        binanceSell: (sellAvg || refVal).toFixed(4),
        binanceFuente: 'Binance P2P Oficial (USDT/VES)',
        binanceActualizacion: new Date().toISOString()
      };
      writeJsonFile('binance_cache.json', binanceCache);
      return binanceCache;
    }
  } catch (_) {}

  // PROVEEDOR 2 (Respaldo): CriptoYa Binance P2P USDT/VES
  try {
    const cy = await fetchHttpsJson('https://criptoya.com/api/binancep2p/usdt/ves/1', 3500);
    const ask = parseFloat(cy?.ask || cy?.totalAsk || 0);
    const bid = parseFloat(cy?.bid || cy?.totalBid || 0);
    const refVal = ask > 0 && bid > 0 ? (ask + bid) / 2 : (ask || bid);
    if (refVal > 10) {
      binanceCache = {
        binance: refVal.toFixed(4),
        binanceBuy: (ask || refVal).toFixed(4),
        binanceSell: (bid || refVal).toFixed(4),
        binanceFuente: 'Binance P2P (CriptoYa Respaldo)',
        binanceActualizacion: new Date().toISOString()
      };
      writeJsonFile('binance_cache.json', binanceCache);
      return binanceCache;
    }
  } catch (_) {}

  // PROVEEDOR 3 (Respaldo): ve.dolarapi.com paralelo
  try {
    const da = await fetchHttpsJson('https://ve.dolarapi.com/v1/dolares/paralelo', 3500);
    const refVal = parseFloat(da?.promedio || da?.precio || 0);
    if (refVal > 10) {
      binanceCache = {
        binance: refVal.toFixed(4),
        binanceBuy: refVal.toFixed(4),
        binanceSell: refVal.toFixed(4),
        binanceFuente: 'Referencia Paralelo (DolarApi Respaldo)',
        binanceActualizacion: new Date().toISOString()
      };
      writeJsonFile('binance_cache.json', binanceCache);
      return binanceCache;
    }
  } catch (_) {}

  return binanceCache;
}

async function fetchBcvRates() {
  const binancePromise = fetchBinanceUsdtVesRate().catch(() => binanceCache);
  const attachBinance = async (bcvObj) => {
    const bin = await binancePromise;
    return {
      ...bcvObj,
      binance: bin?.binance || binanceCache?.binance || '',
      binanceBuy: bin?.binanceBuy || binanceCache?.binanceBuy || '',
      binanceSell: bin?.binanceSell || binanceCache?.binanceSell || '',
      binanceFuente: bin?.binanceFuente || binanceCache?.binanceFuente || '',
      binanceActualizacion: bin?.binanceActualizacion || binanceCache?.binanceActualizacion || ''
    };
  };
  // PROVEEDOR 1: Scraping directo a la web oficial del BCV (bcv.org.ve) - Fuente primaria oficial y en tiempo real
  try {
    const directData = await new Promise((resolve, reject) => {
      const agent = new https.Agent({ rejectUnauthorized: false });
      const req = https.get(
        'https://www.bcv.org.ve/',
        {
          agent,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
          },
          timeout: 6000
        },
        (res) => {
          let data = '';
          res.on('data', chunk => { data += chunk; });
          res.on('end', () => {
            try {
              const dolarRegex = /id="dolar"[^]*?<strong[^>]*?>\s*([\d,.]+)\s*<\/strong>/i;
              const euroRegex = /id="euro"[^]*?<strong[^>]*?>\s*([\d,.]+)\s*<\/strong>/i;
              const fechaRegex = /class="date-display-single"[^]*?>\s*([^<]+?)\s*<\/span>/i;

              const dolarMatch = data.match(dolarRegex);
              const euroMatch = data.match(euroRegex);
              const fechaMatch = data.match(fechaRegex);

              if (dolarMatch) {
                const cleanBcvNum = (val) => {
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
                const usdVal = cleanBcvNum(dolarMatch[1]);
                const eurVal = euroMatch ? cleanBcvNum(euroMatch[1]) : (usdVal * 1.08);
                const fechaValor = fechaMatch ? fechaMatch[1].replace(/\s+/g, ' ').trim() : 'Al día';

                if (usdVal > 0) {
                  return resolve({
                    success: true,
                    usd: usdVal.toFixed(4),
                    eur: eurVal.toFixed(4),
                    fechaValor,
                    fechaActualizacion: new Date().toISOString(),
                    fuente: 'BCV Oficial Directo'
                  });
                }
              }
              reject(new Error('Página oficial en mantenimiento o formato no coincide'));
            } catch (parseErr) {
              reject(parseErr);
            }
          });
        }
      );

      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Timeout BCV directo'));
      });
    });

    if (directData && directData.success) {
      bcvCache = await attachBinance(directData);
      writeJsonFile('bcv_cache.json', bcvCache);
      return bcvCache;
    }
  } catch (errDirect) {
    // Si el portal del BCV está en mantenimiento (imagen_pag_mant.jpeg), registramos advertencia
    // y evaluamos si el caché existente ya contiene una tasa válida más reciente que los proveedores de respaldo
  }

  // ESCUDO ANTI-DEGRADACIÓN: Si ya tenemos una tasa válida del BCV oficial guardada (por ejemplo Lunes 31),
  // no debemos permitir que una API de respaldo con fecha anterior (Viernes 28) sobrescriba la tasa real.
  const cachedUsd = parseFloat(bcvCache?.usd || '0');
  const cachedEur = parseFloat(bcvCache?.eur || '0');
  if (cachedUsd > 10 && cachedEur > 10 && bcvCache?.fuente === 'BCV Oficial Directo') {
    bcvCache = await attachBinance(bcvCache);
    writeJsonFile('bcv_cache.json', bcvCache);
    return bcvCache;
  }

  // PROVEEDOR 2 (Respaldo inicial si la base de datos está en blanco): ve.dolarapi.com
  try {
    const [usdData, eurData] = await Promise.all([
      fetchHttpsJson('https://ve.dolarapi.com/v1/dolares/oficial', 3500),
      fetchHttpsJson('https://ve.dolarapi.com/v1/euros/oficial', 3500).catch(() => null)
    ]);

    if (usdData && (usdData.promedio || usdData.precio || usdData.monto)) {
      const usdVal = parseFloat(usdData.promedio || usdData.precio || usdData.monto);
      let eurVal = eurData && (eurData.promedio || eurData.precio || eurData.monto)
        ? parseFloat(eurData.promedio || eurData.precio || eurData.monto)
        : (usdVal * 1.08);

      if (usdVal > 0) {
        bcvCache = await attachBinance({
          success: true,
          usd: usdVal.toFixed(4),
          eur: eurVal.toFixed(4),
          fechaValor: usdData.fechaActualizacion ? new Date(usdData.fechaActualizacion).toLocaleString('es-VE') : 'Al día',
          fechaActualizacion: new Date().toISOString(),
          fuente: 'BCV Oficial (DolarApi Respaldo)'
        });
        writeJsonFile('bcv_cache.json', bcvCache);
        return bcvCache;
      }
    }
  } catch (err1) {
    // Continuar a proveedor 3
  }

  // PROVEEDOR 3 (Respaldo alternativo): pydolarvenezuela-api
  try {
    const pyData = await fetchHttpsJson('https://pydolarvenezuela-api.vercel.app/api/v1/dollar?page=bcv', 4000);
    if (pyData && pyData.monitors && pyData.monitors.usd) {
      const usdVal = parseFloat(pyData.monitors.usd.price || pyData.monitors.usd.precio || 0);
      const eurVal = pyData.monitors.eur ? parseFloat(pyData.monitors.eur.price || 0) : (usdVal * 1.08);
      if (usdVal > 0) {
        bcvCache = await attachBinance({
          success: true,
          usd: usdVal.toFixed(4),
          eur: eurVal.toFixed(4),
          fechaValor: pyData.monitors.usd.last_update || 'Al día',
          fechaActualizacion: new Date().toISOString(),
          fuente: 'BCV Oficial (PyDolar Respaldo)'
        });
        writeJsonFile('bcv_cache.json', bcvCache);
        return bcvCache;
      }
    }
  } catch (err2) {
    // Retornar caché existente
  }

  return await attachBinance(bcvCache || {});
}

// Background query on startup and every 5 minutes
fetchBcvRates().catch(() => { });
setInterval(() => {
  fetchBcvRates().catch(() => { });
}, 5 * 60 * 1000);

app.get(['/api/bcv', '/bcv', '/api/api/bcv'], async (req, res) => {
  const rates = await fetchBcvRates();
  res.json(rates);
});

// HIGH-PERFORMANCE UNIFIED BOOTSTRAP ENDPOINT (1 Single Fast Roundtrip on App Startup)
app.get('/api/bootstrap', async (req, res) => {
  try {
    const terminal = req.headers['x-terminal-id'] || req.query.terminal || 'LOCAL';
    registerTerminalActivity(terminal);

    const [companyConfig, users, roles, bcv, license] = await Promise.all([
      getCompanyConfig().catch(() => null),
      getUsers().catch(() => []),
      getRoles().catch(() => []),
      fetchBcvRates().catch(() => bcvCache),
      Promise.resolve().then(() => verifyLicense()).catch(() => null)
    ]);

    res.json({
      success: true,
      companyConfig,
      users,
      roles,
      bcv,
      license,
      localIp: getLocalIpAddress(),
      serverTime: new Date().toISOString(),
      isSecondaryTerminal,
      defaultTerminal: isSecondaryTerminal ? 'CAJA_02' : 'CAJA_01'
    });
  } catch (err) {
    console.error('Error en /api/bootstrap:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// Recent Sales Deduplication Cache (Anti-Double-Charge Idempotency Shield)
const recentSalesDeduplication = new Map();

app.post('/api/sales', async (req, res) => {
  try {
    const saleData = req.body;

    // Validación anti-desbordamiento (evita códigos de barras escaneados por error en campos de pago)
    const MAX_USD = 10000000;
    const MAX_VES = 999999999999;
    const totalUsdNum = Number(saleData?.totalUSD || 0);
    const totalVesNum = Number(saleData?.totalVES || 0);
    if (!Number.isFinite(totalUsdNum) || !Number.isFinite(totalVesNum) || Math.abs(totalUsdNum) > MAX_USD || Math.abs(totalVesNum) > MAX_VES) {
      return res.status(400).json({
        error: 'Monto total inválido o desproporcionado. Verifique los precios o cantidades antes de facturar.',
        validationError: true
      });
    }
    const rawPayments = Array.isArray(saleData?.payments) ? saleData.payments : [];
    for (const p of rawPayments) {
      const mUsd = Number(p?.montoUSD ?? p?.monto_entregado_usd ?? 0);
      const mVes = Number(p?.montoVES ?? p?.monto_entregado_ves ?? 0);
      if (!Number.isFinite(mUsd) || !Number.isFinite(mVes) || Math.abs(mUsd) > MAX_USD || Math.abs(mVes) > MAX_VES) {
        return res.status(400).json({
          error: `Monto de pago inválido en "${p?.metodo || p?.metodo_pago || 'Pago'}" (verifique que no se haya escaneado un código de barras en el monto).`,
          validationError: true
        });
      }
    }

    // Build unique sale fingerprint (prefer explicit client_uuid if provided by Offline-First frontend)
    const clientUuid = (saleData.client_uuid || saleData.clientUuid || '').trim();
    const clientDoc = saleData.client?.cedula_rif || saleData.client?.cedula || 'V-00000000';
    const itemsSig = (saleData.items || []).map(i => `${i.product?.id || i.product?.barcode || i.description}_${i.qty}`).join('|');
    const signature = clientUuid
      ? `uuid_${clientUuid}`
      : `${saleData.terminal || 'LOCAL'}_${clientDoc}_${saleData.totalUSD}_${itemsSig}`;

    const now = Date.now();
    const existing = recentSalesDeduplication.get(signature);

    // If identical request arrives within 3.5 seconds (or 30s if same client_uuid), return existing confirmed sale
    const dedupWindowMs = clientUuid ? 30000 : 3500;
    if (existing && (now - existing.timestamp < dedupWindowMs) && !existing.result?.queued) {
      console.warn(`🛡️ [Anti-Duplicación] Petición concurrente detectada (${now - existing.timestamp}ms). Retornando venta confirmada "${existing.result.factura_nro}" para evitar cobro duplicado.`);
      return res.json(existing.result);
    }

    const saved = await saveSale(saleData);
    if (!saved) {
      return res.status(500).json({ error: 'Error interno al registrar la venta. Intente de nuevo.' });
    }

    // Save in deduplication cache
    recentSalesDeduplication.set(signature, { timestamp: now, result: saved });

    // Clean up expired cache items
    for (const [key, val] of recentSalesDeduplication.entries()) {
      if (now - val.timestamp > 35000) {
        recentSalesDeduplication.delete(key);
      }
    }

    // Si PostgreSQL estaba temporalmente desconectado y la venta se resguardó en disco (pending_tx.jsonl), responder 202 Accepted
    if (saved.queued) {
      return res.status(202).json(saved);
    }

    res.json(saved);
  } catch (err) {
    console.error('❌ Error crítico al registrar venta:', err.message);
    const msg = String(err.message || '');
    const lowerMsg = msg.toLowerCase();
    const isValidation =
      msg.includes('Crédito insuficiente') ||
      msg.includes('No se puede otorgar crédito') ||
      lowerMsg.includes('desbordamiento de campo numeric') ||
      lowerMsg.includes('numeric field overflow') ||
      lowerMsg.includes('invalid input syntax for type numeric');
    res.status(isValidation ? 400 : 500).json({
      error: isValidation && (lowerMsg.includes('numeric') || lowerMsg.includes('desbordamiento'))
        ? `Monto numérico fuera de rango (${msg}). Revise los valores de pago de la venta.`
        : (msg || 'Error interno al registrar la venta.'),
      validationError: isValidation
    });
  }
});

// ==========================================
// FISCAL PRINTER ENDPOINTS (SENIAT / HKA / BIXOLON / SIMULATOR)
// ==========================================
app.post('/api/fiscal/print-invoice', async (req, res) => {
  try {
    const { saleData, fiscalConfig } = req.body;
    const result = await processFiscalSale(saleData, fiscalConfig);
    res.json(result);
  } catch (err) {
    console.error('❌ Error emitiendo factura fiscal:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/fiscal/reporte-x', async (req, res) => {
  try {
    const result = await emitReporteX(req.body.fiscalConfig || req.body);
    res.json(result);
  } catch (err) {
    console.error('❌ Error emitiendo Reporte X:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/fiscal/reporte-z', async (req, res) => {
  try {
    const result = await emitReporteZ(req.body.fiscalConfig || req.body);
    res.json(result);
  } catch (err) {
    console.error('❌ Error emitiendo Reporte Z:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/fiscal/status', async (req, res) => {
  try {
    const result = await checkFiscalStatus(req.body.fiscalConfig || req.body);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// ==========================================
// SENIAT PROVIDENCIA SNAT/2026/00093 & DECLARACIONES FISCALES (IVA / ISLR)
// ==========================================
app.get('/api/seniat/retenciones-iva-txt', async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    const [compras, config] = await Promise.all([
      getCompras(),
      getCompanyConfig()
    ]);
    const cleanRif = (rif) => (rif || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    const agentRif = cleanRif(config.rif || 'J000000000');

    const filtered = compras.filter(c => {
      const d = (c.fecha_emision || '').split(' ')[0];
      if (startDate && d < startDate) return false;
      if (endDate && d > endDate) return false;
      return (c.retencion_iva_pct && c.retencion_iva_pct > 0) || (c.monto_retencion_iva_usd && c.monto_retencion_iva_usd > 0);
    });

    const lines = filtered.map((c, idx) => {
      const periodo = (c.fecha_emision || '').replace(/[^0-9]/g, '').substring(0, 6) || new Date().toISOString().substring(0, 7).replace('-', '');
      const fechaDoc = (c.fecha_emision || '').split(' ')[0] || new Date().toISOString().split('T')[0];
      const tipoOp = 'C';
      const tipoDoc = '01';
      const provRif = cleanRif(c.proveedor_rif || 'J000000000');
      const numFac = (c.numero_factura || `FAC-${idx + 1}`).replace(/[^a-zA-Z0-9]/g, '');
      const numCtrl = (c.numero_control || '00-00000000').replace(/[^a-zA-Z0-9-]/g, '');
      const tasa = parseFloat(c.tasa_cambio || 1);
      const totalVes = ((c.total_usd || 0) * tasa).toFixed(2);
      const baseVes = (((c.base_imponible_usd ?? c.subtotal_usd) || 0) * tasa).toFixed(2);
      const retVes = (((c.monto_retencion_iva_usd) || 0) * tasa).toFixed(2);
      const facAfectada = '0';
      const numComp = c.nro_comprobante_ret_iva || `${periodo}${String(idx + 1).padStart(6, '0')}`;
      const exentoVes = ((c.monto_exento_usd || 0) * tasa).toFixed(2);
      const alicuota = parseFloat(c.alicuota_iva_pct || 16).toFixed(2);
      const nroExpediente = '0';

      return `${agentRif}\t${periodo}\t${fechaDoc}\t${tipoOp}\t${tipoDoc}\t${provRif}\t${numFac}\t${numCtrl}\t${totalVes}\t${baseVes}\t${retVes}\t${facAfectada}\t${numComp}\t${exentoVes}\t${alicuota}\t${nroExpediente}`;
    });

    const txtContent = lines.join('\r\n');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="Retenciones_IVA_SENIAT_${startDate || 'all'}_al_${endDate || 'all'}.txt"`);
    res.send(txtContent);
  } catch (err) {
    console.error('Error generando TXT de retenciones IVA SENIAT:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/seniat/retenciones-islr-xml', async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    const [compras, config] = await Promise.all([
      getCompras(),
      getCompanyConfig()
    ]);
    const cleanRif = (rif) => (rif || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    const agentRif = cleanRif(config.rif || 'J000000000');
    const periodo = (startDate || new Date().toISOString()).replace(/[^0-9]/g, '').substring(0, 6);

    const filtered = compras.filter(c => {
      const d = (c.fecha_emision || '').split(' ')[0];
      if (startDate && d < startDate) return false;
      if (endDate && d > endDate) return false;
      return (c.retencion_islr_pct && c.retencion_islr_pct > 0) || (c.monto_retencion_islr_usd && c.monto_retencion_islr_usd > 0);
    });

    let xml = `<?xml version="1.0" encoding="ISO-8859-1"?>\n`;
    xml += `<RelacionRetencionesISLR RifAgente="${agentRif}" Periodo="${periodo}">\n`;
    filtered.forEach((c) => {
      const provRif = cleanRif(c.proveedor_rif || 'J000000000');
      const numFac = (c.numero_factura || '').replace(/[^a-zA-Z0-9]/g, '');
      const numCtrl = (c.numero_control || '00-00000000').replace(/[^a-zA-Z0-9-]/g, '');
      const fechaOperacion = (c.fecha_emision || '').split(' ')[0] || new Date().toISOString().split('T')[0];
      const codConcepto = c.concepto_islr_codigo || '055';
      const tasa = parseFloat(c.tasa_cambio || 1);
      const montoOpVes = (((c.base_imponible_usd ?? c.subtotal_usd) || 0) * tasa).toFixed(2);
      const pctRet = parseFloat(c.retencion_islr_pct || 2).toFixed(2);

      xml += `  <DetalleRetencion>\n`;
      xml += `    <RifRetenido>${provRif}</RifRetenido>\n`;
      xml += `    <NumeroFactura>${numFac}</NumeroFactura>\n`;
      xml += `    <NumeroControl>${numCtrl}</NumeroControl>\n`;
      xml += `    <FechaOperacion>${fechaOperacion}</FechaOperacion>\n`;
      xml += `    <CodigoConcepto>${codConcepto}</CodigoConcepto>\n`;
      xml += `    <MontoOperacion>${montoOpVes}</MontoOperacion>\n`;
      xml += `    <PorcentajeRetencion>${pctRet}</PorcentajeRetencion>\n`;
      xml += `  </DetalleRetencion>\n`;
    });
    xml += `</RelacionRetencionesISLR>`;

    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="Retenciones_ISLR_SENIAT_${periodo}.xml"`);
    res.send(xml);
  } catch (err) {
    console.error('Error generando XML de retenciones ISLR SENIAT:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// REPOSITORIO DE DOCUMENTOS DE LA EMPRESA (LEGAL / FISCAL)
// ==========================================

const DOCUMENTS_DIR = path.resolve(__dirname, 'data', 'documentos');
if (!fs.existsSync(DOCUMENTS_DIR)) {
  fs.mkdirSync(DOCUMENTS_DIR, { recursive: true });
}

app.get('/api/documentos-empresa', async (req, res) => {
  try {
    const docs = await getDocumentosEmpresa();
    res.json(docs);
  } catch (err) {
    console.error('Error obteniendo documentos de empresa:', err.message);
    res.status(500).json({ error: 'Error obteniendo la lista de documentos.' });
  }
});

app.post('/api/documentos-empresa', async (req, res) => {
  try {
    const {
      categoria, titulo, descripcion, nombre_archivo,
      archivo_base64, mime_type, fecha_emision, fecha_vencimiento, created_by
    } = req.body;

    if (!titulo || !nombre_archivo) {
      return res.status(400).json({ error: 'Faltan campos obligatorios: titulo o nombre_archivo.' });
    }

    let rutaRelativa = '';
    let tamanoBytes = 0;

    if (archivo_base64) {
      const cleanBase64 = archivo_base64.replace(/^data:.*?;base64,/, '');
      const buffer = Buffer.from(cleanBase64, 'base64');
      tamanoBytes = buffer.length;

      const safeFileName = `${Date.now()}_${nombre_archivo.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const fullFilePath = path.join(DOCUMENTS_DIR, safeFileName);

      fs.writeFileSync(fullFilePath, buffer);
      rutaRelativa = safeFileName;
    }

    let estatus = 'Vigente';
    if (fecha_vencimiento) {
      const hoy = new Date().toISOString().substring(0, 10);
      if (fecha_vencimiento < hoy) {
        estatus = 'Vencido';
      }
    }

    const docSaved = await saveDocumentoEmpresa({
      categoria: categoria || 'OTROS',
      titulo: titulo.trim(),
      descripcion: descripcion || '',
      nombre_archivo: nombre_archivo,
      ruta_archivo: rutaRelativa || nombre_archivo,
      mime_type: mime_type || 'application/pdf',
      tamano_bytes: tamanoBytes,
      fecha_emision: fecha_emision || null,
      fecha_vencimiento: fecha_vencimiento || null,
      estatus: estatus,
      created_by: created_by || 'Admin'
    });

    res.json({ success: true, documento: docSaved });
  } catch (err) {
    console.error('Error guardando documento de empresa:', err.message);
    res.status(500).json({ error: 'Error al guardar el documento.' });
  }
});

app.get('/api/documentos-empresa/:id/archivo', async (req, res) => {
  try {
    const docs = await getDocumentosEmpresa();
    const doc = docs.find(d => String(d.id) === String(req.params.id));
    if (!doc || !doc.ruta_archivo) {
      return res.status(404).send('Documento no encontrado.');
    }

    const fullPath = path.join(DOCUMENTS_DIR, doc.ruta_archivo);
    if (!fs.existsSync(fullPath)) {
      return res.status(404).send('El archivo físico del documento no existe en el servidor.');
    }

    res.setHeader('Content-Type', doc.mime_type || 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${doc.nombre_archivo}"`);
    res.sendFile(fullPath);
  } catch (err) {
    console.error('Error al servir archivo de documento:', err.message);
    res.status(500).send('Error interno cargando archivo.');
  }
});

app.put('/api/documentos-empresa/:id', async (req, res) => {
  try {
    const updated = await updateDocumentoEmpresa(req.params.id, req.body);
    if (!updated) {
      return res.status(404).json({ error: 'Documento no encontrado para actualizar.' });
    }
    res.json({ success: true, documento: updated });
  } catch (err) {
    console.error('Error actualizando documento:', err.message);
    res.status(500).json({ error: 'Error al actualizar documento.' });
  }
});

app.post('/api/documentos-empresa/notificar-whatsapp', async (req, res) => {
  try {
    const docs = await getDocumentosEmpresa();
    const result = await sendDocumentVencimientoWhatsAppReport(docs);
    res.json(result);
  } catch (err) {
    console.error('Error enviando reporte de vencimientos por WhatsApp:', err.message);
    res.status(500).json({ error: err.message || 'Error enviando reporte por WhatsApp.' });
  }
});

app.get('/api/documentos-empresa/:id/scan', async (req, res) => {
  try {
    const docs = await getDocumentosEmpresa();
    const doc = docs.find(d => String(d.id) === String(req.params.id));
    if (!doc || !doc.ruta_archivo) {
      return res.status(404).json({ error: 'Documento no encontrado.' });
    }

    const fullPath = path.join(DOCUMENTS_DIR, doc.ruta_archivo);
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ error: 'Archivo físico no encontrado.' });
    }

    const fileBuffer = fs.readFileSync(fullPath);
    const { detectedVencimiento, detectedEmision } = extractDatesFromPdfBuffer(fileBuffer);
    res.json({ success: true, detectedVencimiento, detectedEmision });
  } catch (err) {
    console.error('Error al escanear archivo de documento:', err.message);
    res.status(500).json({ error: 'Error al escanear archivo.' });
  }
});

app.post('/api/documentos-empresa/auto-scan', async (req, res) => {
  try {
    const docs = await getDocumentosEmpresa();
    let updatedCount = 0;

    for (const doc of docs) {
      if (doc.ruta_archivo) {
        const filePath = path.join(DOCUMENTS_DIR, doc.ruta_archivo);
        if (fs.existsSync(filePath)) {
          try {
            const fileBuffer = fs.readFileSync(filePath);
            const { detectedVencimiento, detectedEmision } = extractDatesFromPdfBuffer(fileBuffer);

            const newVencimiento = detectedVencimiento || doc.fecha_vencimiento;
            const newEmision = detectedEmision || doc.fecha_emision;

            if (newVencimiento !== doc.fecha_vencimiento || newEmision !== doc.fecha_emision) {
              await updateDocumentoEmpresa(doc.id, {
                ...doc,
                fecha_vencimiento: newVencimiento,
                fecha_emision: newEmision
              });
              updatedCount++;
            }
          } catch (e) {
            console.warn(`[Auto-Scan] Error analizando ${doc.nombre_archivo}:`, e.message);
          }
        }
      }
    }

    res.json({ success: true, updatedCount, message: `Se re-analizaron los documentos. ${updatedCount} actualizados.` });
  } catch (err) {
    console.error('Error en auto-scan de documentos:', err.message);
    res.status(500).json({ error: 'Error al re-analizar documentos.' });
  }
});

app.delete('/api/documentos-empresa/:id', async (req, res) => {
  try {
    const docDeleted = await deleteDocumentoEmpresa(req.params.id);
    if (docDeleted && docDeleted.ruta_archivo) {
      const fullPath = path.join(DOCUMENTS_DIR, docDeleted.ruta_archivo);
      if (fs.existsSync(fullPath)) {
        try { fs.unlinkSync(fullPath); } catch (e) { }
      }
    }
    res.json({ success: true, message: 'Documento eliminado correctamente.' });
  } catch (err) {
    console.error('Error eliminando documento:', err.message);
    res.status(500).json({ error: 'Error al eliminar el documento.' });
  }
});


app.get('/api/cajas/estado', async (req, res) => {
  try {
    const terminal = req.query.terminal || req.query.estacion_nombre;
    const usuarioId = req.query.usuarioId || req.query.usuario_id;
    const usuarioNombre = req.query.usuarioNombre || req.query.usuario;
    const state = await getCajaEstado(terminal, usuarioId, usuarioNombre);
    res.json(state);
  } catch (err) {
    console.error('Error en /api/cajas/estado:', err.message);
    res.json({ abierta: false, error: err.message });
  }
});

app.post('/api/cajas/abrir', async (req, res) => {
  try {
    const { usd, ves, usuarioId, usuarioNombre, terminal } = req.body;
    const id = await abrirCaja(usd, ves, usuarioId, terminal, usuarioNombre);

    // Clear any past shift closure eviction events in memory for this user so pollSync does not evict new session
    if (usuarioId) {
      userShiftClosureEvents.delete(`user_${usuarioId}`);
      userShiftClosureEvents.delete(`user_${parseInt(usuarioId)}`);
      userShiftClosureEvents.delete(`id_${usuarioId}`);
      userShiftClosureEvents.delete(`id_${parseInt(usuarioId)}`);
    }
    if (usuarioNombre) {
      const uClean = String(usuarioNombre).toLowerCase().trim();
      userShiftClosureEvents.delete(`name_${uClean}`);
    }

    res.json({ success: true, id });
  } catch (err) {
    console.error('Error en /api/cajas/abrir:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/cajas/cerrar', async (req, res) => {
  const cierreData = req.body;
  const success = await cerrarCaja(cierreData);
  if (success && cierreData) {
    const closureTime = Date.now();
    const term = cierreData.terminal || 'CAJA_01';
    const uId = cierreData.usuarioId;
    const uName = cierreData.usuario ? String(cierreData.usuario).toLowerCase().trim() : '';
    const closureObj = { time: closureTime, terminal: term };

    // Register shift closure event scoped to this USER (closes all terminals where this user is active)
    if (uId) {
      userShiftClosureEvents.set(`user_${uId}`, closureObj);
      userShiftClosureEvents.set(`user_${parseInt(uId)}`, closureObj);
      userShiftClosureEvents.set(`id_${uId}`, closureObj);
      userShiftClosureEvents.set(`id_${parseInt(uId)}`, closureObj);
    }
    if (uName) {
      userShiftClosureEvents.set(`name_${uName}`, closureObj);
    }

    // Invalidate active sessions for this user across ALL terminals
    for (const [sId, sess] of activeSessions.entries()) {
      const matchId = uId && String(sess.userId) === String(uId);
      const matchName = uName && sess.username && sess.username.toLowerCase().trim() === uName;
      if (matchId || matchName) {
        activeSessions.delete(sId);
      }
    }
    console.log(`[Shift Closure] 🔒 Cierre registrado desde "${term}" para usuario "${cierreData.usuario}" (ID: ${uId}). Sus terminales activas se cerrarán sin afectar a otros usuarios.`);
  }
  res.json({ success });
});

app.post('/api/cajas/movimiento', async (req, res) => {
  const { tipo, descripcion, usd, ves, terminal, usuarioId, usuarioNombre, metodo_pago, metodoPago, comision_ves, comisionVes, comision_usd, comisionUsd } = req.body;
  const payMethod = metodo_pago || metodoPago || 'EFECTIVO';
  const cVes = comision_ves || comisionVes || 0;
  const cUsd = comision_usd || comisionUsd || 0;
  const success = await registrarCajaMovimiento(tipo, descripcion, usd, ves, terminal, usuarioId, usuarioNombre, payMethod, cVes, cUsd);
  res.json({ success });
});

app.get('/api/cajas/abiertas', async (req, res) => {
  try {
    const openList = await getOpenCajas();
    res.json(openList);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/cajas/forzar-cierre', async (req, res) => {
  try {
    const { cajaId, adminName } = req.body;
    if (!cajaId) {
      return res.status(400).json({ success: false, message: 'cajaId es requerido' });
    }
    const result = await forceCloseCaja(cajaId, adminName || 'ADMINISTRADOR');
    if (result && result.success) {
      const closureTime = Date.now();
      if (result.usuarioId) {
        const closureObj = { time: closureTime, terminal: 'ADMINISTRADOR (Forzado)' };
        userShiftClosureEvents.set(`user_${result.usuarioId}`, closureObj);
        userShiftClosureEvents.set(`user_${parseInt(result.usuarioId)}`, closureObj);
        userShiftClosureEvents.set(`id_${result.usuarioId}`, closureObj);
        userShiftClosureEvents.set(`id_${parseInt(result.usuarioId)}`, closureObj);
        activeSessions.delete(result.usuarioId);
        activeSessions.delete(String(result.usuarioId));
        activeSessions.delete(parseInt(result.usuarioId));
      }
      if (result.terminal) {
        for (const [sId, sess] of activeSessions.entries()) {
          if (sess.terminal === result.terminal) {
            activeSessions.delete(sId);
          }
        }
      }
      console.log(`[Admin Force Shift Closure] 🔒 Cierre forzado de caja ID ${cajaId} por ${adminName || 'Admin'}. Usuario ID ${result.usuarioId} liberado.`);
    }
    res.json(result);
  } catch (err) {
    console.error('Error en /api/cajas/forzar-cierre:', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/api/cajas/cierres', async (req, res) => {
  const cierres = await getCierres();
  res.json(cierres);
});

app.delete('/api/cajas/cierres/:id', async (req, res) => {
  try {
    const success = await deleteCierre(req.params.id);
    res.json({ success });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/cajas/cierres/:id', async (req, res) => {
  try {
    const updated = await updateCierre(req.params.id, req.body);
    if (updated) {
      res.json(updated);
    } else {
      res.status(404).json({ error: 'Cierre de caja no encontrado' });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
// USER CRUD ENDPOINTS
app.get('/api/users', async (req, res) => {
  try {
    const users = await getUsers();
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Active Network Sessions Store (Map: userId -> sessionObj)
const activeSessions = new Map();
const forcedLogoutUsers = new Map();

// Helper to clean up expired sessions (older than 5 minutes of total heartbeat silence)
const cleanExpiredSessions = () => {
  const now = Date.now();
  for (const [key, session] of activeSessions.entries()) {
    if (now - session.lastHeartbeat > 300000) {
      activeSessions.delete(key);
    }
  }
};

// Check & register login endpoint
app.post('/api/users/login-check', async (req, res) => {
  try {
    const { username, password, terminal } = req.body;
    if (!username || !password) {
      return res.status(400).json({ success: false, message: 'Usuario y contraseña requeridos.' });
    }

    cleanExpiredSessions();

    const users = await getUsers();
    const user = users.find(
      u => u.usuario.toLowerCase() === username.trim().toLowerCase() && password === (u.clave || 'admin*')
    );

    if (!user) {
      return res.status(401).json({ success: false, message: 'Usuario o contraseña incorrectos. Verifique sus credenciales.' });
    }

    if (user.estado === 'Inactivo') {
      return res.status(403).json({ success: false, message: 'Su usuario se encuentra inactivo. Consulte al Administrador.' });
    }

    const isAdmin = user.rol && user.rol.toLowerCase() === 'administrador';
    const activeTerm = terminal || 'LOCAL';

    // Check company configuration for multi-session policy
    const companyConfig = await getCompanyConfig();
    const permitirMultisesion = companyConfig.permitir_multisesion !== false;

    // If multi-session is disabled by company policy and user is NOT admin, block login on 2nd terminal
    if (!permitirMultisesion && !isAdmin) {
      for (const [key, existing] of activeSessions.entries()) {
        const isSameUser = String(existing.userId) === String(user.id) || (existing.username && existing.username.toLowerCase() === user.usuario.toLowerCase());
        const isDifferentTerminal = existing.terminal && existing.terminal !== activeTerm;
        const isHeartbeatFresh = (Date.now() - existing.lastHeartbeat) < 45000;

        if (isSameUser && isDifferentTerminal && isHeartbeatFresh) {
          return res.status(403).json({
            success: false,
            isBlocked: true,
            message: 'Usuario conectado actualmente en otro equipo (Multisesión deshabilitada en Configuración).'
          });
        }
      }
    }

    // Clear previous shift closure eviction & forced logout events for this user so new session can run cleanly
    if (user.id) {
      userShiftClosureEvents.delete(`user_${user.id}`);
      userShiftClosureEvents.delete(`user_${parseInt(user.id)}`);
      userShiftClosureEvents.delete(`id_${user.id}`);
      userShiftClosureEvents.delete(`id_${parseInt(user.id)}`);
      forcedLogoutUsers.delete(String(user.id));
    }
    if (user.usuario) {
      userShiftClosureEvents.delete(`name_${user.usuario.toLowerCase().trim()}`);
      forcedLogoutUsers.delete(String(user.usuario).toLowerCase().trim());
    }
    if (user.nombre) {
      userShiftClosureEvents.delete(`name_${user.nombre.toLowerCase().trim()}`);
    }

    // Register or update active session (keyed by userId and terminal to allow multi-device logins)
    const sessionKey = `${user.id}_${activeTerm}`;
    activeSessions.set(sessionKey, {
      userId: user.id,
      username: user.usuario,
      nombre: user.nombre || user.usuario,
      rol: user.rol,
      terminal: activeTerm,
      loginTime: new Date().toISOString(),
      lastHeartbeat: Date.now()
    });

    res.json({ success: true, user });
  } catch (err) {
    console.error('Error en /api/users/login-check:', err.message);
    res.status(500).json({ success: false, message: 'Error interno del servidor.' });
  }
});

// Cross-correlation ridge orientation matcher for FPE1 biometric templates (0 - 100)
function matchFingerprintTemplates(tpl1Str, tpl2Str) {
  if (!tpl1Str || !tpl2Str) return 0;
  const clean1 = String(tpl1Str).trim();
  const clean2 = String(tpl2Str).trim();

  if (clean1 === clean2) return 100;
  if (!clean1.startsWith('FPE1_') || !clean2.startsWith('FPE1_')) {
    if (clean1.length > 50 && clean2.length > 50 && clean1.substring(10, 80) === clean2.substring(10, 80)) return 95;
    return 0;
  }

  try {
    const decodeB64 = (s) => {
      const b64 = s.substring(5).replace(/_/g, '/').replace(/-/g, '+');
      return Buffer.from(b64, 'base64');
    };

    const b1 = decodeB64(clean1);
    const b2 = decodeB64(clean2);
    if (b1.length < 1204 || b2.length < 1204) return 0;

    const COLS = 20, ROWS = 30;
    const cx1 = b1[2], cy1 = b1[3];
    const cx2 = b2[2], cy2 = b2[3];
    const baseDx = cx1 - cx2;
    const baseDy = cy1 - cy2;

    let maxScore = 0;
    for (let dy = baseDy - 3; dy <= baseDy + 3; dy++) {
      for (let dx = baseDx - 3; dx <= baseDx + 3; dx++) {
        let sumSim = 0, totalW = 0, count = 0;
        for (let r1 = 0; r1 < ROWS; r1++) {
          const r2 = r1 - dy;
          if (r2 < 0 || r2 >= ROWS) continue;
          for (let c1 = 0; c1 < COLS; c1++) {
            const c2 = c1 - dx;
            if (c2 < 0 || c2 >= COLS) continue;
            const idx1 = r1 * COLS + c1;
            const idx2 = r2 * COLS + c2;
            const o1 = b1[4 + idx1];
            const o2 = b2[4 + idx2];
            if (o1 >= 250 || o2 >= 250) continue;

            const th1 = (o1 / 250) * Math.PI;
            const th2 = (o2 / 250) * Math.PI;
            let dTh = Math.abs(th1 - th2);
            if (dTh > Math.PI * 0.5) dTh = Math.PI - dTh;

            // Biological ridge correlation with strict angular selectivity:
            // High correlation for genuine impressions (dTh < 15 deg),
            // Discrepancies > 30 deg are penalized as anatomical mismatch.
            const sim = Math.cos(3 * dTh);
            const w = (b1[604 + idx1] + b2[604 + idx2]) / 200;
            sumSim += sim * w;
            totalW += w;
            count++;
          }
        }
        if (count >= 40 && totalW > 0) {
          const score = Math.max(0, (sumSim / totalW) * 100);
          if (score > maxScore) maxScore = score;
        }
      }
    }
    return Math.round(maxScore);
  } catch (_) {
    return 0;
  }
}

function getUserFingerprints(u) {
  if (!u) return [];
  if (Array.isArray(u.huellas) && u.huellas.length > 0) {
    return u.huellas.filter(h => h && typeof h.template === 'string' && h.template.trim().length > 0);
  }
  if (u.huella_template && typeof u.huella_template === 'string' && u.huella_template.trim().length > 0) {
    return [{
      dedo: u.huella_dedo || 'Índice Derecho',
      template: u.huella_template,
      fecha: u.huella_fecha || ''
    }];
  }
  return [];
}

// Biometric login endpoint (Futronic FS88 & Multi-Vendor Biometric Scanner)
app.post('/api/users/login-biometric', async (req, res) => {
  try {
    const { template, matchedUserId, username: requestedUsername, terminal } = req.body;
    cleanExpiredSessions();

    const users = await getUsers();
    let user = null;

    // 1. Direct 1:1 Verification if user was specified (by ID or by username typed in the terminal)
    let candidateUser = null;
    if (matchedUserId) {
      candidateUser = users.find(u => String(u.id) === String(matchedUserId));
    } else if (requestedUsername) {
      const cleanReq = String(requestedUsername).toLowerCase().trim();
      candidateUser = users.find(u => (u.usuario || '').toLowerCase() === cleanReq);
    }

    if (candidateUser && template) {
      const userPrints = getUserFingerprints(candidateUser);
      if (userPrints.length > 0) {
        let bestScore = 0;
        let matchedFinger = '';
        for (const p of userPrints) {
          const score = matchFingerprintTemplates(template, p.template);
          if (score > bestScore) {
            bestScore = score;
            matchedFinger = p.dedo || 'Dedo';
          }
        }
        if (bestScore >= 60) {
          user = candidateUser;
        } else {
          return res.status(401).json({
            success: false,
            message: `La huella colocada no coincide con el usuario "${candidateUser.nombre || candidateUser.usuario}" (Certeza: ${bestScore}% - Requerido: 60%).`
          });
        }
      }
    }

    // 2. 1:N Biometric Search across all enrolled active users with collision margin guard
    if (!user && template) {
      const candidates = [];
      for (const u of users) {
        if (u.estado === 'Inactivo') continue;
        const userPrints = getUserFingerprints(u);
        if (!userPrints.length) continue;
        let bestUserScore = 0;
        let matchedFinger = '';
        for (const p of userPrints) {
          const score = matchFingerprintTemplates(template, p.template);
          if (score > bestUserScore) {
            bestUserScore = score;
            matchedFinger = p.dedo || 'Dedo';
          }
        }
        if (bestUserScore > 0) {
          candidates.push({ user: u, score: bestUserScore, matchedFinger });
        }
      }
      candidates.sort((a, b) => b.score - a.score);

      if (candidates.length > 0) {
        const best = candidates[0];
        const second = candidates.length > 1 ? candidates[1] : null;

        if (best.score >= 60) {
          if (second && second.score >= 40 && (best.score - second.score) < 15 && best.score < 80) {
            console.warn(`[Biometría Backend] Colisión prevenida entre "${best.user.usuario}" (${best.score}%) y "${second.user.usuario}" (${second.score}%).`);
            return res.status(409).json({
              success: false,
              message: 'Huella ambigua entre operadores. Coloque el dedo centrado y firme en el sensor, o ingrese su usuario.'
            });
          }
          user = best.user;
        }
      }
    }

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Huella dactilar no reconocida. Coloque su huella nuevamente o ingrese con su clave.'
      });
    }

    if (user.estado === 'Inactivo') {
      return res.status(403).json({
        success: false,
        message: 'Su usuario se encuentra inactivo. Consulte al Administrador.'
      });
    }

    const isAdmin = user.rol && user.rol.toLowerCase() === 'administrador';
    const activeTerm = terminal || 'LOCAL';

    // Check company configuration for multi-session policy
    const companyConfig = await getCompanyConfig();
    const permitirMultisesion = companyConfig.permitir_multisesion !== false;

    if (!permitirMultisesion && !isAdmin) {
      for (const [key, existing] of activeSessions.entries()) {
        const isSameUser = String(existing.userId) === String(user.id) || (existing.username && existing.username.toLowerCase() === user.usuario.toLowerCase());
        const isDifferentTerminal = existing.terminal && existing.terminal !== activeTerm;
        const isHeartbeatFresh = (Date.now() - existing.lastHeartbeat) < 45000;

        if (isSameUser && isDifferentTerminal && isHeartbeatFresh) {
          return res.status(403).json({
            success: false,
            isBlocked: true,
            message: 'Usuario conectado actualmente en otro equipo (Multisesión deshabilitada en Configuración).'
          });
        }
      }
    }

    // Clear previous shift closure eviction & forced logout events
    if (user.id) {
      userShiftClosureEvents.delete(`user_${user.id}`);
      userShiftClosureEvents.delete(`user_${parseInt(user.id)}`);
      userShiftClosureEvents.delete(`id_${user.id}`);
      userShiftClosureEvents.delete(`id_${parseInt(user.id)}`);
      forcedLogoutUsers.delete(String(user.id));
    }
    if (user.usuario) {
      userShiftClosureEvents.delete(`name_${user.usuario.toLowerCase().trim()}`);
      forcedLogoutUsers.delete(String(user.usuario).toLowerCase().trim());
    }
    if (user.nombre) {
      userShiftClosureEvents.delete(`name_${user.nombre.toLowerCase().trim()}`);
    }

    const sessionKey = `${user.id}_${activeTerm}`;
    activeSessions.set(sessionKey, {
      userId: user.id,
      username: user.usuario,
      nombre: user.nombre || user.usuario,
      rol: user.rol,
      terminal: activeTerm,
      loginTime: new Date().toISOString(),
      lastHeartbeat: Date.now()
    });

    res.json({ success: true, user, method: 'BIOMETRIC' });
  } catch (err) {
    console.error('Error en /api/users/login-biometric:', err.message);
    res.status(500).json({ success: false, message: 'Error interno del servidor en autenticación biométrica.' });
  }
});

// Master Pass Biometric Authorization endpoint
app.post('/api/config/verify-master-biometric', async (req, res) => {
  try {
    const { template, matchedUserId } = req.body;
    const users = await getUsers();
    let adminUser = null;

    if (matchedUserId) {
      const candidateAdm = users.find(u => String(u.id) === String(matchedUserId));
      if (candidateAdm && template) {
        const prints = getUserFingerprints(candidateAdm);
        for (const p of prints) {
          const verifyScore = matchFingerprintTemplates(template, p.template);
          if (verifyScore >= 60) {
            adminUser = candidateAdm;
            break;
          }
        }
      }
    }

    if (!adminUser && template) {
      let bestAdm = null;
      let bestScore = 0;
      const admins = users.filter(u => ((u.rol || '').toLowerCase() === 'administrador' || (u.usuario || '').toLowerCase() === 'admin') && u.estado !== 'Inactivo');
      for (const adm of admins) {
        const prints = getUserFingerprints(adm);
        for (const p of prints) {
          const score = matchFingerprintTemplates(template, p.template);
          if (score > bestScore) {
            bestScore = score;
            bestAdm = adm;
          }
        }
      }
      if (bestAdm && bestScore >= 60) {
        adminUser = bestAdm;
      }
    }

    if (!adminUser) {
      return res.status(401).json({ success: false, message: 'Huella no corresponde a ningún supervisor o administrador autorizado.' });
    }

    const isAdmin = (adminUser.rol || '').toLowerCase() === 'administrador' || (adminUser.usuario || '').toLowerCase() === 'admin';
    if (!isAdmin) {
      return res.status(403).json({
        success: false,
        message: `El usuario "${adminUser.nombre || adminUser.usuario}" no tiene rango de Administrador para autorizar esta acción.`
      });
    }

    if (adminUser.estado === 'Inactivo') {
      return res.status(403).json({ success: false, message: 'El usuario Administrador se encuentra inactivo.' });
    }

    res.json({
      success: true,
      adminToken: issueAdminSessionToken(),
      message: `Autorizado exitosamente por huella de ${adminUser.nombre || adminUser.usuario}.`,
      user: { id: adminUser.id, usuario: adminUser.usuario, nombre: adminUser.nombre, rol: adminUser.rol }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message || 'Error al validar huella Master Pass.' });
  }
});

let lastUsbCheckTime = 0;
let lastUsbCheckResult = false;

function isBiometricUsbDeviceConnected() {
  if (process.platform !== 'win32') return false;
  const now = Date.now();
  // Cache result for 2 seconds to avoid frequent process spawning overhead
  if (now - lastUsbCheckTime < 2000) {
    return lastUsbCheckResult;
  }

  lastUsbCheckTime = now;
  lastUsbCheckResult = false;

  // 1. Direct hardware probe via official Futronic SDK binary (takes < 40ms, 100% accurate, x86 WOW64)
  const exePath = path.join(__dirname, 'futronic_capture.exe');
  if (fs.existsSync(exePath)) {
    try {
      const out = execFileSync(exePath, ['--test'], { cwd: __dirname, timeout: 2000, windowsHide: true }).toString();
      if (out.includes('"connected":true') || out.includes('"success":true')) {
        lastUsbCheckResult = true;
        return true;
      }
    } catch (_) { }
  }

  // 2. Windows PnP check: check Vendor ID VID_1491 which covers all Futronic models (FS80, FS88, FS88H, Biopago)
  try {
    const out = execSync('pnputil /enum-devices /connected', { timeout: 2000, windowsHide: true }).toString();
    if (out.toUpperCase().includes('VID_1491') || out.toUpperCase().includes('FUTRONIC')) {
      lastUsbCheckResult = true;
      return true;
    }
  } catch (_) { }

  // 3. Fallback PowerShell check
  try {
    const out = execSync('powershell -NoProfile -Command "@(Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue | Where-Object { ($_.FriendlyName -like \'*Futronic*\' -or $_.InstanceId -like \'*VID_1491*\') -and $_.Status -eq \'OK\' }).Count"', { timeout: 3000, windowsHide: true }).toString();
    if (parseInt(out.trim(), 10) > 0) {
      lastUsbCheckResult = true;
      return true;
    }
  } catch (_) { }

  return false;
}

// Device status endpoint
app.get('/api/biometric/device-status', async (req, res) => {
  try {
    const isForceCheck = req.query.forceCheck === 'true' || req.query.test === 'true';
    const companyConfig = await getCompanyConfig();
    const bioCfg = companyConfig.biometrico || {
      habilitado: false,
      proveedor: 'FUTRONIC',
      puertoServicio: 8088,
      urlServicio: 'http://127.0.0.1:8088'
    };

    // If disabled in company config AND NOT an explicit connection test, immediately return offline without checking USB hardware
    if (!bioCfg.habilitado && !isForceCheck) {
      return res.json({
        success: true,
        enabled: false,
        config: bioCfg,
        serviceOnline: false,
        detectionMethod: 'DISABLED_BY_CONFIG',
        message: 'Autenticación biométrica deshabilitada en la configuración del comercio.'
      });
    }

    let serviceOnline = false;
    let detectionMethod = 'NONE';

    // 1. First check if physical USB scanner is detected in Windows PnP system or native SDK
    const usbConnected = isBiometricUsbDeviceConnected();
    if (usbConnected) {
      serviceOnline = true;
      detectionMethod = 'WINDOWS_USB_NATIVE';
    }

    // 2. Also check if local vendor bridge service is listening on port (e.g. 8088)
    if (!serviceOnline) {
      try {
        const port = bioCfg.puertoServicio || 8088;
        const tester = new Promise((resolve) => {
          const s = new net.Socket();
          s.setTimeout(350);
          s.once('connect', () => { s.destroy(); resolve(true); });
          s.once('timeout', () => { s.destroy(); resolve(false); });
          s.once('error', () => { s.destroy(); resolve(false); });
          s.connect(port, '127.0.0.1');
        });
        serviceOnline = await tester;
        if (serviceOnline) detectionMethod = 'LOCAL_PORT_SERVICE';
      } catch (_) { }
    }

    res.json({
      success: true,
      enabled: isForceCheck ? true : !!bioCfg.habilitado,
      config: bioCfg,
      serviceOnline,
      detectionMethod,
      message: serviceOnline
        ? `Lector ${bioCfg.proveedor || 'Futronic FS88'} conectado y operativo en Windows.`
        : `Lector biométrico no detectado. Verifique la conexión USB o ingrese con clave.`
    });
  } catch (err) {
    res.json({ success: false, enabled: false, serviceOnline: false, error: err.message });
  }
});

// Hardware Biometric Fingerprint Capture endpoint
let activeCaptureChild = null;

app.post('/api/biometric/capture', async (req, res) => {
  try {
    const { timeout = 7 } = req.body;
    const exePath = path.join(__dirname, 'futronic_capture.exe');
    if (!fs.existsSync(exePath)) {
      return res.status(500).json({ success: false, error: 'Controlador de captura nativo futronic_capture.exe no encontrado.' });
    }

    // Pre-check: Ensure physical USB device is actually plugged in before launching executable
    const isConnected = isBiometricUsbDeviceConnected();
    if (!isConnected) {
      return res.json({ success: false, error: 'Lector biométrico no detectado o desconectado del puerto USB.' });
    }

    // Terminate any previous in-flight capture cleanly so USB device is immediately free
    if (activeCaptureChild && !activeCaptureChild.killed) {
      try {
        activeCaptureChild.kill();
      } catch (_) {}
      activeCaptureChild = null;
      await new Promise(r => setTimeout(r, 150));
    }

    // IMPORTANT: windowsHide: true ensures no CMD/console window pops up on user's screen
    const child = execFile(exePath, [String(timeout)], { cwd: __dirname, timeout: (timeout + 5) * 1000, windowsHide: true }, (error, stdout, stderr) => {
      if (activeCaptureChild === child) activeCaptureChild = null;
      const output = (stdout || '').trim();
      if (!output) {
        return res.json({ success: false, error: error?.message || 'Error durante la captura biométrica.' });
      }
      try {
        const json = JSON.parse(output);
        return res.json(json);
      } catch (parseErr) {
        return res.json({ success: false, error: output });
      }
    });

    activeCaptureChild = child;

    res.on('close', () => {
      if (!res.writableEnded && child && !child.killed) {
        try { child.kill(); } catch (_) {}
      }
      if (activeCaptureChild === child) activeCaptureChild = null;
    });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

// Logout endpoint
app.post('/api/users/logout', (req, res) => {
  const { userId, username, terminal } = req.body;
  cleanExpiredSessions();
  for (const [key, sess] of activeSessions.entries()) {
    const matchUser = (userId && String(sess.userId) === String(userId)) || (username && sess.username.toLowerCase() === String(username).toLowerCase());
    const matchTerminal = !terminal || sess.terminal === terminal;
    if (matchUser && matchTerminal) {
      activeSessions.delete(key);
    }
  }
  res.json({ success: true });
});

// Heartbeat endpoint
app.post('/api/users/heartbeat', async (req, res) => {
  const { userId, username, terminal } = req.body;
  cleanExpiredSessions();

  let userObj = null;
  if (userId || username) {
    const idKey = userId ? String(userId) : '';
    const nameKey = username ? String(username).toLowerCase().trim() : '';

    // Check if admin performed a forced logout (kill session) on this user
    if ((idKey && forcedLogoutUsers.has(idKey)) || (nameKey && forcedLogoutUsers.has(nameKey))) {
      if (idKey) forcedLogoutUsers.delete(idKey);
      if (nameKey) forcedLogoutUsers.delete(nameKey);
      for (const [key, sess] of activeSessions.entries()) {
        if ((idKey && String(sess.userId) === idKey) || (nameKey && sess.username.toLowerCase() === nameKey)) {
          activeSessions.delete(key);
        }
      }
      return res.json({
        success: false,
        sessionClosed: true,
        message: '⚠️ Su sesión ha sido cerrada remotamente por un Administrador.'
      });
    }

    try {
      const allUsers = await getUsers();
      userObj = allUsers.find(u =>
        (userId && String(u.id) === String(userId)) ||
        (username && u.usuario && u.usuario.toLowerCase().trim() === String(username).toLowerCase().trim())
      );

      // Verificación de cierre de turno para este usuario (sin excepción de rol, enviando directo a login)
      const evId = userId ? (userShiftClosureEvents.get(`user_${userId}`) || userShiftClosureEvents.get(`id_${userId}`) || userShiftClosureEvents.get(`user_${parseInt(userId)}`)) : null;
      const evName = username ? userShiftClosureEvents.get(`name_${String(username).toLowerCase().trim()}`) : null;
      const activeEv = evId || evName;
      if (activeEv) {
        const fromTerm = (typeof activeEv === 'object' && activeEv.terminal) ? activeEv.terminal : 'otra estación';
        return res.json({
          success: false,
          sessionClosed: true,
          closingTerminal: fromTerm,
          message: `⚠️ Su turno de caja ha sido cerrado desde la estación "${fromTerm}". Su sesión fue finalizada en todas las terminales.`
        });
      }
    } catch (_) { }
  }

  let found = false;
  for (const [key, sess] of activeSessions.entries()) {
    const matchUser = (userId && String(sess.userId) === String(userId)) || (username && sess.username.toLowerCase() === String(username).toLowerCase());
    const matchTerminal = !terminal || sess.terminal === terminal;
    if (matchUser && matchTerminal) {
      sess.lastHeartbeat = Date.now();
      if (terminal) sess.terminal = terminal;
      activeSessions.set(key, sess);
      found = true;
    }
  }

  // Si la sesión no estaba en memoria (por reinicio del servidor backend o reconexión), la restaura dinámicamente
  if (!found && (userObj || userId || username)) {
    const activeTerm = terminal || 'LOCAL';
    const finalUserId = userObj ? userObj.id : (userId || '1');
    const finalUsername = userObj ? userObj.usuario : (username || 'usuario');
    const finalNombre = userObj ? (userObj.nombre || userObj.usuario) : finalUsername;
    const finalRol = userObj ? userObj.rol : 'Usuario';
    const sessionKey = `${finalUserId}_${activeTerm}`;

    activeSessions.set(sessionKey, {
      userId: finalUserId,
      username: finalUsername,
      nombre: finalNombre,
      rol: finalRol,
      terminal: activeTerm,
      loginTime: new Date().toISOString(),
      lastHeartbeat: Date.now()
    });
  }

  res.json({ success: true });
});

// Get active sessions list (for Admin)
app.get('/api/users/active-sessions', (req, res) => {
  cleanExpiredSessions();
  res.json(Array.from(activeSessions.values()));
});

// Force disconnect user session (release network lock - Admin action)
app.delete('/api/users/active-sessions/:target', (req, res) => {
  const target = req.params.target;
  cleanExpiredSessions();
  for (const [key, sess] of activeSessions.entries()) {
    if (String(key) === String(target) || String(sess.userId) === String(target) || sess.username.toLowerCase() === String(target).toLowerCase() || sess.terminal === target) {
      activeSessions.delete(key);
    }
  }
  res.json({ success: true });
});

// Force logout user (kill session remotely - Admin action)
app.post('/api/users/force-logout/:target', (req, res) => {
  const target = String(req.params.target).toLowerCase().trim();
  cleanExpiredSessions();

  for (const [key, sess] of activeSessions.entries()) {
    const matchId = String(sess.userId).toLowerCase() === target;
    const matchName = String(sess.username).toLowerCase() === target;
    const matchKey = String(key).toLowerCase() === target;
    const matchTerm = String(sess.terminal).toLowerCase() === target;

    if (matchId || matchName || matchKey || matchTerm) {
      activeSessions.delete(key);
      if (sess.userId) forcedLogoutUsers.set(String(sess.userId), Date.now());
      if (sess.username) forcedLogoutUsers.set(String(sess.username).toLowerCase().trim(), Date.now());
    }
  }
  // Register target identifier in forcedLogoutUsers map
  forcedLogoutUsers.set(target, Date.now());

  res.json({ success: true });
});

app.post('/api/users', async (req, res) => {
  try {
    const incomingPrints = [];
    if (Array.isArray(req.body.huellas)) {
      for (const h of req.body.huellas) {
        if (h && typeof h.template === 'string' && h.template.trim().length > 0) {
          incomingPrints.push(h);
        }
      }
    }
    if (incomingPrints.length === 0 && req.body.huella_template && typeof req.body.huella_template === 'string' && req.body.huella_template.trim().length > 0) {
      incomingPrints.push({
        dedo: req.body.huella_dedo || 'Índice Derecho',
        template: req.body.huella_template
      });
    }

    if (incomingPrints.length > 0) {
      const allUsers = await getUsers();
      for (const print of incomingPrints) {
        for (const u of allUsers) {
          const otherPrints = getUserFingerprints(u);
          for (const op of otherPrints) {
            const score = matchFingerprintTemplates(print.template, op.template);
            if (score >= 60) {
              return res.status(400).json({
                error: `Conflicto biométrico: La huella seleccionada (${print.dedo || 'Dedo'}) ya se encuentra asignada al usuario "${u.nombre}" (@${u.usuario}) en su "${op.dedo || 'huella'}". No se permite duplicidad de huellas.`
              });
            }
          }
        }
      }
    }
    const saved = await saveUser(req.body);
    res.json(saved);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/users/:id', async (req, res) => {
  try {
    const targetId = String(req.params.id);
    const incomingPrints = [];
    if (Array.isArray(req.body.huellas)) {
      for (const h of req.body.huellas) {
        if (h && typeof h.template === 'string' && h.template.trim().length > 0) {
          incomingPrints.push(h);
        }
      }
    }
    if (incomingPrints.length === 0 && req.body.huella_template && typeof req.body.huella_template === 'string' && req.body.huella_template.trim().length > 0) {
      incomingPrints.push({
        dedo: req.body.huella_dedo || 'Índice Derecho',
        template: req.body.huella_template
      });
    }

    if (incomingPrints.length > 0) {
      const allUsers = await getUsers();
      for (const print of incomingPrints) {
        for (const u of allUsers) {
          if (String(u.id) === targetId) continue;
          const otherPrints = getUserFingerprints(u);
          for (const op of otherPrints) {
            const score = matchFingerprintTemplates(print.template, op.template);
            if (score >= 60) {
              return res.status(400).json({
                error: `Conflicto biométrico: La huella seleccionada (${print.dedo || 'Dedo'}) ya se encuentra asignada al usuario "${u.nombre}" (@${u.usuario}) en su "${op.dedo || 'huella'}". No se permite duplicidad de huellas.`
              });
            }
          }
        }
      }
    }
    const updated = await updateUser(req.params.id, req.body);
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/users/:id', async (req, res) => {
  try {
    const success = await deleteUser(req.params.id);
    res.json({ success });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ROLE CRUD ENDPOINTS
app.get('/api/roles', async (req, res) => {
  try {
    const roles = await getRoles();
    res.json(roles);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/roles', async (req, res) => {
  try {
    const saved = await saveRole(req.body);
    res.json(saved);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/roles/:id', async (req, res) => {
  try {
    const updated = await updateRole(req.params.id, req.body);
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/roles/:id', async (req, res) => {
  try {
    const success = await deleteRole(req.params.id);
    res.json({ success });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Registra operaciones de cambio de divisas y venta de efectivo con comisiones
app.post('/api/cajas/divisas-operaciones', async (req, res) => {
  try {
    const op = req.body;
    console.log(`[Divisas/Efectivo] Registrando operación ${op?.tipo_operacion}:`, op);
    const file = path.join(__dirname, 'data', 'divisas_operaciones.json');
    let list = [];
    if (fs.existsSync(file)) {
      try {
        list = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch (e) {
        list = [];
      }
    }
    const newOp = {
      id: Date.now(),
      timestamp: Date.now(),
      ...op
    };
    list.push(newOp);
    fs.writeFileSync(file, JSON.stringify(list, null, 2), 'utf8');
    res.json({ success: true, operation: newOp });
  } catch (err) {
    console.error('Error registrando divisas-operaciones:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/cajas/divisas-operaciones', async (req, res) => {
  try {
    const file = path.join(__dirname, 'data', 'divisas_operaciones.json');
    let list = [];
    if (fs.existsSync(file)) {
      try {
        list = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch (e) {
        list = [];
      }
    }
    res.json(list);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DATABASE ADMINISTRATION ENDPOINTS
app.post('/api/db/wipe', async (req, res) => {
  try {
    const success = await wipeDatabase(req.body);
    res.json({ success });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/db/backup', async (req, res) => {
  try {
    const backup = await backupDatabase();
    // Return file attachment or JSON
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename=winterpos_backup_${Date.now()}.json`);
    res.json(backup);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/db/restore', async (req, res) => {
  try {
    const success = await restoreDatabase(req.body);
    res.json({ success });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/db/sync-sales-from-json', async (req, res) => {
  try {
    const existingSales = readJsonFile('sales.json', []);
    const existingCierres = readJsonFile('cierres.json', []);
    const existingAbonos = readJsonFile('abonos.json', []);
    const existingMovements = readJsonFile('movements.json', []);
    let countC = 0, countS = 0, countM = 0;
    if (existingCierres.length > 0) {
      await restoreCierresToPostgres(existingCierres);
      countC = existingCierres.length;
    }
    if (existingSales.length > 0) {
      await restoreSalesToPostgres(existingSales);
      countS = existingSales.length;
    }
    if (existingAbonos.length > 0) {
      await restoreAbonosToPostgres(existingAbonos);
    }
    if (existingMovements.length > 0) {
      await restoreMovementsToPostgres(existingMovements);
      countM = existingMovements.length;
    }
    res.json({ success: true, message: `Sincronizadas ${countS} ventas, ${countC} cierres y ${countM} movimientos de Kardex a PostgreSQL.`, countS, countC, countM });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/db/backup/schedule', async (req, res) => {
  try {
    const defaultDir = path.resolve('./data/backups');
    const sched = readJsonFile('backup_schedule.json', {
      schedule: 'Diario',
      hour: '02:00',
      hour2: '14:00',
      backupDir: defaultDir,
      lastBackup: ''
    });
    if (!sched.backupDir) sched.backupDir = defaultDir;
    if (!sched.hour) sched.hour = '02:00';
    if (!sched.hour2) sched.hour2 = '14:00';
    res.json({ ...sched, defaultBackupDir: defaultDir });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/db/backup/schedule', async (req, res) => {
  try {
    const { schedule, hour, hour2, specificDate, backupDir } = req.body;
    const defaultDir = path.resolve('./data/backups');
    const sched = readJsonFile('backup_schedule.json', { schedule: 'Diario', hour: '02:00', hour2: '14:00', lastBackup: '' });

    if (schedule !== undefined) sched.schedule = schedule;
    if (hour !== undefined) sched.hour = hour;
    if (hour2 !== undefined) sched.hour2 = hour2;
    if (specificDate !== undefined) sched.specificDate = specificDate;
    if (backupDir !== undefined) sched.backupDir = backupDir.trim() || defaultDir;

    const targetDir = sched.backupDir || defaultDir;
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    writeJsonFile('backup_schedule.json', sched);
    setTimeout(runBackupTask, 500);
    res.json({ success: true, config: sched });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// AUTOMATIC BACKGROUND BACKUP SCHEDULER
const BACKUPS_DIR = path.resolve('./data/backups');
if (!fs.existsSync(BACKUPS_DIR)) {
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
}

let isBackupRunning = false;

async function runBackupTask() {
  if (isBackupRunning) return;
  try {
    const defaultDir = path.resolve('./data/backups');
    const sched = readJsonFile('backup_schedule.json', {
      schedule: 'Diario',
      hour: '02:00',
      hour2: '14:00',
      lastBackup: '',
      backupDir: defaultDir
    });

    if (!sched || sched.schedule === 'Desactivado') return;

    const now = new Date();
    const currentHour = String(now.getHours()).padStart(2, '0');
    const currentMinute = String(now.getMinutes()).padStart(2, '0');
    const currentTimeStr = `${currentHour}:${currentMinute}`;

    // Fecha local YYYY-MM-DD
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const todayStr = `${year}-${month}-${day}`;

    // Hora programada (por defecto 02:00)
    const targetHourStr = (sched.hour && sched.hour.includes(':')) ? sched.hour.trim() : '02:00';
    const [tH, tM] = targetHourStr.split(':').map(val => parseInt(val, 10) || 0);
    const targetTimeToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), tH, tM, 0, 0);

    const lastBackupTime = sched.lastBackup ? new Date(sched.lastBackup) : null;
    const hasRunSinceTarget = lastBackupTime && !isNaN(lastBackupTime.getTime()) && lastBackupTime.getTime() >= targetTimeToday.getTime();
    const diffHours = lastBackupTime && !isNaN(lastBackupTime.getTime()) ? (now.getTime() - lastBackupTime.getTime()) / (1000 * 60 * 60) : 999999;

    let shouldBackup = false;
    let executedHourTarget = targetHourStr;

    if (sched.schedule === '2VecesAlDia' || sched.schedule === 'DosVecesAlDia') {
      const h1Str = (sched.hour && sched.hour.includes(':')) ? sched.hour.trim() : '02:00';
      const h2Str = (sched.hour2 && sched.hour2.includes(':')) ? sched.hour2.trim() : '14:00';

      const [h1H, h1M] = h1Str.split(':').map(val => parseInt(val, 10) || 0);
      const [h2H, h2M] = h2Str.split(':').map(val => parseInt(val, 10) || 0);

      const t1 = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h1H, h1M, 0, 0);
      const t2 = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h2H, h2M, 0, 0);

      const [tEarly, tLate] = t1.getTime() <= t2.getTime() ? [t1, t2] : [t2, t1];
      const earlyStr = t1.getTime() <= t2.getTime() ? h1Str : h2Str;
      const lateStr = t1.getTime() <= t2.getTime() ? h2Str : h1Str;

      const hasRunSinceEarly = lastBackupTime && !isNaN(lastBackupTime.getTime()) && lastBackupTime.getTime() >= tEarly.getTime();
      const hasRunSinceLate = lastBackupTime && !isNaN(lastBackupTime.getTime()) && lastBackupTime.getTime() >= tLate.getTime();

      if (now.getTime() >= tLate.getTime()) {
        if (!hasRunSinceLate) {
          shouldBackup = true;
          executedHourTarget = lateStr;
        }
      } else if (now.getTime() >= tEarly.getTime()) {
        if (!hasRunSinceEarly) {
          shouldBackup = true;
          executedHourTarget = earlyStr;
        }
      }
    } else if (sched.schedule === 'Diario') {
      // Si ya es o pasó la hora programada hoy y todavía NO se ha ejecutado el respaldo correspondiente a hoy
      if (now.getTime() >= targetTimeToday.getTime() && !hasRunSinceTarget) {
        shouldBackup = true;
      }
    } else if (sched.schedule === 'Semanal') {
      const isSunday = now.getDay() === 0;
      if (isSunday && now.getTime() >= targetTimeToday.getTime() && !hasRunSinceTarget) {
        shouldBackup = true;
      } else if (diffHours >= 24 * 7 && now.getTime() >= targetTimeToday.getTime()) {
        shouldBackup = true;
      }
    } else if (sched.schedule === 'Mensual') {
      const tomorrow = new Date(now);
      tomorrow.setDate(now.getDate() + 1);
      const isLastDayOfMonth = tomorrow.getDate() === 1;
      if (isLastDayOfMonth && now.getTime() >= targetTimeToday.getTime() && !hasRunSinceTarget) {
        shouldBackup = true;
      } else if (diffHours >= 24 * 30 && now.getTime() >= targetTimeToday.getTime()) {
        shouldBackup = true;
      }
    } else if (sched.schedule === 'Especifico') {
      if (sched.specificDate && sched.specificDate === todayStr && now.getTime() >= targetTimeToday.getTime() && !hasRunSinceTarget) {
        shouldBackup = true;
      }
    }

    if (shouldBackup) {
      isBackupRunning = true;
      const saveDir = sched.backupDir || defaultDir;
      if (!fs.existsSync(saveDir)) {
        fs.mkdirSync(saveDir, { recursive: true });
      }

      console.log(`⏱️ [Backups] Iniciando copia de seguridad programada (${sched.schedule} - hora ${executedHourTarget}) en "${saveDir}"...`);
      const backupData = await backupDatabase();
      const timeHMS = `${currentHour}-${currentMinute}-${String(now.getSeconds()).padStart(2, '0')}`;
      const fileName = `backup_auto_${todayStr}_${timeHMS}.json`;
      const fullPath = path.join(saveDir, fileName);
      fs.writeFileSync(fullPath, JSON.stringify(backupData, null, 2), 'utf8');

      sched.lastBackup = now.toISOString();
      if (sched.schedule === 'Especifico') {
        sched.schedule = 'Desactivado'; // Auto-desactivar respaldo único completado
      }
      writeJsonFile('backup_schedule.json', sched);
      console.log(`✅ [Backups] Backup local automático guardado: ${fullPath}`);

      // Sincronización automática con Google Drive en la nube si está habilitada
      try {
        const dConfig = await getDriveConfig();
        if (dConfig && dConfig.enabled) {
          console.log(`☁️ [Backups] Sincronizando respaldo automático con Google Drive (${dConfig.method || 'WEBHOOK'})...`);
          const driveRes = await uploadBackupToGoogleDrive(backupData, fileName, dConfig);
          console.log(`✅ [Backups] Google Drive sincronizado exitosamente: ${driveRes?.message || 'OK'}`);
        } else {
          console.log('ℹ️ [Backups] Google Drive no sincronizado automáticamente: la opción Cloud está inactiva o deshabilitada.');
        }
      } catch (gErr) {
        console.warn('⚠️ [Backups] Error en subida automática a Google Drive:', gErr.message);
      }
    }
  } catch (err) {
    console.error('⚠️ [Backups] Error en ciclo de backup automático:', err.message);
  } finally {
    isBackupRunning = false;
  }
}

// Verificación continua solo en Servidor Central (no en Cajas Secundarias LAN)
if (!isSecondaryTerminal) {
  setInterval(runBackupTask, 20 * 1000);
  setTimeout(runBackupTask, 10000);
}

app.all('/api/db/backup/run-scheduler-check', async (req, res) => {
  try {
    await runBackupTask();
    const sched = readJsonFile('backup_schedule.json', {});
    res.json({ success: true, sched });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// GOOGLE DRIVE BACKUP ENDPOINTS
// ==========================================
app.get('/api/backup/gdrive-config', async (req, res) => {
  try {
    const config = await getDriveConfig();
    res.json(config);
  } catch (err) {
    console.error('Error en GET /api/backup/gdrive-config:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/backup/gdrive-config', async (req, res) => {
  try {
    const saved = await saveDriveConfig(req.body);
    res.json(saved);
  } catch (err) {
    console.error('Error en POST /api/backup/gdrive-config:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/backup/gdrive-test', async (req, res) => {
  try {
    const testConfig = req.body && Object.keys(req.body).length > 0 ? req.body : null;
    const testData = { test: true, app: 'WinterPOS', date: new Date().toISOString() };
    const result = await uploadBackupToGoogleDrive(testData, `winterpos_test_ping_${Date.now()}.json`, testConfig);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/backup/gdrive-sync', async (req, res) => {
  try {
    const backup = await backupDatabase();
    const dNow = new Date();
    const hms = `${String(dNow.getHours()).padStart(2, '0')}-${String(dNow.getMinutes()).padStart(2, '0')}-${String(dNow.getSeconds()).padStart(2, '0')}`;
    const fileName = `winterpos_manual_${dNow.toISOString().split('T')[0]}_${hms}.json`;
    const result = await uploadBackupToGoogleDrive(backup, fileName);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Reenvío transparente de peticiones de WhatsApp al Servidor Central si se ejecuta en una Terminal Secundaria
if (isSecondaryTerminal && centralServerHost) {
  const forwardWhatsAppToCentral = async (req, res) => {
    try {
      const targetUrl = `http://${centralServerHost}:${PORT}${req.originalUrl}`;
      const options = {
        method: req.method,
        headers: {
          'Content-Type': req.headers['content-type'] || 'application/json',
          'Accept': 'application/json'
        },
        signal: AbortSignal.timeout(35000)
      };
      if (['POST', 'PUT', 'PATCH'].includes(req.method.toUpperCase()) && req.body) {
        options.body = JSON.stringify(req.body);
      }
      const remoteRes = await fetch(targetUrl, options);
      const data = await remoteRes.json().catch(() => ({}));
      return res.status(remoteRes.status).json(data);
    } catch (fwdErr) {
      console.error(`[Caja Secundaria] Error al reenviar petición de WhatsApp al Servidor Central (${centralServerHost}):`, fwdErr.message);
      return res.status(502).json({
        error: `No se pudo comunicar con el servicio de WhatsApp en el Servidor Central (${centralServerHost}). Verifique que el servidor principal esté encendido y conectado a la red.`,
        details: fwdErr.message
      });
    }
  };

  app.all(['/api/whatsapp', '/api/whatsapp/*', '/api/manager/whatsapp-report-now', '/api/documentos-empresa/notificar-whatsapp'], forwardWhatsAppToCentral);
}

// WHATSAPP INTEGRATION ENDPOINTS
app.get('/api/whatsapp/status', async (req, res) => {
  try {
    const status = await getWhatsAppStatus();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/whatsapp/install-chromium', async (req, res) => {
  console.log('[WhatsApp] Petición recibida para verificar o instalar Chromium para Puppeteer...');
  try {
    const currentStatus = await getWhatsAppStatus();

    // Si Google Chrome o Edge ya existe físicamente en el equipo, no necesitamos descargar Puppeteer por npm
    if (currentStatus.detectedChromePath) {
      console.log('[WhatsApp] Chrome ya está instalado en:', currentStatus.detectedChromePath);
      await unlockWhatsAppSession();
      return res.json({
        success: true,
        message: `Google Chrome ya está instalado en el equipo (${currentStatus.detectedChromePath}). El servicio de WhatsApp se reinició y la auto-reconexión por red está activa.`,
        detectedPath: currentStatus.detectedChromePath
      });
    }

    const { exec } = await import('child_process');
    exec('npx puppeteer install', async (error, stdout, stderr) => {
      try {
        await initWhatsAppClient();
        const postStatus = await getWhatsAppStatus();

        if (postStatus.isMock && !postStatus.detectedChromePath) {
          console.warn('[WhatsApp] La instalación no logró encontrar o descargar Chrome.');
          const detailMsg = postStatus.lastError || (error ? error.message : stderr) || 'Error desconocido';
          return res.status(400).json({
            success: false,
            error: 'No se encontró Google Chrome en la ruta predeterminada (C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe) ni se pudo descargar.',
            details: detailMsg
          });
        }

        res.json({
          success: true,
          message: 'Google Chrome / Puppeteer configurado y listo. Conexión de WhatsApp inicializada.',
          output: stdout
        });
      } catch (initErr) {
        res.status(500).json({ success: false, error: `Error al reiniciar WhatsApp: ${initErr.message}` });
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/whatsapp/config', async (req, res) => {
  try {
    const saved = await saveWhatsAppConfig(req.body);
    res.json(saved);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/whatsapp/unlock-session', async (req, res) => {
  try {
    const result = await unlockWhatsAppSession();
    res.json(result);
  } catch (err) {
    console.error('Error al desbloquear sesión de WhatsApp:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/whatsapp/reset-session', async (req, res) => {
  try {
    const result = await resetWhatsAppSession();
    res.json(result);
  } catch (err) {
    console.error('Error al resetear sesión de WhatsApp:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/whatsapp/logout', async (req, res) => {
  try {
    const result = await logoutWhatsAppSession();
    res.json(result);
  } catch (err) {
    console.error('Error al cerrar sesión de WhatsApp:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/whatsapp/restart', async (req, res) => {
  try {
    const result = await unlockWhatsAppSession();
    res.json(result);
  } catch (err) {
    console.error('Error al reiniciar WhatsApp:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post(['/api/whatsapp/send-cierre', '/api/whatsapp/send-report'], async (req, res) => {
  try {
    const { imageBase64, textSummary } = req.body;
    if (!imageBase64 && !textSummary) {
      return res.status(400).json({ error: 'Se requiere una imagen o un mensaje de texto para enviar por WhatsApp.' });
    }
    const result = await sendCierreReport(imageBase64 || '', textSummary || 'Reporte de Sistema');
    res.json(result);
  } catch (err) {
    console.error('Error en /api/whatsapp/send-report:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post(['/api/whatsapp/send-direct', '/api/whatsapp/send-single'], async (req, res) => {
  try {
    const { phone, textMessage, text, imageBase64 } = req.body;
    const targetMsg = textMessage || text;
    if (!phone || !targetMsg) {
      return res.status(400).json({ error: 'Se requieren el número de teléfono y el mensaje para enviar.' });
    }
    const result = await sendDirectWhatsAppMessage(phone, targetMsg, imageBase64);
    res.json(result);
  } catch (err) {
    console.error('Error en /api/whatsapp/send-direct:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// -------------------------------------------------------------
// MASTER PASS & INVERSIONES DE ACCIONISTAS ENDPOINTS
// -------------------------------------------------------------
app.get('/api/config/master-pass', async (req, res) => {
  try {
    const masterPass = await getMasterPass();
    res.json({ configured: true, masterPass });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/config/master-pass', async (req, res) => {
  try {
    const { currentPass, newPass } = req.body;
    const isValid = await verifyMasterPass(currentPass);
    if (!isValid) {
      return res.status(401).json({ success: false, message: 'La clave Master Pass actual es incorrecta.' });
    }
    if (!newPass || String(newPass).trim().length === 0) {
      return res.status(400).json({ success: false, message: 'La nueva clave Master Pass no puede estar vacía.' });
    }
    await saveMasterPass(String(newPass).trim());
    res.json({ success: true, message: 'Clave Master Pass actualizada exitosamente.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message || 'Error al actualizar clave en el servidor.', error: err.message });
  }
});

app.post('/api/config/verify-master-pass', async (req, res) => {
  try {
    const { masterPass } = req.body;
    const isValid = await verifyMasterPass(masterPass);
    if (isValid) {
      res.json({ success: true, adminToken: issueAdminSessionToken(), message: 'Clave Master Pass autorizada.' });
    } else {
      res.status(401).json({ success: false, message: 'Clave Master Pass incorrecta.' });
    }
  } catch (err) {
    res.status(500).json({ success: false, message: err.message || 'Error al verificar la clave.', error: err.message });
  }
});

// ACCIONISTAS REST API
app.get('/api/inversiones/accionistas', async (req, res) => {
  try {
    const accionistas = await getAccionistas();
    res.json(accionistas);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/inversiones/accionistas', async (req, res) => {
  try {
    const data = req.body;
    if (!data.nombre || !data.nombre.trim()) {
      return res.status(400).json({ error: 'El nombre del accionista es requerido.' });
    }
    const saved = await saveAccionista(data);
    res.json(saved);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/inversiones/accionistas/:id', async (req, res) => {
  try {
    const { id } = req.params;
    await deleteAccionista(id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// INVERSIONES REST API
app.get('/api/inversiones', async (req, res) => {
  try {
    const inversiones = await getInversiones();
    res.json(inversiones);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/inversiones', async (req, res) => {
  try {
    const data = req.body;
    if (!data.accionista_id || !data.fecha || data.monto_usd === undefined) {
      return res.status(400).json({ error: 'Accionista, fecha y monto son requeridos.' });
    }
    const saved = await saveInversion(data);
    res.json(saved);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/inversiones/:id', async (req, res) => {
  try {
    const { id } = req.params;
    await deleteInversion(id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GASTOS OPERATIVOS REST API
app.get('/api/gastos', async (req, res) => {
  try {
    const gastos = await getGastosOperativos();
    res.json(gastos);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/gastos', async (req, res) => {
  try {
    const data = req.body;
    if (!data.concepto || data.monto_usd === undefined) {
      return res.status(400).json({ error: 'Concepto y monto son requeridos.' });
    }
    const saved = await saveGastoOperativo(data);
    res.json(saved);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/gastos/:id', async (req, res) => {
  try {
    const { id } = req.params;
    await deleteGastoOperativo(id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// -------------------------------------------------------------
// PROVEEDORES & COMPRAS & CXP REST API ENDPOINTS
// -------------------------------------------------------------
app.get('/api/proveedores', async (req, res) => {
  try {
    const proveedores = await getProveedores();
    res.json(proveedores);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/proveedores', async (req, res) => {
  try {
    const data = req.body;
    if (!data.rif || !data.razon_social) {
      return res.status(400).json({ error: 'RIF y Razón Social son requeridos para registrar el proveedor.' });
    }
    const saved = await saveProveedor(data);
    res.json(saved);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/proveedores/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const data = { ...req.body, id };
    const saved = await saveProveedor(data);
    res.json(saved);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/proveedores/:id', async (req, res) => {
  try {
    const { id } = req.params;
    await deleteProveedor(id);
    res.json({ success: true, message: 'Proveedor eliminado exitosamente.' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// COMPRAS REST API
app.get('/api/compras', async (req, res) => {
  try {
    const compras = await getCompras();
    res.json(compras);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/compras', async (req, res) => {
  try {
    const data = req.body;
    if (!data.proveedor_id || !data.numero_factura) {
      return res.status(400).json({ error: 'Proveedor y Número de Factura son requeridos.' });
    }
    if (!Array.isArray(data.items) || data.items.length === 0) {
      return res.status(400).json({ error: 'Debe ingresar al menos un producto a la recepción de compra.' });
    }
    const saved = await saveCompra(data);
    res.json(saved);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PAGOS / ABONOS A PROVEEDORES (CXP) REST API
app.get(['/api/cxp/pagos', '/api/proveedores/pagos'], async (req, res) => {
  try {
    const proveedorId = req.query.proveedor_id || null;
    const pagos = await getPagosProveedores(proveedorId);
    res.json(pagos);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post(['/api/cxp/abonos', '/api/cxp/pagos', '/api/proveedores/abonos'], async (req, res) => {
  try {
    const data = req.body;
    if (!data.proveedor_id || (!data.monto_usd && !data.monto_ves)) {
      return res.status(400).json({ error: 'Proveedor y monto de pago/abono son requeridos.' });
    }
    const saved = await savePagoProveedor(data);
    res.json(saved);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// COTIZACIONES DE PROVEEDORES REST API
app.get('/api/cotizaciones-proveedores', async (req, res) => {
  try {
    const cotizaciones = await getCotizacionesProveedores();
    res.json(cotizaciones);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/cotizaciones-proveedores', async (req, res) => {
  try {
    const data = req.body;
    if (!data.proveedor_id) {
      return res.status(400).json({ error: 'Proveedor es requerido para registrar la cotización.' });
    }
    const saved = await saveCotizacionProveedor(data);
    res.json(saved);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/cotizaciones-proveedores/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const data = { ...req.body, id };
    const saved = await saveCotizacionProveedor(data);
    res.json(saved);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/cotizaciones-proveedores/:id', async (req, res) => {
  try {
    const { id } = req.params;
    await deleteCotizacionProveedor(id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// AI PRODUCT IMAGES ENDPOINTS
// ==========================================

app.post('/api/ai/generate-product-image', async (req, res) => {
  try {
    const { description, category, barcode, saveLocal } = req.body || {};
    const result = await generateProductImage(description, category, barcode, saveLocal !== false);
    res.json(result);
  } catch (err) {
    console.error('Error generando imagen con IA:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Manual Image Upload from PC (Base64 file)
app.post('/api/ai/upload-product-image', (req, res) => {
  try {
    const { imageBase64, filename } = req.body || {};
    if (!imageBase64) {
      return res.status(400).json({ success: false, error: 'imageBase64 es requerido.' });
    }
    const result = saveUploadedImageBase64(imageBase64, filename || 'product.jpg');
    res.json(result);
  } catch (err) {
    console.error('Error subiendo imagen:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Bulk AI Image Generation for multiple products
app.post('/api/ai/generate-bulk-images', async (req, res) => {
  try {
    const { products: itemsToProcess } = req.body || {};
    if (!Array.isArray(itemsToProcess) || itemsToProcess.length === 0) {
      return res.status(400).json({ success: false, error: 'Lista de productos requerida.' });
    }

    const results = [];
    // Process items sequentially with intelligent multi-tier barcode & text lookup
    for (const item of itemsToProcess) {
      try {
        const genRes = await generateProductImage(item.description, item.category, item.barcode, true);
        results.push({
          id: item.id,
          description: item.description,
          barcode: item.barcode,
          imageUrl: genRes.imageUrl,
          source: genRes.source,
          success: genRes.success
        });
      } catch (err) {
        results.push({
          id: item.id,
          description: item.description,
          barcode: item.barcode,
          imageUrl: '',
          success: false,
          error: err.message
        });
      }
    }

    res.json({ success: true, count: results.length, results });
  } catch (err) {
    console.error('Error en generación masiva:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ==========================================
// MANAGER MOBILE DASHBOARD & KPIS ENDPOINTS
// ==========================================
app.get('/api/manager/kpis', async (req, res) => {
  try {
    const { desde, hasta } = req.query;
    const kpis = await getManagerKPIs(desde || null, hasta || null);
    res.json(kpis);
  } catch (err) {
    console.error('Error en /api/manager/kpis:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/manager/cajas-live', async (req, res) => {
  try {
    const data = await getManagerCajasLive();
    res.json(data);
  } catch (err) {
    console.error('Error en /api/manager/cajas-live:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/manager/cajas-resumen', async (req, res) => {
  try {
    const { desde, hasta } = req.query;
    const data = await getManagerCajasResumen(desde || null, hasta || null);
    res.json(data);
  } catch (err) {
    console.error('Error en /api/manager/cajas-resumen:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/manager/inventory-alerts', async (req, res) => {
  try {
    const data = await getManagerInventoryAlerts();
    res.json(data);
  } catch (err) {
    console.error('Error en /api/manager/inventory-alerts:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/manager/financial-summary', async (req, res) => {
  try {
    const data = await getManagerFinancialSummary();
    res.json(data);
  } catch (err) {
    console.error('Error en /api/manager/financial-summary:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/manager/client-history/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { cedula_rif } = req.query;
    const data = await getManagerClientHistory(clientId, cedula_rif || '');
    res.json(data);
  } catch (err) {
    console.error('Error en /api/manager/client-history:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/manager/whatsapp-report-now', async (req, res) => {
  try {
    const { desde, hasta } = req.body || {};
    const kpis = await getManagerKPIs(desde || null, hasta || null);
    const periodLabel = kpis.dateRange?.isToday
      ? kpis.today
      : `${kpis.dateRange?.desde} al ${kpis.dateRange?.hasta}`;
    const text = `📊 *RESUMEN GERENCIAL*\n🏢 *${kpis.company.name}*\n📅 Período: ${periodLabel}\n\n💵 *Ventas Totales:* $${kpis.kpis.totalVentasUSD} (${kpis.kpis.totalVentasVES} Bs)\n📈 *Utilidad Estimada:* $${kpis.kpis.utilidadBrutaUSD} (${kpis.kpis.margenPorcentaje}%)\n🎫 *Tickets Emitidos:* ${kpis.kpis.totalTickets} (Promedio: $${kpis.kpis.ticketPromedioUSD})\n🏪 *Cajas Abiertas:* ${kpis.kpis.cajasAbiertasCount} | *Cerradas:* ${kpis.kpis.cajasCerradasPeriodoCount || 0}\n💳 *CxC Clientes:* $${kpis.kpis.totalCxC_USD}\n\n_Generado automáticamente desde WinterPos Mobile Executive_`;
    const sendRes = await sendCierreReport('', text);
    res.json({ success: true, message: 'Reporte gerencial enviado exitosamente a WhatsApp', sendRes });
  } catch (err) {
    console.error('Error enviando reporte gerencial a WhatsApp:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// SPA fallback for non-API routes
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api')) return next();
  const indexPath = path.join(distPath, 'index.html');
  if (fs.existsSync(indexPath)) {
    return res.sendFile(indexPath);
  }
  res.status(404).send('WinterPos API backend running. Frontend dist build not found.');
});

// JSON fallback for any unhandled /api/* routes (prevents HTML 404 responses for API calls)
app.use('/api/*', (req, res) => {
  res.status(404).json({ error: `Ruta API no encontrada: ${req.method} ${req.originalUrl}. Verifique la versión instalada.` });
});

// Helper: Auto-free port if occupied by a previous node process on startup
function freePortIfOccupied(port) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', async (err) => {
      if (err.code === 'EADDRINUSE') {
        console.log(`⚠️ Puerto ${port} en uso. Liberando proceso previo automáticamente...`);
        try {
          if (process.platform === 'win32') {
            const output = execSync(`netstat -ano | findstr :${port}`, { windowsHide: true }).toString();
            const lines = output.trim().split('\n');
            const pids = new Set();
            for (const line of lines) {
              const parts = line.trim().split(/\s+/);
              if (parts.length >= 5 && parts[1].includes(`:${port}`)) {
                const pid = parseInt(parts[4], 10);
                if (pid && pid !== process.pid) pids.add(pid);
              }
            }
            for (const pid of pids) {
              try {
                execSync(`taskkill /F /PID ${pid}`, { windowsHide: true });
                console.log(`✅ Proceso anterior (${pid}) liberado del puerto ${port}.`);
              } catch (_) { }
            }
            if (pids.size > 0) {
              await new Promise(r => setTimeout(r, 500));
            }
          }
        } catch (e) {
          console.warn(`Advertencia al liberar puerto ${port}:`, e.message);
        }
      }
      resolve();
    });
    tester.once('listening', () => {
      tester.close(() => resolve());
    });
    tester.listen(port);
  });
}

// Start Server with Auto-Port Freeing
freePortIfOccupied(PORT).then(() => {
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 Servidor API de WinterPosAL corriendo en http://localhost:${PORT}`);
    console.log(`Expuesto en red LAN para recibir conexiones de otras terminales.`);

    if (!isSecondaryTerminal) {
      // Auto-sincronizar copias de respaldo JSON a PostgreSQL si la BD se encuentra vacía o faltan movimientos de Kardex
      setTimeout(() => {
        syncJsonBackupsToPostgresIfEmpty();
      }, 2000);

      // Initialize WhatsApp connection in background after startup (non-blocking for UI)
      setTimeout(() => {
        initWhatsAppClient();
      }, 6000);

      // Auto-iniciar túnel silencioso de Pago Móvil en segundo plano si fue habilitado por el administrador
      setTimeout(() => {
        autoStartPagoMovilTunnelIfEnabled();
      }, 4000);
    } else {
      console.log('💻 [Caja Secundaria LAN] Terminal cliente iniciada sin servicios centrales de servidor (WhatsApp/Backups/Sync central delegados al Servidor).');
    }
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`ℹ️ [WinterPos] El puerto ${PORT} ya está activo y atendiendo el sistema.`);
    } else {
      console.error('Error en el servidor HTTP:', err.message);
    }
  });
});
