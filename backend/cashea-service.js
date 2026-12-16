// WinterPos - Cashea Service (BNPL Multi-Merchant Configurable Integration)
// Supports both Assisted Mode (no API keys required) and Direct API / Web Checkout SDK Mode

export const CASHEA_LEVELS = {
  nivel1: { id: 'nivel1', name: 'Nivel 1 (Inicial 60%)', inicialPct: 60, cuotasQty: 3 },
  nivel2: { id: 'nivel2', name: 'Nivel 2 (Inicial 50%)', inicialPct: 50, cuotasQty: 3 },
  nivel3: { id: 'nivel3', name: 'Nivel 3, 4 y 5 (Inicial 40%)', inicialPct: 40, cuotasQty: 3 },
  promo_20: { id: 'promo_20', name: 'Promoción Especial (Inicial 20%)', inicialPct: 20, cuotasQty: 3 },
  sin_inicial: { id: 'sin_inicial', name: 'Sin Inicial (100% Cashea)', inicialPct: 0, cuotasQty: 3 },
  personalizado: { id: 'personalizado', name: 'Personalizado', inicialPct: 40, cuotasQty: 3 }
};

export const DEFAULT_CASHEA_CONFIG = {
  enabled: true,
  integrationMode: 'assisted', // 'assisted' (sin API keys) | 'api' (API Directa / SDK)
  environment: 'production',   // 'production' | 'sandbox'
  apiBaseUrl: 'https://external.cashea.app',
  sandboxApiBaseUrl: 'https://external.cashea.app',
  merchantPortalUrl: 'https://merchants.cashea.app',
  merchantName: '',
  storeId: '',
  storeName: '',
  externalClientId: '',
  publicApiKey: '',
  privateApiKey: '',
  defaultLevel: 'nivel3',
  defaultRateCurrency: 'USD',  // 'USD' | 'EUR'
  defaultInitialMethod: 'TarjetaBs',
  enabledLevels: ['nivel3', 'nivel2', 'nivel1', 'promo_20', 'sin_inicial', 'personalizado'],
  autoCopyAmount: true,
  autoLookupOrderOnCode: true
};

export function sanitizeCasheaConfigForClient(cfg = {}) {
  const merged = { ...DEFAULT_CASHEA_CONFIG, ...cfg };
  const rawPrivate = String(merged.privateApiKey || '').trim();
  const masked = rawPrivate.length > 6
    ? `${'•'.repeat(Math.min(14, rawPrivate.length - 4))}${rawPrivate.slice(-4)}`
    : (rawPrivate ? '••••••••' : '');

  return {
    enabled: merged.enabled !== false,
    integrationMode: merged.integrationMode === 'api' ? 'api' : 'assisted',
    environment: merged.environment === 'sandbox' ? 'sandbox' : 'production',
    apiBaseUrl: merged.apiBaseUrl || DEFAULT_CASHEA_CONFIG.apiBaseUrl,
    sandboxApiBaseUrl: merged.sandboxApiBaseUrl || DEFAULT_CASHEA_CONFIG.sandboxApiBaseUrl,
    merchantPortalUrl: merged.merchantPortalUrl || DEFAULT_CASHEA_CONFIG.merchantPortalUrl,
    merchantName: merged.merchantName || '',
    storeId: merged.storeId || '',
    storeName: merged.storeName || '',
    externalClientId: merged.externalClientId || '',
    publicApiKey: merged.publicApiKey || '',
    hasPrivateApiKey: rawPrivate.length > 0,
    privateApiKeyMasked: masked,
    defaultLevel: merged.defaultLevel || 'nivel3',
    defaultRateCurrency: merged.defaultRateCurrency === 'EUR' ? 'EUR' : 'USD',
    defaultInitialMethod: merged.defaultInitialMethod || 'TarjetaBs',
    enabledLevels: Array.isArray(merged.enabledLevels) && merged.enabledLevels.length > 0
      ? merged.enabledLevels
      : DEFAULT_CASHEA_CONFIG.enabledLevels,
    autoCopyAmount: merged.autoCopyAmount !== false,
    autoLookupOrderOnCode: merged.autoLookupOrderOnCode !== false
  };
}

export function resolveCasheaApiBaseUrl(cfg = {}) {
  const isSandbox = cfg.environment === 'sandbox';
  const raw = isSandbox
    ? (cfg.sandboxApiBaseUrl || cfg.apiBaseUrl || 'https://external.cashea.app')
    : (cfg.apiBaseUrl || 'https://external.cashea.app');
  return String(raw).trim().replace(/\/+$/, '');
}

/**
 * Calculates complete Cashea financial breakdown
 */
export function calculateCasheaBreakdown(totalUSD, tasaBCV = 1.0, levelId = 'nivel3', customPct = null) {
  const safeTotalUSD = Math.max(0, parseFloat(totalUSD) || 0);
  const safeRate = Math.max(0.0001, parseFloat(tasaBCV) || 1.0);

  let inicialPct = 40;
  if (levelId === 'personalizado' && customPct !== null) {
    inicialPct = Math.min(100, Math.max(0, parseFloat(customPct) || 0));
  } else if (CASHEA_LEVELS[levelId]) {
    inicialPct = CASHEA_LEVELS[levelId].inicialPct;
  }

  const inicialUSD = Math.round((safeTotalUSD * (inicialPct / 100)) * 100) / 100;
  const financiadoUSD = Math.max(0, Math.round((safeTotalUSD - inicialUSD) * 100) / 100);

  const totalVES = Math.round((safeTotalUSD * safeRate) * 100) / 100;
  const inicialVES = Math.round((inicialUSD * safeRate) * 100) / 100;
  const financiadoVES = Math.round((financiadoUSD * safeRate) * 100) / 100;

  // Installment schedule (3 bi-weekly installments every 14 days)
  const cuotaBaseUSD = financiadoUSD > 0 ? Math.round((financiadoUSD / 3) * 100) / 100 : 0;
  const cuota3USD = financiadoUSD > 0 ? Math.round((financiadoUSD - (cuotaBaseUSD * 2)) * 100) / 100 : 0;

  const now = new Date();
  const getInstallmentDate = (days) => {
    const d = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
    return d.toISOString().split('T')[0];
  };

  const cuotas = [
    {
      numero: 1,
      fechaVencimiento: getInstallmentDate(14),
      montoUSD: cuotaBaseUSD,
      montoVES: Math.round((cuotaBaseUSD * safeRate) * 100) / 100
    },
    {
      numero: 2,
      fechaVencimiento: getInstallmentDate(28),
      montoUSD: cuotaBaseUSD,
      montoVES: Math.round((cuotaBaseUSD * safeRate) * 100) / 100
    },
    {
      numero: 3,
      fechaVencimiento: getInstallmentDate(42),
      montoUSD: cuota3USD,
      montoVES: Math.round((cuota3USD * safeRate) * 100) / 100
    }
  ];

  return {
    totalUSD: safeTotalUSD,
    totalVES,
    tasaBCV: safeRate,
    levelId,
    levelName: CASHEA_LEVELS[levelId]?.name || 'Cashea Estándar',
    inicialPct,
    montoInicialUSD: inicialUSD,
    montoInicialVES: inicialVES,
    montoFinanciadoUSD: financiadoUSD,
    montoFinanciadoVES: financiadoVES,
    cuotas
  };
}

/**
 * Builds official Cashea Web Checkout SDK payload from merchant config + POS cart items
 */
export function buildCasheaCheckoutPayload({ config, companyConfig, cartItems = [], customerIdNumber = '', redirectUrl = '', deliveryMethod = 'IN_STORE' }) {
  const cleanCedula = String(customerIdNumber || '').replace(/[^0-9]/g, '');
  const storeIdNum = parseInt(String(config.storeId || '0'), 10) || 0;
  const merchantName = config.merchantName || companyConfig?.nombre_comercio || 'Comercio Aliado';
  const storeName = config.storeName || merchantName;

  const products = (Array.isArray(cartItems) ? cartItems : []).map((item, idx) => {
    const prod = item.product || item;
    const qty = Number(item.qty ?? item.cantidad ?? 1) || 1;
    const unitPrice = Number(item.priceUSD ?? item.precio_unitario_usd ?? prod.precio_detalle_usd ?? 0) || 0;
    const isExempt = prod.exento_impuesto === true || Number(prod.porcentaje_impuesto || 0) === 0;
    const taxRate = isExempt ? 0 : (Number(prod.porcentaje_impuesto || 16) / 100);
    const basePrice = taxRate > 0 ? Number((unitPrice / (1 + taxRate)).toFixed(2)) : Number(unitPrice.toFixed(2));
    const unitTax = Number(Math.max(0, unitPrice - basePrice).toFixed(2));

    return {
      id: String(prod.id || idx + 1),
      name: String(prod.description || prod.descripcion || `Artículo ${idx + 1}`).slice(0, 100),
      sku: String(prod.barcode || prod.codigo_barras_clave || prod.id || `SKU-${idx + 1}`),
      description: String(prod.description || prod.descripcion || 'Producto'),
      imageUrl: String(prod.imagen_url || ''),
      quantity: qty,
      price: basePrice,
      tax: unitTax,
      discount: 0
    };
  });

  return {
    identificationNumber: cleanCedula,
    externalClientId: String(config.externalClientId || ''),
    deliveryMethod: deliveryMethod || 'IN_STORE',
    merchantName,
    redirectUrl: redirectUrl || '',
    deliveryPrice: 0,
    orders: [
      {
        store: {
          id: storeIdNum,
          name: storeName,
          enabled: true
        },
        products
      }
    ]
  };
}

/**
 * Queries order details from Cashea API (GET /orders/{idNumber}) if enabled by Cashea for the merchant
 */
export async function getCasheaOrderFromApi(config, idNumber) {
  const cleanId = String(idNumber || '').trim();
  if (!cleanId) {
    return { ok: false, status: 400, message: 'Debe indicar el número de orden Cashea (idNumber).' };
  }
  const privateKey = String(config?.privateApiKey || '').trim();
  if (!privateKey) {
    return {
      ok: false,
      status: 400,
      missingCredentials: true,
      message: 'Configure la PRIVATE_API_KEY en F10 Config. → Integración Cashea para consultar órdenes automáticamente.'
    };
  }

  const baseUrl = resolveCasheaApiBaseUrl(config);
  const url = `${baseUrl}/orders/${encodeURIComponent(cleanId)}`;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `ApiKey ${privateKey}`,
        Accept: 'application/json'
      },
      signal: ctrl.signal
    });
    clearTimeout(timer);

    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) {}

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        raw: data || text,
        message: (data && (data.message || data.error)) || `Cashea respondió HTTP ${res.status} al consultar la orden #${cleanId}.`
      };
    }

    // Normalize common Cashea order response shapes so frontend can auto-fill level/initial
    const downPayment = Number(
      data?.downPayment ??
      data?.down_payment ??
      data?.downPaymentAmount ??
      data?.initialPayment ??
      data?.inicial ??
      data?.order?.downPayment ??
      0
    ) || 0;
    const totalAmount = Number(
      data?.totalAmount ??
      data?.total ??
      data?.amount ??
      data?.order?.totalAmount ??
      0
    ) || 0;
    const initialPct = (totalAmount > 0 && downPayment >= 0)
      ? Math.round((downPayment / totalAmount) * 100)
      : (Number(data?.downPaymentPercentage ?? data?.initialPercentage ?? 0) || null);

    return {
      ok: true,
      status: res.status,
      order: {
        idNumber: cleanId,
        status: data?.status || data?.state || 'PENDING',
        totalAmount,
        downPayment,
        initialPct,
        level: data?.level || data?.userLevel || data?.customerLevel || null,
        customerIdNumber: data?.identificationNumber || data?.customer?.identificationNumber || null,
        raw: data
      }
    };
  } catch (err) {
    return {
      ok: false,
      status: 503,
      message: `No se pudo conectar con la API de Cashea (${baseUrl}): ${err.message}`
    };
  }
}

/**
 * Confirms initial payment in Cashea API: POST /orders/{idNumber}/down-payment
 */
export async function confirmCasheaDownPaymentApi(config, idNumber, amountUsd) {
  const cleanId = String(idNumber || '').trim();
  const safeAmount = Math.round((Number(amountUsd) || 0) * 100) / 100;
  if (!cleanId) {
    return { ok: false, status: 400, message: 'Debe indicar el número de orden Cashea (idNumber).' };
  }
  const privateKey = String(config?.privateApiKey || '').trim();
  if (!privateKey) {
    return {
      ok: false,
      status: 400,
      missingCredentials: true,
      message: 'No hay PRIVATE_API_KEY configurada en F10 Config. → Integración Cashea.'
    };
  }

  const baseUrl = resolveCasheaApiBaseUrl(config);
  const url = `${baseUrl}/orders/${encodeURIComponent(cleanId)}/down-payment`;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `ApiKey ${privateKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({ amount: safeAmount }),
      signal: ctrl.signal
    });
    clearTimeout(timer);

    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) {}

    if (res.status === 200 || res.status === 201) {
      return {
        ok: true,
        status: res.status,
        idNumber: cleanId,
        amount: safeAmount,
        data,
        message: `Pago inicial ($${safeAmount.toFixed(2)}) confirmado en Cashea para la orden #${cleanId}.`
      };
    }

    return {
      ok: false,
      status: res.status,
      data: data || text,
      message: (data && (data.message || data.error)) || `Cashea rechazó la confirmación del pago inicial (HTTP ${res.status}).`
    };
  } catch (err) {
    return {
      ok: false,
      status: 503,
      message: `Error de red confirmando inicial en Cashea: ${err.message}`
    };
  }
}

/**
 * Cancels an order in Cashea API: DELETE /orders/{idNumber}
 */
export async function cancelCasheaOrderApi(config, idNumber) {
  const cleanId = String(idNumber || '').trim();
  if (!cleanId) {
    return { ok: false, status: 400, message: 'Debe indicar el número de orden Cashea (idNumber) a cancelar.' };
  }
  const privateKey = String(config?.privateApiKey || '').trim();
  if (!privateKey) {
    return {
      ok: false,
      status: 400,
      missingCredentials: true,
      message: 'No hay PRIVATE_API_KEY configurada en F10 Config. → Integración Cashea.'
    };
  }

  const baseUrl = resolveCasheaApiBaseUrl(config);
  const url = `${baseUrl}/orders/${encodeURIComponent(cleanId)}`;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    const res = await fetch(url, {
      method: 'DELETE',
      headers: {
        Authorization: `ApiKey ${privateKey}`,
        Accept: 'application/json'
      },
      signal: ctrl.signal
    });
    clearTimeout(timer);

    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) {}

    if (res.status === 200 || res.status === 204) {
      return {
        ok: true,
        status: res.status,
        idNumber: cleanId,
        data,
        message: `Orden Cashea #${cleanId} cancelada exitosamente.`
      };
    }

    return {
      ok: false,
      status: res.status,
      data: data || text,
      message: (data && (data.message || data.error)) || `Cashea no permitió cancelar la orden #${cleanId} (HTTP ${res.status}).`
    };
  } catch (err) {
    return {
      ok: false,
      status: 503,
      message: `Error de red cancelando orden en Cashea: ${err.message}`
    };
  }
}

/**
 * Validates merchant Cashea configuration and tests network reachability
 */
export async function testCasheaConnection(config = {}) {
  const merged = { ...DEFAULT_CASHEA_CONFIG, ...config };
  const mode = merged.integrationMode === 'api' ? 'api' : 'assisted';
  const baseUrl = resolveCasheaApiBaseUrl(merged);
  const portalUrl = String(merged.merchantPortalUrl || DEFAULT_CASHEA_CONFIG.merchantPortalUrl).trim();

  const checks = [];
  let reachable = false;
  let reachabilityDetail = '';

  const targetUrl = mode === 'api' ? baseUrl : portalUrl;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    const res = await fetch(targetUrl, { method: 'GET', signal: ctrl.signal });
    clearTimeout(timer);
    // Any HTTP response (even 401/403/404) proves DNS + TLS + server connectivity to Cashea
    reachable = true;
    reachabilityDetail = `Servidor alcanzable (${targetUrl} → HTTP ${res.status})`;
  } catch (err) {
    reachable = false;
    reachabilityDetail = `Sin conexión con ${targetUrl}: ${err.message}`;
  }

  checks.push({
    name: 'Conectividad con Cashea',
    ok: reachable,
    detail: reachabilityDetail
  });

  if (mode === 'api') {
    const hasPrivate = String(merged.privateApiKey || '').trim().length > 0;
    const hasPublic = String(merged.publicApiKey || '').trim().length > 0;
    const hasStore = String(merged.storeId || '').trim().length > 0;
    const hasMerchant = String(merged.merchantName || '').trim().length > 0;

    checks.push({
      name: 'API Key Privada (Backend)',
      ok: hasPrivate,
      detail: hasPrivate ? 'Configurada y resguardada solo en el servidor.' : 'Falta PRIVATE_API_KEY (requerida para confirmar/cancelar órdenes).'
    });
    checks.push({
      name: 'API Key Pública (Checkout SDK)',
      ok: hasPublic,
      detail: hasPublic ? 'Configurada para botón Web Checkout.' : 'Opcional si solo usas confirmación de código de orden por API.'
    });
    checks.push({
      name: 'Identificación de Tienda (Store ID / Comercio)',
      ok: hasStore && hasMerchant,
      detail: (hasStore && hasMerchant)
        ? `${merged.merchantName} (Store ID: ${merged.storeId})`
        : 'Completa Nombre Comercial y Store ID suministrados por Cashea.'
    });

    const allCriticalOk = reachable && hasPrivate;
    return {
      ok: allCriticalOk,
      mode,
      environment: merged.environment,
      targetUrl,
      checks,
      message: allCriticalOk
        ? 'Conexión con Cashea API verificada y credenciales privadas listas.'
        : 'Revisa los puntos marcados antes de operar en Modo API Integrada.'
    };
  }

  checks.push({
    name: 'Modo Asistido POS',
    ok: true,
    detail: `Portal configurado: ${portalUrl} · Niveles activos: ${(merged.enabledLevels || []).length}`
  });

  return {
    ok: reachable,
    mode,
    environment: merged.environment,
    targetUrl,
    checks,
    message: reachable
      ? 'Modo Asistido listo para operar en caja (sin necesidad de API Keys).'
      : 'Configuración guardada, pero no se pudo contactar el portal de Cashea (revisa internet).'
  };
}
